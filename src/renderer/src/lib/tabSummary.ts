import type { LiveSession, SessionStatus } from '../../../main/store/types'
import { statusWord } from './statusWords'

/** A tab's name, wherever open tabs are listed: the strip and the sidebar. */
export function tabTitle(session: LiveSession): string {
  return session.record?.title ?? session.agentName ?? session.cwd.split('/').pop() ?? session.cwd
}

// What a folded group's label says about the tabs it hides: the status that
// most wants you, first. Statuses below these aren't worth a dot.
const LOUDEST: SessionStatus[] = ['needs_attention', 'errored', 'ready', 'idle', 'done', 'working']

export function loudestStatus(sessions: LiveSession[]): SessionStatus | null {
  for (const status of LOUDEST) if (sessions.some((s) => s.status === status)) return status
  return null
}

/** "1 needs an answer, 1 working": each status word once, with how many. */
export function statusSummary(sessions: LiveSession[]): string {
  const counts = new Map<string, number>()
  for (const s of sessions) {
    const word = statusWord(s.status)
    counts.set(word, (counts.get(word) ?? 0) + 1)
  }
  return [...counts].map(([word, n]) => `${n} ${word}`).join(', ')
}

/**
 * The ⌘ number that jumps to a tab: its place for the first eight, and ⌘9
 * for the last once there are more than eight, as in a browser. (⌘9 always
 * reaches the last tab, but two tabs read 1 and 2, not 1 and 9.)
 */
export function tabShortcut(key: string, visibleKeys: string[]): number | null {
  const i = visibleKeys.indexOf(key)
  if (i < 0) return null
  if (i < 8) return i + 1
  return i === visibleKeys.length - 1 ? 9 : null
}
