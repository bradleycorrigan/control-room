// Where each ticket was on each day of a cycle: the Cycle view's bars, and the
// time per step in the ticket panel. Pure, so scripts/verify-pure-logic.ts can
// check it.

import type { StatusMove } from '../../../../main/exec/jiraActivity'
import { statusKind, type StatusKind } from '../backlogStatus'
import { ageSource } from './ticketAge'

const DAY = 86_400_000

/** A stretch of time in one status. `to` is null while the ticket is still in it. */
export interface StatusPeriod {
  status: string
  from: number
  to: number | null
}

export interface TimelineIssue {
  status: string
  statusCategory: string
  created: string
  statusChanged?: string | null
}

/**
 * A ticket's life as stretches of time per status. With no history (`moves`
 * undefined) only the current status is known, from its last change.
 */
export function statusPeriods(
  issue: TimelineIssue,
  moves: readonly StatusMove[] | undefined,
  now: number
): StatusPeriod[] {
  const changed = issue.statusChanged ? Date.parse(issue.statusChanged) : NaN
  if (!moves)
    return Number.isFinite(changed) ? [{ status: issue.status, from: changed, to: null }] : []
  const created = Date.parse(issue.created)
  const out: StatusPeriod[] = []
  let status = moves[0]?.from || issue.status
  let from = Number.isFinite(created) ? created : moves[0] ? Date.parse(moves[0].at) : now
  for (const m of moves) {
    const at = Date.parse(m.at)
    out.push({ status, from, to: at })
    status = m.to
    from = at
  }
  if (status !== issue.status) {
    // It moved after the history was read (just now, usually).
    const at = Number.isFinite(changed) && changed > from ? changed : now
    out.push({ status, from, to: at })
    status = issue.status
    from = at
  }
  out.push({ status, from, to: null })
  return out.filter((p) => p.to === null || p.to > p.from)
}

const midnight = (t: number): number => new Date(t).setHours(0, 0, 0, 0)
const isWeekend = (t: number): boolean => [0, 6].includes(new Date(t).getDay())

/** The cycle's weekdays, as local midnights. A cycle left open past its end runs on to today. */
export function cycleDays(start: number, end: number, now: number): number[] {
  const last = midnight(now > end && now - end < 14 * DAY ? now : end)
  const out: number[] = []
  const d = new Date(midnight(start))
  while (d.getTime() <= last && out.length < 60) {
    if (!isWeekend(d.getTime())) out.push(d.getTime())
    d.setDate(d.getDate() + 1)
  }
  return out
}

/** Where a moment falls across the days, 0 to 1. A weekend counts as the Monday after it. */
export function dayPosition(t: number, days: readonly number[]): number {
  if (days.length === 0) return 0
  const day = midnight(t)
  const i = days.findIndex((d) => d >= day)
  if (i < 0) return 1
  if (days[i] > day) return i / days.length
  return (i + Math.min(1, (t - day) / DAY)) / days.length
}

export interface TimelineBar {
  kind: StatusKind
  status: string
  /** 0 to 1 across the cycle's days. */
  left: number
  width: number
  from: number
  to: number | null
}

/** A ticket's bars: one per stretch of work, and a short one for the day it was done. */
export function timelineBars(
  periods: readonly StatusPeriod[],
  days: readonly number[],
  now: number,
  categoryOf: (status: string) => string
): TimelineBar[] {
  if (days.length === 0) return []
  const out: TimelineBar[] = []
  for (const p of periods) {
    const kind = statusKind(p.status, categoryOf(p.status))
    if (kind === 'backlog' || kind === 'todo') continue
    const finished = kind === 'done' || kind === 'cancelled'
    if ((p.to ?? now) < days[0]) continue
    if (finished && p.to !== null) continue
    // The mark for "done" never reaches past now.
    const until = dayPosition(Math.min(p.to ?? now, now), days)
    const mark = 0.35 / days.length
    const from = dayPosition(p.from, days)
    const left = finished ? Math.max(0, Math.min(from, until - mark)) : from
    const right = finished ? left + mark : until
    // A stretch too short to see (or all on a weekend) still gets a sliver.
    const width = Math.max(right - left, 0.12 / days.length)
    out.push({
      kind,
      status: p.status,
      left: Math.min(left, 1 - width),
      width,
      from: p.from,
      to: p.to
    })
  }
  return out
}

/** Time spent in any of these statuses, or null when the ticket was never in them. */
export function timeIn(
  periods: readonly StatusPeriod[],
  statuses: readonly string[],
  now: number
): number | null {
  const mine = periods.filter((p) => statuses.includes(p.status))
  if (mine.length === 0) return null
  return mine.reduce((sum, p) => sum + Math.max(0, (p.to ?? now) - p.from), 0)
}

/** From the first time work started to when it was done; null when either is unknown. */
export function timeToFinish(
  periods: readonly StatusPeriod[],
  categoryOf: (status: string) => string
): number | null {
  const start = periods.find((p) => categoryOf(p.status) === 'indeterminate')
  const last = periods[periods.length - 1]
  if (!start || !last || categoryOf(last.status) !== 'done') return null
  return last.from - start.from
}

/** "3 days", "1 day", "5h", "under 1h". */
export function spanText(ms: number): string {
  const hours = ms / 3_600_000
  if (hours < 1) return 'under 1h'
  if (hours < 24) return `${Math.floor(hours)}h`
  const days = Math.floor(hours / 24)
  return `${days} day${days === 1 ? '' : 's'}`
}

const ORDER: StatusKind[] = [
  'done',
  'cancelled',
  'review',
  'progress',
  'blocked',
  'todo',
  'backlog'
]

/** The order the Cycle view's lanes sit in: finished first, not started last, oldest first in each. */
export function cycleOrder<
  T extends {
    key: string
    status: string
    statusCategory: string
    statusChanged?: string | null
    updated: string
  }
>(issues: readonly T[]): T[] {
  const rank = (i: T): number => ORDER.indexOf(statusKind(i.status, i.statusCategory))
  return [...issues].sort(
    (a, b) =>
      rank(a) - rank(b) ||
      ageSource(a).since.localeCompare(ageSource(b).since) ||
      a.key.localeCompare(b.key, undefined, { numeric: true })
  )
}
