import { lstat, rm } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { run, type RunResult } from './run'
import { branchOfWorktree, gitStatus } from './git'
import { isSecretPath } from './reviewFilter'

// What the branch view does to a checkout beyond reading it: throw changes
// away, put them aside, read a commit. Every git call goes through run()
// with argv arrays; paths and refs come from the renderer and are checked here.

/**
 * A git call that may meet another git process holding the repo's lock
 * (index.lock): our own status polling, an editor, a terminal. Git fails at
 * once in that case, so wait a moment and try again, up to about 3 seconds.
 */
async function runGit(args: string[]): Promise<RunResult> {
  let res = await run('git', args)
  for (let i = 0; i < 15 && res.code !== 0 && /\.lock'?: File exists/.test(res.stderr); i++) {
    await new Promise((r) => setTimeout(r, 200))
    res = await run('git', args)
  }
  return res
}

/** A path git status gave: relative, never absolute, never `..`. */
function plainRelative(path: string): boolean {
  return Boolean(path) && !path.startsWith('/') && !path.split('/').includes('..')
}

export interface DiscardResult {
  ok: boolean
  error?: string
  /** Paths left alone because they are key or secret files. */
  skipped: string[]
}

/**
 * Throws away uncommitted changes to the given paths. Tracked files go back to
 * the last commit; an untracked file is deleted; an untracked folder (the path
 * ends in "/") is cleaned with `git clean -fd`. Key and secret files are never
 * touched.
 */
export async function discardPaths(root: string, paths: string[]): Promise<DiscardResult> {
  const skipped: string[] = []
  const status = await gitStatus(root)
  const known = new Map(status.files.map((f) => [f.path, f]))
  const tracked: string[] = []
  for (let path of paths) {
    if (!plainRelative(path))
      return { ok: false, error: 'That path is not in this folder.', skipped }
    if (isSecretPath(path)) {
      skipped.push(path)
      continue
    }
    const file = known.get(path) ?? known.get(`${path}/`)
    if (!file) continue // already clean
    path = file.path
    if (file.index === '?') {
      if (path.endsWith('/')) {
        const res = await runGit(['-C', root, 'clean', '-fd', '--', path])
        if (res.code !== 0)
          return { ok: false, error: res.stderr.trim() || 'git clean failed', skipped }
      } else {
        const abs = join(root, path)
        const st = await lstat(abs).catch(() => null)
        if (st) await rm(abs, { force: true, recursive: st.isDirectory() })
      }
    } else if (file.index === 'A') {
      // Ticked but never committed: out of the index and off the disk.
      const res = await runGit(['-C', root, 'rm', '-f', '-q', '--', path])
      if (res.code !== 0) return { ok: false, error: res.stderr.trim() || 'git rm failed', skipped }
    } else if ((file.index === 'R' || file.index === 'C') && file.renamedFrom) {
      await runGit(['-C', root, 'reset', '-q', '--', path, file.renamedFrom])
      await rm(join(root, path), { force: true })
      if (file.index === 'R') tracked.push(file.renamedFrom)
    } else tracked.push(path)
  }
  if (tracked.length > 0) {
    const res = await runGit([
      '-C',
      root,
      'restore',
      '--source=HEAD',
      '--staged',
      '--worktree',
      '--',
      ...tracked
    ])
    if (res.code !== 0)
      return { ok: false, error: res.stderr.trim() || 'git restore failed', skipped }
  }
  return { ok: true, skipped }
}

// ---- Put aside (git stash) ------------------------------------------------

const SEP = '\x1f'

export interface StashEntry {
  /** "stash@{n}": the ref `Bring back` and `Throw away` act on. */
  ref: string
  message: string
  /** The branch the stash was made on, from git's own "On <branch>:" subject. */
  branch: string | null
  at: number
  files: number
}

