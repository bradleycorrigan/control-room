// Sorting a project's session branches by what they need from you, and
// placing them on the graph view's timeline. Pure, so the verify script can
// run it under node.

import type { SessionBranch, WorktreePullRequest } from '../api'

export type BranchGroup = 'changed' | 'push' | 'review' | 'quiet' | 'gone'

export const BRANCH_GROUPS: Array<{ id: BranchGroup; label: string }> = [
  { id: 'changed', label: 'Changed' },
  { id: 'push', label: 'To push' },
  { id: 'review', label: 'In review' },
  { id: 'quiet', label: 'Quiet' },
  { id: 'gone', label: 'Folder removed' }
]

/** Commits on the branch that GitHub doesn't have yet. */
export function toPush(b: SessionBranch): number {
  return b.hasUpstream ? b.ahead : (b.unpushed ?? 0)
}

/** The pull request merged, or its commits are all in the main branch already. */
export function isMerged(b: SessionBranch, pr: WorktreePullRequest | undefined): boolean {
  return pr?.state === 'MERGED' || b.inBase
}

/** "Merged in #519" when a merged pull request is known, else "Already in main". */
export function mergedWords(pr: WorktreePullRequest | undefined): string {
  return pr?.state === 'MERGED' ? `Merged in #${pr.number}` : 'Already in main'
}

/**
 * The first thing a branch needs, in this order: committing, pushing, a
 * review. Anything else (merged, or nothing new yet) is quiet. A session whose
 * folder is gone has nothing to commit or push from here, so it sits apart.
 */
export function branchGroup(b: SessionBranch, pr: WorktreePullRequest | undefined): BranchGroup {
  if (b.worktreeGone) return 'gone'
  if (b.changed > 0) return 'changed'
  // Commits of a merged branch are on GitHub already, whatever the upstream says.
  if (isMerged(b, pr)) return 'quiet'
  if (toPush(b) > 0) return 'push'
  if (pr?.state === 'OPEN') return 'review'
  return 'quiet'
}

/** A few words on where the branch stands, for its row. */
export function branchStateWords(b: SessionBranch, pr: WorktreePullRequest | undefined): string {
  const g = branchGroup(b, pr)
  if (g === 'gone') return 'folder removed'
  if (g === 'changed')
    return isMerged(b, pr) ? `${b.changed} changed · merged` : `${b.changed} changed`
  if (g === 'push') return `${toPush(b)} to push`
  if (g === 'review') return `#${pr!.number} open`
  if (isMerged(b, pr)) return pr?.state === 'MERGED' ? 'merged' : 'in main'
  return 'nothing new'
}

/** Branches by group, each group with the most recently active first. */
export function groupBranches(
  branches: SessionBranch[],
  prs: Record<string, WorktreePullRequest>
): Record<BranchGroup, SessionBranch[]> {
  const out: Record<BranchGroup, SessionBranch[]> = {
    changed: [],
    push: [],
    review: [],
    quiet: [],
    gone: []
  }
  for (const b of branches) out[branchGroup(b, prs[b.branch])].push(b)
  for (const list of Object.values(out))
    list.sort((a, b) => (b.lastActivityAt || b.createdAt) - (a.lastActivityAt || a.createdAt))
  return out
}

/** Matches a filter against the session's title or its branch name. */
export function matchesFilter(b: SessionBranch, filter: string): boolean {
  const q = filter.trim().toLowerCase()
  return !q || b.title.toLowerCase().includes(q) || b.branch.toLowerCase().includes(q)
}

const DAY = 86_400_000
/** The graph always shows at least this much history, so a fresh branch isn't a dot at the edge. */
const MIN_SPAN = 21 * DAY

export interface Timeline {
  start: number
  end: number
  /** Where a time sits across the track, 0 at the left to 1 at the right. */
  at: (t: number) => number
  /** Dates to label along the top: a Monday each week, at most six. */
  ticks: Array<{ t: number; label: string }>
}

/** A timeline from the oldest branch's fork point to now. */
export function timeline(branches: SessionBranch[], now: number): Timeline {
  const starts = branches.map((b) => b.forkedAt ?? b.createdAt).filter((t) => t > 0)
  const start = Math.min(now - MIN_SPAN, ...starts)
  const span = Math.max(1, now - start)
  const at = (t: number): number => Math.min(1, Math.max(0, (t - start) / span))
  const weeks = Math.ceil(span / (7 * DAY))
  const step = Math.max(1, Math.ceil(weeks / 6)) * 7 * DAY
  const first = new Date(start)
  // The Monday on or after the start.
  first.setHours(0, 0, 0, 0)
  first.setDate(first.getDate() + ((8 - first.getDay()) % 7))
  const ticks: Array<{ t: number; label: string }> = []
  for (let t = first.getTime(); t < now - 2 * DAY; t += step)
    ticks.push({
      t,
      label: new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
    })
  return { start, end: now, at, ticks }
}
