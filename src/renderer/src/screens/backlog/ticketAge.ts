/**
 * How long a ticket has sat in its status, for the age ring on a Tickets row
 * and the "Stuck longest" order. Pure: the caller passes the clock.
 */

/** The ring is full after this many days. */
export const AGE_FULL_DAYS = 7
/** Under this many days the ring is muted. */
export const AGE_QUIET_DAYS = 3

const DAY_MS = 86_400_000

export type AgeTone = 'quiet' | 'normal' | 'attention'

export interface TicketAge {
  /** Whole days, for the label ("6d"). */
  days: number
  /** 0 to 1, how much of the ring is filled. */
  fill: number
  /** Muted under 3 days, attention from 7. */
  tone: AgeTone
}

/** The time a ticket entered its status. Jira's status-category change date when it sent one, else the last update. */
export function ageSource(issue: { statusChanged?: string | null; updated: string }): {
  since: string
  exact: boolean
} {
  return issue.statusChanged
    ? { since: issue.statusChanged, exact: true }
    : { since: issue.updated, exact: false }
}

/** Null when there is no usable date. */
export function ticketAge(since: string | null | undefined, now: number): TicketAge | null {
  const t = since ? Date.parse(since) : NaN
  if (Number.isNaN(t)) return null
  const elapsed = Math.max(0, (now - t) / DAY_MS)
  const days = Math.floor(elapsed)
  return {
    days,
    fill: Math.min(1, elapsed / AGE_FULL_DAYS),
    tone: elapsed >= AGE_FULL_DAYS ? 'attention' : elapsed < AGE_QUIET_DAYS ? 'quiet' : 'normal'
  }
}

/** Longest in its status first; tickets with no date last. */
export function byStuckLongest(
  a: { statusChanged?: string | null; updated: string },
  b: { statusChanged?: string | null; updated: string }
): number {
  const at = Date.parse(ageSource(a).since)
  const bt = Date.parse(ageSource(b).since)
  const aOk = !Number.isNaN(at)
  const bOk = !Number.isNaN(bt)
  if (aOk && bOk) return at - bt
  return Number(bOk) - Number(aOk)
}
