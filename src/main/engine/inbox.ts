import { app, BrowserWindow, powerMonitor } from 'electron'
import { basename } from 'node:path'
import { readInboxFile, writeInboxFile } from '../store/store'
import { log } from '../log'
import { appendEvent, type EventType } from './eventLog'
import { linkedPullRequests, pullRequestFor } from '../exec/pullRequests'
import { listTranscriptPrLinks } from '../exec/transcripts'
import { loadBoard, sessionTicketLinks } from '../exec/jira'
import {
  prEvents,
  prune,
  sessionEvents,
  ticketEvents,
  mergeRows,
  readRowsOfSession,
  unreadCount,
  type InboxItem,
  type PrMemory,
  type PrSnapshot,
  type SessionSnapshot,
  type TicketSnapshot
} from './inboxEvents'
import type { LiveSession, SessionRecord } from '../store/types'

/**
 * The Inbox: one row for every finished turn, question, failure, pull request
 * change and ticket move, cleared with E.
 *
 * Rows come from the sources the app already watches. Session status arrives
 * from the poller (the same moments that mark a session unread, engine/seen.ts).
 * Pull requests and tickets are checked every few minutes, and again when you
 * open the Inbox. The first look at a pull request or ticket only records where
 * it stands, so launching the app never lights up the whole board.
 *
 * A row is "read" once you open it or open its session, and "cleared" when you
 * press E. The count in the title bar is the rows not yet read.
 */

interface InboxFile {
  items: InboxItem[]
  prs: PrMemory
  tickets: Record<string, string>
  lastActiveAt: number | null
  /** When you left, if you were away an hour or more: the digest covers what came after. */
  awaySince: number | null
}

export interface InboxView {
  /** Rows not cleared, newest first. */
  items: InboxItem[]
  unread: number
  awaySince: number | null
}

const AWAY_MS = 60 * 60 * 1000
const IDLE_MS = 5 * 60 * 1000
const SCAN_EVERY_MS = 3 * 60 * 1000
const SCAN_MIN_GAP_MS = 20 * 1000
const MAX_WATCHED_SESSIONS = 15

let file: InboxFile | null = null
let lastSessions: LiveSession[] = []
let scanning: Promise<void> | null = null
let lastScanAt = 0

function data(): InboxFile {
  if (!file) {
    const raw = readInboxFile() as Partial<InboxFile> | null
    file = {
      // Older versions kept a row per turn: fold them to one row per session.
      items: Array.isArray(raw?.items) ? mergeRows([], raw.items) : [],
      prs: raw?.prs && typeof raw.prs === 'object' ? raw.prs : {},
      tickets: raw?.tickets && typeof raw.tickets === 'object' ? raw.tickets : {},
      lastActiveAt: typeof raw?.lastActiveAt === 'number' ? raw.lastActiveAt : null,
      awaySince: typeof raw?.awaySince === 'number' ? raw.awaySince : null
    }
  }
  return file
}

function save(): void {
  writeInboxFile(data())
}

export function inboxView(): InboxView {
  const d = data()
  const items = d.items.filter((i) => !i.cleared).sort((a, b) => b.at - a.at)
  return {
    items,
    unread: unreadCount(items),
    awaySince: d.awaySince
  }
}

function changed(): void {
  save()
  const view = inboxView()
  for (const win of BrowserWindow.getAllWindows()) win.webContents.send('inbox:changed', view)
}

let newRowsListener: ((items: InboxItem[]) => void) | null = null
/** Told of every batch of new rows, before they are merged (the chief's events read these). */
export function setInboxListener(fn: (items: InboxItem[]) => void): void {
  newRowsListener = fn
}

const EVENT_OF_KIND: Partial<Record<InboxItem['kind'], EventType>> = {
  question: 'session.asked',
  finished: 'session.finished',
  failed: 'session.failed',
  pr: 'pr.changed'
}

/** Puts a new Inbox row in the event log, once per row id. */
function logRows(items: InboxItem[]): void {
  for (const i of items) {
    const type = EVENT_OF_KIND[i.kind]
    if (!type) continue
    appendEvent({
      id: i.id,
      at: i.at,
      type,
      actor: 'session',
      ...(i.sessionId ? { sessionId: i.sessionId } : {}),
      title: i.title,
      detail: i.detail,
      data: {
        ...(i.prNumber ? { prNumber: i.prNumber } : {}),
        ...(i.url ? { url: i.url } : {}),
        ...(i.prChecks ? { checks: i.prChecks } : {}),
        ...(i.prReview ? { review: i.prReview } : {})
      }
    })
  }
}

