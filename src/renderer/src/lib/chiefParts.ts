import type { LiveSession } from '../../../main/store/types'
import type { ChiefKnown, KnownPr } from '../state/useChiefKnown'
import { normalizeTarget } from './noteLinks'

// Patterns in the chief's replies that draw as more than words. Pure text in,
// plain results out: ChiefText turns them into chips, rows and buttons.

const SKIP = '(`[^`]*`|\\[[^\\]]*\\]\\([^)]*\\)|\\[\\[[^\\]]*\\]\\])'

/** The one pull request #n or an address names, when it is one of yours. */
export function findPr(known: ChiefKnown, number: number, repo?: string): KnownPr | null {
  const hits = known.prs.filter(
    (p) => p.number === number && (!repo || p.repository?.toLowerCase() === repo.toLowerCase())
  )
  return hits.find((p) => p.linked) ?? hits[0] ?? null
}

/** `[[#12]]` / `[[owner/name#12]]` for each pull request of yours named by number or address. */
export function linkPullRequests(text: string, known: ChiefKnown): string {
  if (known.prs.length === 0) return text
  const re = new RegExp(
    `${SKIP}|https://github\\.com/([\\w.-]+/[\\w.-]+)/pull/(\\d+)[^\\s)<>]*|(?<![\\w&/])#(\\d{1,6})\\b`,
    'g'
  )
  return text.replace(re, (m, skip?: string, repo?: string, n1?: string, n2?: string) => {
    if (skip) return m
    const n = Number(n1 ?? n2)
    const pr = findPr(known, n, repo)
    if (!pr) return m
    return `[[${repo ? `${repo}#${n}` : `#${n}`}]]`
  })
}

/** `[[PROJ-101]]` for each key that is on the loaded board. */
export function linkTickets(text: string, known: ChiefKnown): string {
  if (known.tickets.size === 0) return text
  const re = new RegExp(`${SKIP}|\\b([A-Za-z][A-Za-z0-9]+-\\d+)\\b`, 'g')
  return text.replace(re, (m, skip?: string, key?: string) =>
    skip || !key || !known.tickets.has(key.toUpperCase()) ? m : `[[${key.toUpperCase()}]]`
  )
}

/** Parses a `[[#12]]` or `[[owner/name#12]]` target. */
export function prTarget(target: string): { number: number; repo?: string } | null {
  const m = /^(?:([\w.-]+\/[\w.-]+))?#(\d+)$/.exec(target.trim())
  return m ? { number: Number(m[2]), repo: m[1] } : null
}

// ---- Lists of sessions -----------------------------------------------------

export type Segment =
  | { kind: 'text'; text: string }
  | { kind: 'sessions'; rows: { session: LiveSession; rest: string }[] }

const ITEM = /^\s{0,3}(?:[-*+]|\d+[.)])\s+(.*)$/

const unwrap = (s: string): string => s.replace(/^(\*\*|__|`|\[\[)+/, '').replace(/^\*/, '')

/** The session a list item starts with, and what follows its name. */
function leadingSession(
  item: string,
  sessions: LiveSession[]
): { session: LiveSession; rest: string } | null {
  const body = unwrap(item.trim())
  const lower = normalizeTarget(body)
  let best: LiveSession | null = null
  for (const s of sessions) {
    const t = s.record && !s.record.deletedAt ? normalizeTarget(s.record.title) : ''
    if (t.length >= 4 && lower.startsWith(t) && (!best || t.length > best.record!.title.length))
      best = s
  }
  if (!best) return null
  const rest = body
    .slice(best.record!.title.trim().length)
    .replace(/^(\*\*|__|`|\]\])+/, '')
    .replace(/^[\s:–—-]+/, '')
  return { session: best, rest }
}

/**
 * Splits a reply into prose and lists in which every item starts with one of
 * your sessions' names. Those lists become rows; everything else stays text.
 */
export function splitSessionLists(text: string, sessions: LiveSession[]): Segment[] {
  const lines = text.split('\n')
  const out: Segment[] = []
  let buf: string[] = []
  const flush = (): void => {
    if (buf.length) out.push({ kind: 'text', text: buf.join('\n') })
    buf = []
  }
  let fence = false
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (/^\s*```/.test(line)) fence = !fence
    if (fence || !ITEM.test(line)) {
      buf.push(line)
      continue
    }
    let j = i
    while (j < lines.length && ITEM.test(lines[j])) j++
    const items = lines.slice(i, j).map((l) => ITEM.exec(l)![1])
    const rows = items.map((it) => leadingSession(it, sessions))
    if (items.length >= 2 && rows.every(Boolean)) {
      flush()
      out.push({ kind: 'sessions', rows: rows as { session: LiveSession; rest: string }[] })
    } else buf.push(...lines.slice(i, j))
    i = j - 1
  }
  flush()
  return out
}

// ---- Options ---------------------------------------------------------------

const LEAD_IN =
  /^(?:should i|shall i|do you want me to|would you like me to|want me to|do you want to|would you like to|do you want|would you like|should we|shall we|which should i do|which|do you prefer|would you rather|prefer)\s*:?\s+/i

const plain = (s: string): string =>
  s
    .replace(/\*\*|__|`/g, '')
    .replace(/\[\[|\]\]/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()

const cap = (s: string): string => (s ? s[0].toUpperCase() + s.slice(1) : s)
const words = (s: string): number => s.split(/\s+/).filter(Boolean).length

/**
 * The choices a reply ends by offering: "A or B?", or a list of options
 * followed by a question. Empty when it doesn't end that way.
 */
export function replyOptions(text: string, sessions: LiveSession[] = []): string[] {
  const lines = text
    .replace(/```[\s\S]*?```/g, '')
    .split('\n')
    .map((l) => l.trimEnd())
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop()
  const last = lines[lines.length - 1]?.trim() ?? ''
  if (!last.endsWith('?')) return []
  // A list, then the question.
  const items: string[] = []
  let i = lines.length - 2
  while (i >= 0 && !lines[i].trim()) i--
  while (i >= 0 && ITEM.test(lines[i])) {
    items.unshift(plain(ITEM.exec(lines[i])![1]))
    i--
    while (i >= 0 && !lines[i].trim() && items.length) {
      if (i > 0 && ITEM.test(lines[i - 1])) i--
      else break
    }
  }
  // A list of your sessions is a list of rows, not choices.
  const sessionList = items.length > 0 && items.every((t) => leadingSession(t, sessions))
  if (
    !sessionList &&
    items.length >= 2 &&
    items.length <= 5 &&
    items.every((t) => t.length <= 120)
  ) {
    return items.map((t) => cap(t.replace(/[.;]$/, '')))
  }
  // "A or B?": the last sentence, and only when each side is short.
  const sentence =
    plain(last)
      .split(/(?<=[.!:])\s+/)
      .pop() ?? ''
  const body = sentence.slice(0, -1).replace(LEAD_IN, '')
  const parts = body
    .split(/,\s*or\s+|\s+or\s+|,\s+/)
    .map((p) => p.trim())
    .filter(Boolean)
  if (
    parts.length >= 2 &&
    parts.length <= 4 &&
    / or /i.test(` ${body} `) &&
    parts.every((p) => words(p) <= 8)
  ) {
    return parts.map(cap)
  }
  return []
}
