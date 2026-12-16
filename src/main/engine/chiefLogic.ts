// The chief's pure rules: which Inbox rows become feed messages, how the feed
// and your conversation merge by time, who an "@name" means, and the plain
// text summary of every session that the chief answers from. Nothing here
// reads a file or calls Claude, so scripts/verify-chief.ts runs it as it is.

import type { InboxItem } from './inboxEvents'

/** What a feed message is about. The Inbox's "failed" is an "error" here, and a
 *  finished turn with work to review or a green pull request is "ready". */
export type FeedKind = 'question' | 'error' | 'ready' | 'finished'

export interface FeedItem {
  /** The Inbox row's id. */
  id: string
  kind: FeedKind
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

/** Which kinds show in the feed (Settings › Home). */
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
  finished: 'finished'
}

export const KIND_WORD: Record<FeedKind, string> = {
  question: 'Question',
  error: 'Error',
  ready: 'Ready to ship',
  finished: 'Finished'
}

/** What the feed needs to know about a session beyond its Inbox row. */
export interface FeedContext {
  /** Sessions with changed files waiting for review, by session id, with the file count. */
  changedFiles: Record<string, number>
}

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`

/**
 * Feed messages from Inbox rows. Pull request moves and ticket moves are not
 * the chief's business, except a pull request whose checks just passed: that
 * one is ready to ship.
 */
export function feedFromInbox(items: InboxItem[], ctx: FeedContext, kinds: ChiefKinds): FeedItem[] {
  const out: FeedItem[] = []
  for (const i of items) {
    let kind: FeedKind | null = null
    let detail = i.detail
    if (i.kind === 'question') kind = 'question'
    else if (i.kind === 'failed') kind = 'error'
    else if (i.kind === 'finished') {
      const files = i.sessionId ? (ctx.changedFiles[i.sessionId] ?? 0) : 0
      if (files > 0) {
        kind = 'ready'
        detail = `${plural(files, 'file', 'files')} changed. ${i.detail}`
      } else kind = 'finished'
    } else if (i.kind === 'pr' && i.detail === 'Checks passing') {
      kind = 'ready'
      detail = i.prNumber !== null ? `Pull request #${i.prNumber}: checks passing` : detail
    }
    if (!kind || !kinds[KIND_SETTING[kind]]) continue
    out.push({
      id: i.id,
      kind,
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
    .map((s, i) => {
      const parts = [
        `${i + 1}. ${s.title} (${s.project}), ${s.status}`,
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
