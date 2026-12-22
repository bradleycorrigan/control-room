// The chief's proposals, with no app: what each source offers, how the list is
// kept (dedupe, handled stays handled, a gone cause drops an open one), merge
// order, the model's draft and its fallback, and the "merge 552 and 641" request.
import type { FeedItem } from '../src/main/engine/chiefLogic'
import {
  draftPrompt,
  generateProposals,
  handledLine,
  isEditable,
  mergeCandidate,
  mergeOffers,
  orderPrs,
  parseDrafts,
  parseMergeRequest,
  primaryLabel,
  staleLineProposals,
  standupText,
  type GenInput,
  type Proposal,
  type ProposalCandidate,
  type ProposalPr
} from '../src/main/engine/proposals'

let failed = 0
const check = (name: string, ok: boolean, detail = ''): void => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  (${detail})`}`)
  if (!ok) failed++
}

const NOW = 10 * 3_600_000
const H = 3_600_000
const feedItem = (over: Partial<FeedItem>): FeedItem => ({
  id: 'r',
  ids: ['r'],
  kind: 'question',
  pr: null,
  at: NOW - H,
  title: 'DMS auto-resume',
  detail: 'Can you edit ~/.claude.json?',
  sessionKey: 'k',
  sessionId: 's1',
  url: null,
  prNumber: null,
  handled: false,
  ...over
})
const empty: GenInput = {
  now: NOW,
  nudgeHours: 3,
  feed: [],
  groups: [],
  merged: [],
  idle: [],
  options: {}
}
const gen = (over: Partial<GenInput>): ProposalCandidate[] =>
  generateProposals({ ...empty, ...over })

// ---- generators ----
{
  const [q] = gen({ feed: [feedItem({ id: 'q1', ids: ['q0', 'q1'] })] })
  check(
    'a question makes a reply proposal',
    q?.action === 'reply' && q.target === 's1',
    JSON.stringify(q)
  )
  check('it covers every inbox row behind the question', q?.covers.join() === 'q0,q1')
  check('it carries the real event time', q?.createdAt === NOW - H)
  const [withOpts] = gen({ feed: [feedItem({})], options: { s1: ['Red', 'Blue'] } })
  check(
    'a question with choices drafts one of them',
    withOpts?.payload === 'Red' && withOpts.options?.join() === 'Red,Blue',
    withOpts?.payload ?? ''
  )
  check(
    'a handled question makes nothing',
    gen({ feed: [feedItem({ handled: true })] }).length === 0
  )
  check(
    'a question with no session makes nothing',
    gen({ feed: [feedItem({ sessionId: null })] }).length === 0
  )
}
{
  const fail = feedItem({
    id: 'p1',
    ids: ['p1'],
    kind: 'pr',
    pr: 'failed',
    title: 'Pull request 641',
    url: 'https://github.com/example/app/pull/641',
    prNumber: 641
  })
  const [f] = gen({ feed: [fail] })
  check(
    'a failing check makes a fix proposal',
    f?.action === 'fix' && f.payload.includes('#641'),
    f?.payload ?? ''
  )
  check('a fix is words you can edit', Boolean(f) && isEditable(f as unknown as Proposal))
}
{
  const ready = (n: number, at: number): FeedItem =>
    feedItem({
      id: `m${n}`,
      ids: [`m${n}`],
      kind: 'pr',
      pr: 'merge',
      at,
      sessionId: `s${n}`,
      title: `PR ${n}`,
      url: `https://github.com/example/app/pull/${n}`,
      prNumber: n
    })
  const out = gen({ feed: [ready(641, NOW - 2 * H), ready(552, NOW - 3 * H)] })
  check(
    'approved and green pull requests make one merge proposal',
    out.length === 1 && out[0].action === 'merge'
  )
  check(
    'with no hint, the oldest approval is first',
    out[0].prs?.map((p) => p.number).join() === '552,641',
    out[0].prs?.map((p) => p.number).join() ?? ''
  )
  check(
    'the button says how many, in order',
    primaryLabel({ action: 'merge', prs: out[0].prs }) === 'Merge both, in order'
  )
  check('a merge is not edited as text', !isEditable({ action: 'merge' }))
  check(
    'merge proposals of the same pull requests share one target',
    mergeCandidate(out[0].prs as ProposalPr[], []).target === out[0].target
  )
}
{
  const [s] = gen({
    groups: [
      {
        sessionId: 's2',
        title: 'PROJ-138',
        finishedAt: NOW - H,
        files: ['a.sql', 'b.sql'],
        keyFiles: ['omni_key.p8'],
        added: 48,
        removed: 6,
        merged: false
      }
    ]
  })
  check(
    'finished with changes and no PR makes a ship proposal',
    s?.action === 'ship' && s.files?.length === 2
  )
  check(
    'key files are named as skipped and not in the list',
    s?.skippedFiles?.[0] === 'omni_key.p8' && !s.files?.includes('omni_key.p8')
  )
  check(
    'the reason says the key file is skipped',
    /Skips the key file omni_key\.p8/.test(s?.reason ?? ''),
    s?.reason ?? ''
  )
  const withPr = gen({
    feed: [
      feedItem({
        kind: 'pr',
        pr: 'merge',
        sessionId: 's2',
        url: 'https://github.com/example/app/pull/9',
        prNumber: 9
      })
    ],
    groups: [
      {
        sessionId: 's2',
        title: 'T',
        finishedAt: NOW,
        files: ['a'],
        keyFiles: [],
        added: 1,
        removed: 0,
        merged: false
      }
    ]
  })
  check(
    'a session that has a pull request is not offered a ship',
    !withPr.some((p) => p.action === 'ship')
  )
}
{
  const [c] = gen({
    merged: [
      { sessionId: 's3', title: 'Old work', branch: 'old', prNumber: 12, mergedAt: NOW - 5 * H }
    ]
  })
  check(
    'a merged pull request with its folder makes a clean-up proposal',
    c?.action === 'clean-up' && c.createdAt === NOW - 5 * H
  )
  const idle = (
    hours: number,
    hasChanges = false,
    status = 'working'
  ): GenInput['idle'][number] => ({
    sessionId: 's4',
    title: 'Metabase usage gap',
    status,
    activityAt: NOW - hours * H,
    hasChanges
  })
  check(
    'a working session with nothing from it past the setting makes a nudge',
    gen({ idle: [idle(4)] })[0]?.action === 'nudge'
  )
  check('not before the setting', gen({ idle: [idle(2)] }).length === 0)
  check('not when nudges are off', gen({ idle: [idle(9)], nudgeHours: 0 }).length === 0)
  check('a stuck session with changes is still nudged', gen({ idle: [idle(9, true)] }).length === 1)
  // Claude finished and waits for the person: nudging Claude makes no sense.
  for (const status of ['ready', 'done', 'idle'])
    check(
      `no nudge when it is the person's turn (${status})`,
      gen({ idle: [idle(48, false, status)] }).length === 0
    )
}

