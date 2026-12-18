// The day as a document: a list of intentions and some notes, one per local
// date. Pure functions only, so scripts/verify-days.ts can check them and the
// renderer can share the status and standup rules.

import type { SessionStatus } from './store/types'
import type { PlanKind } from './engine/planKind'

export interface DayLine {
  id: string
  text: string
  done: boolean
  doneAt?: number
  /** Session record ids. */
  sessionIds: string[]
  ticketKey?: string
  /** A tab group picked by hand: its id, '' for none. Unset follows the linked session or ticket. */
  groupId?: string
  /** What the chief's plan does with the line, when you chose. Unset follows the words. */
  kind?: PlanKind
  createdAt: number
}

/** What happened to one of the chief's cards, kept small: the day's history in the Chief sidebar. */
export interface HandledRecord {
  id: string
  at: number
  action: string
  title: string
  /** The line the row shows, in its final wording. */
  line: string
  /** The session it was about, for opening it. */
  sessionId: string | null
  state: 'sent' | 'skipped' | 'failed'
  /** Run straight away because the user asked for it in chat. */
  asked?: boolean
}

export interface DayDoc {
  /** The chief's handled cards for this day, oldest first. Home never edits it. */
  handled?: HandledRecord[]
  lines: DayLine[]
  notes: string
  /** Wrap-up was saved or skipped for this day. */
  wrapUpDone?: boolean
  /** What you said you want to do tomorrow, kept as written. */
  tomorrow?: string[]
  /** Ids of the previous day's lines already kept or dropped here. */
  carryHandled?: string[]
}

/** The day with one record added or replaced (same id); a null record removes `id`. */
export function withHandled(
  day: DayDoc | undefined,
  id: string,
  rec: HandledRecord | null
): DayDoc {
  const base = day ?? emptyDay()
  const rest = (base.handled ?? []).filter((r) => r.id !== id)
  const handled = rec ? [...rest, rec].sort((a, b) => a.at - b.at) : rest
  return { ...base, handled }
}

export function emptyDay(): DayDoc {
  return { lines: [], notes: '' }
}

const pad = (n: number): string => String(n).padStart(2, '0')

/** A local date as YYYY-MM-DD. */
export function dayKey(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

export function parseDayKey(key: string): Date {
  const [y, m, d] = key.split('-').map(Number)
  return new Date(y, m - 1, d)
}

export function nextDayKey(key: string): string {
  const d = parseDayKey(key)
  d.setDate(d.getDate() + 1)
  return dayKey(d)
}

export function isDayKey(v: unknown): v is string {
  return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)
}

/** Every day is kept: a day is a few lines of text, so nothing is dropped for age. */
export function pruned(days: Record<string, DayDoc>): Record<string, DayDoc> {
  return days
}

/** Dates that have something written on them, oldest first. */
export function writtenDays(days: Record<string, DayDoc>): string[] {
  return Object.keys(days)
    .filter((k) => days[k].lines.some((l) => l.text.trim()) || days[k].notes.trim())
    .sort()
}

/**
 * The next date to show when stepping from `from`: the nearest written day
 * before it (back), or after it up to `today` (forward), where today always
 * counts. Null when there is nowhere to go.
 */
export function stepDay(
  written: string[],
  from: string,
  dir: 'back' | 'forward',
  today: string
): string | null {
  if (dir === 'back') {
    const before = written.filter((k) => k < from)
    return before.length ? before[before.length - 1] : null
  }
  if (from >= today) return null
  const after = written.filter((k) => k > from && k < today)
  return after.length ? after[0] : today
}

/** The most recent day before `date` that has a document, or null. */
export function latestBefore(
  days: Record<string, DayDoc>,
  date: string
): { date: string; day: DayDoc } | null {
  const keys = Object.keys(days)
    .filter((k) => k < date)
    .sort()
  const last = keys[keys.length - 1]
  return last ? { date: last, day: days[last] } : null
}

/** Previous-day lines still open and not yet kept or dropped on `today`. */
export function carryCandidates(previous: DayDoc | null, today: DayDoc): DayLine[] {
  if (!previous) return []
  const handled = new Set(today.carryHandled ?? [])
  return previous.lines.filter((l) => !l.done && l.text.trim() && !handled.has(l.id))
}

/** Keeps carried lines on today's list (links come with them) and marks them handled. */
export function keepCarried(
  today: DayDoc,
  kept: DayLine[],
  dropped: DayLine[],
  now: number
): DayDoc {
  const keptLines: DayLine[] = kept.map((l) => ({
    ...l,
    id: `${l.id}-c${now.toString(36)}`,
    done: false,
    doneAt: undefined,
    createdAt: now
  }))
  return {
    ...today,
    lines: [...keptLines, ...today.lines],
    carryHandled: [
      ...(today.carryHandled ?? []),
      ...kept.map((l) => l.id),
      ...dropped.map((l) => l.id)
    ]
  }
}

/**
 * Saves the wrap-up: the chosen open lines and the typed "tomorrow I want to"
 * lines go onto tomorrow's list, and today's remaining lines count as decided
 * so tomorrow doesn't offer them again.
 */
