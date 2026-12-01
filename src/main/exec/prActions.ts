import { app } from 'electron'
import { run } from './run'
import type { ShipResult } from './ship'
import {
  blockedReason,
  prStatusChips,
  type PrStatusChips,
  type PrStatusJson
} from './prStatusChips'

/**
 * What can be done to an open pull request from the PR panel: merge it,
 * close it, put it back into draft, and delete its branch on GitHub after.
 * Everything goes through `gh`, by number from the session's worktree or by
 * URL for a PR in another repo, so no other checkout is needed.
 */

export type MergeMethod = 'squash' | 'merge' | 'rebase'

export interface PrStatus {
  /** The method this repo allows, squash first. Null when it allows none we can use. */
  method: MergeMethod | null
  /** Why it can't be merged now, in a few words. Null when it can. */
  blocked: string | null
  /** The branch the PR merges from, for deleting it after. */
  headRefName: string | null
  /** `owner/name` of the repo the PR is in. */
  repository: string | null
  /** The status strip: checks, review and mergeability. */
  chips: PrStatusChips
}

export type PrStatusResult = { ok: true; value: PrStatus } | { ok: false; error: string }

// The fixture has no GitHub remote: the gate's fixture PR merges cleanly, and
// every action succeeds without calling gh. Never in a packaged build.
const isFixture = (): boolean =>
  !app.isPackaged && Boolean(process.env.CR_PR_FIXTURE || process.env.CR_SHIP_FIXTURE)

const failed = (res: { stderr: string }, fallback: string): ShipResult => ({
  ok: false,
  error: res.stderr.trim().split('\n').pop() || fallback
})

/** `owner/name` from a GitHub pull request address. */
function repoOf(url: string): string | null {
  return /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/\d+/.exec(url)?.[1] ?? null
}

const methodCache = new Map<string, MergeMethod>()

export async function pullRequestStatus(cwd: string, pr: number | string): Promise<PrStatusResult> {
  if (isFixture()) {
    // The fixture's PRs, by number or address: #7 has a conflict and a failing
    // check, anything else is clean with one check still running.
    const conflict = String(pr).endsWith('/pull/7')
    const pv: PrStatusJson = conflict
      ? {
          statusCheckRollup: [
            { __typename: 'CheckRun', status: 'COMPLETED', conclusion: 'SUCCESS' },
            { __typename: 'CheckRun', status: 'COMPLETED', conclusion: 'FAILURE' }
          ],
          reviewDecision: 'CHANGES_REQUESTED',
          mergeable: 'CONFLICTING',
          mergeStateStatus: 'DIRTY'
        }
      : {
          statusCheckRollup: [
            { __typename: 'CheckRun', status: 'COMPLETED', conclusion: 'SUCCESS' },
            { __typename: 'CheckRun', status: 'COMPLETED', conclusion: 'SUCCESS' },
            { __typename: 'StatusContext', state: 'SUCCESS' },
            { __typename: 'CheckRun', status: 'IN_PROGRESS', conclusion: '' }
          ],
          reviewDecision: 'APPROVED',
          mergeable: 'MERGEABLE',
          mergeStateStatus: 'CLEAN'
        }
    const chips = prStatusChips(pv)
    return {
      ok: true,
      value: {
        method: 'squash',
        blocked: blockedReason(
          pv.mergeable ?? undefined,
          pv.mergeStateStatus ?? undefined,
          pv.reviewDecision ?? undefined,
          chips.failed
        ),
        headRefName: 'fixture/ready',
        repository: 'example/fixture',
        chips
      }
    }
  }
  const view = await run(
    'gh',
    [
      'pr',
      'view',
      String(pr),
      '--json',
      'url,mergeable,mergeStateStatus,reviewDecision,headRefName,statusCheckRollup'
    ],
    { cwd, timeoutMs: 20_000 }
  )
  if (view.code !== 0) return { ok: false, error: failed(view, 'gh pr view failed').error! }
  let pv: {
    url?: string
    mergeable?: string
    mergeStateStatus?: string
    reviewDecision?: string
    headRefName?: string
    statusCheckRollup?: unknown
  }
  try {
    pv = JSON.parse(view.stdout)
  } catch {
    return { ok: false, error: 'gh gave an answer that could not be read.' }
  }
  const repository = pv.url ? repoOf(pv.url) : null
  const chips = prStatusChips(pv)
  let method: MergeMethod | null = repository ? (methodCache.get(repository) ?? null) : null
  // A repo's allowed methods hardly ever change; the panel asks every 30 seconds.
  if (repository && !method) {
    const repo = await run(
      'gh',
      [
        'repo',
        'view',
        repository,
        '--json',
        'squashMergeAllowed,mergeCommitAllowed,rebaseMergeAllowed'
      ],
      { cwd, timeoutMs: 20_000 }
    )
    try {
      const r = JSON.parse(repo.stdout) as Record<string, boolean>
      method = r.squashMergeAllowed
        ? 'squash'
        : r.mergeCommitAllowed
          ? 'merge'
          : r.rebaseMergeAllowed
            ? 'rebase'
            : null
    } catch {
      method = null
    }
    if (method) methodCache.set(repository, method)
  }
  return {
    ok: true,
    value: {
      method,
      blocked: method
        ? blockedReason(pv.mergeable, pv.mergeStateStatus, pv.reviewDecision, chips.failed)
        : 'This repo allows no merge method Control Room can use.',
      headRefName: pv.headRefName ?? null,
      repository,
      chips
    }
  }
}

