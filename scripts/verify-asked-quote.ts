// Node-only check of the rule that decides whether an explicit ask runs without a tap.
import { quoteMatches, isTypedByUser } from '../src/main/engine/askedQuote'
import { withHandled, type HandledRecord } from '../src/main/days'
import { historyLine, type Proposal } from '../src/main/engine/proposals'

let failed = 0
const eq = (name: string, got: unknown, want: unknown): void => {
  if (got !== want) {
    failed++
    console.error(`FAIL ${name}: got ${String(got)}, want ${String(want)}`)
  }
}

const msg = 'Please ship the Idle session now, and then tell me about  the rest.'
eq('exact phrase', quoteMatches('ship the Idle session now', msg), true)
eq('case and spacing ignored', quoteMatches('  SHIP the idle   session ', msg), true)
eq('phrase across the double space', quoteMatches('tell me about the rest.', msg), true)
eq('not in the message', quoteMatches('merge all the prs', msg), false)
eq('two words is too short', quoteMatches('ship the', msg), false)
eq('words out of order', quoteMatches('session idle the ship', msg), false)
eq('short message quoted whole', quoteMatches('Ship it', 'ship it'), true)
eq('short message partly quoted', quoteMatches('ship', 'ship it'), false)
eq('empty quote', quoteMatches('', msg), false)
eq('no message', quoteMatches('ship the idle session', null), false)
eq('not a string', quoteMatches(42, msg), false)
eq('app note is not typed by the user', isTypedByUser('[Control Room] watch fired'), false)
eq('plain message is', isTypedByUser('ship it'), true)

const rec = (id: string, at: number): HandledRecord => ({
  id,
  at,
  action: 'send',
  title: 't',
  line: 'l',
  sessionId: null,
  state: 'sent'
})
let day = withHandled(undefined, 'a', rec('a', 2))
day = withHandled(day, 'b', rec('b', 1))
eq('handled kept oldest first', day.handled?.map((r) => r.id).join(), 'b,a')
day = withHandled(day, 'a', { ...rec('a', 3), line: 'new' })
eq('same id replaces', day.handled?.length, 2)
eq('removing by id', withHandled(day, 'a', null).handled?.length, 1)

const p = (over: Partial<Proposal>): Proposal =>
  ({ id: 'x', action: 'ship', title: 'Idle', state: 'sent', ...over }) as Proposal
eq(
  'sent line has no tick',
  historyLine(p({ result: 'Shipped Idle: PR #4' })),
  'Shipped Idle: PR #4'
)
eq(
  'failed keeps its label',
  historyLine(p({ state: 'failed', result: 'Failed: commit' })),
  'Failed: commit'
)
eq(
  'failed gets a word',
  historyLine(p({ state: 'failed', result: 'no files' })),
  'Failed: no files'
)
eq('failed with no result', historyLine(p({ state: 'failed' })), 'Failed: ship')
eq('skipped', historyLine(p({ state: 'skipped' })), 'Skipped · Idle')

if (failed) process.exit(1)
console.log('asked-quote: ok')
