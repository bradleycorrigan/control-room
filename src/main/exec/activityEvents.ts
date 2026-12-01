// Pure helpers for the grid's Activity lanes: turn the tail of a session's
// transcript into a list of {at, kind} marks, and map a time onto a lane. No
// file access here, so scripts/verify-pure-logic.ts can run them as they are.

export type ActivityKind = 'tool' | 'edit' | 'reply' | 'prompt' | 'question'

export interface ActivityEvent {
  at: number
  kind: ActivityKind
}

/** The lanes show the last hour. */
export const ACTIVITY_WINDOW_MS = 60 * 60_000

const EDIT_TOOLS = new Set(['Edit', 'MultiEdit', 'Write', 'NotebookEdit'])

interface Block {
  type?: string
  text?: string
  name?: string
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
  const kinds = new Set<ActivityKind>()

  if (l.type === 'assistant') {
    for (const b of blocksOf(content)) {
      if (b.type === 'tool_use') {
        if (b.name === 'AskUserQuestion') kinds.add('question')
        else if (b.name && EDIT_TOOLS.has(b.name)) kinds.add('edit')
        else kinds.add('tool')
      } else if (b.type === 'text' && typeof b.text === 'string' && b.text.trim()) {
        // Words ending in a question mark are Claude waiting on you.
        kinds.add(b.text.trim().endsWith('?') ? 'question' : 'reply')
      }
    }
  } else if (l.type === 'user' && !l.isMeta) {
    if (typeof content === 'string') {
      if (content.trim()) kinds.add('prompt')
    } else if (blocksOf(content).some((b) => b.type === 'text' && b.text?.trim())) {
      kinds.add('prompt')
    }
  }
  return [...kinds].map((kind) => ({ at, kind }))
}

/**
 * Marks from the last `windowMs` in a transcript tail, oldest first. The first
 * line of a tail is usually cut off mid-way and fails to parse; it is skipped.
 */
export function eventsFromTail(
  tail: string,
  now: number,
  windowMs = ACTIVITY_WINDOW_MS
): ActivityEvent[] {
  const out: ActivityEvent[] = []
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
  }
  return out.sort((a, b) => a.at - b.at)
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
