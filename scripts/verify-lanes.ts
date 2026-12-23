// Checks the pure logic behind the grid's Activity lanes
// (src/renderer/src/lib/lanes.ts): merging tool calls into stretches, splitting
// on gaps, pass/fail/commit marks, and the "right now" wording.
//
// Run: npx tsx scripts/verify-lanes.ts

import type { ActivityEvent } from '../src/main/exec/activityEvents'
import { eventsFromTail } from '../src/main/exec/activityEvents'
import {
  buildMarks,
  buildStretches,
  clock,
  isCommitCommand,
  isQuiet,
  type LaneInput,
  laneTicks,
  rightNow,
  sortLanes,
  stretchGapMs,
  trailingFailures,
  windowSpanMs
} from '../src/renderer/src/lib/lanes'

let failures = 0
function check(name: string, ok: boolean, detail = ''): void {
  if (ok) console.log(`ok   ${name}`)
  else {
    failures++
    console.error(`FAIL ${name}${detail ? ` — ${detail}` : ''}`)
  }
}

const now = Date.parse('2026-12-01T12:00:00.000Z')
const at = (secAgo: number): number => now - secAgo * 1000
const call = (
  secAgo: number,
  tool: string,
  detail?: string,
  extra: Partial<ActivityEvent> = {}
): ActivityEvent =>
  ({
    at: at(secAgo),
    kind: tool === 'Edit' || tool === 'Write' ? 'edit' : 'tool',
    tool,
    detail,
    ...extra
  }) as ActivityEvent
const HOUR = 3600

// Stretches
{
  const evs = [
    call(600, 'Read', 'a.ts'),
    call(580, 'Grep', 'foo'),
    call(560, 'Glob', '*.ts'),
    call(540, 'Edit', 'a.ts'),
    call(520, 'Write', 'b.ts'),
    call(500, 'Bash', 'ls'),
    call(480, 'Bash', 'pwd')
  ]
  const s = buildStretches(evs, { spanMs: HOUR * 1000, now })
  check(
    'consecutive reads, edits and commands merge into one stretch each',
    s.map((x) => `${x.kind}:${x.count}`).join(' ') === 'read:3 edit:2 run:2',
    s.map((x) => `${x.kind}:${x.count}`).join(' ')
  )
  check(
    'a stretch runs from its first call to its last',
    s[0]!.start === at(600) && s[0]!.end === at(560)
  )

  const apart = buildStretches([call(600, 'Read', 'a'), call(500, 'Read', 'b')], {
    spanMs: HOUR * 1000,
    now
  })
  check(
    'a pause longer than a minute splits stretches of the same kind on the 1 hour window',
    apart.length === 2
  )
  const near = buildStretches([call(600, 'Read', 'a'), call(550, 'Read', 'b')], {
    spanMs: HOUR * 1000,
    now
  })
  check('a pause under a minute keeps them together', near.length === 1)
  check(
    'the gap scales with the window: 15 s for 15 min, 4 min for 4 hours',
    stretchGapMs(15 * 60_000) === 15_000 && stretchGapMs(240 * 60_000) === 240_000
  )
  const longRun = buildStretches([call(600, 'Bash', 'dbt build', { resultAt: at(300) })], {
    spanMs: HOUR * 1000,
    now
  })
  check(
    'a command lasts until its result came back',
    longRun[0]!.end - longRun[0]!.start === 300_000
  )
  const open = buildStretches([call(120, 'Bash', 'sleep 500')], {
    spanMs: HOUR * 1000,
    now,
    working: true
  })
  check('the newest call of a working session stays open until now', open[0]!.end === now)
  const many = buildStretches(
    ['a', 'b', 'c', 'd', 'e', 'f', 'a'].map((f, i) => call(300 - i * 5, 'Read', f)),
    { spanMs: HOUR * 1000, now }
  )
  check(
    'a stretch lists four distinct items and counts the rest',
    many[0]!.items.length === 4 && many[0]!.more === 2 && many[0]!.count === 7
  )
  check(
    'a day starts at local midnight but is never under an hour',
    windowSpanMs('today', now) >= HOUR * 1000 && windowSpanMs('15m', now) === 15 * 60_000
  )
}

