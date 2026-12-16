// Checks for the Git tab's branch grouping and graph timeline
// (src/renderer/src/lib/gitBranches.ts). Run: npx tsx scripts/verify-git-branches.ts

import type { SessionBranch, WorktreePullRequest } from '../src/renderer/src/api'
import {
  branchGroup,
  isMerged,
  branchStateWords,
  groupBranches,
  matchesFilter,
  timeline
} from '../src/renderer/src/lib/gitBranches'

let failures = 0
function check(name: string, ok: boolean, detail = ''): void {
  if (!ok) failures++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : ` — ${detail}`}`)
}

const DAY = 86_400_000
const now = Date.UTC(2026, 11, 16, 12)
const branch = (over: Partial<SessionBranch>): SessionBranch => ({
  sessionId: over.branch ?? 'x',
  title: 'A session',
  branch: 'x',
  hasUpstream: false,
  ahead: 0,
  behind: 0,
  unpushed: 0,
  changed: 0,
  forkedAt: now - 5 * DAY,
  commitTimes: [],
  behindBase: 0,
  inBase: false,
  worktreeGone: false,
  lastActivityAt: now - 5 * DAY,
  createdAt: now - 5 * DAY,
  ...over
})
const pr = (state: WorktreePullRequest['state'], number = 7): WorktreePullRequest => ({
  number,
  state,
  url: 'https://example.com/pr'
})

const dirty = branch({ branch: 'dirty', changed: 3, unpushed: 2 })
const ahead = branch({ branch: 'ahead', hasUpstream: true, ahead: 2 })
const local = branch({ branch: 'local', unpushed: 4 })
const review = branch({ branch: 'review', hasUpstream: true })
const merged = branch({ branch: 'merged', hasUpstream: true })
const idle = branch({ branch: 'idle', title: 'Omni company metrics' })

check(
  'uncommitted work comes first, even with commits to push',
  branchGroup(dirty, undefined) === 'changed'
)
check(
  'commits GitHub lacks, tracked or not, are to push',
  branchGroup(ahead, undefined) === 'push' && branchGroup(local, undefined) === 'push'
)
check(
  'an open pull request with nothing new is in review',
  branchGroup(review, pr('OPEN')) === 'review'
)
check(
  'merged or untouched is quiet',
  branchGroup(merged, pr('MERGED')) === 'quiet' && branchGroup(idle, undefined) === 'quiet'
)
check(
  'state words say what is waiting',
  branchStateWords(dirty, undefined) === '3 changed' &&
    branchStateWords(local, undefined) === '4 to push' &&
    branchStateWords(review, pr('OPEN', 412)) === '#412 open' &&
    branchStateWords(merged, pr('MERGED')) === 'merged' &&
    branchStateWords(idle, undefined) === 'nothing new'
)
const groups = groupBranches([idle, dirty, review, ahead], { review: pr('OPEN') })
check(
  'grouping keeps every branch once',
  groups.changed.length + groups.push.length + groups.review.length + groups.quiet.length === 4
)
check(
  'filter matches title or branch, any case',
  matchesFilter(idle, 'omni') && matchesFilter(dirty, 'DIR') && !matchesFilter(dirty, 'omni')
)

const line = timeline([branch({ forkedAt: now - 40 * DAY })], now)
check(
  'the timeline starts at the oldest fork',
  Math.abs(line.start - (now - 40 * DAY)) < 1 && line.at(now) === 1 && line.at(line.start) === 0
)
check(
  'it shows at least three weeks',
  timeline([branch({ forkedAt: now - DAY })], now).start <= now - 21 * DAY
)
check(
  'it labels at most six dates, oldest first',
  line.ticks.length > 0 &&
    line.ticks.length <= 6 &&
    line.ticks.every((t, i, a) => i === 0 || a[i - 1].t < t.t)
)

const gone = branch({ branch: 'gone', worktreeGone: true, changed: 0 })
check('a gone folder sits in its own group', branchGroup(gone, undefined) === 'gone')
check(
  'a merged branch with nothing changed is quiet, even with commits to push',
  branchGroup(branch({ branch: 'm', unpushed: 3 }), pr('MERGED')) === 'quiet' &&
    isMerged(branch({ inBase: true }), undefined)
)
const older = branch({ branch: 'older', changed: 1, lastActivityAt: now - 9 * DAY })
const newer = branch({ branch: 'newer', changed: 1, lastActivityAt: now - 1 * DAY })
check(
  'each group lists the most recent activity first',
  groupBranches([older, newer], {})
    .changed.map((b) => b.branch)
    .join() === 'newer,older'
)

if (failures) {
  console.log(`${failures} check(s) failed`)
  process.exit(1)
}
console.log('All checks passed')
