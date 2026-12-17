// The record of what happened: one JSON line per event, one file per local day
// (<dataDir>/events/YYYY-MM-DD.jsonl), only ever appended to. Other views of
// "what happened" (Done today, the morning brief) are read from it.
//
// No Electron import, so scripts/verify-event-log.ts can run it as it is: the
// app points it at its data folder with configureEventLog().

import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { dayKey, isDayKey, nextDayKey, type HandledRecord } from '../days'
import type { InboxItem, InboxKind, PrReview } from './inboxEvents'

export type EventType =
  | 'session.asked'
  | 'session.finished'
  | 'session.failed'
  | 'session.started'
  | 'session.closed'
  | 'pr.changed'
  | 'proposal.made'
  | 'proposal.claimed'
  | 'proposal.ran'
  | 'proposal.failed'
  | 'proposal.skipped'
  | 'proposal.undone'
  | 'proposal.reopened'
  | 'chief.note'
  | 'you.asked_chief'
  | 'you.snoozed'
  | 'you.unsnoozed'

export type EventActor = 'you' | 'chief' | 'app' | 'session'

export interface LogEvent {
  id: string
  at: number
  type: EventType
  actor: EventActor
  sessionId?: string
  proposalId?: string
  title?: string
  detail?: string
  data?: Record<string, unknown>
}

/** What a caller gives: id and time are filled in unless it has them (a replay, a check). */
export type NewEvent = Omit<LogEvent, 'id' | 'at'> & { id?: string; at?: number }

/** A line stays under this many bytes. */
export const MAX_LINE_BYTES = 4096
const DETAIL_MAX = 300
const TITLE_MAX = 160

let dirFn: (() => string) | null = null
const listeners = new Set<(e: LogEvent) => void>()
/** The parsed events of days already read, by date. Only the newest day matters in practice. */
const cache = new Map<string, LogEvent[]>()

/** Where the app keeps its data. Events go in an `events` folder inside it. */
export function configureEventLog(dataDir: () => string): void {
  dirFn = dataDir
  cache.clear()
}