// ---- keeping the list ----
{
  const cs = gen({ feed: [feedItem({})] })
  let list = mergeOffers([], cs, NOW)
  check(
    'a candidate becomes one open proposal',
    list.length === 1 && list[0].state === 'open' && list[0].drafted === 'template'
  )
  list = mergeOffers(list, cs, NOW)
  check('offering it again adds nothing (dedupe by target and action)', list.length === 1)
  list[0].payload = 'My own words'
  list[0].drafted = 'you'
  list = mergeOffers(list, cs, NOW)
  check('your edit survives another offer', list[0].payload === 'My own words')
  list = mergeOffers(list, [], NOW, ['reply'])
  check('an open proposal whose cause is gone is dropped', list.length === 0)
}
{
  const cs = gen({ feed: [feedItem({})] })
  let list = mergeOffers([], cs, NOW)
  list = mergeOffers(list, [], NOW, ['nudge'])
  check('a source that did not speak leaves open proposals alone', list.length === 1)
  list[0].state = 'skipped'
  list[0].handledAt = NOW
  list = mergeOffers(list, cs, NOW)
  check(
    'a skipped proposal stays skipped for the same event',
    list.length === 1 && list[0].state === 'skipped'
  )
  const newer = gen({ feed: [feedItem({ at: NOW + 1000 })] })
  list = mergeOffers(list, newer, NOW + 2000)
  check(
    'a newer event on the same target proposes again',
    list.length === 2 && list[1].state === 'open'
  )
  const typed = mergeOffers(
    [],
    [
      mergeCandidate(
        [
          {
            number: 1,
            url: 'https://github.com/example/app/pull/1',
            sessionId: 's1',
            title: 't',
            at: NOW
          }
        ],
        [],
        true
      )
    ],
    NOW
  )
  check(
    'one you typed stays when nothing offers it',
    mergeOffers(typed, [], NOW, ['merge']).length === 1
  )
  const failedOne = mergeOffers([], cs, NOW)
  failedOne[0].state = 'failed'
  check(
    'a failed proposal still counts as waiting and is kept',
    mergeOffers(failedOne, cs, NOW)[0].state === 'failed'
  )
}

