// The chief's rules, with no app: which Inbox rows reach the feed, how the
// feed and your conversation merge, who an @name means, and what the chief reads.
import type { InboxItem } from '../src/main/engine/inboxEvents'
import {
  addMessage,
  buildThread,
  chiefKinds,
  dayKey,
  feedFromInbox,
  handledLine,
  matchingSessions,
  mentionQuery,
  mergeTimeline,
  messageBody,
  parseChiefAnswer,
  parseMentions,
  parseTicketRequest,
  pruneDays,
  sessionSummaryText,
  waitingOn,
  type ChiefMessage,
  type FeedItem
} from '../src/main/engine/chiefLogic'

let failed = 0
const check = (name: string, ok: boolean, detail = ''): void => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  (${detail})`}`)
  if (!ok) failed++
}

const row = (over: Partial<InboxItem>): InboxItem => ({
  id: 'r',
  kind: 'finished',
  at: 1000,
  title: 'Session',
  detail: 'Finished its turn',
  sessionKey: 'k',
  sessionId: 'id',
  url: null,
  ticketKey: null,
  prNumber: null,
  read: false,
  cleared: false,
  ...over
})

const msg = (id: string, at: number, role: ChiefMessage['role'] = 'you'): ChiefMessage => ({
  id,
  at,
  role,
  text: id
})

// ---- kinds ----
const defaults = chiefKinds(undefined)
check(
  'defaults: questions, errors and ready on; finished turns off',
  defaults.questions && defaults.errors && defaults.ready && !defaults.finished
)
const sess = (k: string): Partial<InboxItem> => ({ sessionKey: k, sessionId: k })
const prRow = (over: Partial<InboxItem>): InboxItem =>
  row({ kind: 'pr', sessionKey: 's-pr', sessionId: 's-pr', ...over })
const items = [
  row({ id: 'q', kind: 'question', at: 5, detail: 'Which table?', ...sess('a') }),
  row({ id: 'e', kind: 'failed', at: 4, detail: 'Stopped with an error', ...sess('b') }),
  row({ id: 'f-work', kind: 'finished', at: 3, ...sess('has-files') }),
  row({ id: 'f-plain', kind: 'finished', at: 2, ...sess('no-files') }),
  prRow({
    id: 'pr-ok',
    at: 6,
    detail: 'Checks passing',
    prNumber: 12,
    url: 'https://x/12',
    prReview: 'approved',
    prChecks: 'passing'
  }),
  row({ id: 'pr-merged', kind: 'pr', at: 7, detail: 'Merged', prNumber: 99, url: 'https://x/99' }),
  row({ id: 't', kind: 'ticket', at: 8, detail: 'Moved from A to B' })
]
const ctx = { changedFiles: { 'has-files': 2 } }
const ids = (kinds = defaults): string =>
  feedFromInbox(items, ctx, kinds)
    .map((f) => `${f.id}:${f.kind}`)
    .join(',')
check(
  'the feed keeps questions, errors, ready work and pull requests that need you, newest first',
  ids() === 'pr-ok:pr,q:question,e:error,f-work:ready',
  ids()
)
check(
  'a finished turn with changed files is ready to ship, and says how many',
  feedFromInbox(items, ctx, defaults)
    .find((f) => f.id === 'f-work')
    ?.detail.startsWith('2 files changed') === true
)
check(
  'finished turns show when switched on',
  ids({ ...defaults, finished: true }).includes('f-plain:finished')
)
check(
  'a kind switched off leaves the feed',
  !ids({ ...defaults, errors: false }).includes('e:error') &&
    !ids({ ...defaults, questions: false }).includes('q:question') &&
    !ids({ ...defaults, ready: false }).includes('pr')
)
check(
  'waiting is what is not handled yet',
  waitingOn(
    feedFromInbox(
      [
        row({ id: 'a', kind: 'question', ...sess('x') }),
        row({ id: 'b', kind: 'question', read: true, ...sess('y') })
      ],
      ctx,
      defaults
    )
  ).length === 1
)

// ---- one item per piece of work ----
const url = 'https://x/1654'
const dup = feedFromInbox(
  [
    prRow({
      id: 'p1',
      at: 1,
      detail: 'Checks passing',
      prNumber: 1654,
      url,
      prReview: 'approved',
      prChecks: 'passing'
    }),
    prRow({
      id: 'p2',
      at: 2,
      detail: 'Approved',
      prNumber: 1654,
      url,
      prReview: 'approved',
      prChecks: 'passing'
    }),
    prRow({
      id: 'p3',
      at: 3,
      detail: 'Checks passing',
      prNumber: 1654,
      url,
      prReview: 'approved',
      prChecks: 'passing'
    })
  ],
  ctx,
  defaults
)
check(
  'three events for one pull request are one item that stands for all three rows',
  dup.length === 1 && dup[0].ids.join() === 'p1,p2,p3' && dup[0].pr === 'merge',
  JSON.stringify(dup.map((d) => d.ids))
)
const sessionDup = feedFromInbox(
  [
    row({ id: 'sq', kind: 'question', at: 1, ...sess('s1') }),
    row({ id: 'sf', kind: 'finished', at: 2, ...sess('s1') })
  ],
  ctx,
  { ...defaults, finished: true }
)
check(
  'a session that asked and then finished is one item, the later one',
  sessionDup.length === 1 && sessionDup[0].kind === 'finished' && sessionDup[0].ids.length === 2
)
check(
  'a pull request ready to merge and then merged is gone',
  feedFromInbox(
    [
      prRow({ id: 'a', at: 1, detail: 'Checks passing', url, prNumber: 1, prReview: 'approved' }),
      prRow({ id: 'b', at: 2, detail: 'Merged', url, prNumber: 1 })
    ],
    ctx,
    defaults
  ).length === 0
)

