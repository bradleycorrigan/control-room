// The Inbox's rows, worked out from what the app already knows: session
// status, pull request state and Jira status. Pure, so scripts/verify-inbox.ts
// can run it as it is. Nothing here reads a file or calls gh.

export type InboxKind = 'finished' | 'question' | 'failed' | 'pr' | 'ticket'

export interface InboxItem {
  id: string
  kind: InboxKind
  at: number
  /** The session, pull request or ticket it is about, in a few words. */
  title: string
  /** What happened, in a line. */
  detail: string
  /** Where the session lives now (its identity key), if the row is about one. */
  sessionKey: string | null
  /** The stored session's id: still valid when the key has changed. */
  sessionId: string | null
  /** A pull request's address. */
  url: string | null
  ticketKey: string | null
  /** The pull request's number, for its chip. */
  prNumber: number | null
  /** Opened or seen. The unread count is the rows that are not read. */
  read: boolean
  cleared: boolean
  /** A pull request row: the review and checks as they were when it was made. */
  prReview?: PrReview
  prChecks?: 'passing' | 'running' | 'failing' | null
}

/** Where a pull request's review stands: approved, changes asked for, or still to come. */
export type PrReview = 'approved' | 'changes' | 'required' | null

/** The part of a live session the Inbox needs. */
export interface SessionSnapshot {
  key: string
  status: string
  title: string
  sessionId: string | null
  /** Why it stopped: the question, the error, or what it finished. */
  note: string | null
  /** When its status last really changed (its newest hook event), epoch ms; null when unknown. */
  at?: number | null
}

/** An event older than this when we notice it is history: kept with its true time, already read. */
export const STALE_EVENT_MS = 5 * 60_000

const clip = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1)}…` : s)

/** One line of plain text, markdown marks removed. */
export function oneLine(text: string | null | undefined, max = 140): string {
  return clip(
    (text ?? '')
      .replace(/\*\*(.+?)\*\*/g, '$1')
      .replace(/`(.+?)`/g, '$1')
      .replace(/\s+/g, ' ')
      .trim(),
    max
  )
}

const FINISHED = new Set(['ready', 'done', 'idle'])

/**
 * What changed between two polls. A session starts a row when it finishes a
 * turn, stops to ask something, or fails: the same three moments that mark
 * it unread. A session that was already in that state before is not news.
 */
export function sessionEvents(
  previous: SessionSnapshot[],
  current: SessionSnapshot[],
  now: number
): InboxItem[] {
  const before = new Map(previous.map((s) => [s.key, s]))
  const out: InboxItem[] = []
  for (const s of current) {
    const was = before.get(s.key)
    if (!was || was.status === s.status) continue
    let kind: InboxKind | null = null
    let detail = ''
    if (s.status === 'needs_attention') {
      kind = 'question'
      detail = oneLine(s.note) || 'Waiting for you'
    } else if (s.status === 'errored') {
      kind = 'failed'
      detail = oneLine(s.note) || 'Stopped with an error'
    } else if (FINISHED.has(s.status) && !FINISHED.has(was.status)) {
      // From working, or from a question you just answered; not from a
      // session being ready already.
      if (was.status !== 'working' && was.status !== 'needs_attention') continue
      kind = 'finished'
      detail = oneLine(s.note) || 'Finished its turn'
    }
    if (!kind) continue
    // When it happened, not when we noticed: a laptop that slept or an app that
    // was closed notices hours late.
    const when = s.at && s.at > 0 && s.at <= now ? s.at : now
    out.push({
      id: `${kind}:${s.key}:${when}`,
      kind,
      at: when,
      title: s.title,
      detail,
      sessionKey: s.key,
      sessionId: s.sessionId,
      url: null,
      ticketKey: null,
      prNumber: null,
      read: now - when > STALE_EVENT_MS,
      cleared: false
    })
  }
  return out
}

export interface PrSnapshot {
  url: string
  number: number
  title: string | null
  state: 'OPEN' | 'MERGED' | 'CLOSED' | null
  checks: 'passing' | 'running' | 'failing' | null
  /** Left out when gh didn't say. */
  review?: PrReview
  sessionId: string | null
  sessionKey: string | null
}

/** What we remembered about a pull request last time. */
export type PrMemory = Record<
  string,
  { state: string | null; checks: string | null; review?: PrReview }
>

export function prEvents(
  memory: PrMemory,
  prs: PrSnapshot[],
  now: number
): { items: InboxItem[]; memory: PrMemory } {
  const next: PrMemory = { ...memory }
  const items: InboxItem[] = []
  for (const p of prs) {
    // gh not answering says nothing: keep what we knew, so the next real
    // answer is compared with it (and a first look that fails is not a baseline).
    if (p.state === null) continue
    const old = memory[p.url]
    next[p.url] = { state: p.state, checks: p.checks, review: p.review ?? null }
    // First sight is a baseline, not news.
    if (!old) continue
    let detail: string | null = null
    if (p.state !== old.state && p.state === 'MERGED') detail = 'Merged'
    else if (p.state !== old.state && p.state === 'CLOSED') detail = 'Closed without merging'
    else if (p.state === 'OPEN' && p.checks === 'failing' && old.checks !== 'failing')
      detail = 'Checks failing'
    else if (p.state === 'OPEN' && p.checks === 'passing' && old.checks === 'running')
      detail = 'Checks passing'
    else if (p.state === 'OPEN' && p.review === 'approved' && old.review !== 'approved')
      detail = 'Approved'
    else if (p.state === 'OPEN' && p.review === 'changes' && old.review !== 'changes')
      detail = 'Changes requested'
    if (!detail) continue
    items.push({
      id: `pr:${p.url}:${detail}:${now}`,
      kind: 'pr',
      at: now,
      title: p.title ?? `Pull request #${p.number}`,
      detail,
      sessionKey: p.sessionKey,
      sessionId: p.sessionId,
      url: p.url,
      ticketKey: null,
      prNumber: p.number,
      read: false,
      cleared: false,
      prReview: p.review ?? null,
      prChecks: p.checks
    })
  }
  return { items, memory: next }
}

