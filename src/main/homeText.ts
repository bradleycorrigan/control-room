// Text rules for Home: the Terminal look's lines and the /ask line in Notes.
// Pure, so scripts/verify-home-phase2.ts can check them.

import type { LineStatus } from './days'

const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']

/** The terminal marker for a line: ticked, running a session, or open. */
export function termMarker(done: boolean, status: LineStatus | null): string {
  if (done) return '[x]'
  return status ? '[●]' : '[ ]'
}

/** `── tue 16 dec ───── [c] copy for standup`, filled out to `cols` characters. */
export function termHeader(date: Date, cols: number): string {
  const left = `── ${WEEKDAYS[date.getDay()]} ${date.getDate()} ${MONTHS[date.getMonth()]} `
  const right = ' [c] copy for standup'
  const fill = Math.max(3, cols - left.length - right.length)
  return `${left}${'─'.repeat(fill)}${right}`
}

/** A rule with a label: `── NOTES ─────────`. */
export function termRule(label: string, cols: number): string {
  const left = `── ${label} `
  return `${left}${'─'.repeat(Math.max(3, cols - left.length))}`
}

/** Text, dot leaders, then a word, in exactly `cols` characters (text cut with … if it must be). */
export function termLeader(text: string, word: string, cols: number): string {
  const right = word ? ` ${word}` : ''
  const room = Math.max(4, cols - right.length)
  let left = text.replace(/\s+/g, ' ').trim()
  if (left.length > room - 4) left = `${left.slice(0, Math.max(1, room - 5))}…`
  if (!word) return left
  const dots = Math.max(2, room - left.length - 2)
  return `${left} ${'·'.repeat(dots)}${right}`
}

/** The question in a Notes line that starts with `/ask `, or null. */
export function parseAsk(line: string): string | null {
  const m = /^\/ask\s+(\S.*)$/.exec(line.trimStart())
  return m ? m[1].trim() : null
}

/** The hint shown while a Notes line is a bare `/` or the start of `/ask`. */
export function slashHint(line: string): string | null {
  const t = line.trimStart()
  if (t === '/' || (t.length > 1 && '/ask'.startsWith(t) && !t.includes(' ')))
    return '/ask a question about your sessions'
  return null
}

/** The line of `text` the caret is on, with where it starts. */
export function lineAt(text: string, caret: number): { line: string; start: number } {
  const start = caret === 0 ? 0 : text.lastIndexOf('\n', caret - 1) + 1
  const end = text.indexOf('\n', caret)
  return { line: text.slice(start, end === -1 ? text.length : end), start }
}