// ---- pull requests show only when you have something to do ----
const need = (over: Partial<InboxItem>): string | null =>
  feedFromInbox([prRow({ url, prNumber: 5, ...over })], ctx, defaults)[0]?.pr ?? null
check(
  'checks passing with no approval yet is not shown: it waits on someone else',
  need({ detail: 'Checks passing', prReview: 'required', prChecks: 'passing' }) === null &&
    need({ detail: 'Checks passing', prReview: null, prChecks: 'passing' }) === null
)
check(
  'approved with checks passing is ready to merge, and approval after checks counts too',
  need({ detail: 'Checks passing', prReview: 'approved', prChecks: 'passing' }) === 'merge' &&
    need({ detail: 'Approved', prReview: 'approved', prChecks: 'passing' }) === 'merge'
)
check(
  'approved while checks still run is not shown yet',
  need({ detail: 'Approved', prReview: 'approved', prChecks: 'running' }) === null
)
check(
  'failed checks and review comments are shown',
  need({ detail: 'Checks failing', prChecks: 'failing' }) === 'failed' &&
    need({ detail: 'Changes requested', prReview: 'changes' }) === 'comments'
)

// ---- the chat ----
const day0 = new Date(2026, 11, 16, 12).getTime()
const hour = 60 * 60 * 1000
const asItem = (over: Partial<FeedItem>): FeedItem => ({
  id: 'i',
  ids: ['i'],
  kind: 'question',
  pr: null,
  at: day0 - hour,
  title: 'Grants',
  detail: 'Which table?',
  sessionKey: 'g',
  sessionId: 'g',
  url: null,
  prNumber: null,
  handled: false,
  ...over
})
const readyPr = (n: number, handled = false): FeedItem =>
  asItem({
    id: `pr${n}`,
    ids: [`pr${n}`],
    kind: 'pr',
    pr: 'merge',
    prNumber: n,
    url: `https://x/${n}`,
    title: `PR ${n}`,
    handled,
    at: day0 - hour + n
  })
const thread = buildThread(
  [
    readyPr(1654),
    readyPr(1655),
    readyPr(1656),
    readyPr(1659),
    asItem({ id: 'q1', at: day0 - 2 * hour }),
    asItem({ id: 'q2', ids: ['q2'], title: 'Done one', handled: true, at: day0 - 3 * hour }),
    asItem({ id: 'old1', ids: ['old1'], title: 'Yesterday', at: day0 - 26 * hour }),
    asItem({ id: 'old2', ids: ['old2'], title: 'Old handled', handled: true, at: day0 - 27 * hour })
  ],
  [msg('m1', day0 - 30 * 60_000, 'chief')],
  day0
)
check(
  'the chat starts with one "Earlier" block holding only yesterday’s unhandled items',
  thread[0].type === 'earlier' && thread[0].items.map((i) => i.id).join() === 'old1',
  thread.map((t) => t.type).join()
)
const group = thread.find((t) => t.type === 'prs')
check(
  'four ready pull requests are one block, in number order',
  group?.type === 'prs' &&
    group.items.map((i) => i.prNumber).join() === '1654,1655,1656,1659' &&
    thread.filter((t) => t.type === 'prs').length === 1
)
check(
  'what you handled today is one line; handled items from earlier days are left out',
  thread.filter((t) => t.type === 'done').length === 1 &&
    handledLine(asItem({ title: 'grants', handled: true })) === '✓ Answered grants' &&
    !thread.some((t) => t.type === 'earlier' && t.items.some((i) => i.id === 'old2'))
)
check(
  'blocks and messages run oldest first after "Earlier"',
  thread.slice(1).every((t, i, all) => i === 0 || all[i - 1].at <= t.at),
  thread.map((t) => t.type).join()
)
check(
  'a handled pull request adds no line of its own',
  buildThread([readyPr(1, true)], [], day0).length === 0
)

// ---- merging by time ----
const merged = mergeTimeline(feedFromInbox(items, ctx, defaults), [msg('m1', 3.5), msg('m2', 10)])
check(
  'the feed and the conversation merge oldest first',
  merged.map((t) => t.id).join(',') === 'f-work,m1,e,q,pr-ok,m2',
  merged.map((t) => t.id).join(',')
)