/** Every stash in the repo, newest first. Stashes are shared by all worktrees. */
export async function stashList(root: string): Promise<StashEntry[]> {
  const res = await runGit(['-C', root, 'stash', 'list', `--format=%gd${SEP}%ct${SEP}%gs`])
  if (res.code !== 0) return []
  const out: StashEntry[] = []
  for (const line of res.stdout.split('\n').filter(Boolean)) {
    const [ref, ct, subject] = line.split(SEP)
    if (!ref || !isStashRef(ref)) continue
    const m = /^(?:On|WIP on) (.+?): (.*)$/.exec(subject ?? '')
    const names = await runGit([
      '-C',
      root,
      'stash',
      'show',
      '--include-untracked',
      '--name-only',
      ref
    ])
    out.push({
      ref,
      branch: m ? m[1] : null,
      message: m ? m[2] : (subject ?? ''),
      at: Number(ct) * 1000,
      files: names.code === 0 ? names.stdout.split('\n').filter(Boolean).length : 0
    })
  }
  return out
}

export function isStashRef(ref: string): boolean {
  return /^stash@\{\d+\}$/.test(ref)
}

/** `git stash push -u -m "<branch> · <date>"`. Says so when there was nothing to put aside. */
export async function stashPut(
  root: string,
  label: string
): Promise<{ ok: boolean; error?: string }> {
  const res = await runGit(['-C', root, 'stash', 'push', '-u', '-m', label])
  if (res.code !== 0) return { ok: false, error: res.stderr.trim() || 'git stash failed' }
  if (/No local changes to save/i.test(res.stdout))
    return { ok: false, error: 'There are no changes to put aside.' }
  return { ok: true }
}

/** `git stash pop`. On a conflict git keeps the stash; we say so. */
export async function stashPop(
  root: string,
  ref: string
): Promise<{ ok: boolean; conflict?: boolean; error?: string }> {
  if (!isStashRef(ref)) return { ok: false, error: 'Not a put-aside entry.' }
  const res = await runGit(['-C', root, 'stash', 'pop', ref])
  if (res.code === 0) return { ok: true }
  const text = `${res.stdout}\n${res.stderr}`
  if (/conflict|CONFLICT/.test(text))
    return {
      ok: false,
      conflict: true,
      error: 'Some of these changes clash with what is in the folder now. They are still put aside.'
    }
  return { ok: false, error: res.stderr.trim() || 'Couldn’t bring the changes back.' }
}

export async function stashDrop(
  root: string,
  ref: string
): Promise<{ ok: boolean; error?: string }> {
  if (!isStashRef(ref)) return { ok: false, error: 'Not a put-aside entry.' }
  const res = await runGit(['-C', root, 'stash', 'drop', ref])
  return res.code === 0
    ? { ok: true }
    : { ok: false, error: res.stderr.trim() || 'git stash drop failed' }
}

// ---- A branch's own commits -----------------------------------------------

/**
 * The commit this branch left the default branch at: the merge-base with
 * origin's copy of it (the local branch when origin has none). Null when the
 * checkout is the default branch itself or there is no common history.
 */
export async function ownCommitsBase(
  root: string,
  defaultBranch: string
): Promise<{ base: string | null; onDefault: boolean }> {
  const head = await branchOfWorktree(root)
  if (head === defaultBranch) return { base: null, onDefault: true }
  for (const ref of [`origin/${defaultBranch}`, defaultBranch]) {
    const tip = await runGit(['-C', root, 'rev-parse', '--verify', '--quiet', ref])
    if (tip.code !== 0) continue
    const mb = await runGit(['-C', root, 'merge-base', 'HEAD', ref])
    if (mb.code === 0 && mb.stdout.trim()) return { base: mb.stdout.trim(), onDefault: false }
  }
  return { base: null, onDefault: false }
}

export async function countCommits(root: string, range: string): Promise<number> {
  const res = await runGit(['-C', root, 'rev-list', '--count', range])
  const n = Number(res.stdout.trim())
  return res.code === 0 && Number.isFinite(n) ? n : 0
}

