import type { LiveSession, SessionStatus } from '../../../main/store/types'

/** How a finished session stays "your turn" before it drops to the small tiles. */
export const DONE_STAYS_YOURS_MS = 30 * 60_000

/** How much a session needs you, which sets its tile size. */
export type TileKind = 'needs' | 'turn' | 'working' | 'rest'

/** The grid shows what is running. A stopped or missing session is not. */
export function isLiveStatus(status: SessionStatus): boolean {
  return status !== 'stopped' && status !== 'missing'
}

export function tileKind(status: SessionStatus, activityAt: number | null, now: number): TileKind {
  if (status === 'needs_attention') return 'needs'
  if (status === 'ready' || status === 'idle') return 'turn'
  if (status === 'done' && activityAt !== null && now - activityAt <= DONE_STAYS_YOURS_MS) {
    return 'turn'
  }
  if (status === 'working') return 'working'
  return 'rest'
}

const KIND_RANK: Record<TileKind, number> = { needs: 0, turn: 1, working: 2, rest: 3 }

/** Live sessions only: needs you, your turn, working, the rest; then most recent first. */
export function orderForGrid(sessions: LiveSession[], now: number): LiveSession[] {
  return sessions
    .filter((s) => isLiveStatus(s.status))
    .map((s) => ({ s, rank: KIND_RANK[tileKind(s.status, s.activityAt, now)] }))
    .sort((a, b) => a.rank - b.rank || (b.s.activityAt ?? 0) - (a.s.activityAt ?? 0))
    .map((x) => x.s)
}
