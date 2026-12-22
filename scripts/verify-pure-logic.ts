// Checks the pure cycle-planning helpers (src/renderer/src/screens/backlog/cyclePlan.ts):
// Jira's estimate shorthand and the working-day count. These were checks in the
// pages run; they call plain functions and need no app, so they run here.
//
// Run: npx tsx scripts/verify-pure-logic.ts

import { insertSnippet, matchSnippets, snippetTrigger } from '../src/renderer/src/lib/promptLibrary'
import { parseFrontmatter } from '../src/renderer/src/lib/frontmatter'
import { parseEstimateHours, workingDays } from '../src/renderer/src/screens/backlog/cyclePlan'
import { burnup, burnupPoints } from '../src/renderer/src/screens/backlog/burnup'
import { ageSource, byStuckLongest, ticketAge } from '../src/renderer/src/screens/backlog/ticketAge'
import { clipboardWrite, scrollReports } from '../src/renderer/src/lib/scrollReports'
import {
  bucketByDay,
  heatLevel,
  heatmapDays,
  weeksThatFit
} from '../src/renderer/src/lib/activity-strip'
import { projectFor, promptActivityFrom } from '../src/main/exec/promptActivity'
import {
  avatarColour,
  dayHeading,
  groupByDay,
  initials,
  parseCommitSubject
} from '../src/renderer/src/lib/commit-log'
import { parseTerminalChoice } from '../src/main/exec/chatTranscript'
import { rankFiles } from '../src/renderer/src/lib/fuzzy-files'
import {
  arrangeTabs,
  hiddenTabs,
  neighbourTab,
  pruneLayout,
  readLayout,
  type TabLayout
} from '../src/renderer/src/lib/tabLayout'
import {
  axisTicks,
  classifyTranscriptLine,
  eventsFromTail,
  timeToFraction
} from '../src/main/exec/activityEvents'
import {
  matchRanges,
  matchScore,
  shortcutKeys,
  splitByRanges
} from '../src/renderer/src/lib/paletteMatch'
import { orderForGrid, tileKind } from '../src/renderer/src/lib/gridLayout'
import type { LiveSession, SessionStatus } from '../src/main/store/types'
import {
  editRows,
  lineDiff,
  lineOfSnippet,
  relativeTo,
  tallyLine,
  toolKind
} from '../src/renderer/src/lib/chatTools'
import { blockedReason, prStatusChips } from '../src/main/exec/prStatusChips'
import { buildWorktreeSteps } from '../src/renderer/src/lib/worktreeSteps'
import { shouldTidy, type TidyFacts } from '../src/main/engine/tidyRule'
import { activityFrom, statusMovesFrom } from '../src/main/exec/jiraActivity'
import {
  cycleDays,
  dayPosition,
  spanText,
  statusPeriods,
  timeToFinish,
  timelineBars
} from '../src/renderer/src/screens/backlog/cycleTimeline'
import {
  barScale,
  cycleGroupOf,
  daysText,
  daysWorked,
  heldPlaces,
  usualDays,
  weekdaysBetween,
  workStretches
} from '../src/renderer/src/screens/backlog/cycleWork'
import {
  buildRecap,
  recapForSlack,
  type RecapTicket
} from '../src/renderer/src/screens/backlog/recap'
import { formatWork, hoursLeft } from '../src/renderer/src/screens/backlog/cyclePlan'
import { canonicalWiki, htmlToWiki, wikiToHtml } from '../src/renderer/src/screens/backlog/wikiEdit'
import { formatKb } from '../src/renderer/src/lib/format-size'

import {
  buildRuleSuggestPrompt,
  parseRuleSuggestions,
  ruleSuggestArgs
} from '../src/main/exec/ruleSuggest'