/** `gh pr ready --undo`: back into draft. */
export async function convertToDraft(cwd: string, pr: number | string): Promise<ShipResult> {
  if (isFixture()) return { ok: true }
  const res = await run('gh', ['pr', 'ready', String(pr), '--undo'], { cwd, timeoutMs: 60_000 })
  return res.code === 0 ? { ok: true } : failed(res, 'gh pr ready --undo failed')
}

/**
 * The branch on GitHub, by the API rather than `git push --delete`: it works
 * for a PR in another repo too, and never touches the local branch, which the
 * session's worktree still has checked out.
 */
async function deleteRemoteBranch(
  cwd: string,
  repository: string,
  branch: string
): Promise<ShipResult> {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repository) || !branch || branch.includes('..'))
    return { ok: false, error: 'No branch to delete.' }
  const ref = branch.split('/').map(encodeURIComponent).join('/')
  const res = await run(
    'gh',
    ['api', '-X', 'DELETE', `repos/${repository}/git/refs/heads/${ref}`],
    { cwd, timeoutMs: 30_000 }
  )
  return res.code === 0 ? { ok: true } : failed(res, 'Could not delete the branch.')
}

async function thenDeleteBranch(
  cwd: string,
  pr: number | string,
  done: string,
  deleteBranch: boolean
): Promise<ShipResult & { branchError?: string }> {
  if (!deleteBranch || isFixture()) return { ok: true }
  const status = await pullRequestStatus(cwd, pr)
  if (!status.ok || !status.value.repository || !status.value.headRefName)
    return { ok: true, branchError: `${done}, but the branch couldn't be found to delete.` }
  const del = await deleteRemoteBranch(cwd, status.value.repository, status.value.headRefName)
  return del.ok ? { ok: true } : { ok: true, branchError: `${done}, but ${del.error}` }
}

/** `gh pr close`, then the branch on GitHub if asked. */
export async function closePullRequest(
  cwd: string,
  pr: number | string,
  deleteBranch: boolean
): Promise<ShipResult & { branchError?: string }> {
  if (isFixture()) return { ok: true }
  const res = await run('gh', ['pr', 'close', String(pr)], { cwd, timeoutMs: 60_000 })
  if (res.code !== 0) return failed(res, 'gh pr close failed')
  return thenDeleteBranch(cwd, pr, 'Closed', deleteBranch)
}

/**
 * `gh pr merge` with the repo's method. Not `--delete-branch`: that also
 * deletes the local branch, which fails in a worktree that has it checked out.
 */
export async function mergePullRequest(
  cwd: string,
  pr: number | string,
  method: MergeMethod,
  deleteBranch: boolean
): Promise<ShipResult & { branchError?: string }> {
  if (isFixture()) return { ok: true }
  const res = await run('gh', ['pr', 'merge', String(pr), `--${method}`], {
    cwd,
    timeoutMs: 90_000
  })
  if (res.code !== 0) return failed(res, 'gh pr merge failed')
  return thenDeleteBranch(cwd, pr, 'Merged', deleteBranch)
}
