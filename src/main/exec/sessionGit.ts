import { lstat } from 'node:fs/promises'
import { join } from 'node:path'
import { run } from './run'
import { mergeBase, diffNumstat } from './git'

/**
 * The git side of a hand-off note: what landed on this branch since it left
 * the base branch, and how big the diff is. No LLM call — this is exactly
 * what `git log`/`git diff --numstat` say, read through `run()` like every
 * other git call in the app (CLAUDE.md: run.ts is the only spawn path).
 */

const COMMIT_CAP = 15
// Unit separator — practically never appears in a commit subject, unlike
// ',' or '|'. Subjects are untrusted (CLAUDE.md) and only ever rendered as
// plain text, never interpolated into anything executable.
const SEP = '\x1f'

export interface HandoffCommit {
  sha: string
  subject: string
}

export interface HandoffGitSummary {
  commits: HandoffCommit[]
  /** True when there were more than COMMIT_CAP commits and the list was cut. */
  commitsCapped: boolean
  filesChanged: number
  added: number
  removed: number
}

/**
 * `git log base..HEAD` (capped) plus a diffstat summary, where `base` is the
 * merge-base with `baseRef` — the same base the Diff tab itself uses
 * (see ipc.ts's `session:diff`). Null when the worktree has no merge-base
 * with `baseRef` at all (e.g. an investigate-mode session with no worktree).
 */
export async function handoffGitSummary(
  worktreePath: string,
  baseRef: string
): Promise<HandoffGitSummary | null> {
  const base = await mergeBase(worktreePath, baseRef)
  if (!base) return null

  const logRes = await run('git', [
    '-C',
    worktreePath,
    'log',
    `--format=%h${SEP}%s`,
    `${base}..HEAD`,
    `--max-count=${COMMIT_CAP + 1}`
  ])
  const lines = logRes.code === 0 ? logRes.stdout.split('\n').filter(Boolean) : []
  const commitsCapped = lines.length > COMMIT_CAP
  const commits = lines.slice(0, COMMIT_CAP).map((line) => {
    const [sha, subject] = line.split(SEP)
    return { sha: sha ?? '', subject: subject ?? '' }
  })

  const numstat = await diffNumstat(worktreePath, base)
  let filesChanged = 0
  let added = 0
  let removed = 0
  for (const rawLine of numstat.split('\n')) {
    const line = rawLine.trim()
    if (!line) continue
    const [a, r] = line.split('\t')
    filesChanged++
    if (a !== '-') added += Number(a) || 0
    if (r !== '-') removed += Number(r) || 0
  }

  return { commits, commitsCapped, filesChanged, added, removed }
}

export interface SessionBranchSummary {
  branch: string | null
  /** True when the branch tracks a branch on the remote. */
  hasUpstream: boolean
  ahead: number
  behind: number
  /** With no upstream: commits on the branch that its base branch doesn't have. */
  unpushed: number | null
  /** Files with changes not yet committed, untracked ones included. */
  changed: number
  /** When the branch left its base branch (the merge base's commit time, epoch ms). */
  forkedAt: number | null
  /** When each commit beyond the base was made, newest first, epoch ms (at most 50). */
  commitTimes: number[]
  /** Commits on the base branch that this branch doesn't have yet. */
  behindBase: number | null
  /** Every commit on the branch is already in the base branch, and it isn't just the base itself. */
  inBase: boolean
  /** The newer of the last commit and the last edit to a changed file, epoch ms; 0 if unknown. */
  lastActivityAt: number
}

const COMMIT_TIMES_CAP = 50

/**
 * Where a session's branch stands, from two cheap git calls (no file listing).
 * With an upstream: ahead and behind it. Without: how many commits it holds
 * beyond `baseRef`, which is what a push would send.
 */
