// A finished cycle in numbers and in words. Pure, so
// scripts/verify-pure-logic.ts can check it.

import { spentText } from './cycleWork'

export interface RecapTicket {
  key: string
  summary: string
  status: string
  statusCategory: string
  assignee: string | null
}

export interface Recap {
  name: string
  /** "14 to 25 December" */
  dates: string
  finished: RecapTicket[]
  carrying: RecapTicket[]
  withSession: number
  /** The middle count of working days from starting a ticket to finishing it; null when Jira's history doesn't say. */
  typicalDays: number | null
  /** Most finished first. */
  people: { name: string | null; count: number }[]
}

export function buildRecap(input: {
  name: string
  startDate?: string
  endDate?: string
  tickets: readonly RecapTicket[]
  hasSession: (key: string) => boolean
  timeToFinish: (key: string) => number | null
}): Recap {
  const finished = input.tickets.filter((t) => t.statusCategory === 'done')
  const counts = new Map<string | null, number>()
  for (const t of finished) counts.set(t.assignee, (counts.get(t.assignee) ?? 0) + 1)
  const times = finished
    .map((t) => input.timeToFinish(t.key))
    .filter((n): n is number => n !== null)
    .sort((a, b) => a - b)
  const mid = Math.floor(times.length / 2)
  return {
    name: input.name,
    dates: cycleDates(input.startDate, input.endDate),
    finished,
    carrying: input.tickets.filter((t) => t.statusCategory !== 'done'),
    withSession: finished.filter((t) => input.hasSession(t.key)).length,
    typicalDays:
      times.length === 0 ? null : times.length % 2 ? times[mid] : (times[mid - 1] + times[mid]) / 2,
    people: [...counts]
      .map(([name, count]) => ({ name, count }))
      .sort(
        (a, b) =>
          b.count - a.count ||
          Number(a.name === null) - Number(b.name === null) ||
          (a.name ?? '').localeCompare(b.name ?? '')
      )
  }
}

/** "14 to 25 December", or "28 November to 11 December". Empty without both dates. */
export function cycleDates(startDate?: string, endDate?: string): string {
  const from = startDate ? new Date(startDate) : null
  const to = endDate ? new Date(endDate) : null
  if (!from || !to || Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) return ''
  const day = (d: Date): string =>
    `${d.getDate()} ${d.toLocaleDateString('en-GB', { month: 'long' })}`
  return from.getMonth() === to.getMonth() && from.getFullYear() === to.getFullYear()
    ? `${from.getDate()} to ${day(to)}`
    : `${day(from)} to ${day(to)}`
}

/** The recap as a Slack message. */
export function recapForSlack(r: Recap): string {
  const total = r.finished.length + r.carrying.length
  const line = (t: RecapTicket): string => `• ${t.key} ${t.summary}`
  return [
    `*${r.name}*: ${r.finished.length} of ${total} finished${r.dates ? `, ${r.dates}` : ''}`,
    ...(r.typicalDays !== null ? [`Typical time to finish: ${spentText(r.typicalDays)}`] : []),
    ...(r.finished.length ? ['', '*Finished*', ...r.finished.map(line)] : []),
    ...(r.carrying.length ? ['', '*Carrying over*', ...r.carrying.map(line)] : [])
  ].join('\n')
}
