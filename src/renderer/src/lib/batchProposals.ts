// Display grouping for the chief's cards: many of the same action, made in one
// go, show as one batch card. Pure (types only from main), so
// scripts/verify-batch-proposals.ts runs it as it is.

import type { Proposal, ProposalAction } from '../../../main/engine/proposals'

/** Only actions whose card means the same thing for every session. Send, reply, ship and the rest need their own words or a look first. */
export const BATCH_ACTIONS: readonly ProposalAction[] = ['close', 'clean-up', 'nudge']
/** Fewer than this stay single cards. */
export const BATCH_MIN = 3
/** Cards made this close together, one after another, are one burst. */
export const BATCH_GAP_MS = 2 * 60_000

export interface Batch {
  /** Stable while the first card stands: the action and that card's id. */
  key: string
  action: ProposalAction
  /** Oldest first. */
  members: Proposal[]
}

export interface Split {
  batches: Batch[]
  /** Everything not in a batch, in the order given. */
  rest: Proposal[]
}

/** The chief made it, you have not touched it, and it is a plain open card. */
function eligible(p: Proposal): boolean {
  return (
    p.byChief === true &&
    p.drafted === 'model' &&
    p.state === 'open' &&
    !p.running &&
    !p.inBrief &&
    Boolean(p.sessionId) &&
    BATCH_ACTIONS.includes(p.action)
  )
}

/** A nudge says its own words, so only identical words are one batch. */
const groupOf = (p: Proposal): string =>
  p.action === 'nudge' ? `${p.action}\n${p.payload}` : p.action

/**
 * Splits the waiting cards into batches and the rest. A batch is 3 or more
 * eligible cards with the same action (and, for a nudge, the same words), each
 * made within `gapMs` of the one before. `skip` keeps a card out of every batch.
 */
export function batchProposals(
  list: Proposal[],
  skip: (p: Proposal) => boolean = () => false,
  gapMs: number = BATCH_GAP_MS
): Split {
  const byGroup = new Map<string, Proposal[]>()
  for (const p of list) {
    if (!eligible(p) || skip(p)) continue
    const g = groupOf(p)
    byGroup.set(g, [...(byGroup.get(g) ?? []), p])
  }
  const batches: Batch[] = []
  const inBatch = new Set<string>()
  for (const cards of byGroup.values()) {
    const sorted = [...cards].sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))
    let burst: Proposal[] = []
    const close = (): void => {
      if (burst.length >= BATCH_MIN) {
        batches.push({
          key: `${burst[0].action}:${burst[0].id}`,
          action: burst[0].action,
          members: burst
        })
        for (const p of burst) inBatch.add(p.id)
      }
      burst = []
    }
    for (const p of sorted) {
      if (burst.length > 0 && p.createdAt - burst[burst.length - 1].createdAt > gapMs) close()
      burst.push(p)
    }
    close()
  }
  batches.sort((a, b) => a.members[0].createdAt - b.members[0].createdAt)
  return { batches, rest: list.filter((p) => !inBatch.has(p.id)) }
}
