// The chief's rules, with no app: which Inbox rows reach the feed, how the
// feed and your conversation merge, who an @name means, and what the chief reads.
import type { InboxItem } from '../src/main/engine/inboxEvents'
import {
  addMessage,
  chiefKinds,
  dayKey,
  feedFromInbox,
  matchingSessions,
  mentionQuery,
  mergeTimeline,
  messageBody,
  parseChiefAnswer,
  parseMentions,
  pruneDays,
  sessionSummaryText,
  waitingOn,
  type ChiefMessage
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

// ---- kinds ----
const defaults = chiefKinds(undefined)
check(
  'defaults: questions, errors and ready on; finished turns off',
  defaults.questions && defaults.errors && defaults.ready && !defaults.finished
)
const items = [
  row({ id: 'q', kind: 'question', at: 5, detail: 'Which table?' }),
  row({ id: 'e', kind: 'failed', at: 4, detail: 'Stopped with an error' }),
  row({ id: 'f-work', kind: 'finished', at: 3, sessionId: 'has-files' }),
  row({ id: 'f-plain', kind: 'finished', at: 2, sessionId: 'no-files' }),
  row({
    id: 'pr-ok',
    kind: 'pr',
    at: 6,
    detail: 'Checks passing',
    prNumber: 12,
    url: 'https://x/12'
  }),
  row({ id: 'pr-merged', kind: 'pr', at: 7, detail: 'Merged', prNumber: 12 }),
  row({ id: 't', kind: 'ticket', at: 8, detail: 'Moved from A to B' })
]
const ctx = { changedFiles: { 'has-files': 2 } }
const ids = (kinds = defaults): string =>
  feedFromInbox(items, ctx, kinds)
    .map((f) => `${f.id}:${f.kind}`)
    .join(',')
check(
  'the feed keeps questions, errors and ready, newest first, and drops other rows',
  ids() === 'pr-ok:ready,q:question,e:error,f-work:ready',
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
    !ids({ ...defaults, ready: false }).includes('ready')
)
check(
  'waiting is what is not handled yet',
  waitingOn(
    feedFromInbox(
      [row({ id: 'a', kind: 'question' }), row({ id: 'b', kind: 'question', read: true })],
      ctx,
      defaults
    )
  ).length === 1
)

// ---- merging by time ----
const msg = (id: string, at: number, role: ChiefMessage['role'] = 'you'): ChiefMessage => ({
  id,
  at,
  role,
  text: id
})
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
