import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Project } from '../../../main/store/types'
import { getGitFileDiff, getGitStatus, getSessionBranches } from '../api'
import { useStoredState } from './useStoredState'

/** One changed file waiting in the queue, with its diff already read. */
export interface ReviewFile {
  path: string
  /** git's one-letter code: M, A, D, R, or U for untracked. */
  code: string
  patch: string
  truncated: boolean
  /** A short fingerprint of the diff text. A mark only counts while it matches. */
  hash: string
}

/** One session with uncommitted changes, and the files it changed. */
export interface ReviewGroup {
  sessionId: string
  projectId: string
  projectName: string
  title: string
  files: ReviewFile[]
}

export interface ReviewQueue {
  groups: ReviewGroup[]
  /** False until the first read finishes, so "nothing waiting" is not shown too early. */
  loaded: boolean
  isMarked: (sessionId: string, file: ReviewFile) => boolean
  setMarked: (sessionId: string, file: ReviewFile, marked: boolean) => void
  /** Files not yet marked "Looks good", across every session. */
  waiting: number
  refresh: () => void
}

function hashText(text: string): string {
  // djb2: enough to tell one diff from another; nothing depends on it being secret.
  let h = 5381
  for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) | 0
  return `${text.length}:${(h >>> 0).toString(36)}`
}

// Untracked editor and tool state is setup, not work (main's LOCAL_ONLY in
// exec/git.ts): worktree setup links `.cursor` into nearly every worktree.
const LOCAL_ONLY = ['.cursor', '.vscode', '.idea', '.claude/settings.local.json']
function isLocalOnly(path: string): boolean {
  const p = path.replace(/\/+$/, '')
  return p === '.DS_Store' || LOCAL_ONLY.some((e) => p === e || p.startsWith(`${e}/`))
}

const FOCUS_REFRESH_MS = 30_000

const markKey = (sessionId: string, path: string): string => `${sessionId}\n${path}`

async function readGroups(projects: Project[]): Promise<ReviewGroup[]> {
  const perProject = await Promise.all(
    projects.map(async (project) => {
      const branches = await getSessionBranches(project.id).catch(() => [])
      const withChanges = branches.filter((b) => b.changed > 0)
      return Promise.all(
        withChanges.map(async (b): Promise<ReviewGroup | null> => {
          const status = await getGitStatus(project.id, b.sessionId).catch(() => null)
          if (!status) return null
          const work = status.files.filter((f) => !(f.worktree === '?' && isLocalOnly(f.path)))
          if (work.length === 0) return null
          const byPath = new Map(work.map((f) => [f.path, f]))
          const files = await Promise.all(
            [...byPath.values()].map(async (f): Promise<ReviewFile> => {
              const diff = await getGitFileDiff(project.id, f.path, b.sessionId).catch(() => ({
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
            })
          )
          return {
            sessionId: b.sessionId,
            projectId: project.id,
            projectName: project.name,
            title: b.title,
            files
          }
        })
      )
    })
  )
  return perProject.flat().filter((g): g is ReviewGroup => g !== null)
}

/**
 * Every session with uncommitted changes, across all projects, and which of
 * its files you have marked "Looks good". Read again when the window regains
 * focus and when `refresh` is called (after a commit).
 */
export function useReviewQueue(projects: Project[]): ReviewQueue {
  const [groups, setGroups] = useState<ReviewGroup[]>([])
  const [loaded, setLoaded] = useState(false)
  // session + path -> the diff hash it was marked at.
  const [marks, setMarks] = useStoredState<Record<string, string>>('cr.review.marks', {})
  const [tick, setTick] = useState(0)

  const refresh = useCallback(() => setTick((t) => t + 1), [])

  // Reading the queue runs git status and a diff for every changed file in
  // every session, so it runs only when the set of projects actually changes
  // (the list itself is rebuilt on every app refresh), on refresh(), and on
  // window focus at most every 30 s; never two at once.
  const projectsKey = projects.map((p) => p.id).join('\n')
  const latest = useRef(projects)
  useEffect(() => {
    latest.current = projects
  })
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
      readGroups(latest.current)
        .then((g) => {
          if (alive.current) setGroups(g)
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
  }, [projectsKey, tick])

  useEffect(() => {
    const onFocus = (): void => {
      if (Date.now() - lastRead.current > FOCUS_REFRESH_MS) refresh()
    }
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [refresh])

  const isMarked = useCallback(
    (sessionId: string, file: ReviewFile): boolean =>
      marks[markKey(sessionId, file.path)] === file.hash,
    [marks]
  )

  const setMarked = useCallback(
    (sessionId: string, file: ReviewFile, marked: boolean): void => {
      const next = { ...marks }
      if (marked) next[markKey(sessionId, file.path)] = file.hash
      else delete next[markKey(sessionId, file.path)]
      setMarks(next)
    },
    [marks, setMarks]
  )

  const waiting = useMemo(
    () => groups.reduce((n, g) => n + g.files.filter((f) => !isMarked(g.sessionId, f)).length, 0),
    [groups, isMarked]
  )

  return { groups, loaded, isMarked, setMarked, waiting, refresh }
}