let failures = 0
function check(name: string, ok: boolean, detail = ''): void {
  if (!ok) failures++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : ` ${detail}`}`)
}

check(
  'parseEstimateHours reads Jira shorthand (1w=5d, 1d=8h)',
  parseEstimateHours('1d 4h') === 12 && parseEstimateHours('1w') === 40,
  `${parseEstimateHours('1d 4h')}h, ${parseEstimateHours('1w')}h`
)
check(
  'workingDays counts weekdays only, and defaults to 10 with no dates',
  workingDays('2026-09-14T00:00:00.000Z', '2026-09-18T00:00:00.000Z') === 5 &&
    workingDays(undefined, undefined) === 10,
  `${workingDays('2026-09-14T00:00:00.000Z', '2026-09-18T00:00:00.000Z')}, ${workingDays(undefined, undefined)}`
)

// The shell's scroll pace: one report per 5 lines moved, however the
// movement arrives (a trackpad's many small events or a mouse's big notch).
{
  const cell = 16
  let carried = 0
  let reports = 0
  for (let i = 0; i < 40; i++) {
    const r = scrollReports(carried, -4, cell, 5) // 40 x 4px = 160px = 10 lines up
    carried = r.carried
    reports += r.reports
  }
  const notch = scrollReports(0, 240, cell, 5) // one 15-line notch down
  const turn = scrollReports(-70, 10, cell, 5) // reversing drops what was carried
  check(
    'scrollReports sends one report per 5 lines, small events or big',
    reports === -2 && notch.reports === 3 && turn.reports === 0 && turn.carried === 10,
    `trackpad ${reports}, notch ${notch.reports}, reversed carried ${turn.carried}`
  )
}
check(
  'clipboardWrite reads an OSC 52 write and ignores a read',
  clipboardWrite(`c;${Buffer.from('héllo wörld').toString('base64')}`) === 'héllo wörld' &&
    clipboardWrite('c;?') === null &&
    clipboardWrite('junk') === null
)

// Session tab layout: pins first, groups together, nothing lost or doubled.
{
  const layout: TabLayout = {
    pinned: ['e'],
    colour: { a: 'red' },
    groups: [{ id: 'g', name: 'Review', colour: 'blue', collapsed: true }],
    groupOf: { b: 'g', d: 'g' }
  }
  const arranged = arrangeTabs(['a', 'b', 'c', 'd', 'e'], layout)
  check(
    'arrangeTabs puts pinned tabs first, then groups together, then tabs in no group',
    arranged.join('') === 'ebdac',
    arranged.join('')
  )
  const hidden = hiddenTabs(arranged, layout)
  check(
    'hiddenTabs hides every tab in a collapsed group, the one you are on included',
    hidden.has('b') && hidden.has('d') && hidden.size === 2,
    [...hidden].join(',')
  )
  const canOpen = (k: string): boolean => k !== 'x'
  check(
    'neighbourTab moves right of a closed tab, skipping ones it can’t open, else left',
    neighbourTab(['a', 'b', 'x', 'c'], ['b'], canOpen) === 'c' &&
      neighbourTab(['a', 'b', 'x'], ['b'], canOpen) === 'a' &&
      neighbourTab(['a', 'b', 'c', 'd'], ['b', 'c'], canOpen) === 'd' &&
      neighbourTab(['b'], ['b'], canOpen) === null,
    ''
  )
  const pruned = pruneLayout(layout, ['a', 'c', 'd'])
  check(
    'pruneLayout drops closed tabs from pins and groups, keeps colours and live groups',
    pruned.pinned.length === 0 &&
      pruned.groupOf.d === 'g' &&
      !('b' in pruned.groupOf) &&
      pruned.groups.length === 1 &&
      pruned.colour.a === 'red'
  )
  check(
    'pruneLayout drops a group with no tabs left',
    pruneLayout(layout, ['a', 'c']).groups.length === 0
  )
  check(
    'pruneLayout returns the same object when nothing changes',
    pruneLayout(layout, ['a', 'b', 'c', 'd', 'e']) === layout
  )
  check(
    'readLayout survives a missing or broken stored layout',
    readLayout(null).pinned.length === 0 &&
      readLayout({ groups: [{ id: 'x', name: '', colour: 'mauve' as never, collapsed: false }] })
        .groups.length === 0
  )
}

// The Projects heat map's data: prompts by the most specific project root.
{
  const projects = [
    { id: 'home', repoPath: '/Users/me', worktreeRoot: '/Users/me.worktrees' },
    { id: 'dbt', repoPath: '/Users/me/github/dbt', worktreeRoot: '/Users/me/github/dbt.worktrees' }
  ]
  check(
    'projectFor: a worktree belongs to its repo, not the home folder above it',
    projectFor('/Users/me/github/dbt.worktrees/feat-1', projects) === 'dbt' &&
      projectFor('/Users/me/github/dbt', projects) === 'dbt' &&
      projectFor('/Users/me/github/dbtx', projects) === 'home' &&
      projectFor('/elsewhere', projects) === null
  )
  const a = promptActivityFrom(
    [
      JSON.stringify({ timestamp: 5, project: '/Users/me/github/dbt.worktrees/x' }),
      'not json',
      JSON.stringify({ timestamp: 2, project: '/elsewhere' }),
      JSON.stringify({ timestamp: 9, project: '/Users/me/github/dbt' })
    ].join('\n'),
    projects
  )
  check(
    'promptActivityFrom: times per project, and the oldest prompt of all',
    a.byProject.dbt?.join(',') === '5,9' && !a.byProject.home && a.since === 2,
    JSON.stringify(a)
  )
}

// The Projects heat map: whole weeks back to a Monday, and five shades.
{
  // Friday 27 Nov 2026: this week is Mon–Fri, five days, after 17 full weeks.
  const fri = new Date(2026, 10, 27, 15, 0).getTime()
  const mon = new Date(2026, 10, 23, 9, 0).getTime()
  check('heatmapDays on a Friday: 17 full weeks and Mon–Fri', heatmapDays(fri, 18) === 7 * 17 + 5)
  check(
    'heatmapDays on a Monday: 17 full weeks and the one day',
    heatmapDays(mon, 18) === 7 * 17 + 1
  )
  check(
    'weeksThatFit: whole 13px columns, at least 4, at most 53',
    weeksThatFit(248) === 19 && weeksThatFit(10) === 4 && weeksThatFit(5000) === 53
  )
  check(
    'heatLevel: 0 for none, 4 for the busiest, in between by quarter',
    heatLevel(0, 8) === 0 &&
      heatLevel(1, 8) === 1 &&
      heatLevel(4, 8) === 2 &&
      heatLevel(6, 8) === 3 &&
      heatLevel(8, 8) === 4
  )
}

// The Projects list's 14-day strip: sessions started per local day, oldest first.
{
  const now = new Date(2026, 10, 27, 15, 0).getTime()
  const at = (daysAgo: number, hour: number): number =>
    new Date(2026, 10, 27 - daysAgo, hour, 0).getTime()
  const counts = bucketByDay(
    [at(0, 1), at(0, 14), at(1, 23), at(13, 0), at(14, 23), now + 3600000],
    now
  )
  check(
    'bucketByDay counts per local day, oldest first, and drops anything outside 14 days',
    counts.length === 14 &&
      counts[13] === 2 &&
      counts[12] === 1 &&
      counts[0] === 1 &&
      counts.reduce((a, b) => a + b, 0) === 4,
    counts.join(',')
  )
  check(
    'bucketByDay of nothing is 14 zeros',
    bucketByDay([], now).length === 14 && bucketByDay([], now).every((n) => n === 0)
  )
}

// Suggest rules: the prompt carries the existing rules and the typed prompts;
// the answer drops duplicates and rules already written, and clamps counts.
{
  const prompt = buildRuleSuggestPrompt({
    projectName: 'demo',
    sessions: [['always run the gate'], [], ['never use em dashes']],
    existingRules: '- Run the gate before merging'
  })
  check(
    'rule suggestion prompt has the existing rules and only sessions with prompts',
    prompt.includes('Run the gate before merging') &&
      prompt.includes('--- session 2 ---') &&
      !prompt.includes('--- session 3 ---') &&
      prompt.includes('never use em dashes')
  )
  const answer = JSON.stringify({
    is_error: false,
    structured_output: {
      rules: [
        { text: '- Never use em dashes', reason: 'Said twice.', sessions: 9 },
        { text: 'never use em dashes!', reason: 'Duplicate.', sessions: 1 },
        { text: 'Run the gate before merging', reason: 'Already there.', sessions: 2 },
        { text: 'Keep copy short', reason: 'Often.', sessions: 0 }
      ]
    }
  })
  const parsed = parseRuleSuggestions(answer, 3, '- Run the gate before merging')
  check(
    'rule suggestions drop duplicates and existing rules, and clamp the count',
    parsed.ok &&
      parsed.suggestions.length === 2 &&
      parsed.suggestions[0].text === 'Never use em dashes' &&
      parsed.suggestions[0].sessions === 3 &&
      parsed.suggestions[1].sessions === 1,
    JSON.stringify(parsed)
  )
  check(
    'rule suggestions report an unreadable answer, and run quietly with a schema',
    !parseRuleSuggestions('nope', 1, '').ok &&
      ruleSuggestArgs('p').includes('--json-schema') &&
      ruleSuggestArgs('p').includes('--no-session-persistence')
  )
}

// The Git tab's commit log: subject parsing, day headings, avatars.
{
  const a = parseCommitSubject('feat(v2): add the thing (#1593)')
  const b = parseCommitSubject('Fix: not a prefix we know (#7) tail')
  const c = parseCommitSubject('chore: tidy')
  const d = parseCommitSubject('Update greeting')
  check(
    'parseCommitSubject strips prefix, scope and PR number',
    a.type === 'feat' && a.scope === 'v2' && a.message === 'add the thing' && a.pr === 1593,
    JSON.stringify(a)
  )
  check(
    'parseCommitSubject leaves a mid-message number and a plain subject alone',
    b.pr === null &&
      c.type === 'chore' &&
      c.scope === null &&
      c.message === 'tidy' &&
      d.type === null &&
      d.message === 'Update greeting',
    JSON.stringify([b, c, d])
  )
  const now = new Date(2026, 10, 27, 15, 0).getTime() // Fri 27 Nov 2026
  const at = (m: number, day: number, h = 9): number => new Date(2026, m, day, h).getTime()
  const heads = [
    dayHeading(at(10, 27, 1), now),
    dayHeading(at(10, 26), now),
    dayHeading(at(10, 24), now),
    dayHeading(at(10, 18), now),
    dayHeading(at(10, 2), now),
    dayHeading(at(9, 30), now),
    dayHeading(new Date(2025, 11, 3).getTime(), now)
  ]
  check(
    'dayHeading: Today, Yesterday, weekday, Last week, Earlier this month, month names',
    heads.join('|') ===
      'Today|Yesterday|Tuesday|Last week|Earlier this month|October|December 2025',
    heads.join('|')
  )
  const groups = groupByDay(
    [{ authoredAt: at(10, 27, 8) }, { authoredAt: at(10, 27, 2) }, { authoredAt: at(10, 26) }],
    now
  )
  check(
    'groupByDay keeps order and merges neighbours under one heading',
    groups.length === 2 && groups[0].items.length === 2 && groups[1].heading === 'Yesterday'
  )
  check(
    'initials and avatarColour are stable',
    initials('Ada Lovelace') === 'AL' &&
      initials('cher') === 'C' &&
      initials('') === '?' &&
      avatarColour('Ada Lovelace') === avatarColour(' ada lovelace ') &&
      /^var\(--label-[a-z]+\)$/.test(avatarColour('Ada Lovelace'))
  )
}

// Find a file: name beats path, in one piece beats scattered, shorter first.
{
  const files = [
    'src/deep/nested/folder/Button.tsx',
    'src/components/Button.tsx',
    'src/components/primitives/Button.css',
    'docs/button-guide/index.md',
    'src/bt.ts',
    'README.md'
  ]
  const top = (q: string): string[] => rankFiles(files, q).map((m) => m.path)
  check(
    'rankFiles puts a name match before a path match',
    top('button')[0] === 'src/components/Button.tsx' &&
      top('button').indexOf('docs/button-guide/index.md') >
        top('button').indexOf('src/deep/nested/folder/Button.tsx'),
    top('button').join(' | ')
  )
  check(
    'rankFiles puts a contiguous name match before a scattered one',
    rankFiles(['src/b-t-n.ts', 'src/bt.ts'], 'bt')[0].path === 'src/bt.ts'
  )
  check(
    'rankFiles puts shorter paths first, ignores case, and drops non-matches',
    top('BUTTON.TSX')[0] === 'src/components/Button.tsx' && !top('button').includes('README.md'),
    top('BUTTON.TSX').join(' | ')
  )
  const m = rankFiles(files, 'readme')[0]
  check(
    'rankFiles reports which characters matched',
    m.path === 'README.md' && m.positions.join(',') === '0,1,2,3,4,5',
    JSON.stringify(m)
  )
  check(
    'rankFiles finds a path match across folders, caps results, and matches nothing on empty',
    rankFiles(files, 'docsindex')[0]?.path === 'docs/button-guide/index.md' &&
      rankFiles(
        Array.from({ length: 200 }, (_, i) => `a/f${i}.ts`),
        'f',
        50
      ).length === 50 &&
      rankFiles(files, '  ').length === 0
  )
}

// The worktree preview follows the order sessions.ts runs things in.
{
  const base = {
    fetchBeforeCreate: true,
    baseBranch: '',
    sparseDirectories: '',
    ignoredFilesMode: 'symlink' as 'symlink' | 'copy' | 'none',
    setupCommand: 'npm install'
  }
  const labels = (o: Partial<typeof base>): string[] =>
    buildWorktreeSteps({ ...base, ...o }).map((s) => s.label)
  check(
    'buildWorktreeSteps lists fetch, branch, ignored files, setup, then the agent',
    labels({}).join('|') ===
      "git fetch|branch from the remote's default branch|link ignored files|npm install|claude",
    labels({}).join('|')
  )
  check(
    'buildWorktreeSteps drops fetch, a skipped carry and a blank setup, and names the base branch',
    labels({
      fetchBeforeCreate: false,
      baseBranch: ' origin/develop ',
      ignoredFilesMode: 'copy',
      setupCommand: ' '
    }).join('|') === 'branch from origin/develop|copy ignored files|claude' &&
      !labels({ ignoredFilesMode: 'none' }).some((l) => l.includes('ignored files'))
  )
  const sparse = labels({ sparseDirectories: 'a\nb, c\n' })
  check(
    'buildWorktreeSteps puts the folder step before ignored files, and counts folders',
    sparse.indexOf('check out 3 folders') >= 0 &&
      sparse.indexOf('check out 3 folders') < sparse.indexOf('link ignored files') &&
      labels({ sparseDirectories: 'a' }).includes('check out 1 folder'),
    sparse.join('|')
  )
  const longCmd = 'pnpm install && pnpm run build:everything --force'
  const setup = buildWorktreeSteps({ ...base, setupCommand: longCmd }).find(
    (s) => s.kind === 'setup'
  )
  check(
    'buildWorktreeSteps cuts a long setup command and keeps the full text for a tooltip',
    Boolean(setup) && setup!.label.length <= 28 && setup!.title === longCmd
  )
}

// The grid's Activity lanes: classifying transcript lines, and where a time
// sits on a lane.
{
  const now = Date.parse('2026-11-27T12:00:00.000Z')
  const iso = (minAgo: number): string => new Date(now - minAgo * 60_000).toISOString()
  const kindsOf = (line: unknown): string =>
    classifyTranscriptLine(line)
      .map((e) => e.kind)
      .sort()
      .join(',')
  const tool = (name: string): unknown => ({
    type: 'assistant',
    timestamp: iso(5),
    message: { content: [{ type: 'tool_use', name }] }
  })
  const words = (text: string): unknown => ({
    type: 'assistant',
    timestamp: iso(5),
    message: {
      content: [
        { type: 'text', text },
        { type: 'tool_use', name: 'Read' }
      ]
    }
  })
  check(
    'classifyTranscriptLine: tool calls, edits, replies, prompts and questions',
    kindsOf(tool('Bash')) === 'tool' &&
      kindsOf(tool('Edit')) === 'edit' &&
      kindsOf(tool('AskUserQuestion')) === 'question' &&
      kindsOf(words('Done.')) === 'reply,tool' &&
      kindsOf(words('Delete the branches too?')) === 'question,tool' &&
      kindsOf({ type: 'user', timestamp: iso(5), message: { content: 'fix it' } }) === 'prompt'
  )
  check(
    'classifyTranscriptLine ignores tool results, meta lines and lines with no time',
    kindsOf({
      type: 'user',
      timestamp: iso(5),
      message: { content: [{ type: 'tool_result', content: 'ok' }] }
    }) === '' &&
      kindsOf({ type: 'user', isMeta: true, timestamp: iso(5), message: { content: 'x' } }) ===
        '' &&
      kindsOf({ type: 'user', message: { content: 'x' } }) === '' &&
      kindsOf(null) === ''
  )
  const tail = [
    '{"type":"assistant","timesta', // cut off mid-line, as a tail starts
    JSON.stringify({ type: 'user', timestamp: iso(90), message: { content: 'too old' } }),
    JSON.stringify({ type: 'user', timestamp: iso(20), message: { content: 'recent' } }),
    JSON.stringify({ ...(tool('Bash') as object), timestamp: iso(10) })
  ].join('\n')
  const evs = eventsFromTail(tail, now)
  check(
    'eventsFromTail keeps the last hour, oldest first, and skips the cut-off first line',
    evs.length === 2 && evs[0].kind === 'prompt' && evs[1].kind === 'tool' && evs[0].at < evs[1].at,
    JSON.stringify(evs)
  )
  check(
    'timeToFraction maps -60m to 0, now to 1, and clamps outside',
    timeToFraction(now - 60 * 60_000, now) === 0 &&
      timeToFraction(now, now) === 1 &&
      timeToFraction(now - 30 * 60_000, now) === 0.5 &&
      timeToFraction(now - 120 * 60_000, now) === 0 &&
      timeToFraction(now + 5000, now) === 1
  )
  check(
    'axisTicks labels every 15 minutes from -60m to now',
    axisTicks()
      .map((t) => t.label)
      .join(' ') === '-60m -45m -30m -15m now'
  )
}

// The grid's Urgency layout: live sessions only, ordered by how much each
// needs you.
{
  const now = 10_000_000
  const mk = (key: string, status: SessionStatus, activityAt: number | null): LiveSession =>
    ({ key, status, activityAt }) as LiveSession
  const ordered = orderForGrid(
    [
      mk('stopped', 'stopped', now),
      mk('missing', 'missing', now),
      mk('rest-old', 'external', now - 5000),
      mk('working', 'working', now),
      mk('done-old', 'done', now - 31 * 60_000),
      mk('done-new', 'done', now - 29 * 60_000),
      mk('ready', 'ready', now - 1000),
      mk('needs', 'needs_attention', now - 9000),
      mk('rest-new', 'errored', now - 1000)
    ],
    now
  ).map((s) => s.key)
  check(
    'orderForGrid drops stopped and missing, then orders needs you, your turn, working, rest',
    ordered.join(',') === 'needs,ready,done-new,working,rest-new,rest-old,done-old',
    ordered.join(',')
  )
  check(
    'tileKind: done is your turn for 30 minutes, then a small tile',
    tileKind('done', now - 29 * 60_000, now) === 'turn' &&
      tileKind('done', now - 31 * 60_000, now) === 'rest' &&
      tileKind('idle', null, now) === 'turn' &&
      tileKind('needs_attention', null, now) === 'needs'
  )
}

// The age ring on a ticket row: fills over 7 days, muted under 3, attention from 7.
{
  const now = Date.parse('2026-10-10T12:00:00.000Z')
  const ago = (days: number): string => new Date(now - days * 86_400_000).toISOString()
  const a0 = ticketAge(ago(0.5), now)
  const a3 = ticketAge(ago(3), now)
  const a6 = ticketAge(ago(6.2), now)
  const a7 = ticketAge(ago(7), now)
  const a20 = ticketAge(ago(20), now)
  check(
    'ticketAge: whole days, and a ring that fills over 7 days then stops',
    a0?.days === 0 &&
      a6?.days === 6 &&
      a20?.days === 20 &&
      a20.fill === 1 &&
      Math.abs((a3?.fill ?? 0) - 3 / 7) < 1e-9,
    JSON.stringify([a0, a3, a6, a7, a20])
  )
  check(
    'ticketAge: muted under 3 days, normal from 3, attention from 7',
    a0?.tone === 'quiet' &&
      ticketAge(ago(2.9), now)?.tone === 'quiet' &&
      a3?.tone === 'normal' &&
      a6?.tone === 'normal' &&
      a7?.tone === 'attention' &&
      a20?.tone === 'attention'
  )
  check(
    'ticketAge: no date, a bad date or a date in the future gives nothing or zero',
    ticketAge(null, now) === null &&
      ticketAge('nope', now) === null &&
      ticketAge(ago(-2), now)?.days === 0
  )
  check(
    'ageSource prefers the status-category date and says when it fell back to updated',
    ageSource({ statusChanged: ago(2), updated: ago(1) }).exact === true &&
      ageSource({ statusChanged: null, updated: ago(1) }).exact === false &&
      ageSource({ updated: ago(1) }).since === ago(1)
  )
  const sorted = [
    { k: 'new', updated: ago(1), statusChanged: ago(1) },
    { k: 'none', updated: '', statusChanged: null },
    { k: 'old', updated: ago(1), statusChanged: ago(30) },
    { k: 'fallback', updated: ago(9) }
  ]
    .sort(byStuckLongest)
    .map((i) => i.k)
    .join(',')
  check(
    'byStuckLongest puts the longest in its status first and undated tickets last',
    sorted === 'old,fallback,new,none',
    sorted
  )
}

// A skill's YAML frontmatter, as properties above the body.
{
  const a = parseFrontmatter(
    '---\nname: demo\ndescription: "Does a thing: well"\nallowed-tools: [Read]\n---\n\n# Body\n'
  )
  check(
    'parseFrontmatter reads plain and quoted values and returns the body',
    a.props.map((p) => `${p.key}=${p.value}`).join('|') ===
      'name=demo|description=Does a thing: well|allowed-tools=[Read]' && a.body.trim() === '# Body',
    JSON.stringify(a)
  )
  const b = parseFrontmatter(
    '---\r\nname: x\r\ndescription: >\r\n  one\r\n  two\r\ntags:\r\n  - a\r\n  - b\r\n---\r\nText'
  )
  check(
    'parseFrontmatter joins folded blocks and lists',
    b.props.map((p) => `${p.key}=${p.value}`).join('|') === 'name=x|description=one two|tags=a b' &&
      b.body === 'Text',
    JSON.stringify(b)
  )
  const c = parseFrontmatter('# No frontmatter\n---\nnot: yaml\n')
  check(
    'parseFrontmatter leaves text without frontmatter alone',
    c.props.length === 0 && c.body.startsWith('# No frontmatter')
  )
  check(
    'parseFrontmatter on an unclosed block leaves the text alone',
    parseFrontmatter('---\nname: x\nno end').props.length === 0
  )
}

// Auto-tidy's rule: one test per thing that must hold before a worktree goes.
{
  const now = Date.UTC(2026, 10, 27)
  const day = 24 * 60 * 60 * 1000
  const ok: TidyFacts = {
    prState: 'MERGED',
    dirty: false,
    busy: false,
    openSession: false,
    lastCommitAt: now - 8 * day,
    headMatchesPr: true,
    isMain: false,
    missing: false,
    now
  }
  check('shouldTidy: merged, clean, idle, 8 days untouched is tidied', shouldTidy(ok))
  check(
    'shouldTidy: exactly 7 days counts, 6 days and 23 hours does not',
    shouldTidy({ ...ok, lastCommitAt: now - 7 * day }) &&
      !shouldTidy({ ...ok, lastCommitAt: now - 7 * day + 60 * 60 * 1000 })
  )
  check(
    'shouldTidy: an open, closed or missing pull request is never tidied',
    !shouldTidy({ ...ok, prState: 'OPEN' }) &&
      !shouldTidy({ ...ok, prState: 'CLOSED' }) &&
      !shouldTidy({ ...ok, prState: null })
  )
  check(
    'shouldTidy: uncommitted changes, a busy Claude or an open session each block it',
    !shouldTidy({ ...ok, dirty: true }) &&
      !shouldTidy({ ...ok, busy: true }) &&
      !shouldTidy({ ...ok, openSession: true })
  )
  check(
    'shouldTidy: commits made after the merge block it, an unknown match does not',
    !shouldTidy({ ...ok, headMatchesPr: false }) && shouldTidy({ ...ok, headMatchesPr: null })
  )
  check(
    'shouldTidy: no commit time, the main checkout and a lost folder are never tidied',
    !shouldTidy({ ...ok, lastCommitAt: null }) &&
      !shouldTidy({ ...ok, isMain: true }) &&
      !shouldTidy({ ...ok, missing: true })
  )
  check(
    'shouldTidy: the day count is a parameter',
    shouldTidy({ ...ok, lastCommitAt: now - 2 * day }, 1) &&
      !shouldTidy({ ...ok, lastCommitAt: now - 2 * day }, 3)
  )
  check(
    'formatKb: KB, MB and GB, one decimal under 10 GB',
    formatKb(500) === '512 KB' && formatKb(2048) === '2 MB' && formatKb(2_400_000) === '2.5 GB'
  )
}

{
  const start = Date.parse('2026-09-01T00:00:00Z')
  const d = (n: number): string => new Date(start + n * 86_400_000 + 3_600_000).toISOString()
  const b = burnup({
    startMs: start,
    endMs: start + 14 * 86_400_000,
    nowMs: start + 5 * 86_400_000 + 7_200_000,
    issues: [
      { statusCategory: 'done', statusChanged: d(1) },
      { statusCategory: 'done', statusChanged: d(-3) },
      { statusCategory: 'done', statusChanged: d(4) },
      { statusCategory: 'new', statusChanged: d(2) }
    ]
  })
  check(
    'burnup counts tickets done by each day, clamps early ones to day 0, and keeps the total',
    b.days === 14 &&
      b.today === 5 &&
      b.total === 4 &&
      b.done.join(',') === '1,2,2,2,3,3' &&
      b.exact,
    b.done.join(',')
  )
  const u = burnup({
    startMs: start,
    endMs: start + 14 * 86_400_000,
    nowMs: start + 5 * 86_400_000,
    issues: [{ statusCategory: 'done' }, { statusCategory: 'new' }]
  })
  check(
    'burnup puts an undated done ticket at today and says it is not exact',
    !u.exact && u.done.join(',') === '0,0,0,0,0,1',
    u.done.join(',')
  )
  check(
    'burnupPoints draws full height at zero done and ends on the last day',
    burnupPoints(u, 140, 28).startsWith('0.0,28.0') &&
      burnupPoints(u, 140, 28).endsWith('50.0,14.0')
  )
}

// Chat view: tool kinds, the tally, edits as line diffs, and where a file opens.
{
  check(
    'toolKind sorts tools into the seven kinds',
    toolKind('Read') === 'read' &&
      toolKind('MultiEdit') === 'edit' &&
      toolKind('Write') === 'edit' &&
      toolKind('Bash') === 'run' &&
      toolKind('Glob') === 'search' &&
      toolKind('WebFetch') === 'web' &&
      toolKind('Task') === 'agent' &&
      toolKind('mcp__x__y') === 'other'
  )
  const tally = tallyLine(['Edit', 'Read', 'Read', 'Read', 'Bash', 'Write'])
  check('tallyLine reads "3 read · 2 edited · 1 ran"', tally === '3 read · 2 edited · 1 ran', tally)
  const d = lineDiff('a\nb\nc', 'a\nb\nc\nd\ne')
  check(
    'lineDiff keeps the shared lines and adds the new ones',
    d.map((r) => `${r.kind[0]}${r.text}`).join(',') === 'sa,sb,sc,ad,ae',
    JSON.stringify(d)
  )
  const m = lineDiff('x\nold1\nold2\ny', 'x\nnew\ny')
  check(
    'lineDiff shows removed then added lines between unchanged ones',
    m.map((r) => `${r.kind[0]}${r.text}`).join(',') === 'sx,dold1,dold2,anew,sy',
    JSON.stringify(m)
  )
  check(
    'lineDiff of a new file is all added, of an emptied one all removed',
    lineDiff('', 'p\nq').every((r) => r.kind === 'add') &&
      lineDiff('p', '').every((r) => r.kind === 'del') &&
      lineDiff('same', 'same').every((r) => r.kind === 'same')
  )
  const long = Array.from({ length: 12 }, (_, i) => `l${i}`).join('\n')
  const rows = editRows([{ old: long, new: long.replace('l6', 'six') }])
  check(
    'editRows keeps two lines of context around a change and drops the rest',
    rows.map((r) => `${r.kind[0]}${r.text}`).join(',') === 'sl4,sl5,dl6,asix,sl7,sl8',
    JSON.stringify(rows)
  )
  check(
    'lineOfSnippet gives the 1-based line, or null when absent',
    lineOfSnippet('a\nb\nneedle\nc', 'needle') === 3 &&
      lineOfSnippet('a\nb', 'zzz') === null &&
      lineOfSnippet('a', '  ') === null
  )
  check(
    'relativeTo strips the worktree and refuses a path outside it',
    relativeTo('/wt/app', '/wt/app/src/a.ts') === 'src/a.ts' &&
      relativeTo('/wt/app/', '/wt/app/src/a.ts') === 'src/a.ts' &&
      relativeTo('/wt/app', '/wt/application/a.ts') === null &&
      relativeTo('/wt/app', '/etc/passwd') === null
  )
}

{
  const r = (q: string, t: string): string => JSON.stringify(matchRanges(q, t))
  check('matchRanges: empty query matches with no ranges', r('', 'New session') === '[]')
  check(
    'matchRanges: a substring is one range, ignoring case',
    r('SESS', 'New session') === '[[4,8]]'
  )
  check(
    'matchRanges: a subsequence marks each character, merging neighbours',
    r('nss', 'New session') === '[[0,1],[4,5],[6,7]]' &&
      r('nes', 'New session') === '[[0,2],[4,5]]' &&
      r('nwsn', 'New session') === '[[0,1],[2,3],[4,5],[10,11]]'
  )
  check('matchRanges: out-of-order characters do not match', r('zx', 'New session') === 'null')
  check(
    'matchScore: substring by start, subsequence after, none null',
    matchScore('new', 'New session') === 0 &&
      matchScore('sess', 'New session') === 4 &&
      matchScore('nss', 'New session') === 1000 &&
      matchScore('zz', 'New session') === null
  )
  check(
    'splitByRanges cuts the label at the ranges',
    JSON.stringify(splitByRanges('New session', [[4, 8]])) ===
      JSON.stringify([
        { text: 'New ', match: false },
        { text: 'sess', match: true },
        { text: 'ion', match: false }
      ])
  )
  check(
    'shortcutKeys: modifiers each get a chip, then the key',
    JSON.stringify(shortcutKeys('⌘⇧1')) === '["⌘","⇧","1"]' &&
      JSON.stringify(shortcutKeys('⌘/')) === '["⌘","/"]' &&
      JSON.stringify(shortcutKeys('Enter')) === '["Enter"]'
  )
}

{
  // The PR panel's status strip, from what `gh pr view --json` says.
  const run = (status: string, conclusion: string): object => ({
    __typename: 'CheckRun',
    status,
    conclusion
  })
  const labels = (c: ReturnType<typeof prStatusChips>): string =>
    [...c.checks, c.review, c.merge]
      .filter(Boolean)
      .map((x) => x!.label)
      .join('|')
  const clean = prStatusChips({
    statusCheckRollup: [
      run('COMPLETED', 'SUCCESS'),
      run('COMPLETED', 'SKIPPED'),
      { __typename: 'StatusContext', state: 'SUCCESS' },
      run('IN_PROGRESS', ''),
      run('QUEUED', '')
    ],
    reviewDecision: 'APPROVED',
    mergeable: 'MERGEABLE',
    mergeStateStatus: 'CLEAN'
  })
  check(
    'prStatusChips: passed and running checks, approved, ready to merge',
    labels(clean) === '2 running|3 passed|Approved|Ready to merge' &&
      clean.checkState === 'running',
    labels(clean)
  )
  const failing = prStatusChips({
    statusCheckRollup: [
      run('COMPLETED', 'FAILURE'),
      run('COMPLETED', 'TIMED_OUT'),
      { __typename: 'StatusContext', state: 'ERROR' },
      run('COMPLETED', 'SUCCESS')
    ],
    reviewDecision: 'CHANGES_REQUESTED',
    mergeable: 'MERGEABLE',
    mergeStateStatus: 'BLOCKED'
  })
  check(
    'prStatusChips: failures come first and make the check state failing; blocked says nothing about merging',
    labels(failing) === '3 failed|1 passed|Changes requested' &&
      failing.checkState === 'failing' &&
      failing.merge === null &&
      blockedReason('MERGEABLE', 'BLOCKED', 'CHANGES_REQUESTED', failing.failed) ===
        'Changes requested.' &&
      blockedReason('MERGEABLE', 'BLOCKED', '', failing.failed) === 'Required checks are failing.',
    labels(failing)
  )
  const pending = prStatusChips({
    statusCheckRollup: [{ __typename: 'StatusContext', state: 'PENDING' }],
    reviewDecision: 'REVIEW_REQUIRED',
    mergeable: 'MERGEABLE',
    mergeStateStatus: 'BEHIND'
  })
  check(
    'prStatusChips: a pending status is running; review requested; behind base',
    labels(pending) === '1 running|Review requested|Behind base' &&
      pending.checkState === 'running',
    labels(pending)
  )
  const conflict = prStatusChips({
    statusCheckRollup: [],
    reviewDecision: '',
    mergeable: 'CONFLICTING',
    mergeStateStatus: 'DIRTY'
  })
  check(
    'prStatusChips: a conflict shows Conflicts and blocks merge; no checks, no review',
    labels(conflict) === 'Conflicts' &&
      conflict.checkState === 'none' &&
      blockedReason('CONFLICTING', 'DIRTY', '', 0) === 'Has merge conflicts.',
    labels(conflict)
  )
  const odd = prStatusChips({
    statusCheckRollup: null,
    mergeable: 'UNKNOWN',
    mergeStateStatus: 'UNKNOWN'
  })
  check(
    'prStatusChips: unknown or missing data gives no chips',
    labels(odd) === '' && odd.checkState === 'none'
  )
}

// Ticket description editor: Jira wiki -> editor HTML -> wiki must come back unchanged.
{
  const samples: Record<string, string> = {
    headings: 'h1. Title\n\nh3. Smaller',
    paragraphs: 'First line\nsecond line\n\nNext paragraph',
    inline: 'A *bold* and _italic_ and {{mono}} word, *bold _both_*',
    links:
      'See [the docs|https://example.com/a?b=1] or [https://example.com] or https://example.com/x',
    bullets: '* one\n* two\n** nested\n* three',
    numbers: '# first\n# second\n#* mixed child',
    code: '{code:java}\nint a = 1;\n\nif (a < 2) { b(); }\n{code}',
    noformat: '{noformat}\n*not bold*\n{noformat}',
    rule: 'Above\n\n----\n\nBelow',
    quote: 'bq. Quoted *text*',
    table: '||a||b||\n|1|2|',
    quoteBlock: '{quote}\nline one\nline two\n{quote}',
    mention: 'Ping [~accountid:abc123] about !shot.png! and [^file.pdf]',
    snake: 'snake_case_name and a*b*c and 2 * 3 * 4',
    mixed:
      'h2. Context\n\nWe *must* fix [it|https://example.com].\n\n* step one\n* step {{two}}\n\n{code}\nselect 1\n{code}'
  }
  for (const [name, wiki] of Object.entries(samples)) {
    const once = canonicalWiki(wiki)
    check(`wiki editor: ${name} keeps its markup`, once === wiki, JSON.stringify(once))
    const back = htmlToWiki(wikiToHtml(wiki, { abc123: 'Abe' }))
    check(`wiki editor: ${name} survives the editor`, back === wiki, JSON.stringify(back))
  }
  check(
    "wiki editor: html with the browser's div, strong, em, nbsp and trailing br becomes wiki",
    htmlToWiki(
      '<div>Hello&nbsp;<strong>there</strong> <em>you</em><br></div><div><br></div><h2>Head</h2>'
    ) === 'Hello *there* _you_\n\nh2. Head'
  )
  check(
    'wiki editor: a bold run ending in a space keeps the space outside the stars',
    htmlToWiki('<p><b>bold </b>next</p>') === '*bold* next'
  )
  check(
    'wiki editor: typed asterisks that would read as bold are escaped',
    htmlToWiki('<p>use *this* here</p>') === 'use \\*this* here'
  )
  check(
    'wiki editor: a nested browser list and a list kind change follow the list tag',
    htmlToWiki('<ul><li>a<ul><li>b</li></ul></li></ul>') === '* a\n** b' &&
      htmlToWiki('<ol><li data-m="*">x</li></ol>') === '# x'
  )
  check(
    'wiki editor: a new link typed in the editor saves as [label|url]',
    htmlToWiki('<p><a href="https://example.com">site</a></p>') === '[site|https://example.com]'
  )
  check(
    'wiki editor: a code block keeps blank lines and its language',
    htmlToWiki('<pre data-t="code" data-p="sql">a\n\nb</pre>') === '{code:sql}\na\n\nb\n{code}'
  )
}

// Ticket timeline: Jira's changelog as short lines, newest first.
{
  const lines = activityFrom([
    {
      id: '1',
      created: '2026-09-01T10:00:00.000+0000',
      author: { displayName: 'Rae' },
      items: [
        { field: 'status', fromString: 'To Do', toString: 'In Progress' },
        { field: 'labels', fromString: '', toString: 'x' },
        { field: 'assignee', fromString: null, toString: 'Jo' }
      ]
    },
    {
      id: '2',
      created: '2026-09-03T10:00:00.000+0000',
      items: [
        { field: 'Sprint', fromString: 'Sprint 4', toString: 'Sprint 4, Sprint 5' },
        { field: 'assignee', fromString: 'Jo', toString: null }
      ]
    }
  ]).map((l) => l.text)
  check(
    'activity: status, assignee and cycle changes become lines, newest first, other fields dropped',
    JSON.stringify(lines) ===
      JSON.stringify(['Added to Sprint 5', 'Unassigned', 'Moved to In Progress', 'Assigned to Jo']),
    JSON.stringify(lines)
  )
}

// Prompt snippets: the ";" trigger, matching and insertion.
{
  const t = snippetTrigger('fix this ;pr', 12)
  check('snippets: ;name after a space is a trigger', t?.start === 9 && t.query === 'pr')
  check('snippets: ; at the very start is a trigger', snippetTrigger(';', 1)?.query === '')
  check('snippets: ; inside a word is not', snippetTrigger('a;b', 3) === null)
  check('snippets: a space after the name ends it', snippetTrigger(';pr ', 4) === null)
  check(
    'snippets: a name with a dot still triggers',
    snippetTrigger('x ;v2.1', 7)?.query === 'v2.1'
  )
  check(
    'snippets: a name with a dot still triggers',
    snippetTrigger('x ;v2.1', 7)?.query === 'v2.1'
  )
  const entry = (name: string, kind: 'snippet' | 'template' = 'snippet'): PromptEntry => ({
    id: name,
    kind,
    name,
    text: `text of ${name}`
  })
  const found = matchSnippets([entry('my-pr'), entry('pr'), entry('prompt', 'template')], 'pr')
  check(
    'snippets: starts-with first, then contains, never templates',
    found.map((e) => e.name).join() === 'pr,my-pr'
  )
  const done = insertSnippet('fix ;pr now', { start: 4, query: 'pr' }, 7, 'THE TEXT')
  check(
    'snippets: insert replaces ;name and puts the caret after it',
    done.text === 'fix THE TEXT now' && done.caret === 12
  )
}

// ---- A choice Claude Code draws in its pane (no hook fires for it) ----
{
  const sample = [
    '● Artifact(delete "VerOps v2 Plan" · https://claude.ai/artifact/…)',
    '  ⎿ Waiting…',
    '────────────────────────────────────────────',
    ' Permanently delete "VerOps v2 Plan"?',
    '',
    ' ❯ No',
    '   Yes',
    '',
    ' Esc to cancel · Tab to amend',
    '',
    ''
  ].join('\n')
  const got = parseTerminalChoice(sample)
  check(
    'terminal choice: the delete confirmation gives its question, options and selection',
    got?.question === 'Permanently delete "VerOps v2 Plan"?' &&
      got.options.join('|') === 'No|Yes' &&
      got.selected === 0,
    JSON.stringify(got)
  )
  const numbered = parseTerminalChoice(
    '\x1b[1mRun it?\x1b[0m\n\n \x1b[36m❯ 1. Yes\x1b[0m\n   2. No\n\n Esc to cancel\n'
  )
  check(
    'terminal choice: numbered options lose their numbers',
    numbered?.options.join('|') === 'Yes|No' && numbered.selected === 0,
    JSON.stringify(numbered)
  )
  check(
    'terminal choice: a screen with no dialog gives nothing',
    parseTerminalChoice('$ ls\nREADME.md\n> hello\n') === null
  )
  check(
    'terminal choice: Esc to cancel without a ❯ line gives nothing',
    parseTerminalChoice('Sure?\n\n   No\n   Yes\n\n Esc to cancel\n') === null
  )
}

// ---- The Cycle view and the recap ----
{
  const at = (d: number, hour = 9): number => new Date(2026, 11, d, hour).getTime()
  const iso = (d: number, hour = 9): string => new Date(at(d, hour)).toISOString()
  const category = (s: string): string =>
    s === 'Done' ? 'done' : s === 'To Do' ? 'new' : 'indeterminate'
  const moves = statusMovesFrom([
    { created: iso(16), items: [{ field: 'status', fromString: 'In Progress', toString: 'Done' }] },
    { created: iso(15), items: [{ field: 'priority', fromString: 'Low', toString: 'High' }] },
    { created: iso(14), items: [{ field: 'status', fromString: 'To Do', toString: 'In Progress' }] }
  ] as never)
  check(
    'status moves: only status changes, oldest first',
    moves.map((m) => `${m.from}>${m.to}`).join() === 'To Do>In Progress,In Progress>Done',
    JSON.stringify(moves)
  )
  const issue = { status: 'Done', statusCategory: 'done', created: iso(10), statusChanged: iso(16) }
  const periods = statusPeriods(issue, moves, at(18))
  check(
    'status periods: created to now, the last one still open',
    periods.map((p) => p.status).join() === 'To Do,In Progress,Done' && periods[2].to === null,
    JSON.stringify(periods)
  )
  check('time to finish runs from the first work', timeToFinish(periods, category) === 2)
  const days = cycleDays(at(14), at(25), at(18))
  check('cycle days leave out weekends', days.length === 10, String(days.length))
  check(
    'a weekend moment sits at the Monday after it',
    dayPosition(at(19), days) === dayPosition(new Date(2026, 11, 21).getTime(), days)
  )
  const bars = timelineBars(periods, days, at(18), category)
  check(
    'bars: work then done, inside the cycle, none for time not started',
    bars.map((b) => b.kind).join() === 'progress,done' &&
      bars.every((b) => b.left >= 0 && b.left + b.width <= 1),
    JSON.stringify(bars)
  )
  const justDone = timelineBars(
    [{ status: 'Done', from: at(18), to: null }],
    days,
    at(18),
    category
  )
  check(
    'a ticket done this minute has a mark that stops at now',
    justDone[0].left + justDone[0].width <= dayPosition(at(18), days) + 1e-9
  )
  check(
    'spans read in words',
    [0.5, 5, 24, 75].map((n) => spanText(n * 3_600_000)).join() === 'under 1h,5h,1 day,3 days'
  )
  check(
    'work left: working days of 8 hours, done tickets left out',
    formatWork(20) === '2d 4h' &&
      hoursLeft([
        { estimate: '1d', statusCategory: 'new' },
        { estimate: '4h', statusCategory: 'done' }
      ] as never) === 8,
    `${formatWork(20)}`
  )
  const ticket = (key: string, statusCategory: string, assignee: string | null): RecapTicket => ({
    key,
    summary: 'A ticket',
    status: '',
    statusCategory,
    assignee
  })
  const recap = buildRecap({
    name: 'kestrel',
    startDate: iso(14),
    endDate: iso(25),
    tickets: [
      ticket('PROJ-1', 'done', null),
      ticket('PROJ-2', 'done', 'Sam'),
      ticket('PROJ-3', 'new', 'Sam')
    ],
    hasSession: (k) => k === 'PROJ-2',
    timeToFinish: () => null
  })
  check(
    'the recap counts finished, carried over, sessions and people',
    recap.finished.length === 2 &&
      recap.carrying.length === 1 &&
      recap.withSession === 1 &&
      recap.typicalDays === null &&
      recap.people[0].name === 'Sam' &&
      recap.dates === '14 to 25 December',
    JSON.stringify(recap)
  )
  check(
    'working days leave out the weekend',
    Math.abs(weekdaysBetween(at(18), at(21)) - 1) < 1e-9 &&
      weekdaysBetween(at(19, 0), at(20, 23)) === 0,
    String(weekdaysBetween(at(18), at(21)))
  )
  const spent = workStretches(
    [
      { status: 'To Do', from: at(7), to: at(8) },
      { status: 'In Progress', from: at(8), to: at(9) },
      { status: 'Blocked', from: at(9), to: at(11) },
      { status: 'In Progress', from: at(11), to: null }
    ],
    category,
    at(15)
  )
  check(
    'time spent starts when work does, and keeps blocked time apart',
    spent.map((s) => `${s.kind} ${Math.round(s.days)}`).join() ===
      'progress 1,blocked 2,progress 2' && Math.round(daysWorked(spent)) === 5,
    JSON.stringify(spent)
  )
  check(
    'usual time: the middle one, and nothing under ten finished tickets',
    usualDays([1, 2, 3, 4, 5, 6, 7, 8, 9]) === null &&
      usualDays([1, 2, 3, 4, 5, 6, 7, 8, 9, 30]) === 5.5
  )
  check(
    'one very old ticket does not flatten every other bar',
    barScale([2, 90], 4) === 16 && barScale([2, 9], 4) === 9 && barScale([], null) === 5
  )
  check('days are said whole', [0.2, 0.8, 3.6].map(daysText).join() === 'under a day,1 day,4 days')
  const whose = (
    kind: Parameters<typeof cycleGroupOf>[0]['kind'],
    session: string | null = null,
    prNeedsYou = false
  ): string => cycleGroupOf({ kind, session, prNeedsYou })
  check(
    'whose move: yours when a session or pull request waits on you, others when in review or blocked',
    [
      whose('progress', 'needs_attention'),
      whose('review', null, true),
      whose('review', 'ready'),
      whose('blocked'),
      whose('progress', 'ready'),
      whose('progress', 'working'),
      whose('progress'),
      whose('todo'),
      whose('done', 'needs_attention')
    ].join() === 'you,you,others,others,you,moving,moving,todo,done'
  )
  check(
    'held places: a ticket that changed group stays put, a new one joins its own, a gone one leaves',
    JSON.stringify(
      heldPlaces(
        [
          { id: 'moving', keys: ['A', 'B', 'C'] },
          { id: 'done', keys: [] }
        ],
        [
          { id: 'moving', keys: ['D', 'A'] },
          { id: 'done', keys: ['B'] }
        ]
      ).map((g) => g.keys)
    ) === '[["A","B","D"],[]]'
  )
  const slack = recapForSlack(recap)
  check(
    'the Slack recap leads with the count and leaves out an unknown time',
    slack.startsWith('*kestrel*: 2 of 3 finished') && !slack.includes('Typical'),
    slack
  )
}

if (failures) {
  console.error(`${failures} check(s) failed`)
  process.exit(1)
}
console.log('All checks passed')
