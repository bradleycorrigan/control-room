// One clean copy of the default branch per project, for the person who can't
// `git switch main` because a worktree somewhere already has it. It lives at
// `<project>.worktrees/_main`, checked out detached at origin/<default>, so it
// never collides with a worktree that has the branch itself checked out.

import { existsSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import type { Project } from '../store/types'
import { openInEditor, type OpenInIdeResult } from './editor'
import {
  CLEAN_MAIN_DIR,
  addWorktreeDetachedResult,
  getDefaultBranch,
  listWorktrees,
  uncommittedChanges,
  type GitLogCommit
} from './git'
import { run } from './run'

export interface MainStatus {
  branch: string
  /** "up to date", "3 behind origin" or "has local changes". */
  words: string
  state: 'ok' | 'behind' | 'changed'
  /** Where the default branch itself is checked out now, if anywhere. */
  checkedOut: { path: string; isProject: boolean; sessionId: string | null } | null
  clean: { exists: boolean; changes: number; behind: number }
  recent: GitLogCommit[]
}

export type CleanMainMode = 'normal' | 'anyway' | 'discard'

export interface CleanMainResult {
  ok: boolean
  error?: string
  /** Set when the clean copy has changes and the caller did not say what to do. */
  changes?: number
}

/** Same folder, even through a symlink (macOS temp and home folders have them). */
function samePath(a: string, b: string): boolean {
  const real = (p: string): string => {
    try {
      return realpathSync(p)
    } catch {
      return p
    }
  }
  return a === b || real(a) === real(b)
}

export function cleanMainPath(project: Project): string {
  return join(project.worktreeRoot, CLEAN_MAIN_DIR)
}

async function defaultBranchOf(project: Project): Promise<string> {
  return (
    project.worktreeBaseBranch?.replace(/^origin\//, '') ||
    (await getDefaultBranch(project.repoPath))
  )
}

async function count(cwd: string, range: string): Promise<number> {
  const res = await run('git', ['-C', cwd, 'rev-list', '--count', range])
  return res.code === 0 ? Number(res.stdout.trim()) || 0 : 0
}

export async function mainStatus(
  project: Project,
  sessionIdAt: (path: string) => string | null
): Promise<MainStatus> {
  const branch = await defaultBranchOf(project)
  const path = cleanMainPath(project)
  const worktrees = await listWorktrees(project.repoPath, { withCleanMain: true })
  const exists = existsSync(path) && worktrees.some((w) => samePath(w.path, path))
  const changes = exists ? ((await uncommittedChanges(path))?.length ?? 0) : 0
  const behind = exists
    ? await count(path, `HEAD..origin/${branch}`)
    : await count(project.repoPath, `${branch}..origin/${branch}`)
  const holder = worktrees.find((w) => w.branch === `refs/heads/${branch}`)
  const state = changes > 0 ? 'changed' : behind > 0 ? 'behind' : 'ok'
  const recent = await recentOnOrigin(project.repoPath, branch)
  return {
    branch,
    state,
    words:
      state === 'changed'
        ? 'has local changes'
        : state === 'behind'
          ? `${behind} behind origin`
          : 'up to date',
    checkedOut: holder
      ? {
          path: holder.path,
          isProject: samePath(holder.path, project.repoPath),
          sessionId: sessionIdAt(holder.path)
        }
      : null,
    clean: { exists, changes, behind },
    recent
  }
}

async function recentOnOrigin(repoPath: string, branch: string): Promise<GitLogCommit[]> {
  const res = await run('git', [
    '-C',
    repoPath,
    'log',
    '--max-count=5',
    '--format=%H%x1f%P%x1f%an%x1f%at%x1f%s',
    `origin/${branch}`
  ])
  if (res.code !== 0) return []
  return res.stdout
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [sha, parents, authorName, ts, subject] = line.split('\x1f')
      return {
        sha: sha ?? '',
        parents: parents ? parents.split(' ').filter(Boolean) : [],
        subject: subject ?? '',
        authorName: authorName ?? '',
        authoredAt: Number(ts) * 1000
      }
    })
}

/**
 * Fetch the default branch and move the clean copy to it, making the copy
 * first if it is missing. With changes in it and `mode` 'normal' nothing is
 * touched and the change count comes back instead.
 */
export async function updateCleanMain(
  project: Project,
  mode: CleanMainMode = 'normal'
): Promise<CleanMainResult> {
  const branch = await defaultBranchOf(project)
  const path = cleanMainPath(project)
  const fetch = await run('git', ['-C', project.repoPath, 'fetch', 'origin', branch], {
    timeoutMs: 60_000
  })
  if (fetch.code !== 0) {
    return { ok: false, error: fetch.stderr.trim().slice(0, 200) || 'Could not fetch from origin.' }
  }
  const ref = `origin/${branch}`
  const listed = await listWorktrees(project.repoPath, { withCleanMain: true })
  if (!(existsSync(path) && listed.some((w) => samePath(w.path, path)))) {
    // A leftover record of a folder that is gone would block the add.
    await run('git', ['-C', project.repoPath, 'worktree', 'prune'])
    return addWorktreeDetachedResult(project.repoPath, path, ref)
  }
  const changes = (await uncommittedChanges(path))?.length ?? 0
  if (changes > 0) {
    if (mode === 'normal') return { ok: false, changes }
    if (mode === 'anyway') return { ok: true }
    await run('git', ['-C', path, 'reset', '--hard'])
    await run('git', ['-C', path, 'clean', '-fd'])
  }
  const move = await run('git', ['-C', path, 'checkout', '--detach', ref])
  return move.code === 0
    ? { ok: true }
    : { ok: false, error: move.stderr.trim().slice(0, 200) || 'Could not move to the latest.' }
}

export async function openCleanMain(
  project: Project,
  mode: CleanMainMode = 'normal'
): Promise<CleanMainResult> {
  // "Open anyway" skips the update: the copy may have work in it.
  const updated = await updateCleanMain(project, mode)
  if (!updated.ok) return updated
  const opened: OpenInIdeResult = await openInEditor({ folder: cleanMainPath(project) })
  return opened.ok ? { ok: true } : { ok: false, error: opened.error }
}