export function addInboxItems(items: InboxItem[]): void {
  if (items.length === 0) return
  newRowsListener?.(items)
  logRows(items)
  const d = data()
  const merged = mergeRows(d.items, items)
  if (merged.length === d.items.length && merged.every((r, i) => r === d.items[i])) return
  d.items = prune(merged, Date.now())
  changed()
}

// ---- sessions ---------------------------------------------------------------

function snapshotOf(s: LiveSession): SessionSnapshot {
  const note =
    s.status === 'needs_attention'
      ? (s.waitingFor ?? s.statusReason)
      : s.status === 'done'
        ? s.statusReason || (s.lastEvent?.message ?? null)
        : s.statusReason
  return {
    key: s.key,
    status: s.status,
    title: s.record?.title ?? s.agentName ?? basename(s.cwd),
    sessionId: s.record?.id ?? null,
    note,
    at: s.lastEvent?.at ?? null
  }
}

// The session open in the active tab while the window has focus; null otherwise.
let viewed: { key: string; id: string | null } | null = null
export function setViewedSession(key: string | null): void {
  if (!key) viewed = null
  else {
    viewed = { key, id: lastSessions.find((s) => s.key === key)?.record?.id ?? null }
    markSessionRowsRead(key)
  }
}
const isViewed = (r: InboxItem): boolean =>
  viewed !== null &&
  (r.sessionKey === viewed.key || (viewed.id !== null && r.sessionId === viewed.id))

/** Called by the poller with consecutive results. */
export function recordSessionChanges(previous: LiveSession[], current: LiveSession[]): void {
  lastSessions = current
  // A turn that ends in the session you are looking at is not news.
  const rows = sessionEvents(previous.map(snapshotOf), current.map(snapshotOf), Date.now()).filter(
    (r) => !(r.kind === 'finished' && viewed !== null && isViewed(r))
  )
  addInboxItems(rows)
}

/** The sessions as the poller last saw them (the chief reads these). */
export function liveSessionsSnapshot(): LiveSession[] {
  return lastSessions
}

/** The poller's first result: remembered, no rows. */
export function seedInboxSessions(current: LiveSession[]): void {
  lastSessions = current
}

/** Opening a session reads its rows (the same moment its unread dot clears). */
export function markSessionRowsRead(sessionKey: string): void {
  const d = data()
  const id = lastSessions.find((s) => s.key === sessionKey)?.record?.id ?? null
  const any = readRowsOfSession(d.items, sessionKey, id)
  if (any) changed()
}

// ---- pull requests and tickets ---------------------------------------------

function parseRepo(url: string): string {
  return /github\.com\/([\w.-]+\/[\w.-]+)\/pull\//.exec(url)?.[1] ?? ''
}

async function scanPullRequests(): Promise<PrSnapshot[]> {
  const records = lastSessions
    .filter(
      (s) =>
        s.record &&
        ['working', 'ready', 'done', 'idle', 'needs_attention', 'errored'].includes(s.status)
    )
    .slice(0, MAX_WATCHED_SESSIONS)
  const found = new Map<string, { number: number; sessionId: string; sessionKey: string }>()
  for (const live of records) {
    const record = live.record as SessionRecord
    const ids = [record.originalClaudeSessionId, record.claudeSessionId].filter(
      (x): x is string => typeof x === 'string' && x.length > 0
    )
    for (const sid of ids)
      for (const l of listTranscriptPrLinks(sid))
        found.set(l.url, { number: l.number, sessionId: record.id, sessionKey: live.key })
    if (!record.investigation && record.branch) {
      const pr = await pullRequestFor(record.id, record.worktreePath, record.branch)
      if (pr) found.set(pr.url, { number: pr.number, sessionId: record.id, sessionKey: live.key })
    }
  }
  const links = [...found].map(([url, v]) => ({
    url,
    number: v.number,
    repository: parseRepo(url)
  }))
  const details = await linkedPullRequests(links)
  return details.map((d) => ({
    url: d.url,
    number: d.number,
    title: d.title,
    state: d.state,
    checks: d.checks ?? null,
    review: d.review ?? null,
    sessionId: found.get(d.url)?.sessionId ?? null,
    sessionKey: found.get(d.url)?.sessionKey ?? null
  }))
}

