// The rule behind "Remove merged worktrees after 7 days". Pure on purpose:
// scripts/verify-pure-logic.ts checks it without an app, and the poller's
// tidy pass (engine/tidy.ts) calls the same function.

export const TIDY_AFTER_DAYS = 7
const DAY_MS = 24 * 60 * 60 * 1000

export interface TidyFacts {
  /** The branch's latest pull request state, or null when there is none or gh could not say. */
  prState: 'OPEN' | 'MERGED' | 'CLOSED' | null
  /** Anything uncommitted in the worktree. */
  dirty: boolean
  /** Claude is working or waiting on you in it. */
  busy: boolean
  /** A session in it that you have not marked done. */
  openSession: boolean
  /** Latest commit time (epoch ms), or null when git cannot say. */
  lastCommitAt: number | null
  /** Its HEAD is the commit the merged PR ended on. null when either side is unknown. */
  headMatchesPr: boolean | null
  /** The main checkout. Never tidied. */
  isMain: boolean
  /** The folder is already gone: nothing to remove. */
  missing: boolean
  now: number
}

/** True when the worktree is safe to remove without asking. Every test is one that must hold. */
export function shouldTidy(f: TidyFacts, days = TIDY_AFTER_DAYS): boolean {
  if (f.isMain || f.missing) return false
  if (f.prState !== 'MERGED') return false
  if (f.dirty || f.busy || f.openSession) return false
  // Commits made after the merge are work the PR never carried.
  if (f.headMatchesPr === false) return false
  // No commit time means no proof it has sat for a week.
  if (f.lastCommitAt === null) return false
  return f.now - f.lastCommitAt >= days * DAY_MS
}