// Marks
{
  const evs: ActivityEvent[] = [
    { at: at(500), kind: 'prompt', text: 'fix the build' },
    call(400, 'Bash', 'npm run gate', { ok: false, resultAt: at(390) }),
    call(300, 'Bash', 'npm run gate', { ok: true, resultAt: at(290) }),
    call(200, 'Bash', 'git commit -m "x"', { ok: true, resultAt: at(195) }),
    call(150, 'Bash', 'ls', { ok: true, resultAt: at(149) }),
    call(100, 'Bash', 'git commit -m "y"', { ok: false, resultAt: at(99) }),
    call(90, 'Bash', 'npm test'),
    { at: at(60), kind: 'question', text: 'Delete the branches too?' }
  ]
  const marks = buildMarks(evs)
  check(
    'marks: your message, a failure, a pass, a commit, a failed commit, a question',
    marks.map((m) => m.kind).join(' ') === 'prompt failed passed commit failed ask',
    marks.map((m) => m.kind).join(' ')
  )
  check(
    'a command with no result yet gets no pass or fail mark',
    !marks.some((m) => m.label === 'npm test')
  )
  check('a plain command that works gets no mark', !marks.some((m) => m.label === 'ls'))
  check(
    'isCommitCommand finds git commit with options and ignores other git commands',
    isCommitCommand('git commit -m "a"') &&
      isCommitCommand('git -C /tmp commit --amend') &&
      isCommitCommand('git add . && git commit -m x') &&
      !isCommitCommand('git status') &&
      !isCommitCommand('git log --grep=commit')
  )
  check(
    'trailingFailures counts failed runs since the last pass or message',
    trailingFailures([
      call(300, 'Bash', 'a', { ok: false }),
      call(200, 'Bash', 'b', { ok: true }),
      call(100, 'Bash', 'c', { ok: false }),
      call(50, 'Edit', 'f'),
      call(40, 'Bash', 'd', { ok: false })
    ]) === 2
  )

  // Results are read from the transcript and paired with their call.
  const iso = (s: number): string => new Date(at(s)).toISOString()
  const tail = [
    JSON.stringify({
      type: 'assistant',
      timestamp: iso(100),
      message: {
        content: [{ type: 'tool_use', id: 'u1', name: 'Bash', input: { command: 'npm test' } }]
      }
    }),
    JSON.stringify({
      type: 'user',
      timestamp: iso(90),
      message: {
        content: [
          { type: 'tool_result', tool_use_id: 'u1', content: 'Exit code 2\nboom', is_error: true }
        ]
      }
    }),
    JSON.stringify({
      type: 'assistant',
      timestamp: iso(80),
      message: {
        content: [{ type: 'tool_use', id: 'u2', name: 'Bash', input: { command: 'npm run build' } }]
      }
    }),
    JSON.stringify({
      type: 'user',
      timestamp: iso(70),
      message: { content: [{ type: 'tool_result', tool_use_id: 'u2', content: 'done' }] }
    }),
    JSON.stringify({
      type: 'assistant',
      timestamp: iso(60),
      message: {
        content: [{ type: 'tool_use', id: 'u3', name: 'Bash', input: { command: 'rm x' } }]
      }
    }),
    JSON.stringify({
      type: 'user',
      timestamp: iso(55),
      message: {
        content: [
          {
            type: 'tool_result',
            tool_use_id: 'u3',
            content: "The user doesn't want to proceed",
            is_error: true
          }
        ]
      }
    })
  ].join('\n')
  const read = eventsFromTail(tail, now, HOUR * 1000)
  check(
    'transcript results pair with their calls: failed, passed, and a refused call is neither',
    read[0]!.ok === false &&
      read[1]!.ok === true &&
      read[2]!.ok === undefined &&
      read[0]!.resultAt === at(90),
    JSON.stringify(read.map((r) => r.ok))
  )
}

