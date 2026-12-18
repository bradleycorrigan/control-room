import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  getAppSettings,
  getSessionBranches,
  listProjects,
  listWorktreePullRequests,
  onSettingsChanged,
  previewCleanup
} from '../api'
import { cleanupBlockedLine, useCleanupChoice } from './useCleanupChoice'
import {
  generateProposals,
  isLive,
  mergeCandidate,
  type GenIdle,
  type GenMerged,
  type Proposal,
  type ProposalAction,
  type ProposalPr
} from '../../../main/engine/proposals'
import type { FeedItem } from '../../../main/engine/chiefLogic'
import { promptAnswers } from '../screens/chiefPrompts'
import type { InboxItem } from '../../../main/engine/inboxEvents'
import type { PendingPrompt } from '../../../main/engine/prompts'
import type { LiveSession } from '../../../main/store/types'
import { markPullRequestFinished } from './usePullRequest'
import type { ReviewQueue } from './useReviewQueue'

/** How often the Git view's merged pull requests are looked at again. gh is slow, so not often. */
const MERGED_SCAN_MS = 5 * 60_000

export interface RunResult {
  ok: boolean
  error?: string
  /** What happened, in a line, as stored on the proposal. */
  result?: string
}

export interface ProposalsController {
  /** The clean-up dialog. Render it once, anywhere. */
  cleanupNode: React.ReactNode
  /** Every proposal, handled ones included (the log reads it). */
  all: Proposal[]
  /** Waiting on you and shown as its own message: open, or approved and failed. */
  live: Proposal[]
  /** Waiting on you but shown inside the brief. */
  inBrief: Proposal[]
  /** Ones being run right now, by id. */
  busy: ReadonlySet<string>
  /** Runs one, after your tap. Optionally with the wording you edited. */
  approve: (p: Proposal) => Promise<RunResult>
  /** Runs several, one after another, in this order. */
  approveMany: (ps: Proposal[]) => Promise<void>
  skip: (p: Proposal) => Promise<void>
  /** Puts a skipped proposal back. */
  reopen: (p: Proposal) => Promise<void>
  edit: (p: Proposal, text: string) => Promise<void>
  /** Takes back a start: closes the session it made. */
  undo: (p: Proposal) => Promise<void>
  /** "merge 552 and 641": a proposal for these pull requests, in this order. Null names the one that was not found. */
  requestMerge: (
    numbers: number[]
  ) => Promise<{ ok: true; proposal: Proposal } | { ok: false; missing: number }>
}

interface Inputs {
  feed: FeedItem[]
  inboxItems: InboxItem[]
  inboxLoaded: boolean
  review: ReviewQueue
  sessions: LiveSession[]
  prompts: PendingPrompt[]
  markHandled: (itemIds: string[]) => void
  /** Opens the branch page, for the clean-up dialog's See changes. */
  onSeeChanges?: (sessionId: string) => void
}

