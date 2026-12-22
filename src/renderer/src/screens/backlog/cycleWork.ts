// What the Cycle view says about each ticket: the working days spent on it, how
// long one usually takes, and whose move it is. Pure, so
// scripts/verify-pure-logic.ts can check it.

import { statusKind, type StatusKind } from '../backlogStatus'
import type { StatusPeriod } from './cycleTimeline'

const DAY = 86_400_000

/** Finished tickets needed before "usually" means anything. */
export const ENOUGH_FINISHED = 10

/** Time between two moments in days, weekends left out. */
export function weekdaysBetween(from: number, to: number): number {
  let sum = 0
  const d = new Date(from)
  d.setHours(0, 0, 0, 0)
  while (d.getTime() < to) {
    const start = d.getTime()
    const weekend = d.getDay() === 0 || d.getDay() === 6
    d.setDate(d.getDate() + 1)
    if (!weekend) sum += Math.max(0, Math.min(to, d.getTime()) - Math.max(from, start))
  }
  return sum / DAY
}

export interface WorkStretch {
  kind: StatusKind
  status: string
  days: number
}

/** The stretches a ticket spent in progress, in review or blocked. */
export function workStretches(
  periods: readonly StatusPeriod[],
  categoryOf: (status: string) => string,
  now: number
): WorkStretch[] {
  const out: WorkStretch[] = []
  for (const p of periods) {
    const kind = statusKind(p.status, categoryOf(p.status))
    if (kind !== 'progress' && kind !== 'review' && kind !== 'blocked') continue
    const days = weekdaysBetween(p.from, p.to ?? now)
    const last = out[out.length - 1]
    if (last?.kind === kind) last.days += days
    else out.push({ kind, status: p.status, days })
  }
  return out
}

export const daysWorked = (stretches: readonly WorkStretch[]): number =>
  stretches.reduce((sum, s) => sum + s.days, 0)

/** The middle of what finished tickets took, or null while there are too few to say. */
export function usualDays(finished: readonly number[]): number | null {
  const sorted = finished.filter((n) => n > 0).sort((a, b) => a - b)
  if (sorted.length < ENOUGH_FINISHED) return null
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

/** Whole days, as they are said out loud: at least 1. */
export const wholeDays = (days: number): number => Math.max(1, Math.round(days))

/** "4 days", or "under a day". */
export const daysText = (days: number): string =>
  days < 0.5 ? 'under a day' : `${wholeDays(days)} day${wholeDays(days) === 1 ? '' : 's'}`

/** The same for shorter times too: "5h", "under 1h". */
export function spentText(days: number): string {
  const hours = Math.floor(days * 24)
  return hours < 1 ? 'under 1h' : hours < 24 ? `${hours}h` : daysText(days)
}

/** How many days a full-width bar stands for: the longest, within reason. */
export function barScale(totals: readonly number[], usual: number | null): number {
  const longest = Math.max(0, ...totals)
  return Math.min(Math.max(longest, 5, (usual ?? 0) * 1.5), Math.max(15, (usual ?? 0) * 4))
}

export type CycleGroupId = 'you' | 'others' | 'moving' | 'todo' | 'done'

export const CYCLE_GROUPS: [CycleGroupId, string][] = [
  ['you', 'Needs you'],
  ['others', 'Waiting on others'],
  ['moving', 'Moving'],
  ['todo', 'Not started'],
  ['done', 'Done']
]

/** Whose move a ticket is. */
export function cycleGroupOf(t: {
  kind: StatusKind
  /** Its session's status, when it has one. */
  session: string | null
  /** Its pull request has a failed check, or changes were asked for. */
  prNeedsYou: boolean
}): CycleGroupId {
  if (t.kind === 'done' || t.kind === 'cancelled') return 'done'
  if (t.session === 'needs_attention' || t.session === 'errored' || t.prNeedsYou) return 'you'
  if (t.kind === 'review' || t.kind === 'blocked') return 'others'
  if (t.session === 'ready' || t.session === 'idle') return 'you'
  if (t.kind === 'todo' || t.kind === 'backlog') return t.session ? 'moving' : 'todo'
  return 'moving'
}

export interface CyclePlace {
  id: CycleGroupId
  keys: string[]
}

/** The places as they were, minus tickets that left, plus new ones at the end of their group. */
export function heldPlaces(held: readonly CyclePlace[], live: readonly CyclePlace[]): CyclePlace[] {
  const now = new Set(live.flatMap((g) => g.keys))
  const kept = new Set(held.flatMap((g) => g.keys))
  return live.map((g) => ({
    id: g.id,
    keys: [
      ...(held.find((h) => h.id === g.id)?.keys ?? []).filter((k) => now.has(k)),
      ...g.keys.filter((k) => !kept.has(k))
    ]
  }))
}