// Order and the quiet fold
{
  const lane = (
    key: string,
    status: 'working' | 'needs_attention' | 'done' | 'errored' | 'idle',
    n: number,
    activityAt: number | null
  ): LaneInput => ({
    key,
    status,
    activityAt,
    events: Array.from({ length: n }, (_, i) => call(100 - i, 'Read', 'f'))
  })
  const sorted = sortLanes([
    lane('done', 'done', 1, at(300)),
    lane('work', 'working', 2, at(5)),
    lane('ask', 'needs_attention', 0, at(60)),
    lane('err', 'errored', 3, at(30)),
    lane('idle', 'idle', 0, null)
  ])
  check(
    'lanes sort asking and errored first, then working, then done',
    sorted.map((l) => l.key).join(' ') === 'err ask work done idle',
    sorted.map((l) => l.key).join(' ')
  )
  check(
    'only a session with nothing in the window that needs nothing folds away',
    isQuiet(lane('idle', 'idle', 0, null)) &&
      !isQuiet(lane('ask', 'needs_attention', 0, null)) &&
      !isQuiet(lane('work', 'working', 0, null)) &&
      !isQuiet(lane('done', 'done', 1, null))
  )
}

// Right now, in words
{
  const base = { waitingFor: null, activityAt: null, events: [] as ActivityEvent[], now }
  const asked: ActivityEvent = {
    at: at(12 * 60),
    kind: 'question',
    text: 'Delete the branches too?'
  }
  check(
    'asking: how long it has waited and the question',
    rightNow({ ...base, status: 'needs_attention', events: [asked] }) ===
      'Waiting 12 min: Delete the branches too?'
  )
  check(
    'asking with no question in the window falls back to what the session reports',
    rightNow({
      ...base,
      status: 'needs_attention',
      waitingFor: 'input needed',
      activityAt: at(90)
    }) === 'Waiting 1 min: input needed'
  )
  const failed = [
    call(300, 'Bash', 'npm test', { ok: false }),
    call(200, 'Bash', 'npm test', { ok: false }),
    call(100, 'Bash', 'npm test', { ok: false }),
    call(50, 'Bash', 'npm test', { ok: false })
  ]
  check(
    'errored: when it stopped and after how many failed runs',
    rightNow({ ...base, status: 'errored', activityAt: at(60), events: failed }) ===
      `Stopped at ${clock(at(60))} after 4 failed runs`
  )
  check(
    'errored with no failed run says so plainly',
    rightNow({ ...base, status: 'errored', activityAt: at(60) }) ===
      `Stopped at ${clock(at(60))} with an error`
  )
  check(
    'working: the newest call in words',
    rightNow({
      ...base,
      status: 'working',
      events: [call(9, 'Edit', 'src/a.ts'), call(5, 'Bash', 'dbt build')]
    }) === 'Running dbt build' &&
      rightNow({ ...base, status: 'working', events: [call(5, 'Edit', 'src/a.ts')] }) ===
        'Editing src/a.ts' &&
      rightNow({ ...base, status: 'working', events: [call(5, 'Grep', 'foo')] }) ===
        'Reading foo' &&
      rightNow({ ...base, status: 'working' }) === 'Working'
  )
  check(
    'done and your turn say when',
    rightNow({ ...base, status: 'done', activityAt: at(600) }) === `Done at ${clock(at(600))}` &&
      rightNow({ ...base, status: 'idle', activityAt: at(600) }) ===
        `Your turn since ${clock(at(600))}`
  )
}

check(
  'a session in another terminal still says when it last did something',
  rightNow({
    status: 'external',
    waitingFor: null,
    activityAt: null,
    events: [call(300, 'Read', 'a')],
    now
  }) === `Last activity at ${clock(at(300))}`
)

// The axis
{
  const ticks = laneTicks(60 * 60_000, now)
  check(
    'the 1 hour axis has clock labels every 15 minutes and ends at now',
    ticks[ticks.length - 1]!.label === 'now' &&
      ticks
        .slice(0, -1)
        .every((t) => /^\d\d:\d\d( [AP]M)?$/.test(t.label) && t.fraction > 0 && t.fraction < 1) &&
      ticks.length >= 4 &&
      ticks.length <= 5,
    ticks.map((t) => t.label).join(' ')
  )
  check('the 15 minute axis has fewer than six labels', laneTicks(15 * 60_000, now).length <= 6)
}

if (failures > 0) {
  console.error(`\n${failures} check(s) failed`)
  process.exit(1)
}
console.log('\nall lanes checks passed')
