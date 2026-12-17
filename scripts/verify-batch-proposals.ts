// Checks for which of the chief's cards show as one batch (src/renderer/src/lib/batchProposals.ts).
// Run: npx tsx scripts/verify-batch-proposals.ts

import { batchProposals } from '../src/renderer/src/lib/batchProposals'
import type { Proposal, ProposalAction } from '../src/main/engine/proposals'

let failures = 0
function check(name: string, ok: boolean, detail = ''): void {
  if (!ok) {
    failures++
    console.error(`FAIL ${name}${detail ? `: ${detail}` : ''}`)
  }
}

const T0 = 1_700_000_000_000
const MIN = 60_000
let n = 0
function card(action: ProposalAction, at: number, over: Partial<Proposal> = {}): Proposal {
  n++
  return {
    id: `p${n}`,
    action,
    target: `s${n}`,
    sessionId: `s${n}`,
    title: `Session ${n}`,
    dot: 'idle',
    what: 'x',
    payload: `Close Session ${n}.`,
    reason: '',
    covers: [],
    createdAt: at,
    manual: true,
    drafted: 'model',
    state: 'open',
    byChief: true,
    ...over
  }
}
const many = (
  action: ProposalAction,
  k: number,
  at = T0,
  over: Partial<Proposal> = {}
): Proposal[] => Array.from({ length: k }, (_, i) => card(action, at + i * 1000, over))

// Three or more of one action in a burst: one batch.
let r = batchProposals(many('close', 5))
check(
  '5 closes in a burst are one batch',
  r.batches.length === 1 && r.batches[0].members.length === 5 && r.rest.length === 0
)
r = batchProposals(many('clean-up', 3))
check('3 is enough', r.batches.length === 1)
r = batchProposals(many('close', 2))
check('2 stay single', r.batches.length === 0 && r.rest.length === 2)

// Never across actions.
r = batchProposals([...many('close', 2), ...many('clean-up', 2)])
check(
  '2 closes and 2 clean-ups are not a batch of 4',
  r.batches.length === 0 && r.rest.length === 4
)
r = batchProposals([...many('close', 3), ...many('clean-up', 3)])
check(
  '3 and 3 are two batches',
  r.batches.length === 2 && r.batches.every((b) => b.members.length === 3)
)

// Actions that need their own words never batch.
for (const a of ['send', 'reply', 'ship', 'merge', 'fix', 'ticket', 'start', 'ask'] as const) {
  r = batchProposals(many(a, 5))
  check(`${a} never batches`, r.batches.length === 0 && r.rest.length === 5)
}

// Cards you typed, or drafted by the template, stay single.
r = batchProposals(many('close', 5, T0, { byChief: false, drafted: 'you' }))
check('user-typed cards never batch', r.batches.length === 0)
r = batchProposals(many('close', 5, T0, { byChief: undefined, drafted: 'template' }))
check('template cards never batch', r.batches.length === 0)

// Not open, or running: left alone.
r = batchProposals([...many('close', 3), ...many('close', 2, T0, { state: 'failed' })])
check(
  'failed cards stay single, with their error',
  r.batches[0]?.members.length === 3 && r.rest.length === 2
)
r = batchProposals(many('close', 3, T0, { running: true }))
check('a running card is not batched', r.batches.length === 0)

// Bursts.
const first = many('close', 3, T0)
const second = many('close', 3, T0 + 60 * MIN)
r = batchProposals([...first, ...second])
check(
  'two bursts an hour apart are two batches',
  r.batches.length === 2 && r.batches.every((b) => b.members.length === 3)
)
const chain = Array.from({ length: 6 }, (_, i) => card('close', T0 + i * 90_000))
r = batchProposals(chain)
check(
  'a chain of cards each under 2 minutes apart is one burst',
  r.batches.length === 1 && r.batches[0].members.length === 6
)
r = batchProposals([card('close', T0), card('close', T0 + 10 * MIN), card('close', T0 + 20 * MIN)])
check('three cards ten minutes apart are not a burst', r.batches.length === 0)

// Nudges: only the same words.
const same = many('nudge', 3, T0, { payload: 'Still on this?' })
r = batchProposals(same)
check('3 nudges with identical words batch', r.batches.length === 1)
r = batchProposals(many('nudge', 3))
check('3 nudges with their own words do not', r.batches.length === 0)

// skip keeps a card out; the rest keep their order.
const five = many('close', 5)
r = batchProposals(five, (p) => p.id === five[0].id)
check('skip leaves a card out', r.batches[0]?.members.length === 4 && r.rest[0]?.id === five[0].id)
const mixed = [five[0], card('send', T0), ...five.slice(1)]
r = batchProposals(mixed)
check('rest keeps the given order', r.rest.map((p) => p.action).join() === 'send')

// A batch key follows its first card.
r = batchProposals(five)
check('the key is the action and the first card', r.batches[0].key === `close:${five[0].id}`)

if (failures > 0) {
  console.error(`${failures} failed`)
  process.exit(1)
}
console.log('batch proposals: all checks passed')
