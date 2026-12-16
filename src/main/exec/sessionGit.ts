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
    behindBase: null
  }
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
  return out
}