// ---- One commit, read-only --------------------------------------------------

const SHA = /^[0-9a-f]{7,40}$/i

export interface CommitFile {
  path: string
  /** A, M, D, R... */
  status: string
}

export interface CommitDetail {
  sha: string
  subject: string
  body: string
  authorName: string
  authoredAt: number
  files: CommitFile[]
}

export async function commitDetail(root: string, sha: string): Promise<CommitDetail | null> {
  if (!SHA.test(sha)) return null
  const meta = await runGit([
    '-C',
    root,
    'show',
    '-s',
    `--format=%H${SEP}%an${SEP}%at${SEP}%s${SEP}%b`,
    sha
  ])
  if (meta.code !== 0) return null
  const [full, authorName, at, subject, ...rest] = meta.stdout.split(SEP)
  const names = await runGit([
    '-C',
    root,
    'show',
    '--format=',
    '--name-status',
    '-M',
    '-m',
    '--first-parent',
    sha
  ])
  const files: CommitFile[] = []
  for (const line of names.stdout.split('\n').filter(Boolean)) {
    const parts = line.split('\t')
    const status = (parts[0] ?? 'M')[0]
    const path = parts[parts.length - 1]
    if (path) files.push({ path, status })
  }
  return {
    sha: (full ?? sha).trim(),
    subject: subject ?? '',
    body: rest.join(SEP).trim(),
    authorName: authorName ?? '',
    authoredAt: Number(at) * 1000,
    files
  }
}

const COMMIT_DIFF_MAX = 200_000

export async function commitFileDiff(
  root: string,
  sha: string,
  path: string
): Promise<{ patch: string; truncated: boolean }> {
  if (!SHA.test(sha) || !plainRelative(path)) return { patch: '', truncated: false }
  const res = await runGit([
    '-C',
    root,
    'show',
    '--format=',
    '-m',
    '--first-parent',
    '-M',
    sha,
    '--',
    path
  ])
  const patch = res.code === 0 ? res.stdout : ''
  const truncated = patch.length > COMMIT_DIFF_MAX
  return { patch: truncated ? patch.slice(0, COMMIT_DIFF_MAX) : patch, truncated }
}

// ---- Clean up: which branch a session's folder is really on ----------------

export interface CleanupBranch {
  /** The branch to delete; null when there is none to delete. */
  branch: string | null
  /** Set when the folder is on a detached HEAD: only the folder goes. */
  detached: boolean
  error?: string
}

/**
 * The branch a session's folder is on now (it may have switched since the
 * session started), checked against the project's default branch. A detached
 * folder has no branch to delete. Without a folder, the recorded branch is all
 * there is.
 */
