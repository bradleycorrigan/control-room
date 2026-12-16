import type { LiveSession } from '../../../main/store/types'

/**
 * Whether a session belongs in the sidebar's "needs you" box. A question
 * always does. An unread session does until you open it (a finished turn, or one
 * you marked unread), and never once the session is marked done. The palette's
 * launchpad uses the same rule.
 */
export function needsYou(s: LiveSession): boolean {
  if (s.status === 'needs_attention') return true
  // Same flag the sidebar dot reads, whatever the status: a session you marked
  // unread by hand can be stopped, idle or working.
  return s.unread && !s.record?.archivedAt
}
