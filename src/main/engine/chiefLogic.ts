// The chief's pure rules: which Inbox rows become feed messages, how the feed
// and your conversation merge by time, who an "@name" means, and the plain
// text summary of every session that the chief answers from. Nothing here
// reads a file or calls Claude, so scripts/verify-chief.ts runs it as it is.

import type { InboxItem } from './inboxEvents'
import type { Brief, Proposal } from './proposals'

/** What a feed message is about. The Inbox's "failed" is an "error" here, a finished
 *  turn with work to review is "ready", and a pull request that needs you is "pr". */
export type FeedKind = 'question' | 'error' | 'ready' | 'finished' | 'pr'

/** What a pull request needs from you: a merge, a look at failed checks, or review comments. */
export type PrNeed = 'merge' | 'failed' | 'comments'

export interface FeedItem {
  /** The newest Inbox row's id. */
  id: string
  /** Every Inbox row this item stands for: one per piece of work, not one per event. */
  ids: string[]
  kind: FeedKind
  /** For a pull request: what it needs. */
  pr: PrNeed | null
  at: number
  title: string
  detail: string
  sessionKey: string | null
  sessionId: string | null
  url: string | null
  prNumber: number | null
  /** Seen or handled: you opened it, answered it or cleared it. */
  handled: boolean
}

/** Which kinds show in the feed (Settings › Chief). */
export interface ChiefKinds {
  questions: boolean
  errors: boolean
  ready: boolean
  finished: boolean
}

export const DEFAULT_CHIEF_KINDS: ChiefKinds = {
  questions: true,
  errors: true,
  ready: true,
  finished: false
}

export function chiefKinds(saved: Partial<ChiefKinds> | undefined): ChiefKinds {
  return { ...DEFAULT_CHIEF_KINDS, ...(saved ?? {}) }
}

const KIND_SETTING: Record<FeedKind, keyof ChiefKinds> = {
  question: 'questions',
  error: 'errors',
  ready: 'ready',
  finished: 'finished',
  pr: 'ready'
}

export const KIND_WORD: Record<FeedKind, string> = {
  question: 'Question',
  error: 'Error',
  ready: 'Ready to ship',
  finished: 'Finished',
  pr: 'Pull request'
}

/** What the feed needs to know about a session beyond its Inbox row. */
export interface FeedContext {
  /** Sessions with changed files waiting for review, by session id, with the file count. */
  changedFiles: Record<string, number>
}

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`

/** What a pull request's newest row says you should do, or null when there is nothing to do. */
function prNeed(row: InboxItem): PrNeed | null {
  if (row.detail === 'Checks failing') return 'failed'
  if (row.detail === 'Changes requested') return 'comments'
  if (row.detail === 'Checks passing' && row.prReview === 'approved') return 'merge'
  if (row.detail === 'Approved' && row.prChecks === 'passing') return 'merge'
  // Checks passing while you wait for someone's approval: nothing for you to do.
  return null
}

const PR_WORDS: Record<PrNeed, string> = {
  merge: 'ready to merge',
  failed: 'checks failed',
  comments: 'review comments to address'
}

/**
 * Feed messages from Inbox rows, one per piece of work. Several events about
 * the same pull request, or the same session, collapse into the newest one:
 * a session that asked and then finished is finished, a pull request that was
 * ready and then merged is gone. A pull request shows only when there is
 * something for you to do: ready to merge (approved, checks pass), checks
 * failed, or review comments to address. One that waits on someone else's
 * approval does not.
 */
export function feedFromInbox(items: InboxItem[], ctx: FeedContext, kinds: ChiefKinds): FeedItem[] {
  const groups = new Map<string, InboxItem[]>()
  for (const i of items) {
    if (i.kind === 'ticket') continue
    const key =
      i.kind === 'pr'
        ? `pr:${i.url ?? i.prNumber ?? i.id}`
        : `session:${i.sessionKey ?? i.sessionId ?? i.id}`
    groups.set(key, [...(groups.get(key) ?? []), i])
  }
  const out: FeedItem[] = []
  for (const rows of groups.values()) {
    rows.sort((a, b) => a.at - b.at)
    const i = rows[rows.length - 1]
    const ids = rows.map((r) => r.id)
    let kind: FeedKind | null = null
    let pr: PrNeed | null = null
    let detail = i.detail
    if (i.kind === 'question') kind = 'question'
    else if (i.kind === 'failed') kind = 'error'
    else if (i.kind === 'finished') {
      const files = i.sessionId ? (ctx.changedFiles[i.sessionId] ?? 0) : 0
      if (files > 0) {
        kind = 'ready'
        detail = `${plural(files, 'file', 'files')} changed. ${i.detail}`
      } else kind = 'finished'
    } else if (i.kind === 'pr') {
      pr = prNeed(i)
      if (!pr) continue
      kind = 'pr'
      detail = i.prNumber !== null ? `Pull request #${i.prNumber}: ${PR_WORDS[pr]}` : PR_WORDS[pr]
    }
    if (!kind || !kinds[KIND_SETTING[kind]]) continue
    out.push({
      id: i.id,
      ids,
      kind,
      pr,
      at: i.at,
      title: i.title,
      detail,
      sessionKey: i.sessionKey,
      sessionId: i.sessionId,
      url: i.url,
      prNumber: i.prNumber,
      handled: i.read
    })
  }
  return out.sort((a, b) => b.at - a.at)
}