export function onEvent(listener: (e: LogEvent) => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

const clip = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1)}…` : s)

function eventsDir(): string | null {
  return dirFn ? join(dirFn(), 'events') : null
}

const fileFor = (date: string): string | null => {
  const dir = eventsDir()
  return dir ? join(dir, `${date}.jsonl`) : null
}

/** One line, clipped to fit: text clipped, then `data` dropped if it is still too big. Pure. */
export function lineOf(e: LogEvent): string {
  const small: LogEvent = {
    ...e,
    ...(e.title !== undefined ? { title: clip(e.title, TITLE_MAX) } : {}),
    ...(e.detail !== undefined ? { detail: clip(e.detail, DETAIL_MAX) } : {})
  }
  let line = JSON.stringify(small)
  if (Buffer.byteLength(line) > MAX_LINE_BYTES && small.data) {
    delete small.data
    line = JSON.stringify(small)
  }
  if (Buffer.byteLength(line) > MAX_LINE_BYTES) {
    delete small.detail
    delete small.title
    line = JSON.stringify(small)
  }
  return line
}

/** Writes one event to the day it happened on. Never throws: a log that cannot write must not break the app. */
export function appendEvent(e: NewEvent): LogEvent | null {
  const full: LogEvent = { ...e, id: e.id ?? randomUUID(), at: e.at ?? Date.now() }
  const date = dayKey(new Date(full.at))
  const path = fileFor(date)
  if (!path) return null
  try {
    mkdirSync(eventsDir() as string, { recursive: true })
    const line = lineOf(full)
    appendFileSync(path, line + '\n')
    const cached = cache.get(date)
    if (cached) cached.push(JSON.parse(line) as LogEvent)
  } catch {
    return null
  }
  for (const l of listeners) {
    try {
      l(full)
    } catch {
      // A listener's trouble is its own.
    }
  }
  return full
}

/** For checks: puts events (with their own ids and times) in a day's file, as the log would have. */
export function writeDayForCheck(date: string, events: LogEvent[]): boolean {
  const path = isDayKey(date) ? fileFor(date) : null
  if (!path) return false
  try {
    mkdirSync(eventsDir() as string, { recursive: true })
    appendFileSync(path, events.map((e) => lineOf(e)).join('\n') + '\n')
    cache.delete(date)
    return true
  } catch {
    return false
  }
}

function parse(text: string): LogEvent[] {
  const out: LogEvent[] = []
  for (const line of text.split('\n')) {
    if (!line.trim()) continue
    try {
      const v = JSON.parse(line) as Partial<LogEvent> | null
      if (v && typeof v.id === 'string' && typeof v.at === 'number' && typeof v.type === 'string')
        out.push(v as LogEvent)
    } catch {
      // A torn or corrupt line is skipped; the rest of the day still reads.
    }
  }
  return out
}

/** Does this day have a file? A day before the log existed has none. */
export function hasDay(date: string): boolean {
  const path = isDayKey(date) ? fileFor(date) : null
  return Boolean(path && existsSync(path))
}

/** A day's events, oldest first. Today's are kept in memory and updated on append. */
export function readDay(date: string): LogEvent[] {
  if (!isDayKey(date)) return []
  const cached = cache.get(date)
  if (cached) return cached
  const path = fileFor(date)
  if (!path || !existsSync(path)) return []
  let events: LogEvent[] = []
  try {
    events = parse(readFileSync(path, 'utf8'))
  } catch {
    return []
  }
  // Only today stays cached: older days are read rarely and never change.
  if (date === dayKey(new Date())) cache.set(date, events)
  return events
}

// ---- views built from the log ---------------------------------------------

const HANDLED_TYPES = new Set<EventType>([
  'proposal.ran',
  'proposal.failed',
  'proposal.skipped',
  'proposal.undone',
  'proposal.reopened'
])

/**
 * The Done today rows: each proposal's newest ran / failed / skipped / undone
 * event becomes one row; a proposal reopened since leaves none. Oldest first,
 * the order days[date].handled keeps. Pure.
 */
export function handledFromEvents(events: LogEvent[]): HandledRecord[] {
  const latest = new Map<string, LogEvent>()
  for (const e of events) {
    if (!e.proposalId || !HANDLED_TYPES.has(e.type)) continue
    latest.set(e.proposalId, e)
  }
  const rows: HandledRecord[] = []
  for (const [id, e] of latest) {
    if (e.type === 'proposal.reopened') continue
    const d = e.data ?? {}
    rows.push({
      id,
      at: e.at,
      action: typeof d.action === 'string' ? d.action : '',
      title: e.title ?? '',
      line: typeof d.line === 'string' ? d.line : (e.detail ?? ''),
      sessionId: e.sessionId ?? null,
      state:
        e.type === 'proposal.failed'
          ? 'failed'
          : e.type === 'proposal.skipped'
            ? 'skipped'
            : 'sent',
      ...(d.asked === true ? { asked: true } : {})
    })
  }
  return rows.sort((a, b) => a.at - b.at)
}

/**
 * Done today for a day: the log's rows, plus the older record's rows for
 * proposals the log never heard about (handled before the log existed).
 */
export function handledForDay(events: LogEvent[], legacy: HandledRecord[]): HandledRecord[] {
  const fromLog = handledFromEvents(events)
  const heard = new Set(
    events
      .filter((e) => e.proposalId && HANDLED_TYPES.has(e.type))
      .map((e) => e.proposalId as string)
  )
  const extra = legacy.filter((r) => !heard.has(r.id))
  return [...extra, ...fromLog].sort((a, b) => a.at - b.at)
}

/** How many day files Done today reads: the day itself and up to 13 after it. */
export const HANDLED_WINDOW_DAYS = 14

/** The days from `date` on, oldest first, up to the window and no later than `now`. Pure. */
export function windowDays(date: string, now: number = Date.now()): string[] {
  const last = dayKey(new Date(now))
  const out: string[] = []
  let key = date
  for (let n = 0; n < HANDLED_WINDOW_DAYS; n++) {
    out.push(key)
    if (key >= last) break
    key = nextDayKey(key)
  }
  return out
}

/**
 * The Done today rows for `date`, read across the day files from `date` on.
 * A card belongs to the day it last ran, failed or was skipped; what shows is
 * its latest state, wherever that fell. So a card run yesterday and undone
 * today reads "Undone" on yesterday's list, and today lists nothing for it.
 * A card put back to open leaves no row; one run again moves to the new day.
 * Pure: `events` runs from `date` forward, oldest first.
 */
export function handledOnDay(events: LogEvent[], date: string): HandledRecord[] {
  const byCard = new Map<string, { anchor: LogEvent | null; latest: LogEvent | null }>()
  for (const e of events) {
    if (!e.proposalId || !HANDLED_TYPES.has(e.type)) continue
    const c = byCard.get(e.proposalId) ?? { anchor: null, latest: null }
    byCard.set(e.proposalId, c)
    if (e.type === 'proposal.reopened') {
      c.anchor = null
      c.latest = null
    } else if (e.type === 'proposal.undone') {
      c.latest = e
    } else {
      c.anchor = e
      c.latest = e
    }
  }
  const rows: HandledRecord[] = []
  for (const [id, c] of byCard) {
    if (!c.anchor || !c.latest || dayKey(new Date(c.anchor.at)) !== date) continue
    const row = handledFromEvents([c.latest]).find((r) => r.id === id)
    if (row) rows.push({ ...row, at: c.anchor.at })
  }
  return rows.sort((a, b) => a.at - b.at)
}

/**
 * Done today for a day, from the day files from it onward (at most 14), plus
 * the older record's rows for cards the log never heard of (handled before the
 * log existed). `read` is readDay, passed in so a check can use its own.
 */
export function handledAcrossDays(
  date: string,
  read: (day: string) => LogEvent[],
  legacy: HandledRecord[],
  now: number = Date.now()
): HandledRecord[] {
  const events = windowDays(date, now).flatMap((d) => read(d))
  const heard = new Set(
    events
      .filter((e) => e.proposalId && HANDLED_TYPES.has(e.type))
      .map((e) => e.proposalId as string)
  )
  const extra = legacy.filter((r) => !heard.has(r.id))
  return [...extra, ...handledOnDay(events, date)].sort((a, b) => a.at - b.at)
}

// ---- the morning brief ------------------------------------------------------

const KIND_OF_TYPE: Partial<Record<EventType, InboxKind>> = {
  'session.asked': 'question',
  'session.finished': 'finished',
  'session.failed': 'failed',
  'pr.changed': 'pr'
}

/** Events from `since` to now, across day files, oldest first. */
export function eventsSince(since: number, now: number = Date.now()): LogEvent[] {
  const out: LogEvent[] = []
  const last = dayKey(new Date(now))
  let key = dayKey(new Date(since))
  for (let n = 0; n < 40; n++) {
    out.push(...readDay(key).filter((e) => e.at >= since))
    if (key >= last) break
    key = nextDayKey(key)
  }
  return out
}

/** Session and pull request events as Inbox rows, so the feed rules that read rows apply unchanged. Pure. */
export function inboxItemsFromEvents(events: LogEvent[]): InboxItem[] {
  const items: InboxItem[] = []
  for (const e of events) {
    const kind = KIND_OF_TYPE[e.type]
    if (!kind) continue
    const d = e.data ?? {}
    items.push({
      id: e.id,
      kind,
      at: e.at,
      title: e.title ?? '',
      detail: e.detail ?? '',
      sessionKey: null,
      sessionId: e.sessionId ?? null,
      url: typeof d.url === 'string' ? d.url : null,
      ticketKey: null,
      prNumber: typeof d.prNumber === 'number' ? d.prNumber : null,
      read: false,
      cleared: false,
      ...(typeof d.review === 'string' ? { prReview: d.review as PrReview } : {}),
      ...(typeof d.checks === 'string'
        ? { prChecks: d.checks as 'passing' | 'running' | 'failing' }
        : {})
    })
  }
  return items
}