/** What main answers to proposals:run. */
interface Outcome {
  ok: boolean
  result?: string
  error?: string
  refused?: boolean
  needsUi?: 'cleanup'
  merged?: ProposalPr[]
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

/**
 * The chief's proposals. What could be proposed is worked out here from what the
 * app already knows and offered to main, which keeps the list and the wording.
 * Nothing runs until a person taps: every action below is called from a button.
 */
export function useProposals({
  feed,
  inboxItems,
  inboxLoaded,
  review,
  sessions,
  prompts,
  markHandled,
  onSeeChanges
}: Inputs): ProposalsController {
  const [cleanupNode, askCleanup] = useCleanupChoice()
  const onSeeChangesRef = useRef(onSeeChanges)
  useEffect(() => {
    onSeeChangesRef.current = onSeeChanges
  })
  const [all, setAll] = useState<Proposal[]>([])
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set())
  const [enabled, setEnabled] = useState(true)
  const [nudgeHours, setNudgeHours] = useState(3)
  const [merged, setMerged] = useState<GenMerged[] | null>(null)
  const rescan = useRef<() => void>(() => undefined)
  // The clock, to the minute: a nudge that has just come of age shows without anything else changing.
  const [clock, setClock] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setClock(Date.now()), 60_000)
    return () => clearInterval(t)
  }, [])

  useEffect(() => {
    void window.api.invoke<Proposal[]>('proposals:list').then(setAll)
    return window.api.on('proposals:changed', (p) => setAll(p as Proposal[]))
  }, [])
  useEffect(() => {
    const apply = (s: { chiefProposals?: boolean; chiefNudgeHours?: number }): void => {
      setEnabled(s.chiefProposals !== false)
      setNudgeHours(typeof s.chiefNudgeHours === 'number' ? s.chiefNudgeHours : 3)
      // Read the clock again with the setting, so a shorter wait takes effect now,
      // not at the next minute.
      setClock(Date.now())
    }
    void getAppSettings().then(apply)
    return onSettingsChanged(apply)
  }, [])

  // Merged pull requests whose folder is still here, as the Git view finds them.
  // Looked at on a slow timer, after a merge of ours, and when asked (a check).
  const scan = useCallback(async (): Promise<GenMerged[]> => {
    const projects = await listProjects()
    const found: GenMerged[] = []
    for (const project of projects) {
      const [branches, prs] = await Promise.all([
        getSessionBranches(project.id),
        listWorktreePullRequests(project.id)
      ])
      for (const b of branches) {
        const pr = prs[b.branch]
        if (!pr || pr.state !== 'MERGED' || b.worktreeGone) continue
        found.push({
          sessionId: b.sessionId,
          title: b.title,
          branch: b.branch,
          prNumber: pr.number,
          mergedAt: b.lastActivityAt || b.createdAt
        })
      }
    }
    return found
  }, [])
  useEffect(() => {
    if (!enabled) return
    let cancelled = false
    const look = (): void => {
      scan()
        .then((found) => {
          if (!cancelled) setMerged(found)
        })
        .catch(() => {
          if (!cancelled) setMerged((m) => m ?? [])
        })
    }
    look()
    const t = setInterval(look, MERGED_SCAN_MS)
    window.addEventListener('cr:proposals-rescan', look)
    rescan.current = look
    return () => {
      cancelled = true
      clearInterval(t)
      window.removeEventListener('cr:proposals-rescan', look)
    }
  }, [enabled, scan])

  const options = useMemo(() => {
    const out: Record<string, string[]> = {}
    for (const p of prompts) {
      const live = sessions.find(
        (s) => s.claudeSessionId && s.claudeSessionId === p.claudeSessionId && s.record
      )
      if (live?.record) out[live.record.id] = promptAnswers(p).map((a) => a.label)
    }
    return out
  }, [prompts, sessions])

  const sessionsLoaded = sessions.length > 0
  const candidates = useMemo(() => {
    // Only sessions still marked working can be stuck. One that finished and waits is the person's turn.
    const idle: GenIdle[] = sessions
      .filter(
        (s) => s.record && !s.record.archivedAt && !s.record.deletedAt && s.status === 'working'
      )
      .map((s) => ({
        sessionId: s.record!.id,
        title: s.record!.title,
        status: s.status,
        // For a working session this is when it started working: still going hours later is stuck.
        activityAt: s.activityAt ?? null,
        hasChanges: (review.changedFiles[s.record!.id] ?? 0) > 0
      }))
    return generateProposals({
      now: clock,
      nudgeHours,
      feed,
      groups: review.groups.map((g) => ({
        sessionId: g.sessionId,
        title: g.title,
        finishedAt: g.finishedAt,
        files: [...g.files, ...g.newFiles].map((f) => f.path),
        keyFiles: g.keyFiles,
        added: g.added,
        removed: g.removed,
        merged: g.merged
      })),
      merged: merged ?? [],
      idle,
      options
    })
  }, [clock, feed, review.groups, review.changedFiles, sessions, merged, nudgeHours, options])

  // Tell main what could be proposed, once things have loaded. Each source speaks only
  // for its own actions, so a slow one (the merged scan) never clears the others.
  const offered = useRef('')
  // Turning proposals on (or off) starts the offering over: main ignores offers while they are off.
  useEffect(() => {
    offered.current = ''
  }, [enabled])
  useEffect(() => {
    if (!enabled || !inboxLoaded) return
    const scope: ProposalAction[] = ['reply', 'fix', 'merge']
    if (review.loaded && sessionsLoaded) scope.push('ship', 'nudge')
    if (merged !== null) scope.push('clean-up')
    const stamp = JSON.stringify([scope, candidates, all.map((p) => `${p.id}:${p.state}`)])
    if (stamp === offered.current) return
    const t = setTimeout(() => {
      offered.current = stamp
      void window.api.invoke<Proposal[]>('proposals:offer', candidates, scope).then(setAll)
    }, 300)
    return () => clearTimeout(t)
  }, [enabled, inboxLoaded, review.loaded, sessionsLoaded, merged, candidates, all])

  const live = useMemo(
    () =>
      enabled
        ? all
            .filter((p) => isLive(p) && !p.inBrief)
            .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))
        : [],
    [all, enabled]
  )
  const inBrief = useMemo(
    () => (enabled ? all.filter((p) => isLive(p) && p.inBrief) : []),
    [all, enabled]
  )

  const setBusyFor = (id: string, on: boolean): void =>
    setBusy((b) => {
      const next = new Set(b)
      if (on) next.add(id)
      else next.delete(id)
      return next
    })

  /** The New ticket form's remembered project and type: choices only this screen holds. */
  const ticketHints = (): { project?: string; typeId?: string } => {
    const read = <T>(key: string): T | undefined => {
      try {
        const raw = localStorage.getItem(key)
        return raw === null ? undefined : (JSON.parse(raw) as T)
      } catch {
        return undefined
      }
    }
    const project = read<string>('backlog-create-project')
    const types = read<Record<string, string>>('backlog-create-types')
    return {
      ...(project ? { project } : {}),
      ...(project && types?.[project] ? { typeId: types[project] } : {})
    }
  }

  /**
   * Clean-up with unsaved changes: the dialog names the files and you pick. See
   * changes and Cancel leave it undone, with the line saying why.
   */
  const askAboutCleanUp = useCallback(
    async (p: Proposal): Promise<{ choice?: 'aside' | 'discard' | 'force'; declined?: string }> => {
      const sid = p.sessionId
      if (!sid) return { declined: 'Failed: no session' }
      const preview = await previewCleanup(sid)
      if (!preview.ok) return { declined: preview.error ?? 'Could not check it.' }
      const picked = await askCleanup(sid, preview)
      if (picked === 'see') onSeeChangesRef.current?.(sid)
      if (picked === 'aside' || picked === 'discard' || picked === 'force')
        return { choice: picked }
      return { declined: cleanupBlockedLine(preview) }
    },
    [askCleanup]
  )

  const approve = useCallback(
    async (p: Proposal): Promise<RunResult> => {
      setBusyFor(p.id, true)
      try {
        // Main claims the card and does the action; a second tap at the same time is refused.
        let r = await window.api.invoke<Outcome>('proposals:run', p.id, {
          ticket: p.action === 'ticket' ? ticketHints() : undefined
        })
        if (r.needsUi === 'cleanup')
          r = await window.api.invoke<Outcome>('proposals:run', p.id, {
            cleanup: await askAboutCleanUp(p)
          })
        if (r.refused) return { ok: false, error: r.error }
        if (r.ok) markHandled(p.covers)
        for (const pr of r.merged ?? [])
          if (pr.number) markPullRequestFinished(pr.sessionId, pr.number, 'MERGED')
        if (r.merged?.length) rescan.current()
        return r.ok
          ? { ok: true, result: r.result }
          : { ok: false, error: r.error ?? r.result, result: r.result }
      } finally {
        setBusyFor(p.id, false)
      }
    },
    [markHandled, askAboutCleanUp]
  )

  const approveMany = useCallback(
    async (ps: Proposal[]): Promise<void> => {
      for (const p of ps) {
        const r = await approve(p)
        // A merge that did not land stops the run: what follows may depend on it.
        if (!r.ok && p.action === 'merge') break
        await sleep(0)
      }
    },
    [approve]
  )

  const skip = useCallback(async (p: Proposal) => {
    await window.api.invoke('proposals:set', p.id, { state: 'skipped' })
  }, [])
  // Undo and reopen both ask main: it closes the session a start made, or puts a skip back.
  const reopen = useCallback(async (p: Proposal) => {
    await window.api.invoke('proposals:undo', p.id)
  }, [])
  const edit = useCallback(async (p: Proposal, text: string) => {
    await window.api.invoke('proposals:edit', p.id, text)
  }, [])
  const undo = useCallback(async (p: Proposal) => {
    await window.api.invoke('proposals:undo', p.id)
  }, [])

  const requestMerge = useCallback(
    async (numbers: number[]) => {
      const prs: ProposalPr[] = []
      for (const n of numbers) {
        const row = [...inboxItems]
          .filter((i) => i.kind === 'pr' && i.prNumber === n && i.url && i.sessionId)
          .sort((a, b) => b.at - a.at)[0]
        if (!row) return { ok: false as const, missing: n }
        prs.push({
          number: n,
          url: row.url as string,
          sessionId: row.sessionId as string,
          title: row.title,
          at: row.at
        })
      }
      const proposal = await window.api.invoke<Proposal | null>(
        'proposals:add',
        mergeCandidate(prs, [], true)
      )
      if (!proposal) return { ok: false as const, missing: numbers[0] }
      return { ok: true as const, proposal }
    },
    [inboxItems]
  )

  return {
    cleanupNode,
    all,
    live,
    inBrief,
    busy,
    approve,
    approveMany,
    skip,
    reopen,
    edit,
    undo,
    requestMerge
  }
}
