import { app } from 'electron'
import { run } from './run'
import { prStatusChips, type PrStatusChips, type PrStatusJson } from './prStatusChips'

/**
 * Everything the pull request card shows beyond the status chips: each check
 * by name and length, who was asked to review and what they said, and for a
 * failed check the end of its log. All from `gh`, by number from the session's
 * worktree or by address for a PR in another repo.
 */

export interface PrCheck {
  name: string
  state: 'passed' | 'running' | 'failed'
  /** Null while running, or when GitHub gave no times. */
  durationMs: number | null
  /** The check's page on GitHub, when it has one. */
  url: string | null
}

export interface PrReviewer {
  login: string
  state: 'approved' | 'changes' | 'commented' | 'requested'
}

export interface PrDetails {
  /** The description as written on GitHub (markdown), trimmed; null when empty. */
  body: string | null
  /** Files the pull request changes; null when GitHub did not say. */
  files: number | null
  /** Commits on the branch and the lines added and removed; null when GitHub did not say. */
  commits: number | null
  additions: number | null
  deletions: number | null
  /** GitHub's own word on draft, which wins over what a list last said. */
  isDraft: boolean | null
  checks: PrCheck[]
  reviewers: PrReviewer[]
  chips: PrStatusChips
}

export type PrDetailsResult = { ok: true; value: PrDetails } | { ok: false; error: string }
export type PrLogResult = { ok: true; log: string } | { ok: false; error: string }

const isFixture = (): boolean =>
  !app.isPackaged && Boolean(process.env.CR_PR_FIXTURE || process.env.CR_SHIP_FIXTURE)

/** The fixture's pull requests: #43 approved and all green, #42 one failed check, #7 conflicts. */
function fixtureDetails(pr: number | string): {
  checks: PrCheck[]
  reviewers: PrReviewer[]
  status: PrStatusJson
} {
  const n = Number(/(\d+)$/.exec(String(pr))?.[1] ?? 42)
  const failing = n === 42 || n === 7
  const checks: PrCheck[] = failing
    ? [
        { name: 'lint', state: 'passed', durationMs: 41_000, url: null },
        { name: 'typecheck', state: 'passed', durationMs: 72_000, url: null },
        { name: 'unit tests', state: 'passed', durationMs: 154_000, url: null },
        {
          name: 'e2e (checkout)',
          state: 'failed',
          durationMs: 318_000,
          url: 'https://github.com/example/fixture/actions/runs/1001/job/2002'
        }
      ]
    : [
        { name: 'lint', state: 'passed', durationMs: 41_000, url: null },
        { name: 'typecheck', state: 'passed', durationMs: 72_000, url: null },
        { name: 'ci/build', state: 'passed', durationMs: null, url: null },
        { name: 'e2e (checkout)', state: 'passed', durationMs: 305_000, url: null }
      ]
  const reviewers: PrReviewer[] = failing
    ? [{ login: 'jack', state: n === 7 ? 'changes' : 'requested' }]
    : [{ login: 'jack', state: 'approved' }]
  return { checks, reviewers, status: fixtureStatus(n, checks, failing) }
}

function fixtureStatus(n: number, checks: PrCheck[], failing: boolean): PrStatusJson {
  const rollup = checks.map((c) =>
    c.state === 'running'
      ? { __typename: 'CheckRun', status: 'IN_PROGRESS', conclusion: '' }
      : {
          __typename: 'CheckRun',
          status: 'COMPLETED',
          conclusion: c.state === 'failed' ? 'FAILURE' : 'SUCCESS'
        }
  )
  const reviewDecision = failing ? (n === 7 ? 'CHANGES_REQUESTED' : 'REVIEW_REQUIRED') : 'APPROVED'
  return {
    statusCheckRollup: rollup,
    reviewDecision,
    mergeable: n === 7 ? 'CONFLICTING' : 'MERGEABLE',
    mergeStateStatus: n === 7 ? 'DIRTY' : 'CLEAN'
  }
}

/** What gh's status json would say about a fixture pull request, by number or address. */
export function fixtureStatusJson(pr: number | string): PrStatusJson {
  return fixtureDetails(pr).status
}

const FIXTURE_BODY = [
  'Checkout now keeps the saved card when the page reloads.',
  '',
  '- Reads the card from the session instead of asking again',
  '- Adds a retry when the payment call times out',
  '- Covers both with checkout.spec.ts',
  '',
  'Tested by paying twice with the same card.'
].join('\n')

const FIXTURE_LOG = [
  'e2e (checkout)  Run npx playwright test checkout',
  'e2e (checkout)  Running 14 tests using 2 workers',
  'e2e (checkout)    1) checkout.spec.ts:31 › pays with a saved card',
  'e2e (checkout)  Error: expect(locator).toHaveText(expected)',
  'e2e (checkout)  Expected string: "Order placed"',
  'e2e (checkout)  Received string: "Something went wrong"',
  'e2e (checkout)  13 passed, 1 failed',
  'e2e (checkout)  Process completed with exit code 1.'
].join('\n')

interface RollupEntry {
  __typename?: string
  name?: string
  context?: string
  status?: string
  conclusion?: string
  state?: string
  startedAt?: string
  completedAt?: string
  detailsUrl?: string
  targetUrl?: string
}

