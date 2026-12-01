/**
 * What `gh pr view --json statusCheckRollup,reviewDecision,mergeable,mergeStateStatus`
 * says about a pull request, as the few small chips the PR panel shows. Pure:
 * no spawning here, so scripts/verify-pure-logic.ts can check every case.
 */

export type ChipTone = 'ok' | 'pending' | 'bad' | 'neutral'

export interface StatusChip {
  /** The word or words shown. A dot's colour always comes with them. */
  label: string
  tone: ChipTone
}

export interface PrStatusChips {
  /** "3 passed", "1 running", "1 failed": one chip per kind that has any. */
  checks: StatusChip[]
  /** Null when no review is asked for or given. */
  review: StatusChip | null
  /** Null while GitHub is still working it out, or when a draft or review is the blocker. */
  merge: StatusChip | null
  /** The worst check state: for the small dot on a PR chip. */
  checkState: 'none' | 'passing' | 'running' | 'failing'
  failed: number
}

export interface PrStatusJson {
  statusCheckRollup?: unknown
  reviewDecision?: string | null
  mergeable?: string | null
  mergeStateStatus?: string | null
}

type CheckKind = 'passed' | 'running' | 'failed'

/** One entry of the rollup: a check run (status + conclusion) or a commit status (state). */
function kindOf(entry: unknown): CheckKind | null {
  if (!entry || typeof entry !== 'object') return null
  const e = entry as { status?: string; conclusion?: string; state?: string }
  const outcome = (e.conclusion || e.state || '').toUpperCase()
  const status = (e.status || '').toUpperCase()
  // A check run that hasn't completed is running, whatever its conclusion field holds.
  if (status && status !== 'COMPLETED') return 'running'
  switch (outcome) {
    case 'SUCCESS':
    case 'NEUTRAL':
    case 'SKIPPED':
      return 'passed'
    case 'FAILURE':
    case 'ERROR':
    case 'TIMED_OUT':
    case 'CANCELLED':
    case 'ACTION_REQUIRED':
    case 'STARTUP_FAILURE':
      return 'failed'
    default:
      // PENDING, EXPECTED, STALE, or nothing yet.
      return 'running'
  }
}

export function prStatusChips(pv: PrStatusJson): PrStatusChips {
  const rollup = Array.isArray(pv.statusCheckRollup) ? pv.statusCheckRollup : []
  const count: Record<CheckKind, number> = { passed: 0, running: 0, failed: 0 }
  for (const entry of rollup) {
    const k = kindOf(entry)
    if (k) count[k]++
  }
  const checks: StatusChip[] = []
  // Worst first, so a failure is the first thing read.
  if (count.failed) checks.push({ label: `${count.failed} failed`, tone: 'bad' })
  if (count.running) checks.push({ label: `${count.running} running`, tone: 'pending' })
  if (count.passed) checks.push({ label: `${count.passed} passed`, tone: 'ok' })

  let review: StatusChip | null = null
  if (pv.reviewDecision === 'APPROVED') review = { label: 'Approved', tone: 'ok' }
  else if (pv.reviewDecision === 'CHANGES_REQUESTED')
    review = { label: 'Changes requested', tone: 'bad' }
  else if (pv.reviewDecision === 'REVIEW_REQUIRED')
    review = { label: 'Review requested', tone: 'pending' }

  let merge: StatusChip | null = null
  if (pv.mergeable === 'CONFLICTING' || pv.mergeStateStatus === 'DIRTY')
    merge = { label: 'Conflicts', tone: 'bad' }
  else if (pv.mergeStateStatus === 'BEHIND') merge = { label: 'Behind base', tone: 'pending' }
  else if (
    pv.mergeStateStatus === 'CLEAN' ||
    pv.mergeStateStatus === 'UNSTABLE' ||
    pv.mergeStateStatus === 'HAS_HOOKS'
  )
    merge = { label: 'Ready to merge', tone: 'ok' }

  return {
    checks,
    review,
    merge,
    checkState: count.failed
      ? 'failing'
      : count.running
        ? 'running'
        : count.passed
          ? 'passing'
          : 'none',
    failed: count.failed
  }
}

/**
 * GitHub's mergeStateStatus, in words. Only CLEAN, UNSTABLE (a check that
 * isn't required failed) and HAS_HOOKS can be merged without an override.
 */
export function blockedReason(
  mergeable: string | undefined,
  mergeStateStatus: string | undefined,
  reviewDecision: string | undefined,
  failedChecks = 0
): string | null {
  if (mergeable === 'CONFLICTING' || mergeStateStatus === 'DIRTY') return 'Has merge conflicts.'
  switch (mergeStateStatus) {
    case 'CLEAN':
    case 'UNSTABLE':
    case 'HAS_HOOKS':
      return null
    case 'BEHIND':
      return 'Behind its base branch: update it on GitHub first.'
    case 'DRAFT':
      return 'Still a draft.'
    case 'BLOCKED':
      return reviewDecision === 'REVIEW_REQUIRED' || reviewDecision === 'CHANGES_REQUESTED'
        ? reviewDecision === 'CHANGES_REQUESTED'
          ? 'Changes requested.'
          : 'Waiting on a review.'
        : failedChecks > 0
          ? 'Required checks are failing.'
          : 'Waiting on required checks.'
    default:
      // UNKNOWN: GitHub is still working it out.
      return 'GitHub is still checking whether it can merge.'
  }
}