export async function sessionBranchSummary(
  worktreePath: string,
  baseRef: string
): Promise<SessionBranchSummary> {
  const out: SessionBranchSummary = {
    branch: null,
    hasUpstream: false,
    ahead: 0,
    behind: 0,
    unpushed: null,
    changed: 0,
    forkedAt: null,
    commitTimes: [],
    behindBase: null,
    inBase: false,
    lastActivityAt: 0
  }
  const changedPaths: string[] = []
  const res = await run('git', ['-C', worktreePath, 'status', '--porcelain=v2', '-b'])
  if (res.code !== 0) return out
  for (const line of res.stdout.split('\n')) {
    if (line.startsWith('# branch.head ')) {
      const head = line.slice('# branch.head '.length)
      out.branch = head === '(detached)' ? null : head
    } else if (line.startsWith('# branch.upstream ')) {
      out.hasUpstream = true
    } else if (line.startsWith('# branch.ab ')) {
      const m = /^# branch\.ab \+(\d+) -(\d+)$/.exec(line)
      if (m) {
        out.ahead = Number(m[1])
        out.behind = Number(m[2])
      }
    } else if (/^[12u?] /.test(line)) {
      out.changed++
      // The path follows a fixed number of fields; a rename lists "new<TAB>old".
      const skip = line[0] === '1' ? 8 : line[0] === '2' ? 9 : line[0] === 'u' ? 10 : 0
      const path =
        line[0] === '?' ? line.slice(2) : line.split('\t')[0].split(' ').slice(skip).join(' ')
      if (path && changedPaths.length < 200) changedPaths.push(path.replace(/\/$/, ''))
    }
  }
  if (!out.hasUpstream) {
    const count = await run('git', ['-C', worktreePath, 'rev-list', '--count', `${baseRef}..HEAD`])
    const n = Number(count.stdout.trim())
    out.unpushed = count.code === 0 && Number.isFinite(n) ? n : null
  }
  // For the graph view: where the branch left its base, when its own commits
  // were made, and how far the base has moved on since.
  const [base, times, drift] = await Promise.all([
    run('git', ['-C', worktreePath, 'merge-base', baseRef, 'HEAD']),
    run('git', [
      '-C',
      worktreePath,
      'log',
      `--max-count=${COMMIT_TIMES_CAP}`,
      '--format=%ct',
      `${baseRef}..HEAD`
    ]),
    run('git', ['-C', worktreePath, 'rev-list', '--count', `HEAD..${baseRef}`])
  ])
  if (base.code === 0 && base.stdout.trim()) {
    const at = await run('git', [
      '-C',
      worktreePath,
      'show',
      '-s',
      '--format=%ct',
      base.stdout.trim()
    ])
    const sec = Number(at.stdout.trim())
    if (at.code === 0 && Number.isFinite(sec) && sec > 0) out.forkedAt = sec * 1000
  }
  if (times.code === 0)
    out.commitTimes = times.stdout
      .split('\n')
      .map((l) => Number(l.trim()) * 1000)
      .filter((t) => Number.isFinite(t) && t > 0)
  const behind = Number(drift.stdout.trim())
  if (drift.code === 0 && Number.isFinite(behind)) out.behindBase = behind
  out.inBase = await headInBase(worktreePath, baseRef)
  out.lastActivityAt = Math.max(
    out.commitTimes[0] ?? 0,
    await newestEdit(worktreePath, changedPaths)
  )
  return out
}

/** The newest modified time among the changed files, epoch ms; 0 when none can be read. */
async function newestEdit(dir: string, paths: string[]): Promise<number> {
  let newest = 0
  for (const rel of paths) {
    const st = await lstat(join(dir, rel)).catch(() => null)
    if (st && st.mtimeMs > newest) newest = st.mtimeMs
  }
  return Math.round(newest)
}

/**
 * Whether the checked-out commit is already in the base branch (or origin's
 * copy of it) without being the same commit: a merged branch, or one whose
 * work landed another way. A branch still sitting on the base commit has
 * nothing of its own yet, so it isn't "in" it.
 */
async function headInBase(dir: string, baseRef: string, head = 'HEAD'): Promise<boolean> {
  const refs = baseRef.includes('/') ? [baseRef] : [baseRef, `origin/${baseRef}`]
  const own = await run('git', ['-C', dir, 'rev-parse', head])
  for (const ref of refs) {
    const tip = await run('git', ['-C', dir, 'rev-parse', '--verify', '--quiet', ref])
    if (tip.code !== 0 || tip.stdout.trim() === own.stdout.trim()) continue
    const anc = await run('git', ['-C', dir, 'merge-base', '--is-ancestor', head, ref])
    if (anc.code === 0) return true
  }
  return false
}

/** Where a branch stands when its worktree folder is gone: read from the project's own repo. */
export async function goneBranchSummary(
  repoPath: string,
  branch: string,
  baseRef: string
): Promise<SessionBranchSummary> {
  const out: SessionBranchSummary = {
    branch,
    hasUpstream: false,
    ahead: 0,
    behind: 0,
    unpushed: null,
    changed: 0,
    forkedAt: null,
    commitTimes: [],
    behindBase: null,
    inBase: false,
    lastActivityAt: 0
  }
  const ref = `refs/heads/${branch}`
  const up = await run('git', ['-C', repoPath, 'rev-parse', '--abbrev-ref', `${branch}@{upstream}`])
  out.hasUpstream = up.code === 0
  const [times, count] = await Promise.all([
    run('git', [
      '-C',
      repoPath,
      'log',
      `--max-count=${COMMIT_TIMES_CAP}`,
      '--format=%ct',
      `${baseRef}..${ref}`
    ]),
    run('git', [
      '-C',
      repoPath,
      'rev-list',
      '--count',
      out.hasUpstream ? `${branch}@{upstream}..${ref}` : `${baseRef}..${ref}`
    ])
  ])
  if (times.code === 0)
    out.commitTimes = times.stdout
      .split('\n')
      .map((l) => Number(l.trim()) * 1000)
      .filter((t) => Number.isFinite(t) && t > 0)
  const n = Number(count.stdout.trim())
  if (count.code === 0 && Number.isFinite(n)) {
    if (out.hasUpstream) out.ahead = n
    else out.unpushed = n
  }
  out.inBase = await headInBase(repoPath, baseRef, ref)
  out.lastActivityAt = out.commitTimes[0] ?? 0
  return out
}

/** What a clean-up would throw away, for the confirm. */
export async function cleanupLosses(
  dir: string | null,
  repoPath: string,
  branch: string,
  baseRef: string
): Promise<{ changed: number; unpushed: number }> {
  const sum = dir
    ? await sessionBranchSummary(dir, baseRef)
    : await goneBranchSummary(repoPath, branch, baseRef)
  return { changed: sum.changed, unpushed: sum.hasUpstream ? sum.ahead : (sum.unpushed ?? 0) }
}