async function scanTickets(): Promise<TicketSnapshot[]> {
  const board = await loadBoard(false)
  if (!board.ok) return []
  // Tickets you are working a session on, and tickets assigned to you.
  const linked = new Set(Object.values(sessionTicketLinks()))
  return board.value.issues
    .filter((i) => linked.has(i.key) || i.assignedToMe)
    .map((i) => ({ key: i.key, summary: i.summary, status: i.status }))
}

/** Looks at pull requests and tickets for changes. `force` skips the short wait between looks. */
export function refreshInbox(force = false): Promise<void> {
  if (scanning) return scanning
  if (!force && Date.now() - lastScanAt < SCAN_MIN_GAP_MS) return Promise.resolve()
  lastScanAt = Date.now()
  scanning = (async () => {
    const d = data()
    const now = Date.now()
    try {
      const prs = await scanPullRequests()
      const r = prEvents(d.prs, prs, now)
      d.prs = r.memory
      addInboxItems(r.items)
    } catch (err) {
      log.warn('inbox: pull request check failed', { error: String(err) })
    }
    try {
      const tickets = await scanTickets()
      const r = ticketEvents(d.tickets, tickets, now)
      d.tickets = r.memory
      addInboxItems(r.items)
    } catch (err) {
      log.warn('inbox: ticket check failed', { error: String(err) })
    }
    save()
  })().finally(() => {
    scanning = null
  })
  return scanning
}

// ---- clearing ---------------------------------------------------------------

export function markRead(ids: string[]): void {
  const set = new Set(ids)
  let any = false
  for (const i of data().items)
    if (set.has(i.id) && !i.read) {
      i.read = true
      any = true
    }
  if (any) changed()
}

export function clearRows(ids: string[]): void {
  const set = new Set(ids)
  let any = false
  for (const i of data().items)
    if (set.has(i.id) && !i.cleared) {
      i.cleared = true
      i.read = true
      any = true
    }
  if (any) changed()
}

export function clearAllRows(): void {
  let any = false
  for (const i of data().items)
    if (!i.cleared) {
      i.cleared = true
      i.read = true
      any = true
    }
  if (any) changed()
}

export function dismissDigest(): void {
  data().awaySince = null
  changed()
}

// ---- away, for the digest ---------------------------------------------------

/** Tracks when you leave and come back, so the Inbox can say what happened meanwhile. */
function startAwayTracking(): void {
  const d = data()
  const now = Date.now()
  if (d.lastActiveAt !== null && now - d.lastActiveAt >= AWAY_MS) d.awaySince = d.lastActiveAt
  d.lastActiveAt = now
  save()
  app.on('browser-window-blur', () => {
    data().lastActiveAt = Date.now()
    save()
  })
  app.on('browser-window-focus', () => {
    const dd = data()
    const t = Date.now()
    if (dd.lastActiveAt !== null && t - dd.lastActiveAt >= AWAY_MS) {
      dd.awaySince = dd.lastActiveAt
      changed()
    }
    dd.lastActiveAt = t
    save()
  })
  // While you are using the app, "last here" keeps moving, so a quit with the
  // window open still counts as leaving when you quit.
  // It does not move while the Mac sits idle, and a gap this long means the
  // Mac slept with the window still focused: no blur or focus came, so say so here.
  setInterval(() => {
    if (!BrowserWindow.getAllWindows().some((w) => w.isFocused())) return
    if (powerMonitor.getSystemIdleTime() * 1000 >= IDLE_MS) return
    const dd = data()
    const t = Date.now()
    if (dd.lastActiveAt !== null && t - dd.lastActiveAt >= AWAY_MS) {
      dd.awaySince = dd.lastActiveAt
      dd.lastActiveAt = t
      changed()
      return
    }
    dd.lastActiveAt = t
    save()
  }, 60_000)
}

// ---- start ------------------------------------------------------------------

export function startInbox(): void {
  startAwayTracking()
  void refreshInbox(true)
  setInterval(() => void refreshInbox(), SCAN_EVERY_MS)
}

/** For checks: a row, and optionally when you "left". Fixture runs only (dev:inbox-seed). */
export function seedForCheck(items: InboxItem[], awaySince: number | null): void {
  const d = data()
  d.items = prune([...items, ...d.items], Date.now())
  d.awaySince = awaySince
  changed()
}
