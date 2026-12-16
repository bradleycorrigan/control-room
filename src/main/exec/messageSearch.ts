// Pure matching for message search: which messages hold every word of a
// query, how they rank, and the one-line snippet shown for each. No file or
// Electron access, so scripts/verify-message-search.ts can check it.

/** One thing said in a session: your message or Claude's reply. */
export interface IndexedMessage {
  id: string
  role: 'user' | 'assistant'
  /** The words with every run of whitespace squashed to one space. */
  flat: string
  /** `flat` in lower case, made once when the message is indexed. */
  lower: string
  /** When it was said, in epoch milliseconds; 0 when the transcript gave none. */
  at: number
}

/** [start, end) character ranges, in order, never touching. */
export type SnippetRange = [number, number]

export interface Snippet {
  text: string
  ranges: SnippetRange[]
}

export const MIN_QUERY = 3

/** The words of a query, lower case, each once. Empty when the query is too short. */
export function queryWords(query: string): string[] {
  const flat = query.trim().toLowerCase().replace(/\s+/g, ' ')
  if (flat.length < MIN_QUERY) return []
  return [...new Set(flat.split(' '))]
}

/** The whole query as one phrase: the words in order with single spaces. */
export const queryPhrase = (query: string): string =>
  query.trim().toLowerCase().replace(/\s+/g, ' ')

export function toIndexed(
  id: string,
  role: 'user' | 'assistant',
  text: string,
  at: string | null
): IndexedMessage | null {
  const flat = text.replace(/\s+/g, ' ').trim()
  if (!flat) return null
  const ms = at ? Date.parse(at) : NaN
  return { id, role, flat, lower: flat.toLowerCase(), at: Number.isFinite(ms) ? ms : 0 }
}

/** 0 when the message lacks a word, 1 when it holds all of them, 2 when it holds the whole phrase. */
export function matchKind(m: IndexedMessage, words: string[], phrase: string): 0 | 1 | 2 {
  for (const w of words) if (!m.lower.includes(w)) return 0
  return words.length > 1 && !m.lower.includes(phrase) ? 1 : 2
}

/** Whole-phrase matches first, then newer first. Negative when `a` comes first. */
export function rankHits(a: { kind: number; at: number }, b: { kind: number; at: number }): number {
  return b.kind - a.kind || b.at - a.at
}

const SNIPPET_BEFORE = 36
const SNIPPET_LENGTH = 120

/**
 * A one-line window of the message around the first match, with the matched
 * words marked. Cut at spaces, with an ellipsis where text was left out.
 */
export function snippetFor(m: IndexedMessage, words: string[], phrase: string): Snippet {
  const phraseAt = words.length > 1 ? m.lower.indexOf(phrase) : -1
  let first = phraseAt
  if (first < 0) {
    first = m.lower.length
    for (const w of words) {
      const i = m.lower.indexOf(w)
      if (i >= 0 && i < first) first = i
    }
  }
  let start = Math.max(0, first - SNIPPET_BEFORE)
  if (start > 0) {
    const space = m.flat.indexOf(' ', start)
    if (space >= 0 && space < first) start = space + 1
  }
  let end = Math.min(m.flat.length, start + SNIPPET_LENGTH)
  if (end < m.flat.length) {
    const space = m.flat.lastIndexOf(' ', end)
    if (space > first) end = space
  }
  const lead = start > 0 ? '…' : ''
  const body = m.flat.slice(start, end)
  const text = `${lead}${body}${end < m.flat.length ? '…' : ''}`
  const lowerBody = m.lower.slice(start, end)
  const ranges: SnippetRange[] = []
  for (const w of words) {
    for (let i = lowerBody.indexOf(w); i >= 0; i = lowerBody.indexOf(w, i + w.length))
      ranges.push([lead.length + i, lead.length + i + w.length])
  }
  ranges.sort((a, b) => a[0] - b[0])
  const merged: SnippetRange[] = []
  for (const r of ranges) {
    const last = merged[merged.length - 1]
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1])
    else merged.push([r[0], r[1]])
  }
  return { text, ranges: merged }
}
