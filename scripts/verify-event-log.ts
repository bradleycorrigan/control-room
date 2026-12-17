// Checks for the event log (src/main/engine/eventLog.ts), with no Electron.
// Run: npx tsx scripts/verify-event-log.ts

import { appendFileSync, mkdtempSync, readFileSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  MAX_LINE_BYTES,
  appendEvent,
  configureEventLog,
  eventsSince,
  handledForDay,
  handledFromEvents,
  inboxItemsFromEvents,
  lineOf,
  onEvent,
  readDay,
  type LogEvent
} from '../src/main/engine/eventLog'
import { dayKey } from '../src/main/days'

let failures = 0
function check(name: string, ok: boolean, detail = ''): void {
  if (!ok) failures++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : ` - ${detail}`}`)
}

const dir = mkdtempSync(join(tmpdir(), 'cr-events-'))
configureEventLog(() => dir)

// Round trip, on a day far from today so nothing is cached as "today".
const at = new Date(2026, 5, 10, 12, 0, 0).getTime()
const heard: string[] = []
onEvent((e) => heard.push(e.type))
const first = appendEvent({ type: 'proposal.made', actor: 'app', proposalId: 'p1', title: 'T', at })
check(
  'an appended event is returned with an id and its time',
  Boolean(first?.id) && first?.at === at
)
appendEvent({
  type: 'session.finished',
  actor: 'session',
  sessionId: 's1',
  detail: 'done',
  at: at + 1
})
const day = readDay('2026-06-10')
check(
  'it reads back in order',
  day.length === 2 && day[0].type === 'proposal.made' && day[1].detail === 'done',
  JSON.stringify(day)
)
check('a listener hears each append', heard.join(',') === 'proposal.made,session.finished')
check('a day with no file reads as empty', readDay('2026-06-11').length === 0)
check('a bad date reads as empty', readDay('../etc').length === 0)

// A corrupt line is skipped, the rest still reads.
const file = join(dir, 'events', '2026-06-10.jsonl')
appendFileSync(file, '{"id":"x","at":\n')
appendFileSync(file, 'not json at all\n')
appendFileSync(
  file,
  JSON.stringify({ id: 'z', at: at + 2, type: 'chief.note', actor: 'app' }) + '\n'
)
const reread = readDay('2026-06-10')
check(
  'a corrupt line is skipped and the lines after it read',
  reread.length === 3 && reread[2].id === 'z',
  String(reread.length)
)

// A line stays under 4 KB.
const big = lineOf({
  id: 'b',
  at,
  type: 'proposal.made',
  actor: 'app',
  title: 'x'.repeat(5000),
  detail: 'y'.repeat(5000),
  data: { blob: 'z'.repeat(20000) }
})
check(
  'a huge event is clipped under 4 KB',
  Buffer.byteLength(big) <= MAX_LINE_BYTES,
  String(Buffer.byteLength(big))
)
const parsedBig = JSON.parse(big) as LogEvent
check('its detail is clipped to about 300 characters', (parsedBig.detail ?? '').length <= 300)
check('its large data is dropped', parsedBig.data === undefined)
const smallData = JSON.parse(
  lineOf({ id: 's', at, type: 'proposal.made', actor: 'app', data: { a: 1 } })
) as LogEvent
check('small data is kept', smallData.data?.a === 1)

// Today's events are cached and updated on append.
const now = Date.now()
appendEvent({ type: 'you.asked_chief', actor: 'you', detail: 'hello' })
const today = dayKey(new Date(now))
const t1 = readDay(today).length
appendEvent({ type: 'you.asked_chief', actor: 'you', detail: 'again' })
check('today is updated on append', readDay(today).length === t1 + 1 && t1 >= 1)

// Day files split at the app's day boundary (local midnight, as dayKey).
const late = new Date(2026, 5, 20, 23, 59, 59).getTime()
const early = new Date(2026, 5, 21, 0, 0, 1).getTime()
appendEvent({ type: 'chief.note', actor: 'app', at: late })
appendEvent({ type: 'chief.note', actor: 'app', at: early })
check(
  'events either side of midnight land in two files',
  readDay('2026-06-20').length === 1 &&
    readDay('2026-06-21').length === 1 &&
    readdirSync(join(dir, 'events')).includes('2026-06-21.jsonl')
)
check(
  'eventsSince reads across the day files',
  eventsSince(late, early + 10).length === 2,
  String(eventsSince(late, early + 10).length)
)

// Done today: several events for one proposal become one row with the newest state.
const ev = (over: Partial<LogEvent> & Pick<LogEvent, 'type' | 'at'>): LogEvent => ({
  id: `${over.type}-${over.at}`,
  actor: 'you',
  ...over
})
const events: LogEvent[] = [
  ev({ type: 'proposal.made', at: 1, proposalId: 'a', title: 'A' }),
  ev({
    type: 'proposal.failed',
    at: 2,
    proposalId: 'a',
    title: 'A',
    data: { action: 'send', line: 'Failed: no pane' }
  }),
  ev({
    type: 'proposal.ran',
    at: 3,
    proposalId: 'a',
    title: 'A',
    sessionId: 's1',
    data: { action: 'send', line: 'Sent to A', asked: true }
  }),
  ev({
    type: 'proposal.skipped',
    at: 4,
    proposalId: 'b',
    title: 'B',
    data: { action: 'nudge', line: 'Skipped · B' }
  }),
  ev({
    type: 'proposal.ran',
    at: 5,
    proposalId: 'c',
    title: 'C',
    data: { action: 'ship', line: 'Shipped C' }
  }),
  ev({ type: 'proposal.reopened', at: 6, proposalId: 'c', title: 'C' }),
  ev({
    type: 'proposal.ran',
    at: 7,
    proposalId: 'd',
    title: 'D',
    data: { action: 'start', line: 'Started D' }
  }),
  ev({
    type: 'proposal.undone',
    at: 8,
    proposalId: 'd',
    title: 'D',
    data: { action: 'start', line: 'Undone · D' }
  })
]
const rows = handledFromEvents(events)
check(
  'one row per proposal',
  rows.map((r) => r.id).join(',') === 'a,b,d',
  rows.map((r) => r.id).join(',')
)
const a = rows.find((r) => r.id === 'a')
check(
  'it has the newest state, wording and session',
  a?.state === 'sent' &&
    a.line === 'Sent to A' &&
    a.sessionId === 's1' &&
    a.asked === true &&
    a.at === 3,
  JSON.stringify(a)
)
check('a skipped card is a skipped row', rows.find((r) => r.id === 'b')?.state === 'skipped')
check('a reopened card leaves no row', !rows.some((r) => r.id === 'c'))
check('an undone card shows its undone line', rows.find((r) => r.id === 'd')?.line === 'Undone · D')
check(
  'rows run oldest first',
  rows.every((r, i) => i === 0 || rows[i - 1].at <= r.at)
)

// Days before the log existed fall back to the old record; a proposal the log heard of is not doubled.
const legacy = [
  {
    id: 'old',
    at: 0,
    action: 'ask',
    title: 'Old',
    line: 'Old row',
    sessionId: null,
    state: 'sent' as const
  },
  {
    id: 'a',
    at: 2,
    action: 'send',
    title: 'A',
    line: 'stale',
    sessionId: null,
    state: 'failed' as const
  }
]
const merged = handledForDay(events, legacy)
check(
  'old rows the log never heard of are kept, and the log wins for the rest',
  merged.map((r) => r.id).join(',') === 'old,a,b,d' &&
    merged.find((r) => r.id === 'a')?.line === 'Sent to A',
  merged.map((r) => r.id).join(',')
)
check('with no events the old record is the answer', handledForDay([], legacy).length === 2)

// The brief reads session and pull request events as Inbox rows.
const items = inboxItemsFromEvents([
  ev({ type: 'session.asked', at: 10, sessionId: 's1', title: 'S', detail: 'Which one?' }),
  ev({
    type: 'pr.changed',
    at: 11,
    title: 'PR',
    detail: 'ok',
    data: {
      prNumber: 5,
      url: 'https://github.com/a/b/pull/5',
      checks: 'passing',
      review: 'approved'
    }
  }),
  ev({ type: 'proposal.made', at: 12 })
])
check(
  'session and pull request events become rows; others do not',
  items.length === 2 &&
    items[0].kind === 'question' &&
    items[1].kind === 'pr' &&
    items[1].prNumber === 5 &&
    items[1].prChecks === 'passing' &&
    items[1].prReview === 'approved'
)

check(
  'each file is one JSON object per line',
  readFileSync(file, 'utf8').split('\n').filter(Boolean).length === 5
)

console.log(
  failures === 0 ? '\nall event log checks passed' : `\n${failures} event log check(s) failed`
)
process.exit(failures === 0 ? 0 : 1)
