import { app } from 'electron'
import { run } from './run'
import { isSecretPath } from './reviewFilter'
import type { ShipResult } from './ship'
import { pushAndCreatePr } from './ship'

/** Where a session's branch stands against the default branch, for the Review tab. */
export interface ReviewBranchState {
  /** Already merged: edits in the folder were made after the merge. */
  merged: boolean
  /** The merged pull request's number, when GitHub says; null otherwise. */
  mergedPr: number | null
  /** Commits on the branch that the default branch lacks. */
  ahead: number
}

const git = (cwd: string, args: string[]): ReturnType<typeof run> =>
  run('git', ['-C', cwd, ...args])

/**
 * Merged when GitHub says the branch's pull request merged, or when the branch
 * was pushed and its tip now sits inside the default branch. A fresh branch
 * with no pushed copy also sits inside it, so that alone proves nothing.
 */
export async function reviewBranchState(
  worktreePath: string,
  baseRef: string,
  branch: string | null,
  prState: { state: string; number: number } | null
): Promise<ReviewBranchState> {
  const count = await git(worktreePath, ['rev-list', '--count', `${baseRef}..HEAD`])
  const ahead = count.code === 0 ? Number(count.stdout.trim()) || 0 : 0
  if (prState?.state === 'MERGED') return { merged: true, mergedPr: prState.number, ahead }
  if (!branch) return { merged: false, mergedPr: null, ahead }
  const [ancestor, pushed, behind] = await Promise.all([
    git(worktreePath, ['merge-base', '--is-ancestor', 'HEAD', baseRef]),
    git(worktreePath, ['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${branch}`]),
    git(worktreePath, ['rev-list', '--count', `HEAD..${baseRef}`])
  ])
  const merged = ancestor.code === 0 && pushed.code === 0 && Number(behind.stdout.trim()) > 0
  return { merged, mergedPr: null, ahead }
}

const slug = (text: string): string =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40) || 'follow-up'

/**
 * Carries the uncommitted changes onto a new branch cut from the default
 * branch, commits them, pushes and opens a pull request. git refuses the
 * switch rather than overwrite anything, so a clash fails with nothing lost.
 */
export async function moveChangesToNewBranch(
  worktreePath: string,
  baseRef: string,
  title: string,
  paths: string[]
): Promise<ShipResult & { branch?: string }> {
  if (paths.some(isSecretPath)) return { ok: false, error: 'A key file is in the way.' }
  const branch = `${slug(title)}-${Date.now().toString(36)}`
  if (!app.isPackaged && process.env.CR_SHIP_FIXTURE) return { ok: true, branch }
  const sw = await git(worktreePath, ['switch', '-c', branch, '--no-track', baseRef])
  if (sw.code !== 0) {
    return { ok: false, error: sw.stderr.trim() || 'Could not start a new branch from here.' }
  }
  const add = await git(worktreePath, ['add', '--', ...paths])
  if (add.code !== 0) return { ok: false, error: add.stderr.trim() || 'git add failed' }
  const message = `Follow-up to ${title}`
  const commit = await git(worktreePath, ['commit', '-m', message, '--', ...paths])
  if (commit.code !== 0) {
    return { ok: false, error: (commit.stderr || commit.stdout).trim() || 'git commit failed' }
  }
  const shipped = await pushAndCreatePr(worktreePath, branch, message, '', false)
  return { ...shipped, branch }
}

/** Throws away uncommitted changes to the given paths: tracked files restored, untracked ones deleted. */
export async function discardChanges(worktreePath: string, paths: string[]): Promise<ShipResult> {
  const safe = paths.filter((p) => !isSecretPath(p))
  for (const path of safe) {
    const tracked = await git(worktreePath, ['ls-files', '--error-unmatch', '--', path])
    const res =
      tracked.code === 0
        ? await git(worktreePath, [
            'restore',
            '--source=HEAD',
            '--staged',
            '--worktree',
            '--',
            path
          ])
        : await git(worktreePath, ['clean', '-fd', '--', path])
    if (res.code !== 0) return { ok: false, error: res.stderr.trim() || 'Could not discard.' }
  }
  return { ok: true }
}