export interface TicketSnapshot {
  key: string
  summary: string
  status: string
}

export function ticketEvents(
  memory: Record<string, string>,
  tickets: TicketSnapshot[],
  now: number
): { items: InboxItem[]; memory: Record<string, string> } {
  const next: Record<string, string> = { ...memory }
  const items: InboxItem[] = []
  for (const t of tickets) {
    const old = memory[t.key]
    next[t.key] = t.status
    if (old === undefined || old === t.status) continue
    items.push({
      id: `ticket:${t.key}:${t.status}:${now}`,
      kind: 'ticket',
      at: now,
      title: `${t.key} ${t.summary}`,
      detail: `Moved from ${old} to ${t.status}`,
      sessionKey: null,
      sessionId: null,
      url: null,
      ticketKey: t.key,
      prNumber: null,
      read: false,
      cleared: false
    })
  }
  return { items, memory: next }
}

/** Keep the file small: cleared rows go after two weeks, and there are never more than 400. */
export function prune(items: InboxItem[], now: number): InboxItem[] {
  const cutoff = now - 14 * 24 * 60 * 60 * 1000
  return items
    .filter((i) => !(i.cleared && i.at < cutoff))
    .sort((a, b) => b.at - a.at)
    .slice(0, 400)
}

/** The kinds that are one session's current state: a session shows once, as its newest of these. */
const STATE_KINDS = new Set<InboxKind>(['finished', 'question', 'failed', 'pr'])
/** The same session and kind this close together is one event noticed twice. */
export const DUPLICATE_WINDOW_MS = 10_000

/** Who a row is about, for counting each session once. */
export const rowOwner = (i: Pick<InboxItem, 'id' | 'sessionId' | 'sessionKey'>): string =>
  i.sessionId ?? i.sessionKey ?? i.id

const sameSession = (a: InboxItem, b: InboxItem): boolean =>
  (a.sessionId !== null && a.sessionId === b.sessionId) ||
  (a.sessionKey !== null && a.sessionKey === b.sessionKey)

/**
 * Adds new rows so each session appears once, with its latest state. A new
 * row replaces that session's older rows, unless it is older itself. A row
 * for the same session and kind within a few seconds of one already there is
 * dropped. Rows that are not about a session (tickets) are added as they are.
 */
export function mergeRows(existing: InboxItem[], fresh: InboxItem[]): InboxItem[] {
  let rows = [...existing]
  for (const f of [...fresh].sort((a, b) => a.at - b.at)) {
    if (rows.some((r) => r.id === f.id)) continue
    const about = STATE_KINDS.has(f.kind) && (f.sessionId !== null || f.sessionKey !== null)
    if (about) {
      if (
        rows.some(
          (r) =>
            !r.cleared &&
            r.kind === f.kind &&
            sameSession(r, f) &&
            Math.abs(r.at - f.at) <= DUPLICATE_WINDOW_MS
        )
      )
        continue
      const newer = rows.some(
        (r) => !r.cleared && STATE_KINDS.has(r.kind) && sameSession(r, f) && r.at > f.at
      )
      if (newer) continue
      rows = rows.filter((r) => r.cleared || !(STATE_KINDS.has(r.kind) && sameSession(r, f)))
    }
    rows.push(f)
  }
  return rows
}

/** Unread rows, counted by session: three unread turns of one session are one. */
export function unreadCount(items: InboxItem[]): number {
  return new Set(items.filter((i) => !i.cleared && !i.read).map(rowOwner)).size
}

/** Opening a session reads its rows. True when any changed. */
export function readRowsOfSession(
  items: InboxItem[],
  sessionKey: string,
  sessionId: string | null
): boolean {
  let any = false
  for (const i of items) {
    if (i.read) continue
    if (i.sessionKey === sessionKey || (sessionId && i.sessionId === sessionId)) {
      i.read = true
      any = true
    }
  }
  return any
}
