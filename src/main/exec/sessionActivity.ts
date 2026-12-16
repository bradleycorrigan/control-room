import { findSessionTranscriptPath } from './transcripts'
import { readTail } from './handoffNote'
import { ACTIVITY_WINDOW_MS, eventsFromTail, type ActivityEvent } from './activityEvents'

// Read-only, tails only. How much of the file's end to read grows with the
// window: an hour of a busy session is well inside 512 KB, a day is not. A
// busier session just loses its oldest events.
const MAX_SESSIONS = 60
const MAX_WINDOW_MS = 24 * 60 * 60_000

function tailBytesFor(windowMs: number): number {
  if (windowMs <= 60 * 60_000) return 512 * 1024
  if (windowMs <= 4 * 60 * 60_000) return 2 * 1024 * 1024
  return 6 * 1024 * 1024
}

/** Events from the last `windowMs` (an hour by default) for each Claude session id. A session with no transcript gets an empty list. */
export function readSessionActivity(
  claudeSessionIds: string[],
  windowMs = ACTIVITY_WINDOW_MS,
  now = Date.now()
): Record<string, ActivityEvent[]> {
  const span = Number.isFinite(windowMs)
    ? Math.min(Math.max(windowMs, 60_000), MAX_WINDOW_MS)
    : ACTIVITY_WINDOW_MS
  const out: Record<string, ActivityEvent[]> = {}
  for (const id of claudeSessionIds.slice(0, MAX_SESSIONS)) {
    if (typeof id !== 'string' || !id) continue
    const path = findSessionTranscriptPath(id)
    out[id] = path ? eventsFromTail(readTail(path, tailBytesFor(span)), now, span) : []
  }
  return out
}
