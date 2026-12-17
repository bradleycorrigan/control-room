import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  addChiefMessage,
  askChief,
  archiveSession,
  linkSessionToTicket,
  createSession,
  getAppSettings,
  getSessionBranches,
  listProjects,
  listWorktreePullRequests,
  onSettingsChanged
} from '../api'
import { cleanUpSession, useCleanupChoice } from './useCleanupChoice'
import { getPullRequestStatus, mergePullRequest } from '../api-sessions'
import { shipSessionFiles } from '../lib/shipSession'
import {
  generateProposals,
  isLive,
  mergeCandidate,
  prName,
  type GenIdle,
  type GenMerged,
  type Proposal,
  type ProposalAction,
  type ProposalPr
} from '../../../main/engine/proposals'
import { dayKey, type FeedItem } from '../../../main/engine/chiefLogic'
import type { InboxItem } from '../../../main/engine/inboxEvents'
import type { PendingPrompt } from '../../../main/engine/prompts'
import type { LiveSession } from '../../../main/store/types'
import { promptAnswers } from '../screens/chiefPrompts'
import { createTicketWithDefaults } from './makeTicket'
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

  const note = useCallback((text: string) => void addChiefMessage('note', text), [])

  const finish = useCallback(
    async (
      p: Proposal,
      r: {
        ok: boolean
        result: string
        sentTo?: string
        sentPayload?: string
        startedSessionId?: string
      }
    ): Promise<RunResult> => {
      await window.api.invoke('proposals:set', p.id, {
        state: r.ok ? 'sent' : 'failed',
        result: r.result,
        ...(r.sentTo ? { sentTo: r.sentTo } : {}),
        ...(r.sentPayload ? { sentPayload: r.sentPayload } : {}),
        ...(r.startedSessionId ? { startedSessionId: r.startedSessionId } : {})
      })
      if (r.ok) markHandled(p.covers)
      return r.ok
        ? { ok: true, result: r.result }
        : { ok: false, error: r.result, result: r.result }
    },
    [markHandled]
  )

  const today = (): string => dayKey(Date.now())

  /** A merge that stopped part way: what landed, and what did not and why. */
  const mergeStopped = useCallback(
    async (p: Proposal, done: ProposalPr[], why: string): Promise<RunResult> => {
      if (done.length > 0)
        await window.api.invoke('days:mark', dayKey(Date.now()), {
          tick: done.map((d) => d.sessionId)
        })
      const said = `${done.length > 0 ? `Merged ${done.map(prName).join(', ')}. ` : ''}Could not merge ${why}`
      note(said)
      return finish(p, { ok: false, result: said })
    },
    [finish, note]
  )

  const runCleanUp = useCallback(
    async (p: Proposal): Promise<RunResult> => {
      const sid = p.sessionId
      const title = p.title
      const liveSession = sessions.find((s) => s.record?.id === sid)
      const projectId = p.projectId ?? liveSession?.record?.projectId
      if (!sid || !projectId) return finish(p, { ok: false, result: 'Failed: no session' })
      if (
        liveSession &&
        (liveSession.status === 'working' || liveSession.status === 'needs_attention')
      )
        return finish(p, { ok: false, result: 'Not cleaned up: still working' })
      const r = await cleanUpSession(sid, projectId, askCleanup, {
        onSeeChanges: (id) => onSeeChangesRef.current?.(id)
      })
      return finish(p, {
        ok: r.ok,
        result: r.ok ? `Cleaned up ${title}` : r.result,
        sentTo: title,
        sentPayload: p.payload
      })
    },
    [sessions, finish, askCleanup]
  )

  const execute = useCallback(
    async (p: Proposal): Promise<RunResult> => {
      const title = p.title
      const sid = p.sessionId
      const liveSession = sessions.find((s) => s.record?.id === sid)
      switch (p.action) {
        case 'reply':
        case 'fix':
        case 'nudge':
        case 'send': {
          if (!sid) return finish(p, { ok: false, result: 'Failed: no session' })
          const text = p.payload.trim()
          if (p.action === 'reply') {
            const prompt = prompts.find(
              (x) => x.claudeSessionId && x.claudeSessionId === liveSession?.claudeSessionId
            )
            const hit = prompt
              ? promptAnswers(prompt).find((a) => a.label.toLowerCase() === text.toLowerCase())
              : undefined
            if (prompt && hit) {
              const r = await window.api.invoke<{ ok: boolean; error: string | null }>(
                'prompts:answer',
                prompt.id,
                hit.answer
              )
              return finish(p, {
                ok: r.ok,
                result: r.ok ? `Answered ${title}: ${hit.label}` : (r.error ?? 'Failed: no answer'),
                sentTo: title,
                sentPayload: text
              })
            }
          }
          // Typed into the session and looked for in its own transcript. The card only
          // says "Sent" once it is there; otherwise it says why not and stays to try again.
          const d = await window.api.invoke<{
            state: 'sending' | 'delivered' | 'replied' | 'failed'
            reason?: string
          } | null>('delivery:send', sid, text)
          const ok = Boolean(d) && d!.state !== 'failed'
          return finish(p, {
            ok,
            result: ok ? `Sent to ${title}` : `Undeliverable: ${d?.reason ?? 'no answer'}`,
            sentTo: title,
            sentPayload: text
          })
        }
        case 'close': {
          if (!sid) return finish(p, { ok: false, result: 'Failed: no session' })
          const r = await archiveSession(sid)
          return finish(p, {
            ok: r.ok,
            result: r.ok ? `Closed ${title}` : (r.error ?? 'Failed: not closed'),
            sentTo: title
          })
        }
        case 'ticket': {
          const made = await createTicketWithDefaults(p.title, p.payload)
          if (!made.ok) return finish(p, { ok: false, result: made.error })
          if (sid) await linkSessionToTicket(sid, made.issue.key)
          return finish(p, {
            ok: true,
            result: `Made ${made.issue.key}: ${made.issue.summary}`,
            sentTo: made.issue.key,
            sentPayload: p.payload
          })
        }
        case 'ship': {
          if (!sid) return finish(p, { ok: false, result: 'Failed: no session' })
          const subject = /“([^”]+)”/.exec(p.payload)?.[1]?.trim() || title
          const files = p.files ?? []
          if (files.length === 0) return finish(p, { ok: false, result: 'Failed: no files' })
          const shipped = await shipSessionFiles(sid, files, subject)
          if (!shipped.ok) return finish(p, { ok: false, result: shipped.error ?? 'Failed: ship' })
          const n = shipped.pr?.number
          return finish(p, {
            ok: true,
            result: `Shipped ${title}${n ? `: PR #${n}` : ''}`,
            sentTo: title,
            sentPayload: p.payload
          })
        }
        case 'merge': {
          const prs: ProposalPr[] = p.prs ?? []
          const done: ProposalPr[] = []
          for (const pr of prs) {
            const name = prName(pr)
            const st = await getPullRequestStatus(pr.sessionId, pr.url)
            if (!st.ok) return mergeStopped(p, done, `${name}: ${st.error}`)
            if (!st.value.method || st.value.blocked)
              return mergeStopped(
                p,
                done,
                `${name}: ${st.value.blocked ?? 'this repo allows no merge method'}`
              )
            // Each merge returns once GitHub has merged it, so the next starts after it landed.
            const r = await mergePullRequest(pr.sessionId, pr.url, st.value.method, false)
            if (!r.ok) return mergeStopped(p, done, `${name}: ${r.error ?? 'merge failed'}`)
            done.push(pr)
            if (pr.number) markPullRequestFinished(pr.sessionId, pr.number, 'MERGED')
          }
          await window.api.invoke('days:mark', today(), { tick: done.map((d) => d.sessionId) })
          rescan.current()
          return finish(p, {
            ok: true,
            result: `Merged ${done.map(prName).join(', ')}`,
            sentTo: done.map(prName).join(', '),
            sentPayload: p.payload
          })
        }
        case 'clean-up':
          return runCleanUp(p)
        case 'ask': {
          // The same call the chief's composer makes: your words land in the chat as a message, then the answer. It arrives in the chat, so this does not wait for it.
          void askChief(p.payload).catch(() => undefined)
          return finish(p, {
            ok: true,
            result: 'Asked the chief',
            sentTo: 'the chief',
            sentPayload: p.payload
          })
        }
        case 'start': {
          if (!p.projectId) return finish(p, { ok: false, result: 'Failed: no project' })
          const r = await createSession({
            creationId: crypto.randomUUID(),
            projectId: p.projectId,
            basedOn: 'new',
            title: p.title,
            prompt: p.payload
          })
          if (!r.ok || !r.record)
            return finish(p, { ok: false, result: r.error ?? 'Failed: not started' })
          if (p.lineId)
            await window.api.invoke('days:mark', today(), {
              link: { lineId: p.lineId, sessionId: r.record.id }
            })
          return finish(p, {
            ok: true,
            result: `Started ${title}`,
            sentTo: title,
            sentPayload: p.payload,
            startedSessionId: r.record.id
          })
        }
      }
    },
    [sessions, prompts, finish, mergeStopped, runCleanUp]
  )

  const approve = useCallback(
    async (p: Proposal): Promise<RunResult> => {
      setBusyFor(p.id, true)
      try {
        return await execute(p)
      } finally {
        setBusyFor(p.id, false)
      }
    },
    [execute]
  )

  // Ones the user asked the chief for in chat run here, once, through the same path as the
  // card's main button. main hands each out to one caller only, so a reload or a second
  // window cannot run it twice. The chat gets one line about how it went.
  const approveRef = useRef(approve)
  useEffect(() => {
    approveRef.current = approve
  })
  useEffect(() => {
    for (const p of all) {
      if (!p.asked || p.claimed || p.state !== 'open') continue
      void window.api.invoke<boolean>('proposals:claim', p.id).then(async (mine) => {
        if (!mine) return
        const r = await approveRef.current(p)
        note(r.ok ? `✓ ${r.result ?? p.title} (asked)` : `${r.result ?? 'Failed'} (asked)`)
      })
    }
  }, [all, note])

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
  const reopen = useCallback(async (p: Proposal) => {
    await window.api.invoke('proposals:set', p.id, { state: 'open' })
  }, [])
  const edit = useCallback(async (p: Proposal, text: string) => {
    await window.api.invoke('proposals:edit', p.id, text)
  }, [])
  const undo = useCallback(async (p: Proposal) => {
    if (p.action !== 'start' || !p.startedSessionId) return
    const r = await archiveSession(p.startedSessionId)
    if (r.ok) await window.api.invoke('proposals:set', p.id, { state: 'skipped', undone: true })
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