/** Items still waiting on you. */
export const waitingOn = (feed: FeedItem[]): FeedItem[] => feed.filter((f) => !f.handled)

/** Midnight to midnight, in your clock: "2026-12-16". */
export function dayKey(ts: number): string {
  const d = new Date(ts)
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${d.getFullYear()}-${m}-${day}`
}

export const isToday = (ts: number, now: number): boolean => dayKey(ts) === dayKey(now)

// ---- the conversation ------------------------------------------------------

export interface ChiefTarget {
  sessionId: string
  title: string
}

export interface ChiefMessage {
  id: string
  at: number
  /** You said it, the chief answered, or a note ("Sent to ..."). */
  role: 'you' | 'chief' | 'note'
  text: string
  /** The sessions a "you" message went to. */
  targets?: ChiefTarget[]
  /** Sessions the chief suggests telling, with what to say. Offered as "Send to N". */
  suggestion?: { text: string; targets: ChiefTarget[] }
  /** The reply failed: shown as an error, not an answer. */
  failed?: boolean
  /** A word in the text that links somewhere, such as a new ticket's key. */
  link?: { word: string; url: string }
  /** A brief: what happened while you were away, and a plan of proposals to tick. */
  brief?: Brief
  /** A message sent to a session: where it got to (sending, delivered, replied, or why not). */
  delivery?: Delivery
}

/** A message from the chief to a session, and how far it got. */
export interface Delivery {
  id: string
  sessionId: string
  title: string
  text: string
  state: 'sending' | 'delivered' | 'replied' | 'failed'
  /** Failed: why, in a line. */
  reason?: string
  /** Failed: starting the session's Claude again could fix it. */
  canResume?: boolean
  /** Failed: the session no longer exists, so nothing can be sent to it. */
  gone?: boolean
  /** Replied: what the session said back. */
  reply?: string
}

export type Timeline =
  | { type: 'feed'; at: number; id: string; item: FeedItem }
  | { type: 'message'; at: number; id: string; message: ChiefMessage }

/** Feed messages and conversation, oldest first, as one thread. */
export function mergeTimeline(feed: FeedItem[], messages: ChiefMessage[]): Timeline[] {
  const all: Timeline[] = [
    ...feed.map((item): Timeline => ({ type: 'feed', at: item.at, id: item.id, item })),
    ...messages.map((message): Timeline => ({
      type: 'message',
      at: message.at,
      id: message.id,
      message
    }))
  ]
  return all.sort((a, b) => a.at - b.at || a.id.localeCompare(b.id))
}

/** One line for something you dealt with, to show in place of its message. */
export function handledLine(item: FeedItem): string {
  if (item.kind === 'question') return `✓ Answered ${item.title}`
  if (item.kind === 'error') return `✓ ${item.title} error handled`
  if (item.kind === 'ready') return `✓ Reviewed ${item.title}`
  if (item.kind === 'pr')
    return `✓ Handled pull request${item.prNumber ? ` #${item.prNumber}` : ''}`
  return `✓ Saw ${item.title}`
}

export type ThreadBlock =
  /** Everything from before today that nobody dealt with, folded into one line. */
  | { type: 'earlier'; id: string; at: number; items: FeedItem[] }
  | { type: 'item'; id: string; at: number; item: FeedItem }
  /** Pull requests that need the same thing, in one message. */
  | { type: 'prs'; id: string; at: number; need: PrNeed; items: FeedItem[] }
  | { type: 'done'; id: string; at: number; text: string }
  | { type: 'message'; id: string; at: number; message: ChiefMessage }
  /** An action the chief drafted, waiting for your tap. */
  | { type: 'proposal'; id: string; at: number; proposal: Proposal }
  /** One you handled today, as a line. */
  | { type: 'proposal-done'; id: string; at: number; proposal: Proposal }

/**
 * The chat, oldest first. Today's waiting messages stand as they are, with
 * pull requests that need the same thing grouped into one. What you handled
 * today shrinks to a line. Waiting messages from earlier days fold into one
 * "Earlier" block at the top; handled ones from earlier days are left out.
 */
export function buildThread(
  feed: FeedItem[],
  messages: ChiefMessage[],
  now: number,
  /** Proposals waiting, and ones handled. A message a proposal answers is shown as the proposal, not twice. */
  proposals: { live: Proposal[]; handled: Proposal[] } = { live: [], handled: [] }
): ThreadBlock[] {
  const blocks: ThreadBlock[] = []
  const earlier: FeedItem[] = []
  const prGroups = new Map<PrNeed, FeedItem[]>()
  const covered = new Set([...proposals.live, ...proposals.handled].flatMap((p) => p.covers))
  for (const p of proposals.live)
    blocks.push({ type: 'proposal', id: `proposal:${p.id}`, at: p.createdAt, proposal: p })
  // A handled item a brief lists already shows there, with its Undo: not twice.
  const briefed = new Set(messages.flatMap((m) => m.brief?.plan ?? []))
  for (const p of proposals.handled)
    if (!p.inBrief && !briefed.has(p.id) && isToday(p.handledAt ?? p.createdAt, now))
      blocks.push({
        type: 'proposal-done',
        id: `proposal-done:${p.id}`,
        at: p.handledAt ?? p.createdAt,
        proposal: p
      })
  for (const item of feed) {
    if (item.ids.some((id) => covered.has(id))) continue
    if (!isToday(item.at, now)) {
      if (!item.handled) earlier.push(item)
      continue
    }
    if (item.handled) {
      // A merge says so in its own note; the pull request itself adds no line.
      if (item.kind !== 'pr')
        blocks.push({ type: 'done', id: `done:${item.id}`, at: item.at, text: handledLine(item) })
      continue
    }
    if (item.kind === 'pr' && item.pr) {
      prGroups.set(item.pr, [...(prGroups.get(item.pr) ?? []), item])
      continue
    }
    blocks.push({ type: 'item', id: item.id, at: item.at, item })
  }
  for (const [need, items] of prGroups) {
    const sorted = [...items].sort((a, b) => (a.prNumber ?? 0) - (b.prNumber ?? 0))
    blocks.push({
      type: 'prs',
      id: `prs:${need}`,
      at: Math.max(...items.map((i) => i.at)),
      need,
      items: sorted
    })
  }
  for (const message of messages)
    if (isToday(message.at, now))
      blocks.push({ type: 'message', id: message.id, at: message.at, message })
  blocks.sort((a, b) => a.at - b.at || a.id.localeCompare(b.id))
  if (earlier.length > 0)
    blocks.unshift({
      type: 'earlier',
      id: 'earlier',
      at: Math.min(...earlier.map((i) => i.at)),
      items: earlier.sort((a, b) => a.at - b.at)
    })
  return blocks
}

/** The messages from the last `keep` days, keyed by day. */
export function pruneDays(
  chief: Record<string, ChiefMessage[]>,
  now: number,
  keep = 30
): Record<string, ChiefMessage[]> {
  const cutoff = dayKey(now - keep * 24 * 60 * 60 * 1000)
  return Object.fromEntries(Object.entries(chief).filter(([day]) => day >= cutoff))
}

export function addMessage(
  chief: Record<string, ChiefMessage[]>,
  message: ChiefMessage,
  now = message.at
): Record<string, ChiefMessage[]> {
  const day = dayKey(message.at)
  return pruneDays({ ...chief, [day]: [...(chief[day] ?? []), message] }, now)
}

export const flatMessages = (chief: Record<string, ChiefMessage[]>): ChiefMessage[] =>
  Object.keys(chief)
    .sort()
    .flatMap((d) => chief[d])

// ---- asking for a ticket ---------------------------------------------------

export interface TicketRequest {
  /** What the ticket is about, in your words. */
  title: string
  /** The session it is for, when you named one. */
  session: NamedSession | null
}

const TICKET_WORDS =
  /^\s*(?:(?:please\s+)?(?:can you\s+)?(?:make|create|raise|file|add|open)\s+(?:me\s+)?(?:a\s+|an\s+)?(?:new\s+)?ticket\b|ticket\s*:)\s*/i

/**
 * "make a ticket for the stripe refunds rename", "ticket: fix grants on
 * restricted models". Only a message that starts by asking for a ticket
 * counts. Naming a session ("for the grants session", "@grants") links it.
 */
export function parseTicketRequest(text: string, sessions: NamedSession[]): TicketRequest | null {
  const start = TICKET_WORDS.exec(text)
  if (!start) return null
  let rest = text.slice(start[0].length)
  let session: NamedSession | null = parseMentions(rest, sessions).targets[0] ?? null
  if (session) rest = messageBody(rest)
  for (const m of rest.matchAll(/\b(?:for|on|in|to)\s+the\s+((?:(?!\bthe\b).)+?)\s+session\b/gi)) {
    const want = m[1].toLowerCase()
    const hit =
      sessions.find((x) => x.title.toLowerCase() === want) ??
      sessions.find((x) => slug(x.title).includes(slug(want))) ??
      null
    if (hit) {
      session = hit
      rest = rest.replace(m[0], ' ')
      break
    }
  }
  const title = rest
    .replace(/^\s*(?:for|about|to|that|:)\s+/i, '')
    .replace(/\s+/g, ' ')
    .replace(/^[\s,.:;-]+|[\s,;-]+$/g, '')
  if (!title) return null
  return { title: title.charAt(0).toUpperCase() + title.slice(1), session }
}

// ---- who a reply is for ----------------------------------------------------

export interface NamedSession {
  sessionId: string
  title: string
}

const slug = (s: string): string =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')

/**
 * "@name" in a reply names a session. The name is the title's words joined by
 * dashes, so "@cdc-source" is "CDC source"; any start of the title works
 * ("@cdc"), when it names one session. The text keeps its @names, so the
 * session reads who it was meant for.
 */
export function parseMentions(
  text: string,
  sessions: NamedSession[]
): { targets: NamedSession[]; unknown: string[] } {
  const targets: NamedSession[] = []
  const unknown: string[] = []
  for (const m of text.matchAll(/(^|\s)@([a-z0-9][a-z0-9-]*)/gi)) {
    const word = m[2].toLowerCase().replace(/-+$/, '')
    const exact = sessions.filter((s) => slug(s.title) === word)
    const starts = exact.length ? exact : sessions.filter((s) => slug(s.title).startsWith(word))
    if (starts.length === 1) {
      if (!targets.some((t) => t.sessionId === starts[0].sessionId)) targets.push(starts[0])
    } else unknown.push(m[2])
  }
  return { targets, unknown }
}

/** The text that follows the @names, which is what the session is told. */
export function messageBody(text: string): string {
  return text
    .replace(/(^|\s)@[a-z0-9][a-z0-9-]*/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** The @name that finishes the text the cursor is in, for the picker. */
export function mentionQuery(text: string): string | null {
  const m = /(^|\s)@([a-z0-9-]*)$/i.exec(text)
  return m ? m[2].toLowerCase() : null
}

export function mentionName(title: string): string {
  return slug(title)
}

export function matchingSessions(query: string, sessions: NamedSession[]): NamedSession[] {
  return sessions.filter((s) => slug(s.title).includes(query.replace(/-+$/, '')))
}

// ---- what the chief reads --------------------------------------------------

export interface SessionDigest {
  title: string
  project: string
  status: string
  lastReply: string | null
  branch: string | null
  changedFiles: number | null
}

const firstLines = (text: string | null, lines = 3, max = 240): string => {
  const kept = (text ?? '')
    .split('\n')
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .slice(0, lines)
    .join(' / ')
  return kept.length > max ? `${kept.slice(0, max - 1)}…` : kept
}

/** One compact block of text for every session, for the chief to answer from. */
export function sessionSummaryText(sessions: SessionDigest[]): string {
  if (sessions.length === 0) return 'No sessions.'
  return sessions
    .map((s) => {
      const parts = [
        `- ${s.title} (${s.project}), ${s.status}`,
        s.branch ? `branch ${s.branch}` : null,
        s.changedFiles !== null ? plural(s.changedFiles, 'changed file', 'changed files') : null
      ].filter(Boolean)
      const reply = firstLines(s.lastReply)
      return reply ? `${parts.join(', ')}\n   Last reply: ${reply}` : parts.join(', ')
    })
    .join('\n')
}

/**
 * The chief's answer: plain text, then optional lines "SEND: <session title> | <message>"
 * for sessions it thinks you should tell something. Those lines come out of
 * the text and become a suggestion you confirm.
 */
export function parseChiefAnswer(
  raw: string,
  sessions: NamedSession[]
): { text: string; suggestion?: { text: string; targets: ChiefTarget[] } } {
  const body: string[] = []
  const targets: ChiefTarget[] = []
  let say = ''
  for (const line of raw.split('\n')) {
    const m = /^\s*SEND:\s*(.+?)\s*\|\s*(.+)$/.exec(line)
    if (!m) {
      body.push(line)
      continue
    }
    const want = m[1].toLowerCase()
    const hit = sessions.find((s) => s.title.toLowerCase() === want)
    if (hit && !targets.some((t) => t.sessionId === hit.sessionId)) {
      targets.push({ sessionId: hit.sessionId, title: hit.title })
      say = say || m[2].trim()
    }
  }
  const text = body.join('\n').trim()
  return targets.length > 0 && say ? { text, suggestion: { text: say, targets } } : { text }
}
