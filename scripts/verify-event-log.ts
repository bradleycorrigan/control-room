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
  handledAcrossDays,
  handledFromEvents,
  windowDays,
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

// ---- Done today across days -------------------------------------------------
{
  const D = (day: number, hour: number): number => new Date(2026, 6, day, hour, 0, 0).getTime()
  const key = (day: number): string => dayKey(new Date(2026, 6, day, 12))
  const card = (type: string, id: string, at: number, line = ''): LogEvent =>
    ({
      id: `${id}-${type}-${at}`,
      at,
      type,
      actor: 'you',
      proposalId: id,
      title: `Card ${id}`,
      data: { action: 'start', line }
    }) as LogEvent
  const byDay = new Map<string, LogEvent[]>()
  const put = (day: number, e: LogEvent): void => {
    byDay.set(key(day), [...(byDay.get(key(day)) ?? []), e])
  }
  // a: run on the 1st, undone on the 3rd. b: run on the 1st, still run. c: skipped on the 1st, put back on the 2nd.
  // d: skipped on the 1st, run on the 2nd. e: undone on the 3rd, run before the window.
  put(1, card('proposal.ran', 'a', D(1, 9), 'Started A'))
  put(3, card('proposal.undone', 'a', D(3, 9), 'Undone · Card a'))
  put(1, card('proposal.ran', 'b', D(1, 10), 'Started B'))
  put(1, card('proposal.skipped', 'c', D(1, 11)))
  put(2, card('proposal.reopened', 'c', D(2, 9)))
  put(1, card('proposal.skipped', 'd', D(1, 12)))
  put(2, card('proposal.ran', 'd', D(2, 10), 'Started D'))
  put(3, card('proposal.undone', 'e', D(3, 11), 'Undone · Card e'))
  const read = (day: string): LogEvent[] => byDay.get(day) ?? []
  const now = D(3, 15)
  const show = (rows: { id: string; line: string }[]): string =>
    rows.map((r) => `${r.id}:${r.line}`).join('|')
  const d1 = handledAcrossDays(key(1), read, [], now)
  check(
    'the day a card ran lists it with its latest state: undone shows as undone',
    show(d1) === 'a:Undone · Card a|b:Started B',
    show(d1)
  )
  check(
    'its time is when it ran, not when it was undone',
    d1.find((r) => r.id === 'a')?.at === D(1, 9)
  )
  const d2 = handledAcrossDays(key(2), read, [], now)
  check(
    'a skip put back leaves no row, and a skip then a run moves to the run day',
    show(d2) === 'd:Started D',
    show(d2)
  )
  const d3 = handledAcrossDays(key(3), read, [], now)
  check(
    'the day of an undo adds no row, and an undo with no run in the window lists nothing',
    d3.length === 0,
    show(d3)
  )
  const legacy = [
    {
      id: 'old',
      at: D(1, 8),
      action: 'ask',
      title: 'Old',
      line: 'Old line',
      sessionId: null,
      state: 'sent' as const
    },
    {
      id: 'a',
      at: D(1, 9),
      action: 'start',
      title: 'A',
      line: 'Started A',
      sessionId: null,
      state: 'sent' as const
    }
  ]
  const withOld = handledAcrossDays(key(1), read, legacy, now)
  check(
    'an old-record row stays when the log never heard of the card, and yields when it did',
    show(withOld) === 'old:Old line|a:Undone · Card a|b:Started B',
    show(withOld)
  )
  check(
    'the window is the day and up to 13 after, never past now',
    windowDays(key(1), now).length === 3 &&
      windowDays('2026-01-01', new Date(2026, 5, 1).getTime()).length === 14
  )
}

check(
  'each file is one JSON object per line',
  readFileSync(file, 'utf8').split('\n').filter(Boolean).length === 5
)

console.log(
  failures === 0 ? '\nall event log checks passed' : `\n${failures} event log check(s) failed`
)
process.exit(failures === 0 ? 0 : 1)