function checkOf(e: RollupEntry): PrCheck {
  const outcome = (e.conclusion || e.state || '').toUpperCase()
  const status = (e.status || '').toUpperCase()
  const state: PrCheck['state'] =
    status && status !== 'COMPLETED'
      ? 'running'
      : ['SUCCESS', 'NEUTRAL', 'SKIPPED'].includes(outcome)
        ? 'passed'
        : [
              'FAILURE',
              'ERROR',
              'TIMED_OUT',
              'CANCELLED',
              'ACTION_REQUIRED',
              'STARTUP_FAILURE'
            ].includes(outcome)
          ? 'failed'
          : 'running'
  const start = e.startedAt ? Date.parse(e.startedAt) : NaN
  const end = e.completedAt ? Date.parse(e.completedAt) : NaN
  return {
    name: e.name || e.context || 'check',
    state,
    durationMs:
      state !== 'running' && Number.isFinite(start) && Number.isFinite(end) && end >= start
        ? end - start
        : null,
    url: e.detailsUrl || e.targetUrl || null
  }
}

export async function pullRequestDetailsFull(
  cwd: string,
  pr: number | string
): Promise<PrDetailsResult> {
  if (isFixture()) {
    const f = fixtureDetails(pr)
    return {
      ok: true,
      value: {
        body: FIXTURE_BODY,
        files: 7,
        commits: 3,
        additions: 48,
        deletions: 6,
        isDraft: null,
        checks: f.checks,
        reviewers: f.reviewers,
        chips: prStatusChips(f.status)
      }
    }
  }
  const res = await run(
    'gh',
    [
      'pr',
      'view',
      String(pr),
      '--json',
      'statusCheckRollup,reviews,reviewRequests,reviewDecision,mergeable,mergeStateStatus,body,changedFiles,isDraft,commits,additions,deletions'
    ],
    { cwd, timeoutMs: 20_000 }
  )
  if (res.code !== 0) return { ok: false, error: ghProblem(res.stderr) }
  try {
    const j = JSON.parse(res.stdout) as {
      statusCheckRollup?: RollupEntry[]
      reviews?: Array<{ author?: { login?: string }; state?: string }>
      reviewRequests?: Array<{ login?: string; name?: string; slug?: string }>
      reviewDecision?: string
      mergeable?: string
      mergeStateStatus?: string
      body?: string
      changedFiles?: number
      commits?: unknown[]
      additions?: number
      deletions?: number
      isDraft?: boolean
    }
    const checks = (Array.isArray(j.statusCheckRollup) ? j.statusCheckRollup : []).map(checkOf)
    // Each reviewer's latest word counts; a plain comment doesn't undo an approval.
    const latest = new Map<string, PrReviewer['state']>()
    for (const r of j.reviews ?? []) {
      const login = r.author?.login
      if (!login) continue
      const s =
        r.state === 'APPROVED' ? 'approved' : r.state === 'CHANGES_REQUESTED' ? 'changes' : null
      if (s) latest.set(login, s)
      else if (r.state === 'COMMENTED' && !latest.has(login)) latest.set(login, 'commented')
    }
    const reviewers: PrReviewer[] = [...latest].map(([login, state]) => ({ login, state }))
    for (const q of j.reviewRequests ?? []) {
      const login = q.login || q.slug || q.name
      if (login && !latest.has(login)) reviewers.push({ login, state: 'requested' })
    }
    return {
      ok: true,
      value: {
        body: (j.body ?? '').trim().slice(0, 4000) || null,
        files: typeof j.changedFiles === 'number' ? j.changedFiles : null,
        commits: Array.isArray(j.commits) ? j.commits.length : null,
        additions: typeof j.additions === 'number' ? j.additions : null,
        deletions: typeof j.deletions === 'number' ? j.deletions : null,
        isDraft: typeof j.isDraft === 'boolean' ? j.isDraft : null,
        checks,
        reviewers,
        chips: prStatusChips(j)
      }
    }
  } catch {
    return { ok: false, error: 'gh gave an answer that could not be read.' }
  }
}

/** One plain line for a gh failure, including the two a user can fix. */
function ghProblem(stderr: string): string {
  if (/not found|ENOENT|command not found/i.test(stderr))
    return 'GitHub’s command line tool (gh) is not installed.'
  if (/auth login|not logged in|authentication/i.test(stderr))
    return 'gh is not signed in. Run gh auth login in a terminal.'
  return stderr.trim().split('\n').pop() || 'GitHub did not answer.'
}

const ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*[A-Za-z]`, 'g')

/** The end of a failed check's log, from the run named in the check's address. */
export async function failedCheckLog(
  cwd: string,
  checkUrl: string | null,
  pr: number | string
): Promise<PrLogResult> {
  if (isFixture()) return { ok: true, log: FIXTURE_LOG }
  const m = /github\.com\/([\w.-]+\/[\w.-]+)\/actions\/runs\/(\d+)(?:\/job\/(\d+))?/.exec(
    checkUrl ?? ''
  )
  if (!m) {
    void pr
    return { ok: false, error: 'This check is not a GitHub Actions run, so it has no log here.' }
  }
  const [, repo, runId, job] = m
  const args = ['run', 'view', runId, '--repo', repo, '--log-failed']
  if (job) args.push('--job', job)
  const res = await run('gh', args, { cwd, timeoutMs: 45_000 })
  if (res.code !== 0) return { ok: false, error: ghProblem(res.stderr) }
  const lines = res.stdout.replace(ANSI, '').split('\n')
  // The step name and job lead every line; the tail is where the error is.
  const tail = lines
    .slice(-60)
    .map((l) => l.replace(/^[^\t]*\t[^\t]*\t(?:\d{4}-[\d-]+T[\d:.]+Z\s?)?/, ''))
    .join('\n')
    .trim()
  return { ok: true, log: tail.length > 6000 ? tail.slice(-6000) : tail }
}
