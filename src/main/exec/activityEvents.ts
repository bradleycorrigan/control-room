// Pure helpers for the grid's Activity lanes: turn the tail of a session's
// transcript into a list of {at, kind} marks, and map a time onto a lane. No
// file access here, so scripts/verify-pure-logic.ts can run them as they are.

export type ActivityKind = 'tool' | 'edit' | 'reply' | 'prompt' | 'question'

export interface ActivityEvent {
  at: number
  kind: ActivityKind
  /** Tool name, on a tool or edit event: "Bash", "Read", "Edit". */
  tool?: string
  /** What the tool touched: a file path (last two folders cut off) or a command's first line. */
  detail?: string
  /** The tool call's id, which its result carries back. */
  id?: string
  /** A prompt's or reply's or question's first line. */
  text?: string
  /** Whether the call worked. Only set once its result has been read; absent while it runs. */
  ok?: boolean
  /** When the result came back. */
  resultAt?: number
}

/** The lanes' default window is the last hour. */
export const ACTIVITY_WINDOW_MS = 60 * 60_000

/** The most events kept per session, so a long window stays cheap to send. */
export const MAX_EVENTS = 3000

const EDIT_TOOLS = new Set(['Edit', 'MultiEdit', 'Write', 'NotebookEdit'])

interface Block {
  type?: string
  text?: string
  name?: string
  id?: string
  input?: Record<string, unknown>
  tool_use_id?: string
  is_error?: boolean
  content?: unknown
}

const DETAIL_MAX = 140

function firstLine(text: string): string {
  const line = text.trim().split('\n')[0]!.trim()
  return line.length > DETAIL_MAX ? line.slice(0, DETAIL_MAX - 1) + '…' : line
}

/** The file or command a tool call is about, in a few words. */
function detailOf(input: Record<string, unknown> | undefined): string | undefined {
  if (!input) return undefined
  for (const key of ['command', 'file_path', 'notebook_path', 'path', 'pattern', 'url', 'query']) {
    const v = input[key]
    if (typeof v === 'string' && v.trim()) {
      return key === 'file_path' || key === 'notebook_path' || key === 'path'
        ? v.split('/').slice(-2).join('/')
        : firstLine(v)
    }
  }
  return undefined
}

function questionOf(input: Record<string, unknown> | undefined): string | undefined {
  const qs = input?.questions
  if (!Array.isArray(qs)) return undefined
  const q = (qs[0] as { question?: unknown } | undefined)?.question
  return typeof q === 'string' && q.trim() ? firstLine(q) : undefined
}

function blocksOf(content: unknown): Block[] {
  return Array.isArray(content) ? (content as Block[]) : []
}

/**
 * What one transcript line adds to a lane. An assistant line can hold several
 * things at once (some words and two tool calls), so it returns a list. A user
 * line that only carries tool results is not you typing, so it returns none.
 */
export function classifyTranscriptLine(line: unknown): ActivityEvent[] {
  if (!line || typeof line !== 'object') return []
  const l = line as {
    type?: string
    timestamp?: string
    isMeta?: boolean
    message?: { content?: unknown }
  }
  const at = typeof l.timestamp === 'string' ? Date.parse(l.timestamp) : NaN
  if (!Number.isFinite(at)) return []
  const content = l.message?.content
  const out: ActivityEvent[] = []
  // One reply and one question per line, as before; each tool call is its own event.
  let said = false

  if (l.type === 'assistant') {
    for (const b of blocksOf(content)) {
      if (b.type === 'tool_use') {
        if (b.name === 'AskUserQuestion') {
          out.push({ at, kind: 'question', text: questionOf(b.input) })
        } else if (b.name && EDIT_TOOLS.has(b.name)) {
          out.push({ at, kind: 'edit', tool: b.name, detail: detailOf(b.input), id: b.id })
        } else {
          out.push({ at, kind: 'tool', tool: b.name, detail: detailOf(b.input), id: b.id })
        }
      } else if (b.type === 'text' && typeof b.text === 'string' && b.text.trim() && !said) {
        said = true
        // Words ending in a question mark are Claude waiting on you.
        out.push({
          at,
          kind: b.text.trim().endsWith('?') ? 'question' : 'reply',
          text: firstLine(b.text.trim().endsWith('?') ? lastParagraph(b.text) : b.text)
        })
      }
    }
  } else if (l.type === 'user' && !l.isMeta) {
    if (typeof content === 'string') {
      if (content.trim()) out.push({ at, kind: 'prompt', text: firstLine(content) })
    } else {
      const typed = blocksOf(content).find((b) => b.type === 'text' && b.text?.trim())
      if (typed) out.push({ at, kind: 'prompt', text: firstLine(typed.text!) })
    }
  }
  return out
}

