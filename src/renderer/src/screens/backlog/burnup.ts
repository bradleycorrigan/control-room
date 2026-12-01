// The cycle card's burn-up line: tickets done, day by day, against the
// cycle's total. Pure, so scripts/verify-pure-logic.ts can check it.

const DAY = 86_400_000

export interface BurnupInput {
  startMs: number
  endMs: number
  nowMs: number
  /** The cycle's tickets. */
  issues: { statusCategory: string; statusChanged?: string | null }[]
}

export interface Burnup {
  /** Whole days in the cycle. */
  days: number
  /** Days since the start, capped at `days`. */
  today: number
  /** Every ticket in the cycle. */
  total: number
  /** Tickets done by the end of each day, day 0 to `today`. */
  done: number[]
  /** False when a done ticket had no date, so it counts from today. */
  exact: boolean
}

export function burnup({ startMs, endMs, nowMs, issues }: BurnupInput): Burnup {
  const days = Math.max(1, Math.round((endMs - startMs) / DAY))
  const today = Math.min(days, Math.max(0, Math.floor((nowMs - startMs) / DAY)))
  const doneIssues = issues.filter((i) => i.statusCategory === 'done')
  let exact = true
  const doneDays = doneIssues.map((i) => {
    const t = i.statusChanged ? Date.parse(i.statusChanged) : NaN
    if (!Number.isFinite(t)) {
      exact = false
      return today
    }
    return Math.min(today, Math.max(0, Math.floor((t - startMs) / DAY)))
  })
  const done = Array.from({ length: today + 1 }, (_, d) => doneDays.filter((x) => x <= d).length)
  return { days, today, total: issues.length, done, exact }
}

/** The done line as points in a width x height box; y grows downward. */
export function burnupPoints(b: Burnup, width: number, height: number): string {
  const top = Math.max(1, b.total)
  return b.done
    .map(
      (n, d) => `${((d / b.days) * width).toFixed(1)},${(height - (n / top) * height).toFixed(1)}`
    )
    .join(' ')
}