export function wrapUp(
  today: DayDoc,
  tomorrow: DayDoc,
  carryIds: string[],
  wants: string[],
  now: number
): { today: DayDoc; tomorrow: DayDoc } {
  const carry = today.lines.filter((l) => carryIds.includes(l.id) && !l.done)
  const typed = wants.map((w) => w.trim()).filter(Boolean)
  const carried = keepCarried(tomorrow, carry, [], now)
  const fresh: DayLine[] = typed.map((text, i) => ({
    id: `w${now.toString(36)}${i}`,
    text,
    done: false,
    sessionIds: [],
    createdAt: now
  }))
  const openIds = today.lines.filter((l) => !l.done).map((l) => l.id)
  return {
    today: { ...today, wrapUpDone: true, tomorrow: typed },
    tomorrow: {
      ...carried,
      lines: [...carried.lines, ...fresh],
      carryHandled: Array.from(new Set([...(carried.carryHandled ?? []), ...openIds]))
    }
  }
}

/** The urgency order for a line's dot: asking you, errored, working, ready, done. */
export type LineStatus = 'needs_attention' | 'errored' | 'working' | 'ready' | 'done'
const ORDER: LineStatus[] = ['needs_attention', 'errored', 'working', 'ready', 'done']

function asLineStatus(s: SessionStatus, archived: boolean): LineStatus | null {
  if (archived) return 'done'
  switch (s) {
    case 'needs_attention':
    case 'errored':
    case 'working':
    case 'ready':
    case 'done':
      return s
    case 'idle':
      return 'ready'
    case 'shell':
      return 'working'
    default:
      return null
  }
}

/** The most urgent status among a line's sessions, or null with none to show. */
export function lineStatus(
  sessions: { status: SessionStatus; archived?: boolean }[]
): LineStatus | null {
  let best: LineStatus | null = null
  for (const s of sessions) {
    const mapped = asLineStatus(s.status, Boolean(s.archived))
    if (!mapped) continue
    if (best === null || ORDER.indexOf(mapped) < ORDER.indexOf(best)) best = mapped
  }
  return best
}

const TICKET_KEY = /\b([A-Z][A-Z0-9]+-\d+)\b/

/** The first ticket key in a piece of text, or null. */
export function ticketKeyIn(text: string): string | null {
  return TICKET_KEY.exec(text)?.[1] ?? null
}

/** A line cut to about `max` characters at a word, ticket key kept. */
export function shorten(line: DayLine, max = 60): string {
  let text = line.text.trim().replace(/\s+/g, ' ')
  if (line.ticketKey && !text.includes(line.ticketKey)) text = `${line.ticketKey} ${text}`
  if (text.length <= max) return text
  const cut = text.slice(0, max)
  const space = cut.lastIndexOf(' ')
  return `${(space > max / 2 ? cut.slice(0, space) : cut).replace(/[\s,.;:-]+$/, '')}…`
}

/**
 * The standup: Done, Today and Blocked, each a heading with one bullet per
 * line, written out in full. Done is yesterday's ticks plus today's; Today is
 * what is still open; Blocked is the lines whose sessions are asking or errored.
 */
export function standupText(input: {
  yesterday: DayDoc | null
  today: DayDoc
  blockedLineIds: string[]
  /** Pull request number by ticket key, where known. */
  prNumbers?: Record<string, number>
  /** Pull request number by line id, from the line's sessions. Wins over the ticket key. */
  linePrs?: Record<string, number>
}): string {
  const { yesterday, today, blockedLineIds, prNumbers = {}, linePrs = {} } = input
  const label = (l: DayLine): string => {
    const pr = linePrs[l.id] ?? (l.ticketKey ? prNumbers[l.ticketKey] : undefined)
    return pr ? `${whole(l)} (#${pr})` : whole(l)
  }
  // Never cut short: a standup line that ends in "…" loses what it was about.
  const whole = (l: DayLine): string => shorten(l, Infinity)
  const done = [...(yesterday?.lines ?? []), ...today.lines].filter((l) => l.done).map(label)
  const open = today.lines.filter((l) => !l.done && l.text.trim()).map(whole)
  const blocked = today.lines.filter((l) => blockedLineIds.includes(l.id)).map(whole)
  const section = (title: string, items: string[], empty: string): string =>
    [title, ...(items.length ? items : [empty]).map((i) => `• ${i}`)].join('\n')
  return [
    section('Done', done, 'nothing yet'),
    section('Today', open, 'nothing planned'),
    section('Blocked', blocked, 'nothing')
  ].join('\n')
}

/** "Wrapping up · N of M done" counts. */
export function progress(day: DayDoc): { done: number; total: number } {
  const lines = day.lines.filter((l) => l.text.trim())
  return { done: lines.filter((l) => l.done).length, total: lines.length }
}

/** Whether the wrap-up card shows: enabled, past the time, today only, not yet handled. */
export function wrapUpDue(
  now: Date,
  time: string,
  enabled: boolean,
  day: DayDoc,
  hasLines = day.lines.length > 0
): boolean {
  if (!enabled || day.wrapUpDone || !hasLines) return false
  const [h, m] = time.split(':').map(Number)
  if (Number.isNaN(h) || Number.isNaN(m)) return false
  return now.getHours() * 60 + now.getMinutes() >= h * 60 + m
}
