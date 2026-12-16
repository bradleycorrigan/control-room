import { app } from 'electron'
import { run } from './run'
import { once, Swr } from './swr'
import { prStatusChips } from './prStatusChips'

/**
 * The pull request a session's branch has open, from GitHub's own CLI — so
 * the Backlog can offer to move the ticket along once there's something to
 * review. No gh, no remote, no PR: null, and the offer simply isn't made.
 */
export interface PullRequestInfo {
  number: number
  url: string
  title: string
  state: 'OPEN' | 'MERGED' | 'CLOSED' | string
  isDraft: boolean
}

export async function pullRequestFor(
  recordId: string,
  worktreePath: string,
  branch: string
): Promise<PullRequestInfo | null> {
  // The fixture has no GitHub remote; CR_PR_FIXTURE names the one fixture
  // session that "has" a PR, so the gate can drive the offer.
  if (!app.isPackaged && process.env.CR_PR_FIXTURE) {
    // The ready session's #42 has a failed check; the done session's #43 is approved and green.
    if (process.env.CR_PR_FIXTURE === recordId)
      return {
        number: 42,
        url: 'https://github.com/example/fixture/pull/42',
        title: 'Fixture pull request',
        state: 'OPEN',
        isDraft: false
      }
    if (recordId === 'fixture-rec-done')
      return {
        number: 43,
        url: 'https://github.com/example/fixture/pull/43',
        title: 'Retry failed payments',
        state: 'OPEN',
        isDraft: false
      }
    return null
  }
  if (!branch) return null
  // Two parts of a session asking at once (the header and the ship panel)
  // share one gh call.
  return once(`branch-pr:${worktreePath}:${branch}`, () => fetchBranchPr(worktreePath, branch))
}

async function fetchBranchPr(
  worktreePath: string,
  branch: string
): Promise<PullRequestInfo | null> {
  const res = await run('gh', ['pr', 'view', branch, '--json', 'number,url,title,state,isDraft'], {
    cwd: worktreePath,
    timeoutMs: 10_000
  })
  if (res.code !== 0) return null
  try {
    const pr = JSON.parse(res.stdout) as PullRequestInfo
    return pr.url ? pr : null
  } catch {
    return null
  }
}

/** A pull request a session opened, wherever it lives, with its state when GitHub can say. */
export interface LinkedPullRequest {
  number: number
  url: string
  /** `owner/name`. */
  repository: string
  /** Null when gh couldn't say (offline, no access, no gh): the chip still links. */
  state: 'OPEN' | 'MERGED' | 'CLOSED' | null
  /** Null when gh couldn't say. */
  title: string | null
  isDraft: boolean
  /** Worst check state, from the same gh call that gives the state. Null when unknown or no checks. */
  checks?: 'passing' | 'running' | 'failing' | null
  /** Where the review stands, from the same gh call. Null when none is asked for or gh couldn't say. */
  review?: 'approved' | 'changes' | 'required' | null
}

type PrDetails = Pick<LinkedPullRequest, 'state' | 'title' | 'isDraft' | 'checks' | 'review'>

// A PR's state changes rarely; the header asks every time the agent finishes
// a turn. An answer under a minute old is used as is; one under an hour old
// is shown at once while gh is asked again behind it.
const stateCache = new Swr<PrDetails>('pr-details', 60_000, 60 * 60_000)

function pullRequestDetails(url: string): Promise<PrDetails> {
  return stateCache.get(url, () => fetchPullRequestDetails(url))
}

