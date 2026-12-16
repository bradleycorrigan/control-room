import type { LiveSession } from '../../../main/store/types'

/**
 * Whether a session belongs in the sidebar's "needs you" box. A question
 * always does. A finished turn does until you've read it, and never once the
 * session is marked done: it has nothing left to ask of you. The palette's
 * launchpad uses the same rule.
 */
export function needsYou(s: LiveSession): boolean {
  if (s.status === 'needs_attention') return true
  if (s.status !== 'ready' && s.status !== 'done') return false
  return s.unread && !s.record?.archivedAt
}