// ---- merge order ----
{
  const prs: ProposalPr[] = [641, 552, 700].map((n, i) => ({
    number: n,
    url: `https://github.com/example/app/pull/${n}`,
    sessionId: 's',
    title: `PR ${n}`,
    at: 100 + i
  }))
  const oldest = orderPrs(prs, [])
    .map((p) => p.number)
    .join()
  check('no hint: oldest first', oldest === '641,552,700', oldest)
  const hinted = orderPrs(prs, ['Merge #552 then #641 when green.'])
    .map((p) => p.number)
    .join()
  check('"#552 then #641" decides', hinted === '552,641,700', hinted)
  const arrow = orderPrs(prs, ['552 -> 641 is the safe order, #552 -> #641'])
    .map((p) => p.number)
    .join()
  check('an arrow decides too, when the numbers have #', arrow === '552,641,700', arrow)
  const after = orderPrs(prs, ['#641 after #552'])
    .map((p) => p.number)
    .join()
  check('"#641 after #552" puts 552 first', after === '552,641,700', after)
  const unrelated = orderPrs(prs, ['Done. See #999 then #888.'])
    .map((p) => p.number)
    .join()
  check('numbers that are not in the list are ignored', unrelated === '641,552,700', unrelated)
}

// ---- typed instruction ----
check(
  '"merge 552 and 641" reads as two numbers in order',
  parseMergeRequest('merge 552 and 641')?.join() === '552,641'
)
check(
  '"merge #552, then #641" too',
  parseMergeRequest('merge #552, then #641')?.join() === '552,641'
)
check('"please merge PR 77" is one', parseMergeRequest('please merge PR 77')?.join() === '77')
check('"merge the lambda one" is not a request', parseMergeRequest('merge the lambda one') === null)
check('"emerge 5" is not one', parseMergeRequest('emerge 5') === null)

// ---- the model ----
{
  const text = draftPrompt(
    [
      {
        id: 'p-1',
        action: 'reply',
        session: 'DMS',
        what: 'asks',
        template: 'Go ahead.',
        lastReply: 'I need a call.',
        options: ['Red', 'Blue']
      }
    ],
    'I edit dotfiles myself.'
  )
  check(
    'the prompt is marked for the stand-in and has notes, choices and the template',
    /^Draft proposals:/.test(text) &&
      text.includes('I edit dotfiles') &&
      text.includes('Choices: Red | Blue') &&
      text.includes('Template: Go ahead.')
  )
  const drafts = parseDrafts(
    'Here you go: [{"id":"p-1","payload":"Blue","reason":"From notes"},{"id":"x"}]'
  )
  check(
    'a clean entry is read, an incomplete one ignored',
    drafts.size === 1 && drafts.get('p-1')?.payload === 'Blue'
  )
  check(
    'words that are not JSON give nothing, so the template stands',
    parseDrafts('I could not do that').size === 0
  )
  check('JSON that is not a list gives nothing', parseDrafts('{"id":"p-1"}').size === 0)
}

// ---- lines ----
{
  const base = mergeOffers(
    [],
    [
      mergeCandidate(
        [
          {
            number: 552,
            url: 'https://github.com/example/app/pull/552',
            sessionId: 's',
            title: 't',
            at: 1
          },
          {
            number: 641,
            url: 'https://github.com/example/app/pull/641',
            sessionId: 's',
            title: 't',
            at: 2
          }
        ],
        []
      )
    ],
    NOW
  )[0]
  base.state = 'sent'
  base.result = 'Merged #552, #641'
  check('a handled proposal is one line', handledLine(base) === '✓ Merged #552, #641')
  const text = standupText({ kind: 'morning', lines: ['DMS pushed #641'], plan: [base.id] }, [base])
  check(
    'the standup copy lists what happened and the plan',
    text.includes('DMS pushed #641') && text.includes('Merge #552, then #641'),
    text
  )
}

{
  // The plan keeps only today's open lines that have no session yet.
  const start = (id: string, over: Partial<Proposal> = {}): Proposal => ({
    id,
    action: 'start',
    target: id,
    lineId: id,
    sessionId: null,
    title: id,
    dot: 'idle',
    what: '',
    payload: id,
    reason: '',
    covers: [],
    createdAt: NOW,
    drafted: 'template',
    state: 'open',
    ...over
  })
  const gone = staleLineProposals(
    [
      start('open'),
      start('ticked'),
      start('has-session'),
      start('yesterday'),
      start('running', { lineId: 'has-session', running: true }),
      start('typed', { lineId: 'yesterday', manual: true }),
      start('sent', { lineId: 'yesterday', state: 'sent' })
    ],
    [
      { id: 'open', done: false },
      { id: 'ticked', done: true },
      { id: 'has-session', done: false }
    ],
    (id) => id === 'has-session'
  )
  check(
    'lines that are done, have a session or belong to an earlier day leave the plan; running, typed and handled ones stay',
    gone.join(',') === 'ticked,has-session,yesterday',
    gone.join(',')
  )
}

if (failed > 0) process.exit(1)
