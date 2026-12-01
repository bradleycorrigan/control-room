import { findSessionTranscriptPath } from './transcripts'
import { readTail } from './handoffNote'
import { ACTIVITY_WINDOW_MS, eventsFromTail, type ActivityEvent } from './activityEvents'

// Read-only, tails only. An hour of a busy session is well inside this; a
// longer one just loses its oldest marks.
const ACTIVITY_TAIL_BYTES = 512 * 1024
const MAX_SESSIONS = 60

/** Marks from the last hour for each Claude session id. A session with no transcript gets an empty list. */
export function readSessionActivity(
  claudeSessionIds: string[],
  now = Date.now()
): Record<string, ActivityEvent[]> {
  const out: Record<string, ActivityEvent[]> = {}
  for (const id of claudeSessionIds.slice(0, MAX_SESSIONS)) {
    if (typeof id !== 'string' || !id) continue
    const path = findSessionTranscriptPath(id)
    out[id] = path
      ? eventsFromTail(readTail(path, ACTIVITY_TAIL_BYTES), now, ACTIVITY_WINDOW_MS)
      : []
  }
  return out
}
