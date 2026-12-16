import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { LiveSession, Project, SessionStatus } from '../../../main/store/types'
import { reviewKind } from '../../../main/exec/reviewFilter'
import { getGitFileDiff, getGitStatus, getLastReply, getSessionBranches } from '../api'
import { getReviewBranchStates, getSessionsWithOpenPr } from '../api-sessions'
import { useStoredState } from './useStoredState'

/** One changed file, with its diff already read. */
export interface ReviewFile {
  path: string
  /** git's one-letter code: M, A, D, R, or U for untracked. */
  code: string
  patch: string
  truncated: boolean
  /** A short fingerprint of the diff text. A mark only counts while it matches. */
  hash: string
}

/** One finished session with changes you have not looked at yet. */
export interface ReviewGroup {
  sessionId: string
  projectId: string
  projectName: string
  /** What the session was asked to do. */
  title: string
  /** One or two plain lines on what changed. */
  summary: string
  /** When the session last stopped, epoch ms. */
  finishedAt: number | null
  /** Real changes to files git already tracks. */
  files: ReviewFile[]
  /** Untracked files that are not junk. Shown folded, not counted as the change. */
  newFiles: ReviewFile[]
  /** Names of key or secret files in the folder. Never read, never committed. */
  keyFiles: string[]
  added: number
  removed: number
  /** The branch was merged before these edits were made. */
  merged: boolean
  /** The merged pull request's number, when known. */
  mergedPr: number | null
  /** Commits the branch holds that the default branch lacks. */
  ahead: number
}

export interface ReviewQueue {
  groups: ReviewGroup[]
  /** Changed files per session, finished or not: what the chief's feed reads. */
  changedFiles: Record<string, number>
  /** False until the first read finishes, so "nothing waiting" is not shown too early. */
  loaded: boolean
  isMarked: (group: ReviewGroup) => boolean
  setMarked: (group: ReviewGroup, marked: boolean) => void
  /** Sessions not yet marked "Looks good". */
  waiting: number
  refresh: () => void
}

// Sessions that have stopped and are not asking anything. Running ones, ones
// waiting on an answer and ones that failed are left out.
const FINISHED: SessionStatus[] = ['ready', 'done', 'idle', 'stopped']

/** A session in another terminal counts once it reports idle itself. */
const isFinished = (s: LiveSession): boolean =>
  FINISHED.includes(s.status) || (s.status === 'external' && s.rawStatus === 'idle')

function hashText(text: string): string {
  // djb2: enough to tell one diff from another; nothing depends on it being secret.
  let h = 5381
  for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) | 0
  return `${text.length}:${(h >>> 0).toString(36)}`
}

