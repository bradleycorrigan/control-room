// The Inbox's rules, with no app: which moves make a row, and what the
// digest do with them.
import {
  prEvents,
  type PrSnapshot,
  type TicketSnapshot,
  sessionEvents,
  mergeRows,
  readRowsOfSession,
  unreadCount,
  ticketEvents,
  type InboxItem,
  type SessionSnapshot
} from '../src/main/engine/inboxEvents'
import { digestLines } from '../src/renderer/src/lib/inboxDigest'

let failed = 0
const check = (name: string, ok: boolean, detail = ''): void => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  (${detail})`}`)
  if (!ok) failed++
}

const snap = (key: string, status: string, note: string | null = null): SessionSnapshot => ({
  key,
  status,
  title: `Session ${key}`,
  sessionId: `id-${key}`,
  note
})

// Sessions
const kinds = (a: SessionSnapshot[], b: SessionSnapshot[]): string =>
  sessionEvents(a, b, 1000)
    .map((i) => i.kind)
    .join(',')
check(
  'working to ready is a finished turn',
  kinds([snap('a', 'working')], [snap('a', 'ready')]) === 'finished'
)
check(
  'working to done is a finished turn',
  kinds([snap('a', 'working')], [snap('a', 'done')]) === 'finished'
)
check(
  'working to a question is a question, with what it asked',
  sessionEvents([snap('a', 'working')], [snap('a', 'needs_attention', 'Which table?')], 1)[0]
    ?.detail === 'Which table?'
)
check(
  'working to errored is a failure',
  kinds([snap('a', 'working')], [snap('a', 'errored')]) === 'failed'
)
check('an unchanged session is not news', kinds([snap('a', 'ready')], [snap('a', 'ready')]) === '')
check(
  'ready to idle is not a second finish',
  kinds([snap('a', 'ready')], [snap('a', 'idle')]) === ''
)
check('a session seen for the first time is not news', kinds([], [snap('a', 'ready')]) === '')
check('stopping is not news', kinds([snap('a', 'working')], [snap('a', 'stopped')]) === '')
check(
  'answering a question and finishing is a finished turn',
  kinds([snap('a', 'needs_attention')], [snap('a', 'ready')]) === 'finished'
)

// Events carry when they happened, not when the poller noticed
{
  const now = 10_000_000_000
  const twoHours = 2 * 60 * 60_000
  const late = sessionEvents(
    [snap('a', 'working')],
    [{ ...snap('a', 'ready'), at: now - twoHours }],
    now
  )[0]
  check(
    'a session that finished two hours ago, noticed now, is stamped two hours ago and already read',
    late?.at === now - twoHours && late.read === true,
    JSON.stringify(late)
  )
  const fresh = sessionEvents(
    [snap('a', 'working')],
    [{ ...snap('a', 'ready'), at: now - 20_000 }],
    now
  )[0]
  check('one that finished seconds ago is unread', fresh?.at === now - 20_000 && !fresh.read)
  const unknown = sessionEvents([snap('a', 'working')], [snap('a', 'ready')], now)[0]
  check('with no event time it falls back to now, unread', unknown?.at === now && !unknown.read)
  const future = sessionEvents(
    [snap('a', 'working')],
    [{ ...snap('a', 'ready'), at: now + 99_999 }],
    now
  )[0]
  check('a time in the future is ignored', future?.at === now)
}

// Pull requests
const pr = (
  state: 'OPEN' | 'MERGED' | 'CLOSED' | null,
  checks: 'passing' | 'running' | 'failing' | null
): PrSnapshot => ({
  url: 'https://github.com/o/r/pull/7',
  number: 7,
  title: 'Fix it',
  state,
  checks,
  sessionId: null,
  sessionKey: null
})
const first = prEvents({}, [pr('OPEN', 'running')], 1)
check('the first look at a pull request records it and says nothing', first.items.length === 0)
const waiting = prEvents({}, [{ ...pr('OPEN', 'passing'), review: 'required' }], 1)
const approved = prEvents(waiting.memory, [{ ...pr('OPEN', 'passing'), review: 'approved' }], 2)
check(
  'an approval is a row that carries the review and the checks',
  approved.items.length === 1 &&
    approved.items[0].detail === 'Approved' &&
    approved.items[0].prReview === 'approved' &&
    approved.items[0].prChecks === 'passing'
)
check(
  'a review that asks for changes is a row',
  prEvents(waiting.memory, [{ ...pr('OPEN', 'passing'), review: 'changes' }], 2).items[0]
    ?.detail === 'Changes requested'
)
check(
  'a merge is a row',
  prEvents(first.memory, [pr('MERGED', null)], 2).items[0]?.detail === 'Merged'
)
check(
  'checks failing is a row, once',
  prEvents(first.memory, [pr('OPEN', 'failing')], 2).items.length === 1 &&
    prEvents(prEvents(first.memory, [pr('OPEN', 'failing')], 2).memory, [pr('OPEN', 'failing')], 3)
      .items.length === 0
)
check(
  'gh not answering is not a change',
  prEvents(first.memory, [pr(null, null)], 2).items.length === 0
)
const merged = prEvents({}, [pr('MERGED', null)], 1)
const afterGap = prEvents(merged.memory, [pr(null, null)], 2)
check(
  'a gh failure does not make an already merged pull request look newly merged',
  prEvents(afterGap.memory, [pr('MERGED', null)], 3).items.length === 0
)
check(
  'a first look where gh fails is not a baseline',
  prEvents(prEvents({}, [pr(null, null)], 1).memory, [pr('MERGED', null)], 2).items.length === 0
)