async function fetchPullRequestDetails(url: string): Promise<PrDetails> {
  const details: PrDetails = {
    state: null,
    title: null,
    isDraft: false,
    checks: null,
    review: null
  }
  // gh takes a PR's URL from any directory, so no checkout of its repo is needed.
  const res = await run(
    'gh',
    ['pr', 'view', url, '--json', 'state,title,isDraft,statusCheckRollup,reviewDecision'],
    {
      timeoutMs: 10_000
    }
  )
  if (res.code === 0) {
    try {
      const j = JSON.parse(res.stdout) as {
        state?: string
        title?: string
        isDraft?: boolean
        statusCheckRollup?: unknown
        reviewDecision?: string
      }
      if (j.state === 'OPEN' || j.state === 'MERGED' || j.state === 'CLOSED')
        details.state = j.state
      if (typeof j.title === 'string' && j.title) details.title = j.title
      details.isDraft = j.isDraft === true
      details.review =
        j.reviewDecision === 'APPROVED'
          ? 'approved'
          : j.reviewDecision === 'CHANGES_REQUESTED'
            ? 'changes'
            : j.reviewDecision === 'REVIEW_REQUIRED'
              ? 'required'
              : null
      const state = prStatusChips({ statusCheckRollup: j.statusCheckRollup }).checkState
      details.checks = state === 'none' ? null : state
    } catch {
      // Leave it unknown.
    }
  }
  return details
}

/** Forget what gh said about a PR, after Control Room changes it (out of draft). */
export function forgetPullRequestDetails(url: string): void {
  stateCache.forget(url)
}

/** Whether a string is a GitHub pull request's web address. */
export function isPullRequestUrl(url: unknown): url is string {
  return typeof url === 'string' && /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+$/.test(url)
}

export async function linkedPullRequests(
  links: { number: number; url: string; repository: string }[]
): Promise<LinkedPullRequest[]> {
  return Promise.all(links.map(async (l) => ({ ...l, ...(await pullRequestDetails(l.url)) })))
}

export type PullRequestDiffResult =
  { ok: true; patch: string; truncated: boolean } | { ok: false; error: string }

const MAX_PR_DIFF_BYTES = 2 * 1024 * 1024

// What `gh pr diff` says in the fixture, by PR number: a small patch each.
// #8 fails, so the gate can see the error and its Retry.
const FIXTURE_PR_DIFFS: Record<number, string> = {
  42:
    'diff --git a/READY.md b/READY.md\nnew file mode 100644\nindex 0000000..1111111\n--- /dev/null\n+++ b/READY.md\n@@ -0,0 +1 @@\n+Ready for review.\n' +
    'diff --git a/docs/notes.md b/docs/notes.md\nindex 2222222..3333333 100644\n--- a/docs/notes.md\n+++ b/docs/notes.md\n@@ -1,2 +1,2 @@\n keep this line\n-old fixture line\n+new fixture line\n',
  7: 'diff --git a/lib/other.ts b/lib/other.ts\nindex 4444444..5555555 100644\n--- a/lib/other.ts\n+++ b/lib/other.ts\n@@ -1 +1,2 @@\n export const other = 1\n+export const second = 2\n'
}

/**
 * A pull request's diff, from gh, for the pull request at `url` (its repo and
 * number come from the address, so no checkout is needed).
 */
export async function pullRequestDiff(url: string): Promise<PullRequestDiffResult> {
  const m = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)$/.exec(url)
  if (!m) return { ok: false, error: 'Not a pull request address.' }
  const [, repo, number] = m
  if (!app.isPackaged && process.env.CR_PR_FIXTURE) {
    const patch = FIXTURE_PR_DIFFS[Number(number)]
    return patch
      ? { ok: true, patch, truncated: false }
      : { ok: false, error: `gh: could not load pull request #${number} (fixture)` }
  }
  const res = await run('gh', ['pr', 'diff', number, '--repo', repo], { timeoutMs: 30_000 })
  if (res.code !== 0) {
    return { ok: false, error: res.stderr.trim() || `gh pr diff failed for #${number}.` }
  }
  const truncated = Buffer.byteLength(res.stdout, 'utf8') > MAX_PR_DIFF_BYTES
  return {
    ok: true,
    patch: truncated ? res.stdout.slice(0, MAX_PR_DIFF_BYTES) : res.stdout,
    truncated
  }
}