/** The last paragraph of a message: where Claude puts its question. */
function lastParagraph(text: string): string {
  const parts = text.trim().split(/\n\s*\n/)
  return parts[parts.length - 1]!
}

/** A tool result that says whether its call worked. A refused or interrupted call is neither. */
function resultOutcome(b: Block): boolean | undefined {
  const raw = b.content
  const text =
    typeof raw === 'string'
      ? raw
      : Array.isArray(raw)
        ? (raw as Block[]).map((c) => (typeof c.text === 'string' ? c.text : '')).join('\n')
        : ''
  if (/^(The user doesn't want to proceed|\[Request interrupted)/.test(text.trim()))
    return undefined
  if (b.is_error === true || /^Exit code [1-9]/.test(text.trim())) return false
  return true
}

/** Tool results on one transcript line, by the id of the call they answer. */
export function toolResultsOf(line: unknown): Array<{ id: string; at: number; ok?: boolean }> {
  if (!line || typeof line !== 'object') return []
  const l = line as { type?: string; timestamp?: string; message?: { content?: unknown } }
  const at = typeof l.timestamp === 'string' ? Date.parse(l.timestamp) : NaN
  if (l.type !== 'user' || !Number.isFinite(at)) return []
  return blocksOf(l.message?.content)
    .filter((b) => b.type === 'tool_result' && typeof b.tool_use_id === 'string')
    .map((b) => ({ id: b.tool_use_id!, at, ok: resultOutcome(b) }))
}

/**
 * Marks from the last `windowMs` in a transcript tail, oldest first. The first
 * line of a tail is usually cut off mid-way and fails to parse; it is skipped.
 */
export function eventsFromTail(
  tail: string,
  now: number,
  windowMs = ACTIVITY_WINDOW_MS,
  maxEvents = MAX_EVENTS
): ActivityEvent[] {
  const out: ActivityEvent[] = []
  const results = new Map<string, { at: number; ok?: boolean }>()
  for (const raw of tail.split('\n')) {
    const text = raw.trim()
    if (!text) continue
    let parsed: unknown
    try {
      parsed = JSON.parse(text)
    } catch {
      continue
    }
    for (const ev of classifyTranscriptLine(parsed)) {
      if (ev.at >= now - windowMs && ev.at <= now) out.push(ev)
    }
    for (const r of toolResultsOf(parsed)) results.set(r.id, r)
  }
  for (const ev of out) {
    const r = ev.id ? results.get(ev.id) : undefined
    if (!r) continue
    ev.resultAt = r.at
    if (r.ok !== undefined) ev.ok = r.ok
  }
  out.sort((a, b) => a.at - b.at)
  // A very busy day keeps its newest events.
  return out.length > maxEvents ? out.slice(out.length - maxEvents) : out
}

/** Where a time sits along a lane: 0 is the left edge (a window ago), 1 is now. */
export function timeToFraction(at: number, now: number, windowMs = ACTIVITY_WINDOW_MS): number {
  return Math.min(1, Math.max(0, (at - (now - windowMs)) / windowMs))
}

/** The axis labels: every 15 minutes, "-60m" to "now". */
export function axisTicks(
  windowMs = ACTIVITY_WINDOW_MS
): Array<{ label: string; fraction: number }> {
  const out: Array<{ label: string; fraction: number }> = []
  const totalMin = windowMs / 60_000
  for (let m = totalMin; m >= 0; m -= 15) {
    out.push({ label: m === 0 ? 'now' : `-${m}m`, fraction: (totalMin - m) / totalMin })
  }
  return out
}