// Tickets
const t = (status: string): TicketSnapshot[] => [{ key: 'PROJ-1', summary: 'Do it', status }]
const t1 = ticketEvents({}, t('To Do'), 1)
check('the first look at a ticket says nothing', t1.items.length === 0)
check(
  'a status move is a row naming both ends',
  ticketEvents(t1.memory, t('In Review'), 2).items[0]?.detail === 'Moved from To Do to In Review'
)
check('the same status is not a row', ticketEvents(t1.memory, t('To Do'), 2).items.length === 0)

// Digest
const row = (over: Partial<InboxItem>): InboxItem => ({
  id: String(Math.random()),
  kind: 'finished',
  at: 5000,
  title: 'T',
  detail: 'd',
  sessionKey: 'k' + Math.random(),
  sessionId: null,
  url: null,
  ticketKey: null,
  prNumber: null,
  read: false,
  cleared: false,
  ...over
})
const lines = digestLines(
  [
    row({}),
    row({}),
    row({}),
    row({ kind: 'question' }),
    row({ kind: 'pr', prNumber: 1597, detail: 'Merged', sessionKey: null }),
    row({ kind: 'ticket', ticketKey: 'A-1', sessionKey: null }),
    row({ kind: 'ticket', ticketKey: 'A-2', sessionKey: null }),
    row({ at: 100 })
  ],
  1000
).map((l) => l.text)
check(
  'the digest counts sessions and tickets and names a pull request',
  lines.join('|') === '3 sessions finished|1 asked a question|PR #1597 merged|2 tickets moved',
  lines.join('|')
)
check(
  'the digest ignores what came before you left',
  digestLines([row({ at: 100 })], 1000).length === 0
)

// One row per session
{
  const turn = (at: number, detail = 'Finished its turn'): InboxItem =>
    sessionEvents([snap('a', 'working')], [{ ...snap('a', 'ready', detail), at }], at + 1000)[0]
  let rows: InboxItem[] = []
  for (const at of [100_000, 200_000, 300_000]) rows = mergeRows(rows, [turn(at)])
  check('three turns of one session are one row', rows.length === 1, String(rows.length))
  check('and it is the newest', rows[0]?.at === 300_000)
  const asked = sessionEvents(
    [snap('a', 'working')],
    [{ ...snap('a', 'needs_attention', 'Which?'), at: 400_000 }],
    401_000
  )
  rows = mergeRows(rows, asked)
  check(
    'a question replaces the finished row: latest state wins',
    rows.length === 1 && rows[0].kind === 'question',
    rows.map((r) => r.kind).join(',')
  )
  check(
    'an older event arriving late does not replace a newer row',
    mergeRows(rows, [turn(100_000)]).length === 1 &&
      mergeRows(rows, [turn(100_000)])[0].kind === 'question'
  )
  const other = sessionEvents(
    [snap('b', 'working')],
    [{ ...snap('b', 'ready'), at: 500_000 }],
    501_000
  )
  rows = mergeRows(rows, other)
  check('another session keeps its own row', rows.length === 2)
  const dup = mergeRows([turn(1_000_000)], [{ ...turn(1_004_000), id: 'other-id' }])
  check('the same event seen twice within seconds is one row', dup.length === 1, String(dup.length))
  const many = [turn(1), turn(2)].map((r, i) => ({ ...r, id: `x${i}`, read: false }))
  check(
    'unread counts sessions, not rows',
    unreadCount([...many, ...other]) === 2,
    String(unreadCount([...many, ...other]))
  )
  check('a read row is not counted', unreadCount([{ ...turn(1), read: true }, ...other]) === 1)
}

{
  const row1 = sessionEvents(
    [snap('a', 'working')],
    [{ ...snap('a', 'ready'), at: 9_000 }],
    9_500
  )[0]
  const row2 = sessionEvents(
    [snap('b', 'working')],
    [{ ...snap('b', 'ready'), at: 9_000 }],
    9_500
  )[0]
  const rows = [row1, row2]
  readRowsOfSession(rows, 'a', 'id-a')
  check('opening a session reads its row and only its row', rows[0].read && !rows[1].read)
}

if (failed > 0) process.exit(1)