// ---- keeping thirty days ----
const day = 24 * 60 * 60 * 1000
const now = new Date(2026, 11, 16, 12).getTime()
let kept: Record<string, ChiefMessage[]> = {}
kept = addMessage(kept, msg('old', now - 40 * day), now)
kept = addMessage(kept, msg('recent', now - 29 * day), now)
kept = addMessage(kept, msg('today1', now), now)
kept = addMessage(kept, msg('today2', now + 1000), now)
check(
  'conversation is kept by day for thirty days',
  !kept[dayKey(now - 40 * day)] &&
    kept[dayKey(now - 29 * day)]?.length === 1 &&
    kept[dayKey(now)]?.length === 2,
  Object.keys(kept).join(',')
)
check(
  'pruneDays drops what is older than the window',
  Object.keys(pruneDays(kept, now + 3 * day)).length === 1
)

// ---- asking for a ticket ----
const tsess = [
  { sessionId: 'g', title: 'Grants' },
  { sessionId: 's', title: 'Stripe refunds' }
]
check(
  '"make a ticket for ..." takes the rest as the title',
  parseTicketRequest('make a ticket for the stripe refunds rename', tsess)?.title ===
    'The stripe refunds rename'
)
check(
  '"ticket: ..." works, and so does "create a ticket to ..."',
  parseTicketRequest('ticket: fix grants on restricted models', tsess)?.title ===
    'Fix grants on restricted models' &&
    parseTicketRequest('Please create a ticket to fix it', tsess)?.title === 'Fix it'
)
const named = parseTicketRequest(
  'make a ticket for the rename on the stripe refunds session',
  tsess
)
check(
  'a named session is linked and leaves the title',
  named?.session?.sessionId === 's' && named.title === 'The rename',
  JSON.stringify(named)
)
check(
  'an @name links too',
  parseTicketRequest('ticket: fix it @grants', tsess)?.session?.sessionId === 'g'
)
check(
  'other messages and an empty ask are not ticket requests',
  parseTicketRequest('which ticket is blocked?', tsess) === null &&
    parseTicketRequest('make a ticket', tsess) === null
)

// ---- @names ----
const sessions = [
  { sessionId: 'a', title: 'CDC source' },
  { sessionId: 'b', title: 'Partner reporting' },
  { sessionId: 'c', title: 'Partner onboarding' }
]
check(
  '@cdc-source names one session',
  parseMentions('@cdc-source use table two', sessions)
    .targets.map((t) => t.sessionId)
    .join() === 'a'
)
check(
  'a start of the title works when it is one session',
  parseMentions('@cdc use table two', sessions).targets.length === 1
)
check(
  'a start that fits two sessions is unknown',
  parseMentions('@partner hello', sessions).unknown.join() === 'partner'
)
check(
  'two names are two targets, once each',
  parseMentions('@cdc-source and @partner-reporting @cdc-source go', sessions).targets.length === 2
)
check(
  'the body drops the @names',
  messageBody('@cdc  use   table two @partner-reporting') === 'use table two'
)
check('an email is not a name', parseMentions('mail a@b.com', sessions).targets.length === 0)
check(
  'the picker query is the @word at the end',
  mentionQuery('hi @par') === 'par' && mentionQuery('hi @par x') === null
)
check('the picker filters by title', matchingSessions('part', sessions).length === 2)

// ---- what the chief reads ----
const summary = sessionSummaryText([
  {
    title: 'CDC source',
    project: 'dbt',
    status: 'needs_attention',
    lastReply: 'Which of the two tables\n\nis the source?\nSecond line\nThird\nFourth',
    branch: 'fix/cdc',
    changedFiles: 3
  },
  {
    title: 'Idle',
    project: 'app',
    status: 'stopped',
    lastReply: null,
    branch: null,
    changedFiles: null
  }
])
check(
  'the summary has title, project, status, branch, changed files and the first lines of the last reply',
  summary.includes('1. CDC source (dbt), needs_attention, branch fix/cdc, 3 changed files') &&
    summary.includes('Last reply: Which of the two tables / is the source? / Second line') &&
    !summary.includes('Fourth') &&
    summary.includes('2. Idle (app), stopped') &&
    !summary.includes('Idle (app), stopped,'),
  summary
)
check('no sessions says so', sessionSummaryText([]) === 'No sessions.')

// ---- the chief's answer ----
const answer = parseChiefAnswer(
  'CDC source is waiting.\nSEND: CDC source | Use table two\nSEND: Nobody | ignored',
  sessions
)
check(
  'SEND lines become a suggestion for sessions that exist, and leave the text',
  answer.text === 'CDC source is waiting.' &&
    answer.suggestion?.targets.length === 1 &&
    answer.suggestion.text === 'Use table two',
  JSON.stringify(answer)
)
check(
  'an answer with no SEND line has no suggestion',
  parseChiefAnswer('All quiet.', sessions).suggestion === undefined
)

if (failed > 0) process.exit(1)
