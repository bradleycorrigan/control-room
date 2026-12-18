// Checks for the Home day document rules (src/main/days.ts).
// Run: npx tsx scripts/verify-days.ts

import {
  carryCandidates,
  dayKey,
  keepCarried,
  latestBefore,
  lineStatus,
  nextDayKey,
  pruned,
  shorten,
  stepDay,
  standupText,
  ticketKeyIn,
  wrapUp,
  wrapUpDue,
  writtenDays,
  type DayDoc,
  type DayLine
} from '../src/main/days'

let failures = 0
function check(name: string, ok: boolean, detail = ''): void {
  if (!ok) failures++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : ` - ${detail}`}`)
}

const line = (id: string, text: string, over: Partial<DayLine> = {}): DayLine => ({
  id,
  text,
  done: false,
  sessionIds: [],
  createdAt: 1,
  ...over
})
const doc = (lines: DayLine[], over: Partial<DayDoc> = {}): DayDoc => ({
  lines,
  notes: '',
  ...over
})

// Dates
check('dayKey is local YYYY-MM-DD', dayKey(new Date(2026, 11, 6)) === '2026-12-06')
check('nextDayKey crosses a month end', nextDayKey('2026-12-31') === '2027-01-01')

// History
const many: Record<string, DayDoc> = {}
for (let i = 0; i < 130; i++) many[dayKey(new Date(2026, 0, 1 + i))] = doc([])
const kept = pruned(many)
check(
  'every day is kept, however old',
  Object.keys(kept).length === 130 && Boolean(kept['2026-01-01']) && Boolean(kept['2026-05-10'])
)
const wr = writtenDays({
  '2026-12-10': doc([line('a', 'x')]),
  '2026-12-11': doc([line('b', '  ')]),
  '2026-12-12': doc([], { notes: 'hi' }),
  '2026-12-14': doc([line('c', 'y')])
})
check('written days skip empty ones', wr.join() === '2026-12-10,2026-12-12,2026-12-14')
check(
  'stepping goes to the nearest written day, forward ends on today',
  stepDay(wr, '2026-12-17', 'back', '2026-12-17') === '2026-12-14' &&
    stepDay(wr, '2026-12-12', 'back', '2026-12-17') === '2026-12-10' &&
    stepDay(wr, '2026-12-10', 'back', '2026-12-17') === null &&
    stepDay(wr, '2026-12-12', 'forward', '2026-12-17') === '2026-12-14' &&
    stepDay(wr, '2026-12-14', 'forward', '2026-12-17') === '2026-12-17' &&
    stepDay(wr, '2026-12-17', 'forward', '2026-12-17') === null
)
check(
  'latestBefore skips later days and gaps',
  latestBefore(
    { '2026-12-10': doc([]), '2026-12-14': doc([]), '2026-12-20': doc([]) },
    '2026-12-16'
  )?.date === '2026-12-14'
)

// Carry-over
const yesterday = doc([
  line('a', 'Review the Stripe PR', { ticketKey: 'PROJ-1', sessionIds: ['s1'] }),
  line('b', 'Reply to Sam', { done: true }),
  line('c', 'Plan the cycle'),
  line('d', '  ')
])
const today = doc([])
const open = carryCandidates(yesterday, today)
check('carry-over offers open, non-empty lines only', open.map((l) => l.id).join() === 'a,c')
const after = keepCarried(today, [open[0]], [open[1]], 1000)
check(
  'Keep copies the line with its links; Drop only hides it',
  after.lines.length === 1 &&
    after.lines[0].ticketKey === 'PROJ-1' &&
    after.lines[0].sessionIds[0] === 's1' &&
    !after.lines[0].done &&
    carryCandidates(yesterday, after).length === 0
)

// Wrap-up
const t = doc([line('x', 'Ship it'), line('y', 'Tidy', { done: true }), line('z', 'Write docs')])
const w = wrapUp(t, doc([]), ['x'], ['  Start the migration ', ''], 5000)
check(
  'wrap-up writes the ticked and typed lines to tomorrow',
  w.tomorrow.lines.map((l) => l.text).join('|') === 'Ship it|Start the migration'
)
check(
  'wrap-up marks today handled, and tomorrow does not offer its lines again',
  w.today.wrapUpDone === true &&
    w.today.tomorrow?.join() === 'Start the migration' &&
    carryCandidates(w.today, w.tomorrow).length === 0
)
const at = (h: number, m: number): Date => new Date(2026, 11, 16, h, m)
check(
  'wrap-up is due only after the time, when on, with lines, and not yet handled',
  wrapUpDue(at(17, 30), '17:30', true, t) &&
    !wrapUpDue(at(17, 29), '17:30', true, t) &&
    !wrapUpDue(at(18, 0), '17:30', false, t) &&
    !wrapUpDue(at(18, 0), '17:30', true, w.today) &&
    !wrapUpDue(at(18, 0), '17:30', true, doc([]))
)

// Status priority
check(
  'asking beats everything',
  lineStatus([{ status: 'working' }, { status: 'needs_attention' }, { status: 'errored' }]) ===
    'needs_attention'
)
check(
  'errored beats working',
  lineStatus([{ status: 'working' }, { status: 'errored' }]) === 'errored'
)
check(
  'working beats ready and done',
  lineStatus([{ status: 'ready' }, { status: 'done' }, { status: 'working' }]) === 'working'
)
check('ready beats done', lineStatus([{ status: 'done' }, { status: 'ready' }]) === 'ready')
check(
  'a session marked done counts as done',
  lineStatus([{ status: 'ready', archived: true }]) === 'done'
)
check(
  'no sessions, no status',
  lineStatus([]) === null && lineStatus([{ status: 'stopped' }]) === null
)

// Ticket keys and standup text
check(
  'a ticket key is found in text',
  ticketKeyIn('fix PROJ-102 today') === 'PROJ-102' && ticketKeyIn('no key') === null
)
check(
  'shorten keeps the ticket key and ends at a word',
  (() => {
    const s = shorten(
      line('k', 'Investigate why the nightly export job keeps timing out on large accounts', {
        ticketKey: 'PROJ-9'
      })
    )
    return s.startsWith('PROJ-9 ') && s.length <= 62 && s.endsWith('…')
  })()
)
const standup = standupText({
  yesterday: doc([
    line('p', 'Ship the retry fix', { done: true, ticketKey: 'PROJ-5' }),
    line('q', 'Open thing')
  ]),
  today: doc([
    line('r', 'Write the runbook', { done: true }),
    line('s', 'Review the export PR'),
    line('u', 'Fix the broken deploy')
  ]),
  blockedLineIds: ['u'],
  prNumbers: { 'PROJ-5': 412 }
})
check(
  'standup text has Done, Today and Blocked, one bullet per line',
  standup ===
    'Done\n• PROJ-5 Ship the retry fix (#412)\n• Write the runbook\nToday\n• Review the export PR\n• Fix the broken deploy\nBlocked\n• Fix the broken deploy',
  standup
)
check(
  'standup says "nothing" when nothing is blocked',
  /Blocked\n• nothing$/.test(standupText({ yesterday: null, today: doc([]), blockedLineIds: [] }))
)
check(
  'standup lines are written out in full, never cut with …',
  (() => {
    const long =
      'Look at what is left to migrate to v2, there are some things in the old views still'
    const t = standupText({ yesterday: null, today: doc([line('v', long)]), blockedLineIds: [] })
    return t.includes(`• ${long}`) && !t.includes('…')
  })()
)

if (failures > 0) {
  console.log(`\n${failures} failed`)
  process.exit(1)
}
console.log('\nall passed')