export async function cleanupBranchFor(
  dir: string | null,
  recordedBranch: string,
  baseRef: string
): Promise<CleanupBranch> {
  const def = baseRef.replace(/^origin\//, '')
  let branch: string | null = recordedBranch
  if (dir) {
    const real = await branchOfWorktree(dir)
    if (real === null) return { branch: recordedBranch, detached: false }
    if (real === 'HEAD') return { branch: null, detached: true }
    branch = real
  }
  if (branch === def || branch === baseRef)
    return { branch, detached: false, error: `${branch} is the project's main branch` }
  return { branch, detached: false }
}

export interface SwitchableBranch {
  name: string
  /** The branch the folder is on now. */
  current: boolean
  /** Last commit, epoch seconds. */
  date: number
  /** Folder name of another worktree that has this branch checked out. */
  heldIn: string | null
  /** The Control Room session that owns that worktree, if one does. */
  heldBy: { id: string; title: string } | null
}

/** A worktree some session owns: its path, and what to call it. */
export interface SessionFolder {
  id: string
  title: string
  path: string
}

interface BranchRow {
  name: string
  current: boolean
  date: number
  worktree: string | null
}

async function branchRows(root: string): Promise<BranchRow[]> {
  const res = await runGit([
    '-C',
    root,
    'for-each-ref',
    '--format=%(refname:short)%09%(worktreepath)%09%(HEAD)%09%(committerdate:unix)',
    'refs/heads'
  ])
  if (res.code !== 0) return []
  const out: BranchRow[] = []
  for (const line of res.stdout.split('\n')) {
    const [name, wt, head, date] = line.split('\t')
    if (!name) continue
    out.push({
      name,
      current: head === '*',
      date: Number(date) || 0,
      worktree: wt && head !== '*' ? wt : null
    })
  }
  return out
}

/**
 * Every local branch the project's own folder could be on. A branch another
 * worktree holds is listed with that folder's name (or its session's title).
 */
export async function switchableBranches(
  root: string,
  sessions: SessionFolder[] = []
): Promise<SwitchableBranch[]> {
  return (await branchRows(root)).map((r) => {
    const owner = r.worktree ? sessions.find((s) => s.path === r.worktree) : undefined
    return {
      name: r.name,
      current: r.current,
      date: r.date,
      heldIn: r.worktree ? basename(r.worktree) : null,
      heldBy: owner ? { id: owner.id, title: owner.title } : null
    }
  })
}

export type SwitchPlan =
  | { kind: 'free' }
  | { kind: 'clean'; folder: string }
  | {
      kind: 'busy'
      folder: string
      reason: 'changes' | 'session'
      sessionId?: string
      sessionTitle?: string
    }
  | { kind: 'unknown' }

/** What picking this branch needs: nothing, freeing a clean worktree, or it is busy. */
export async function planSwitch(
  root: string,
  branch: string,
  sessions: SessionFolder[]
): Promise<SwitchPlan> {
  const row = (await branchRows(root)).find((r) => r.name === branch)
  if (!row) return { kind: 'unknown' }
  if (!row.worktree) return { kind: 'free' }
  const folder = basename(row.worktree)
  const owner = sessions.find((s) => s.path === row.worktree)
  if (owner)
    return {
      kind: 'busy',
      folder,
      reason: 'session',
      sessionId: owner.id,
      sessionTitle: owner.title
    }
  const st = await runGit(['-C', row.worktree, 'status', '--porcelain'])
  if (st.code !== 0 || st.stdout.trim()) return { kind: 'busy', folder, reason: 'changes' }
  return { kind: 'clean', folder }
}

/** The folder path holding a branch, for "Open in editor" on a busy one. */
export async function heldPath(root: string, branch: string): Promise<string | null> {
  return (await branchRows(root)).find((r) => r.name === branch)?.worktree ?? null
}

/**
 * `git switch <branch>` in the project's own folder. With `free`, a clean
 * worktree that holds the branch is detached first. Nothing is ever discarded:
 * a dirty or session-owned worktree is refused.
 */
export async function switchBranch(
  root: string,
  branch: string,
  sessions: SessionFolder[] = [],
  free = false
): Promise<{ ok: boolean; error?: string }> {
  const plan = await planSwitch(root, branch, sessions)
  if (plan.kind === 'unknown') return { ok: false, error: 'Unknown branch' }
  if (plan.kind === 'busy') return { ok: false, error: `Busy: ${plan.folder}` }
  if (plan.kind === 'clean') {
    if (!free) return { ok: false, error: `Held by ${plan.folder}` }
    const wt = await heldPath(root, branch)
    if (!wt) return { ok: false, error: 'Unknown branch' }
    const d = await runGit(['-C', wt, 'checkout', '--detach'])
    if (d.code !== 0)
      return { ok: false, error: `Failed: ${d.stderr.trim().split('\n')[0] || 'detach'}` }
  }
  const res = await runGit(['-C', root, 'switch', branch])
  if (res.code !== 0)
    return { ok: false, error: `Failed: ${res.stderr.trim().split('\n')[0] || 'switch'}` }
  return { ok: true }
}
