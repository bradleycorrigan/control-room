import type { ChiefMessage } from '../../../main/engine/chiefLogic'
import type { Proposal } from '../../../main/engine/proposals'
import type { ReviewGroup } from '../state/useReviewQueue'

/** One session's thread reply, finished work and drafted actions, which would otherwise be separate cards. */
export interface MergedSession {
  thread: ChiefMessage
  group: ReviewGroup
  props: Proposal[]
}

/**
 * A session with a thread reply and finished work is one item, whatever else
 * it has. Keyed by session id. A failed delivery stays its own thread card.
 * The Chief sidebar and the queue both read it, so they agree on what "one
 * session" means.
 */
export function mergeSessionCards(
  threads: ChiefMessage[],
  proposals: Proposal[],
  groups: ReviewGroup[]
): Map<string, MergedSession> {
  const groupOf = new Map(groups.map((g) => [g.sessionId, g]))
  const merged = new Map<string, MergedSession>()
  for (const m of threads) {
    const d = m.delivery
    const group = d && groupOf.get(d.sessionId)
    if (d && group && d.state !== 'failed')
      merged.set(d.sessionId, {
        thread: m,
        group,
        props: proposals.filter((p) => p.sessionId === d.sessionId)
      })
  }
  return merged
}