/** The session's own words about what it did: its last reply's first paragraph, trimmed. */
function summaryFromReply(reply: string | null): string | null {
  if (!reply) return null
  const paragraph = reply
    .split(/\n\s*\n/)
    .map((p) =>
      p
        .split('\n')
        .filter((l) => !/^\s*#/.test(l))
        .join(' ')
        .replace(/[*_`]/g, '')
        .replace(/\s+/g, ' ')
        .trim()
    )
    .find((p) => p.length > 0)
  if (!paragraph) return null
  return paragraph.length > 180 ? `${paragraph.slice(0, 177).trimEnd()}...` : paragraph
}

function countLines(patch: string): { added: number; removed: number } {
  let added = 0
  let removed = 0
  for (const line of patch.split('\n')) {
    if (line.startsWith('+') && !line.startsWith('+++')) added++
    else if (line.startsWith('-') && !line.startsWith('---')) removed++
  }
  return { added, removed }
}

const FOCUS_REFRESH_MS = 30_000

/** One fingerprint for everything you would be looking at in a session. */
function groupHash(g: ReviewGroup): string {
  return hashText([...g.files, ...g.newFiles].map((f) => `${f.path}:${f.hash}`).join('\n'))
}

interface QueueRead {
  groups: ReviewGroup[]
  /** Changed files per session, for every session with some, finished or not. */
  changed: Record<string, number>
}

async function readGroups(projects: Project[], sessions: LiveSession[]): Promise<QueueRead> {
  const changed: Record<string, number> = {}
  const liveById = new Map(sessions.flatMap((s) => (s.record ? [[s.record.id, s] as const] : [])))
  const perProject = await Promise.all(
    projects.map(async (project) => {
      const branches = await getSessionBranches(project.id).catch(() => [])
      const finished = branches.filter((b) => {
        const live = liveById.get(b.sessionId)
        return b.changed > 0 && live !== undefined && isFinished(live)
      })
      // The chief's feed also wants the count for sessions still running.
      await Promise.all(
        branches
          .filter((b) => b.changed > 0 && !finished.includes(b))
          .map(async (b) => {
            const st = await getGitStatus(project.id, b.sessionId).catch(() => null)
            const n = st?.files.filter((f) => {
              const kind = reviewKind(f.path, f.worktree === '?')
              return kind === 'change' || kind === 'new'
            }).length
            if (n) changed[b.sessionId] = n
          })
      )
      return Promise.all(
        finished.map(async (b): Promise<ReviewGroup | null> => {
          const status = await getGitStatus(project.id, b.sessionId).catch(() => null)
          if (!status) return null
          const changes: typeof status.files = []
          const fresh: typeof status.files = []
          const keyFiles: string[] = []
          for (const f of status.files) {
            const kind = reviewKind(f.path, f.worktree === '?')
            if (kind === 'key') keyFiles.push(f.path.replace(/\/+$/, ''))
            else if (kind === 'change') changes.push(f)
            else if (kind === 'new') fresh.push(f)
          }
          if (changes.length === 0 && fresh.length === 0 && keyFiles.length === 0) return null
          const read = async (f: (typeof changes)[number]): Promise<ReviewFile> => {
            // An untracked folder is listed as "dir/": git has no one diff for it.
            const diff = f.path.endsWith('/')
              ? { patch: '', truncated: false }
              : await getGitFileDiff(project.id, f.path, b.sessionId).catch(() => ({
                  patch: '',
                  truncated: false
                }))
            const raw = (f.staged ? f.index : f.worktree) || 'M'
            return {
              path: f.path,
              code: raw === '?' ? 'U' : raw,
              patch: diff.patch,
              truncated: diff.truncated,
              hash: hashText(diff.patch)
            }
          }
          const [files, newFiles, reply] = await Promise.all([
            Promise.all(changes.map(read)),
            Promise.all(fresh.map(read)),
            getLastReply(b.sessionId).catch(() => null)
          ])
          if (files.length === 0 && newFiles.length === 0 && keyFiles.length === 0) return null
          changed[b.sessionId] = files.length + newFiles.length
          let added = 0
          let removed = 0
          for (const f of files) {
            const n = countLines(f.patch)
            added += n.added
            removed += n.removed
          }
          const summary =
            summaryFromReply(reply) ??
            `${files.length} file${files.length === 1 ? '' : 's'} changed, +${added} \u2212${removed}`
          return {
            sessionId: b.sessionId,
            projectId: project.id,
            projectName: project.name,
            title: b.title,
            summary,
            finishedAt: liveById.get(b.sessionId)?.updatedAt ?? null,
            files,
            newFiles,
            keyFiles,
            added,
            removed,
            merged: false,
            mergedPr: null,
            ahead: 0
          }
        })
      )
    })
  )
  const all = perProject.flat().filter((g): g is ReviewGroup => g !== null)
  // A pull request that is open waits on other people. Ask once, for the few left.
  const withPr = new Set(await getSessionsWithOpenPr(all.map((g) => g.sessionId)).catch(() => []))
  const open = all.filter((g) => !withPr.has(g.sessionId))
  const states = await getReviewBranchStates(open.map((g) => g.sessionId)).catch(() => ({}))
  // Most recently finished first.
  open.sort((x, y) => (y.finishedAt ?? 0) - (x.finishedAt ?? 0))
  const groups = open.map((g) => {
    const st = (states as Awaited<ReturnType<typeof getReviewBranchStates>>)[g.sessionId]
    return st ? { ...g, merged: st.merged, mergedPr: st.mergedPr, ahead: st.ahead } : g
  })
  return { groups, changed }
}

/**
 * Every finished session with real uncommitted changes and no open pull
 * request, across all projects, and which of them you have marked "Looks
 * good". Read again when the window regains focus, when a session finishes
 * or stops, and when `refresh` is called (after a commit).
 */
export function useReviewQueue(projects: Project[], sessions: LiveSession[]): ReviewQueue {
  const [groups, setGroups] = useState<ReviewGroup[]>([])
  const [changedFiles, setChangedFiles] = useState<Record<string, number>>({})
  const [loaded, setLoaded] = useState(false)
  // session -> the fingerprint of all its diffs when it was marked.
  const [marks, setMarks] = useStoredState<Record<string, string>>('cr.review.marks', {})
  const [tick, setTick] = useState(0)

  const refresh = useCallback(() => setTick((t) => t + 1), [])

  // Reading the queue runs git status and a diff for every changed file in
  // every session, so it runs only when the set of projects actually changes
  // (the list itself is rebuilt on every app refresh), on refresh(), and on
  // window focus at most every 30 s; never two at once.
  const projectsKey = projects.map((p) => p.id).join('\n')
  const latest = useRef({ projects, sessions })
  useEffect(() => {
    latest.current = { projects, sessions }
  })
  // The read runs again when a session joins or leaves the finished set.
  const finishedKey = sessions
    .filter((s) => s.record && isFinished(s))
    .map((s) => s.record!.id)
    .sort()
    .join('\n')
  const inFlight = useRef(false)
  const lastRead = useRef(0)
  // Set when another read was asked for mid-read: it runs as soon as that one ends.
  const again = useRef(false)
  const alive = useRef(true)
  useEffect(
    () => () => {
      alive.current = false
    },
    []
  )
  useEffect(() => {
    const read = (): void => {
      if (inFlight.current) {
        again.current = true
        return
      }
      inFlight.current = true
      readGroups(latest.current.projects, latest.current.sessions)
        .then((g) => {
          if (!alive.current) return
          setGroups(g.groups)
          setChangedFiles(g.changed)
        })
        .catch(() => undefined)
        .finally(() => {
          inFlight.current = false
          lastRead.current = Date.now()
          if (alive.current) setLoaded(true)
          if (again.current && alive.current) {
            again.current = false
            read()
          }
        })
    }
    read()
  }, [projectsKey, finishedKey, tick])

  useEffect(() => {
    const onFocus = (): void => {
      if (Date.now() - lastRead.current > FOCUS_REFRESH_MS) refresh()
    }
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [refresh])

  const isMarked = useCallback(
    (group: ReviewGroup): boolean => marks[group.sessionId] === groupHash(group),
    [marks]
  )

  const setMarked = useCallback(
    (group: ReviewGroup, marked: boolean): void => {
      const next = { ...marks }
      if (marked) next[group.sessionId] = groupHash(group)
      else delete next[group.sessionId]
      setMarks(next)
    },
    [marks, setMarks]
  )

  const waiting = useMemo(() => groups.filter((g) => !isMarked(g)).length, [groups, isMarked])

  return { groups, changedFiles, loaded, isMarked, setMarked, waiting, refresh }
}
