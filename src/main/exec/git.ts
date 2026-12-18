import { app } from 'electron'
import { lstat, realpath, rm, unlink, copyFile, mkdir, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { run } from './run'

export async function findMainCheckout(anyPathInRepo: string): Promise<string | null> {
  const res = await run('git', [
    '-C',
    anyPathInRepo,
    'rev-parse',
    '--path-format=absolute',
    '--git-common-dir'
  ])
  return res.code === 0 ? dirname(res.stdout.trim()) : null
}

export interface GitWorktree {
  path: string
  head: string | null
  branch: string | null
  bare: boolean
  locked: boolean
  prunable: boolean
}

/** The folder under `<project>.worktrees` that holds the project's clean copy of main. */
export const CLEAN_MAIN_DIR = '_main'

/** True for the app's own clean-main worktree, which is never a session's. */
export function isCleanMainPath(path: string): boolean {
  return path.endsWith(`.worktrees/${CLEAN_MAIN_DIR}`)
}

/**
 * Every worktree git lists. The clean-main worktree (see exec/cleanMain.ts) is
 * left out unless asked for, so it never shows as a stray worktree in the
 * overview, the clean-up dialog or the tidy job.
 */
export async function listWorktrees(
  repoPath: string,
  opts: { withCleanMain?: boolean } = {}
): Promise<GitWorktree[]> {
  const res = await run('git', ['-C', repoPath, 'worktree', 'list', '--porcelain'])
  if (res.code !== 0) return []

  const worktrees: GitWorktree[] = []
  let current: GitWorktree | null = null

  const push = (): void => {
    if (current) worktrees.push(current)
  }

  for (const line of res.stdout.split('\n')) {
    if (line.startsWith('worktree ')) {
      push()
      current = {
        path: line.slice('worktree '.length),
        head: null,
        branch: null,
        bare: false,
        locked: false,
        prunable: false
      }
    } else if (!current) {
      continue
    } else if (line.startsWith('HEAD ')) {
      current.head = line.slice('HEAD '.length)
    } else if (line.startsWith('branch ')) {
      current.branch = line.slice('branch '.length)
    } else if (line === 'bare') {
      current.bare = true
    } else if (line === 'locked' || line.startsWith('locked ')) {
      current.locked = true
    } else if (line === 'prunable' || line.startsWith('prunable ')) {
      current.prunable = true
    }
  }
  push()

  return opts.withCleanMain ? worktrees : worktrees.filter((w) => !isCleanMainPath(w.path))
}

export async function branchOfWorktree(worktreePath: string): Promise<string | null> {
  const res = await run('git', ['-C', worktreePath, 'rev-parse', '--abbrev-ref', 'HEAD'])
  return res.code === 0 ? res.stdout.trim() : null
}

export interface GitOpResult {
  ok: boolean
  error?: string
}

// `fetchOrigin` and the `addWorktree*` family below each come in two shapes:
// a bare boolean (kept byte-for-byte, still used by `ipc.ts`'s
// `worktrees:create` handler, which only ever checks truthiness — changing
// that contract would silently turn its `if (!ok)` checks into dead code)
// and a `*Result` twin that also carries `res.stderr`. An audit found the
// session-creation path (sessions.ts) discarded that stderr and surfaced
// only a bare "git fetch origin failed" / "git worktree add failed" with no
// auth error, no "already exists", nothing — `createSession` calls the
// `*Result` versions so it can show the real reason.
export async function fetchOriginResult(repoPath: string): Promise<GitOpResult> {
  const res = await run('git', ['-C', repoPath, 'fetch', 'origin'], { timeoutMs: 60_000 })
  if (res.code === 0) return { ok: true }
  return { ok: false, error: res.stderr.trim() || `git fetch origin exited ${res.code}` }
}

export async function fetchOrigin(repoPath: string): Promise<boolean> {
  return (await fetchOriginResult(repoPath)).ok
}

export async function localBranchExists(repoPath: string, branch: string): Promise<boolean> {
  const res = await run('git', [
    '-C',
    repoPath,
    'show-ref',
    '--verify',
    '--quiet',
    `refs/heads/${branch}`
  ])
  return res.code === 0
}

export async function remoteBranchExists(repoPath: string, branch: string): Promise<boolean> {
  const res = await run('git', [
    '-C',
    repoPath,
    'show-ref',
    '--verify',
    '--quiet',
    `refs/remotes/origin/${branch}`
  ])
  return res.code === 0
}

/**
 * `git worktree add` refuses to check a branch out a second time — the
 * single most common way that fails is the branch already being checked
 * out in the main checkout itself. Returns the path it's checked out at,
 * or null if it isn't checked out anywhere (a real worktree-add failure).
 */
export async function isBranchCheckedOutElsewhere(
  repoPath: string,
  branch: string
): Promise<string | null> {
  const res = await run('git', ['-C', repoPath, 'worktree', 'list', '--porcelain'])
  if (res.code !== 0) return null
  let currentPath: string | null = null
  for (const line of res.stdout.split('\n')) {
    if (line.startsWith('worktree ')) {
      currentPath = line.slice('worktree '.length).trim()
    } else if (line === `branch refs/heads/${branch}` && currentPath) {
      return currentPath
    }
  }
  return null
}

/**
 * The remote's actual default branch (plan 4 §7.2's fallback for
 * `worktreeBaseBranch` when a project doesn't set one) — never a hardcoded
 * "main". Reads `origin/HEAD`; if that symref was never set locally (common
 * on an older clone), asks origin once and sets it so the next call is
 * cheap. Falls back to "main" only if both fail.
 */
export async function getDefaultBranch(repoPath: string): Promise<string> {
  const read = async (): Promise<string | null> => {
    const res = await run('git', [
      '-C',
      repoPath,
      'symbolic-ref',
      '--short',
      'refs/remotes/origin/HEAD'
    ])
    if (res.code !== 0) return null
    const ref = res.stdout.trim()
    return ref ? ref.replace(/^origin\//, '') : null
  }

  const existing = await read()
  if (existing) return existing

  const setHead = await run('git', ['-C', repoPath, 'remote', 'set-head', 'origin', '-a'])
  if (setHead.code === 0) {
    const retried = await read()
    if (retried) return retried
  }

  return 'main'
}

/**
 * `--no-track` is mandatory: without it the first `git push` from the new
 * worktree fails with an upstream mismatch. `baseBranch` is what the new
 * branch is cut from — plan 4 §7.2's `worktreeBaseBranch`, or the caller's
 * resolved default-branch fallback.
 */
export async function addWorktreeNewBranchResult(
  repoPath: string,
  dir: string,
  branch: string,
  baseBranch = 'origin/main'
): Promise<GitOpResult> {
  const res = await run(
    'git',
    ['-C', repoPath, 'worktree', 'add', dir, '-b', branch, '--no-track', baseBranch],
    {
      timeoutMs: 30_000
    }
  )
  if (res.code === 0) return { ok: true }
  return { ok: false, error: res.stderr.trim() || `git worktree add exited ${res.code}` }
}

export async function addWorktreeNewBranch(
  repoPath: string,
  dir: string,
  branch: string,
  baseBranch = 'origin/main'
): Promise<boolean> {
  return (await addWorktreeNewBranchResult(repoPath, dir, branch, baseBranch)).ok
}

/**
 * A worktree at `ref`'s commit, on no branch. Git checks a branch out only
 * once, but any number of detached worktrees can sit on the same commit, so
 * several sessions can all start from main.
 */
export async function addWorktreeDetachedResult(
  repoPath: string,
  dir: string,
  ref: string
): Promise<GitOpResult> {
  const res = await run('git', ['-C', repoPath, 'worktree', 'add', '--detach', dir, ref], {
    timeoutMs: 30_000
  })
  if (res.code === 0) return { ok: true }
  return { ok: false, error: res.stderr.trim() || `git worktree add exited ${res.code}` }
}

export async function addWorktreeExistingLocalBranchResult(
  repoPath: string,
  dir: string,
  branch: string
): Promise<GitOpResult> {
  const res = await run('git', ['-C', repoPath, 'worktree', 'add', dir, branch], {
    timeoutMs: 30_000
  })
  if (res.code === 0) return { ok: true }
  return { ok: false, error: res.stderr.trim() || `git worktree add exited ${res.code}` }
}

export async function addWorktreeExistingLocalBranch(
  repoPath: string,
  dir: string,
  branch: string
): Promise<boolean> {
  return (await addWorktreeExistingLocalBranchResult(repoPath, dir, branch)).ok
}

export async function addWorktreeExistingRemoteBranchResult(
  repoPath: string,
  dir: string,
  branch: string
): Promise<GitOpResult> {
  const res = await run(
    'git',
    ['-C', repoPath, 'worktree', 'add', dir, '--track', '-b', branch, `origin/${branch}`],
    { timeoutMs: 30_000 }
  )
  if (res.code === 0) return { ok: true }
  return { ok: false, error: res.stderr.trim() || `git worktree add exited ${res.code}` }
}

export async function addWorktreeExistingRemoteBranch(
  repoPath: string,
  dir: string,
  branch: string
): Promise<boolean> {
  return (await addWorktreeExistingRemoteBranchResult(repoPath, dir, branch)).ok
}

export async function mergeBase(
  worktreePath: string,
  baseRef = 'origin/main'
): Promise<string | null> {
  const res = await run('git', ['-C', worktreePath, 'merge-base', 'HEAD', baseRef])
  return res.code === 0 ? res.stdout.trim() : null
}

/**
 * A file as it was at `base` (a commit the diff names), for the editor's
 * inline diff. null when the file didn't exist there (added since) or the
 * path or commit isn't plausible.
 */
export async function fileAtRevision(
  worktreePath: string,
  base: string,
  relPath: string
): Promise<string | null> {
  if (!/^[0-9a-f]{7,40}$/i.test(base)) return null
  if (relPath.startsWith('/') || relPath.split('/').includes('..')) return null
  const res = await run('git', ['-C', worktreePath, 'show', `${base}:${relPath}`], {
    timeoutMs: 10_000
  })
  return res.code === 0 ? res.stdout : null
}

export async function diffNumstat(worktreePath: string, base: string): Promise<string> {
  const res = await run('git', ['-C', worktreePath, 'diff', '--numstat', base])
  return res.code === 0 ? res.stdout : ''
}

export async function diffPatch(worktreePath: string, base: string): Promise<string> {
  const res = await run('git', ['-C', worktreePath, 'diff', '--no-color', base], {
    timeoutMs: 30_000
  })
  return res.code === 0 ? res.stdout : ''
}

/**
 * The untracked paths in `paths` that are links worktree setup made:
 * `carryIgnoredFiles` links each ignored top-level entry of the main checkout
 * into a new worktree. A pattern that only matches folders (`.venv/`,
 * `.devcontainer/`) doesn't match a link, so git lists the link as untracked,
 * and the worktree looked dirty from the moment it was made: delete refused
 * it, and cleanup skipped it. A top-level link that resolves to the main
 * checkout's entry of the same name is setup, not work, like LOCAL_ONLY.
 */
async function carriedLinks(worktreePath: string, paths: string[]): Promise<Set<string>> {
  const found = new Set<string>()
  const links: string[] = []
  for (const path of paths) {
    const name = path.replace(/\/+$/, '')
    if (!name || name.includes('/')) continue
    const stat = await lstat(join(worktreePath, name)).catch(() => null)
    if (stat?.isSymbolicLink()) links.push(path)
  }
  if (links.length === 0) return found
  const common = await run('git', [
    '-C',
    worktreePath,
    'rev-parse',
    '--path-format=absolute',
    '--git-common-dir'
  ])
  if (common.code !== 0) return found
  const mainCheckout = dirname(common.stdout.trim())
  // In the main checkout itself every link would "resolve to its own entry".
  const [here, main] = await Promise.all([
    realpath(worktreePath).catch(() => worktreePath),
    realpath(mainCheckout).catch(() => mainCheckout)
  ])
  if (here === main) return found
  for (const path of links) {
    const name = path.replace(/\/+$/, '')
    const [target, expected] = await Promise.all([
      realpath(join(worktreePath, name)).catch(() => null),
      realpath(join(mainCheckout, name)).catch(() => null)
    ])
    if (target && target === expected) found.add(path)
  }
  return found
}

/**
 * Untracked files, not ignored ones, minus local editor and tool state (see
 * LOCAL_ONLY) and the links worktree setup made (see carriedLinks).
 */
export async function untrackedFiles(worktreePath: string): Promise<string[]> {
  const res = await run('git', [
    '-C',
    worktreePath,
    'ls-files',
    '--others',
    '--exclude-standard',
    '-z'
  ])
  if (res.code !== 0) return []
  const files = res.stdout
    .split('\0')
    .filter(Boolean)
    .filter((p) => !isLocalOnly(p))
  const carried = await carriedLinks(worktreePath, files)
  return files.filter((p) => !carried.has(p))
}

/** dbt leaves target/ behind; `git worktree remove` refuses a dirty worktree otherwise. */
export async function cleanWorktree(worktreePath: string): Promise<boolean> {
  const res = await run('git', ['-C', worktreePath, 'clean', '-xdff'])
  return res.code === 0
}

/** `git worktree remove --force` alone. Use removeWorktreeFully (engine/sessions.ts),
 * which clears build output first and checks the folder went. */
export async function removeWorktree(repoPath: string, dir: string): Promise<GitOpResult> {
  const res = await run('git', ['-C', repoPath, 'worktree', 'remove', '--force', dir])
  if (res.code === 0) return { ok: true }
  return { ok: false, error: res.stderr.trim() || `git worktree remove exited ${res.code}` }
}

/**
 * The git half of the `wtrm` shell function: clear ignored and untracked files
 * (`git clean -xdff`), `git worktree remove --force`, prune, then check the
 * folder really went. git drops its record of a worktree before it fails to
 * delete the folder, so without that check a failed removal looked like
 * nothing at all and left a folder git no longer knew about.
 *
 * Forces: callers check for uncommitted changes first, unless the person
 * agreed to lose them. Use removeWorktreeFully (engine/sessions.ts), which
 * adds the project's cleanup command and the editor workspace files.
 */
export async function removeWorktreeLikeWtrm(repoPath: string, dir: string): Promise<GitOpResult> {
  const target = dir.replace(/\/+$/, '')
  if (existsSync(target)) await cleanWorktree(target)
  const removed = await removeWorktree(repoPath, target)
  await pruneWorktrees(repoPath)
  if (!existsSync(target)) return { ok: true }
  return {
    ok: false,
    error: `The folder survived removal - delete it by hand: ${target}${
      removed.error ? ` (${removed.error})` : ''
    }`
  }
}

// The "Clean up worktrees" dialog (plan 7 step 2) never forces a removal —
// a dirty or in-use worktree should fail loudly and stay put, not get
// discarded. Unlike `removeWorktree` above (used by the existing single
// "remove this worktree" action, which is a deliberate, already-confirmed
// per-worktree action), this is driven by a bulk selection the user may not
// have looked at as closely.
export async function removeWorktreeClean(repoPath: string, dir: string): Promise<GitOpResult> {
  // `git worktree remove` refuses any untracked file, so the local-only
  // files hasUncommittedChanges lets off would block every removal. Delete
  // them first: only untracked ones, and a symlink (`.cursor`, usually) is
  // unlinked, never followed, since its target is the main checkout's copy.
  const listed = await run('git', [
    '-C',
    dir,
    'status',
    '--porcelain=v1',
    '-z',
    '--untracked-files=all'
  ])
  if (listed.code === 0) {
    const untracked = listed.stdout
      .split('\0')
      .filter((record) => record.startsWith('?? '))
      .map((record) => record.slice(3).replace(/\/+$/, ''))
    const carried = await carriedLinks(dir, untracked)
    for (const rel of untracked) {
      if (!isLocalOnly(rel) && !carried.has(rel)) continue
      const path = join(dir, rel)
      const stat = await lstat(path).catch(() => null)
      if (stat?.isSymbolicLink()) await unlink(path)
      else if (stat) await rm(path, { recursive: true })
    }
  }
  const res = await run('git', ['-C', repoPath, 'worktree', 'remove', dir])
  if (res.code === 0) return { ok: true }
  return { ok: false, error: res.stderr.trim() || `git worktree remove exited ${res.code}` }
}

/** Removes a worktree and whatever is uncommitted in it. Only for a removal the
 * person confirmed after seeing the changes it throws away. */
export async function removeWorktreeForce(repoPath: string, dir: string): Promise<GitOpResult> {
  const res = await run('git', ['-C', repoPath, 'worktree', 'remove', '--force', dir])
  if (res.code === 0) return { ok: true }
  return { ok: false, error: res.stderr.trim() || `git worktree remove exited ${res.code}` }
}

/** The worktree's current commit is already in `baseRef`: it holds no commits
 * of its own, so removing it loses nothing that's committed. True for a
 * detached worktree a quick question started from main, and for a branch
 * nobody committed to. */
export async function headContainedIn(worktreePath: string, baseRef: string): Promise<boolean> {
  const res = await run('git', ['-C', worktreePath, 'merge-base', '--is-ancestor', 'HEAD', baseRef])
  return res.code === 0
}

/** Branch names (short form) already merged into `defaultBranch`, local heads only. */
export async function mergedBranches(
  repoPath: string,
  defaultBranch: string
): Promise<Set<string>> {
  const res = await run('git', [
    '-C',
    repoPath,
    'branch',
    '--format=%(refname:short)',
    `--merged=${defaultBranch}`
  ])
  if (res.code !== 0) return new Set()
  return new Set(
    res.stdout
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean)
  )
}

/**
 * `gh pr list --state all` for the branches a worktree cleanup dialog cares
 * about. `gh` may not be installed or authenticated — every caller treats an
 * empty map as "unknown", never as "no PR", which keeps a merged-but-gh-less
 * machine from mislabeling a branch as never opened.
 */
export async function prStatesForBranches(
  repoPath: string
): Promise<Map<string, 'OPEN' | 'MERGED' | 'CLOSED'>> {
  const prs = await pullRequestsByBranch(repoPath)
  return new Map([...prs].map(([branch, pr]) => [branch, pr.state]))
}

export interface BranchPullRequest {
  number: number
  state: 'OPEN' | 'MERGED' | 'CLOSED'
  url: string
  /** Commit the PR branch pointed at on GitHub. */
  headRefOid?: string
}

// The gate has no GitHub: a check can say which branches have which pull request.
let fixtureBranchPrs: Map<string, BranchPullRequest> | null = null
export function setFixtureBranchPrs(prs: Record<string, BranchPullRequest> | null): void {
  fixtureBranchPrs = prs ? new Map(Object.entries(prs)) : null
}

/** Each branch's most recent pull request, from one `gh pr list`. Empty when gh fails. */
export async function pullRequestsByBranch(
  repoPath: string
): Promise<Map<string, BranchPullRequest>> {
  // A check that named its own branches' PRs wins over the fixture's defaults.
  if (fixtureBranchPrs && !app.isPackaged) return fixtureBranchPrs
  // The fixture has no GitHub remote: two of its branches "have" a PR.
  if (!app.isPackaged && process.env.CR_PR_FIXTURE)
    return new Map([
      [
        'fixture/ready',
        { number: 42, state: 'OPEN', url: 'https://github.com/example/fixture/pull/42' }
      ],
      [
        'fixture/done',
        { number: 43, state: 'OPEN', url: 'https://github.com/example/fixture/pull/43' }
      ]
    ])
  const res = await run(
    'gh',
    [
      'pr',
      'list',
      '--state',
      'all',
      '--json',
      'headRefName,state,number,url,headRefOid',
      '--limit',
      '500'
    ],
    { cwd: repoPath, timeoutMs: 15_000 }
  )
  if (res.code !== 0) return new Map()
  try {
    const list = JSON.parse(res.stdout) as Array<{
      headRefName: string
      state: string
      number: number
      url: string
      headRefOid?: string
    }>
    const byBranch = new Map<string, BranchPullRequest>()
    for (const pr of list) {
      if (pr.state === 'OPEN' || pr.state === 'MERGED' || pr.state === 'CLOSED') {
        // A branch can have more than one PR over its life; the most recent
        // (gh lists newest first) wins.
        if (!byBranch.has(pr.headRefName))
          byBranch.set(pr.headRefName, {
            number: pr.number,
            state: pr.state,
            url: pr.url,
            headRefOid: pr.headRefOid
          })
      }
    }
    return byBranch
  } catch {
    return new Map()
  }
}

/**
 * Keeps a branch's commits before it is deleted: a tag named
 * cleanup-backup/<branch> (then -2, -3… when taken). Bring it back with
 * `git branch <name> cleanup-backup/<name>`. Returns the tag's name.
 */
export async function tagBranchBackup(
  repoPath: string,
  branch: string
): Promise<{ ok: boolean; tag?: string; error?: string }> {
  const base = `cleanup-backup/${branch}`
  for (let n = 1; n <= 50; n++) {
    const tag = n === 1 ? base : `${base}-${n}`
    const res = await run('git', ['-C', repoPath, 'tag', tag, `refs/heads/${branch}`])
    if (res.code === 0) return { ok: true, tag }
    if (!/already exists/.test(res.stderr)) {
      return { ok: false, error: res.stderr.trim() || `git tag exited ${res.code}` }
    }
  }
  return { ok: false, error: `no free backup tag name for ${branch}` }
}

/** `git branch -d` — never `-D`. Refuses (exit 1, "not fully merged") rather than losing work. */
export async function deleteLocalBranch(repoPath: string, branch: string): Promise<GitOpResult> {
  const res = await run('git', ['-C', repoPath, 'branch', '-d', branch])
  if (res.code === 0) return { ok: true }
  return { ok: false, error: res.stderr.trim() || `git branch -d exited ${res.code}` }
}

/** The commit a local branch points at, or null when it doesn't exist. */
export async function branchTip(repoPath: string, branch: string): Promise<string | null> {
  const res = await run('git', [
    '-C',
    repoPath,
    'rev-parse',
    '--verify',
    '--quiet',
    `refs/heads/${branch}`
  ])
  return res.code === 0 ? res.stdout.trim() : null
}

/**
 * `git branch -D`, only for a branch whose tip is the commit its merged PR
 * ended on: GitHub has every commit, so nothing is lost. Squash merges make
 * `-d` refuse those branches.
 */
export async function forceDeleteBranch(repoPath: string, branch: string): Promise<GitOpResult> {
  const res = await run('git', ['-C', repoPath, 'branch', '-D', branch])
  if (res.code === 0) return { ok: true }
  return { ok: false, error: res.stderr.trim() || `git branch -D exited ${res.code}` }
}

/**
 * Delete a branch whose work is on the default branch: `git branch -d` when
 * git can see the merge, else, for a squash or rebase merge git can't see,
 * `-D` only when its pull request merged and the branch still points at the
 * exact commit GitHub merged. Anything newer stays.
 */
export async function deleteMergedBranch(
  repoPath: string,
  branch: string,
  pr: BranchPullRequest | undefined
): Promise<GitOpResult> {
  const plain = await deleteLocalBranch(repoPath, branch)
  if (plain.ok) return plain
  if (pr?.state !== 'MERGED' || !pr.headRefOid) return plain
  const tip = await branchTip(repoPath, branch)
  if (tip !== pr.headRefOid)
    return { ok: false, error: `${branch} has commits that are not in its merged pull request` }
  return forceDeleteBranch(repoPath, branch)
}

/** Plan 4 §7.2's `worktreeSparseDirectories` — applied right after worktree creation. */
export async function setSparseCheckout(worktreePath: string, dirs: string[]): Promise<boolean> {
  if (dirs.length === 0) return true
  const res = await run('git', ['-C', worktreePath, 'sparse-checkout', 'set', ...dirs], {
    timeoutMs: 30_000
  })
  return res.code === 0
}

export async function pruneWorktrees(repoPath: string): Promise<boolean> {
  const res = await run('git', ['-C', repoPath, 'worktree', 'prune'])
  return res.code === 0
}

/** When the worktree's latest commit was made, in epoch ms; null when git can't say. */
export async function lastCommitTime(worktreePath: string): Promise<number | null> {
  const res = await run('git', ['-C', worktreePath, 'log', '-1', '--format=%ct'])
  const seconds = Number(res.stdout.trim())
  return res.code === 0 && Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : null
}

/**
 * Local editor and tool state that never counts as uncommitted work, when
 * untracked. Worktree setup links `.cursor` back to the main checkout's copy,
 * and copies `.claude/settings.local.json` in, so nearly every worktree has
 * them; counting them flagged worktrees as dirty and blocked cleanup. A
 * tracked file at one of these paths is the repo's own content and still
 * counts: only untracked entries are let off.
 */
const LOCAL_ONLY = ['.cursor', '.vscode', '.idea', '.claude/settings.local.json']

/** True for an untracked path that is editor or tool state, not work. */
export function isLocalOnly(path: string): boolean {
  const p = path.replace(/\/+$/, '')
  if (p === '.DS_Store' || p.endsWith('/.DS_Store')) return true
  return LOCAL_ONLY.some((e) => p === e || p.startsWith(`${e}/`))
}

export interface UncommittedChange {
  path: string
  /** git's two status letters, e.g. " M", "A ", "??". */
  code: string
}

/**
 * Every uncommitted change in a worktree, untracked files listed one by one,
 * minus untracked local-only files (see LOCAL_ONLY). Ignored files never
 * appear. Null when git can't read it.
 */
export async function uncommittedChanges(
  worktreePath: string
): Promise<UncommittedChange[] | null> {
  const res = await run('git', [
    '-C',
    worktreePath,
    'status',
    '--porcelain=v1',
    '-z',
    '--untracked-files=all'
  ])
  if (res.code !== 0) return null
  const records = res.stdout.split('\0')
  const carried = await carriedLinks(
    worktreePath,
    records.filter((r) => r.startsWith('?? ')).map((r) => r.slice(3))
  )
  const out: UncommittedChange[] = []
  for (let i = 0; i < records.length; i++) {
    const record = records[i]
    if (record.length < 4) continue
    const code = record.slice(0, 2)
    const path = record.slice(3)
    // A rename or copy is followed by its original path, as its own record.
    if (code[0] === 'R' || code[0] === 'C') i++
    if (code === '??' && (isLocalOnly(path) || carried.has(path))) continue
    out.push({ path, code })
  }
  return out
}

export async function hasUncommittedChanges(worktreePath: string): Promise<boolean> {
  const changes = await uncommittedChanges(worktreePath)
  return changes !== null && changes.length > 0
}

// ---------------------------------------------------------------------------
// U7 Git tab (plan 2.2) — status/stage/commit/log added to the existing exec
// module rather than a new file, per CLAUDE.md ("do not restructure
// main/{engine,exec,store}, add to it").

export interface GitStatusFile {
  path: string
  renamedFrom: string | null
  index: string // status code in the index/staging area (' ' when unstaged)
  worktree: string // status code in the worktree (' ' when nothing unstaged)
  staged: boolean
}

export interface GitStatusResult {
  branch: string | null
  upstream: string | null
  ahead: number
  behind: number
  files: GitStatusFile[]
}

// `--porcelain=v2 -z -b` is machine-readable and NUL-delimited (branch/file
// names are untrusted — see CLAUDE.md — so no line-based parsing of names).
export async function gitStatus(worktreePath: string): Promise<GitStatusResult> {
  const res = await run('git', ['-C', worktreePath, 'status', '--porcelain=v2', '-z', '-b'])
  const result: GitStatusResult = { branch: null, upstream: null, ahead: 0, behind: 0, files: [] }
  if (res.code !== 0) return result

  const records = res.stdout.split('\0')
  for (let i = 0; i < records.length; i++) {
    const record = records[i]
    if (!record) continue

    if (record.startsWith('# branch.head ')) {
      const head = record.slice('# branch.head '.length)
      result.branch = head === '(detached)' ? null : head
    } else if (record.startsWith('# branch.upstream ')) {
      result.upstream = record.slice('# branch.upstream '.length)
    } else if (record.startsWith('# branch.ab ')) {
      const match = /^# branch\.ab \+(\d+) -(\d+)$/.exec(record)
      if (match) {
        result.ahead = Number(match[1])
        result.behind = Number(match[2])
      }
    } else if (record.startsWith('1 ') || record.startsWith('2 ')) {
      // Ordinary (1, 8 leading fields) or renamed/copied (2, 9 leading
      // fields — the extra one is the rename score) changed entry. Filenames
      // may contain spaces but never NUL, so `-z` is what keeps the path
      // itself intact; splitting the fixed leading fields off by ' ' and
      // rejoining the rest reconstructs a spaced path exactly. Renamed
      // entries carry an extra NUL-separated "origPath" record right after.
      const isRename = record.startsWith('2 ')
      const fields = record.split(' ')
      const xy = fields[1] ?? '..'
      const filePath = fields.slice(isRename ? 9 : 8).join(' ')
      const renamedFrom = isRename ? (records[++i] ?? null) : null
      result.files.push({
        path: filePath,
        renamedFrom,
        index: xy[0] ?? '.',
        worktree: xy[1] ?? '.',
        staged: xy[0] !== '.'
      })
    } else if (record.startsWith('u ')) {
      // Unmerged (conflict) entry: 10 leading fields, then the path.
      const fields = record.split(' ')
      const xy = fields[1] ?? '..'
      const filePath = fields.slice(10).join(' ')
      result.files.push({
        path: filePath,
        renamedFrom: null,
        index: xy[0] ?? 'U',
        worktree: xy[1] ?? 'U',
        staged: false
      })
    } else if (record.startsWith('? ')) {
      result.files.push({
        path: record.slice(2),
        renamedFrom: null,
        index: '?',
        worktree: '?',
        staged: false
      })
    }
  }

  return result
}

/** Stages (`git add`) or unstages (`git reset`) the given paths, argv only. */
export async function gitStage(
  worktreePath: string,
  paths: string[],
  stage: boolean
): Promise<boolean> {
  if (paths.length === 0) return true
  const args = stage ? ['add', '--', ...paths] : ['reset', '--', ...paths]
  const res = await run('git', ['-C', worktreePath, ...args])
  return res.code === 0
}

/** The most of one file's diff the Git tab will show; past this it says so. */
const FILE_DIFF_MAX = 200_000

/**
 * One file's uncommitted changes, staged and not, against the last commit.
 * A file git doesn't track yet comes back as all added lines. The path is
 * one `git status` gave for this checkout, never absolute and never `..`.
 */
export async function gitFileDiff(
  worktreePath: string,
  path: string
): Promise<{ patch: string; truncated: boolean }> {
  if (!path || path.startsWith('/') || path.split('/').includes('..'))
    return { patch: '', truncated: false }
  let res = await run('git', ['-C', worktreePath, 'diff', 'HEAD', '--', path])
  let patch = res.code === 0 ? res.stdout : ''
  if (!patch) {
    // Untracked: --no-index exits 1 when the files differ, which they always do here.
    res = await run('git', ['-C', worktreePath, 'diff', '--no-index', '--', '/dev/null', path])
    patch = res.code === 0 || res.code === 1 ? res.stdout : ''
  }
  const truncated = patch.length > FILE_DIFF_MAX
  return { patch: truncated ? patch.slice(0, FILE_DIFF_MAX) : patch, truncated }
}

export interface GitCommitResult {
  ok: boolean
  sha?: string
  error?: string
}

// The message is untrusted user input but is passed as its own argv element
// (`-m`, message) — never interpolated into a shell string.
export async function gitCommit(worktreePath: string, message: string): Promise<GitCommitResult> {
  if (!message.trim()) return { ok: false, error: 'commit message is empty' }
  const res = await run('git', ['-C', worktreePath, 'commit', '-m', message])
  if (res.code !== 0) return { ok: false, error: res.stderr.trim() || 'git commit failed' }
  const sha = await run('git', ['-C', worktreePath, 'rev-parse', 'HEAD'])
  return { ok: true, sha: sha.code === 0 ? sha.stdout.trim() : undefined }
}

export interface GitLogCommit {
  sha: string
  parents: string[]
  subject: string
  authorName: string
  authoredAt: number // ms epoch
}

export interface GitLogResult {
  commits: GitLogCommit[]
  hasMore: boolean
  /** "https://github.com/owner/name" when origin is on GitHub, to link "(#123)". */
  repoUrl?: string | null
}

// 0x1f (unit separator) as the field delimiter — it practically never
// appears in a commit subject/author, unlike ',' or '|'. Commit subjects and
// author names are untrusted (CLAUDE.md) and rendered as plain data here,
// never interpolated into anything executable.
const GIT_LOG_FORMAT = '%H\x1f%P\x1f%an\x1f%at\x1f%s'

export async function gitLog(
  worktreePath: string,
  opts: { skip?: number; limit?: number; rev?: string } = {}
): Promise<GitLogResult> {
  const limit = opts.limit ?? 100
  const skip = opts.skip ?? 0
  const res = await run('git', [
    '-C',
    worktreePath,
    'log',
    `--format=${GIT_LOG_FORMAT}`,
    `--skip=${skip}`,
    `--max-count=${limit + 1}`,
    ...(opts.rev ? [opts.rev] : [])
  ])
  if (res.code !== 0) return { commits: [], hasMore: false, repoUrl: null }

  const lines = res.stdout.split('\n').filter(Boolean)
  const hasMore = lines.length > limit
  const commits: GitLogCommit[] = lines.slice(0, limit).map((line) => {
    const [sha, parents, authorName, ts, subject] = line.split('\x1f')
    return {
      sha: sha ?? '',
      parents: parents ? parents.split(' ').filter(Boolean) : [],
      subject: subject ?? '',
      authorName: authorName ?? '',
      authoredAt: Number(ts) * 1000
    }
  })
  return { commits, hasMore, repoUrl: await githubRepoUrl(worktreePath) }
}

export interface CheckoutBranch {
  name: string
  /** Where it lives: on origin (GitHub), or only in this clone. */
  where: 'remote' | 'local'
  /** Committer date, ISO. */
  updated: string
  /**
   * default: the repo's main branch. open: has an open pull request.
   * active: unmerged, with commits in the last 30 days. closed: merged, or
   * its pull request was closed or merged. stale: unmerged and quiet for a
   * month. The picker lists the first three; the rest turn up in a search.
   */
  status: 'default' | 'open' | 'active' | 'closed' | 'stale'
  /** The open pull request for this branch, when there is one. */
  pr?: { number: number; title: string; author: string }
}

const ACTIVE_DAYS = 30

/**
 * Branches a new session can start on, each with a status: the default
 * branch, open pull requests (from GitHub's CLI, when it's there), branches
 * still in progress, then merged / closed / stale ones. Fetches origin first,
 * so a branch pushed a minute ago is in the list.
 */
export async function listBranchesForCheckout(repoPath: string): Promise<CheckoutBranch[]> {
  await run('git', ['-C', repoPath, 'fetch', 'origin', '--prune'], { timeoutMs: 30_000 })
  const defaultBranch = await getDefaultBranch(repoPath)
  const refs = await run('git', [
    '-C',
    repoPath,
    'for-each-ref',
    '--sort=-committerdate',
    '--format=%(refname)%09%(committerdate:iso-strict)',
    'refs/remotes/origin',
    'refs/heads'
  ])
  const merged = new Set(
    (
      await run('git', [
        '-C',
        repoPath,
        'for-each-ref',
        '--format=%(refname)',
        `--merged=refs/remotes/origin/${defaultBranch}`,
        'refs/remotes/origin'
      ])
    ).stdout
      .split('\n')
      .map((r) => r.replace(/^refs\/remotes\/origin\//, ''))
      .filter(Boolean)
  )
  const byName = new Map<string, CheckoutBranch>()
  const cutoff = Date.now() - ACTIVE_DAYS * 86_400_000
  for (const line of refs.stdout.split('\n')) {
    const [ref, updated = ''] = line.split('\t')
    if (!ref) continue
    const remote = ref.startsWith('refs/remotes/origin/')
    const name = ref.replace(/^refs\/remotes\/origin\/|^refs\/heads\//, '')
    if (!name || name === 'HEAD') continue
    const seen = byName.get(name)
    if (seen) {
      if (remote) seen.where = 'remote'
      continue
    }
    const status: CheckoutBranch['status'] =
      name === defaultBranch
        ? 'default'
        : merged.has(name)
          ? 'closed'
          : Date.parse(updated) >= cutoff
            ? 'active'
            : 'stale'
    byName.set(name, { name, where: remote ? 'remote' : 'local', updated, status })
  }

  // Pull requests: an open one marks its branch open; a closed or merged one
  // (squash merges included, which git's --merged can't see) marks it closed.
  const prs = await run(
    'gh',
    [
      'pr',
      'list',
      '--state',
      'all',
      '--limit',
      '300',
      '--json',
      'number,title,headRefName,author,isCrossRepository,state'
    ],
    { cwd: repoPath, timeoutMs: 20_000 }
  )
  if (prs.code === 0) {
    try {
      const list = JSON.parse(prs.stdout) as Array<{
        number: number
        title: string
        headRefName: string
        author?: { login?: string }
        isCrossRepository?: boolean
        state?: string
      }>
      for (const pr of list) {
        // A fork's branch isn't on origin, so it can't be checked out here.
        if (pr.isCrossRepository) continue
        const branch = byName.get(pr.headRefName)
        if (!branch || branch.status === 'default') continue
        if (pr.state === 'OPEN') {
          branch.pr = { number: pr.number, title: pr.title, author: pr.author?.login ?? '' }
          branch.status = 'open'
        } else if (!branch.pr) {
          branch.status = 'closed'
        }
      }
    } catch {
      /* no PR details — the branches still list */
    }
  }
  const rank: Record<CheckoutBranch['status'], number> = {
    default: 0,
    open: 1,
    active: 2,
    stale: 3,
    closed: 4
  }
  // for-each-ref already sorted newest first; a stable sort keeps that
  // order within each status.
  return [...byName.values()]
    .sort(
      (a, b) =>
        rank[a.status] - rank[b.status] || (a.where === b.where ? 0 : a.where === 'remote' ? -1 : 1)
    )
    .slice(0, 500)
}

/**
 * Checks a branch name against origin (GitHub) itself, not the local copy of
 * its refs — so a branch pushed a minute ago is found, and a typo is caught
 * before a session is started on it. Accepts "origin/x" and GitHub tree / PR
 * head URLs, and says which branch it resolved.
 */
export async function resolveRemoteBranch(
  repoPath: string,
  input: string
): Promise<{ ok: true; branch: string } | { ok: false; error: string }> {
  let name = input.trim()
  const tree = name.match(/github\.com\/[^/]+\/[^/]+\/tree\/(.+?)\/?$/)
  if (tree) name = decodeURIComponent(tree[1])
  name = name.replace(/^origin\//, '').replace(/^refs\/heads\//, '')
  if (!name) return { ok: false, error: 'enter a branch name' }
  const valid = await run('git', ['check-ref-format', '--branch', name])
  if (valid.code !== 0) return { ok: false, error: `“${name}” isn’t a valid branch name` }
  const res = await run(
    'git',
    ['-C', repoPath, 'ls-remote', '--exit-code', '--heads', 'origin', `refs/heads/${name}`],
    { timeoutMs: 15_000 }
  )
  if (res.code === 0) return { ok: true, branch: name }
  if (res.code === 2) return { ok: false, error: `there’s no branch “${name}” on GitHub` }
  return { ok: false, error: `couldn’t reach GitHub to check “${name}”` }
}

// ---------------------------------------------------------------------------
// Projects list tidy-up strip ('projects:tidy' in ipc.ts).

/**
 * Whether `origin/<branch>` exists locally. A branch pushed without `-u` has
 * no upstream set, but it has still been pushed — this catches that case.
 */
export async function remoteTrackingRefExists(repoPath: string, branch: string): Promise<boolean> {
  const res = await run('git', [
    '-C',
    repoPath,
    'rev-parse',
    '--verify',
    '--quiet',
    `refs/remotes/origin/${branch}`
  ])
  return res.code === 0
}

/** The commit a worktree is on, or null if git can't say. */
export async function headCommit(worktree: string): Promise<string | null> {
  const res = await run('git', ['-C', worktree, 'rev-parse', 'HEAD'])
  const sha = res.stdout.trim()
  return res.code === 0 && /^[0-9a-f]{40}$/.test(sha) ? sha : null
}

/**
 * Carries one worktree's uncommitted work into another on the same commit:
 * edits and deletions to tracked files as a patch, and new files Git isn't
 * ignoring copied over. Nothing in `from` changes, its index included.
 */
export async function copyWorkingChanges(
  from: string,
  to: string
): Promise<{ ok: boolean; changed: number; error?: string }> {
  const diff = await run('git', ['-C', from, 'diff', 'HEAD', '--binary'], { timeoutMs: 30_000 })
  if (diff.code !== 0) return { ok: false, changed: 0, error: diff.stderr.trim() }
  let changed = 0
  if (diff.stdout.trim()) {
    const patch = join(tmpdir(), `cr-fork-${randomUUID()}.patch`)
    await writeFile(patch, diff.stdout)
    const applied = await run('git', ['-C', to, 'apply', '--binary', '--whitespace=nowarn', patch])
    await rm(patch, { force: true })
    if (applied.code !== 0) return { ok: false, changed: 0, error: applied.stderr.trim() }
    changed += (diff.stdout.match(/^diff --git /gm) ?? []).length
  }
  const untracked = await run('git', [
    '-C',
    from,
    'ls-files',
    '--others',
    '--exclude-standard',
    '-z'
  ])
  if (untracked.code !== 0) return { ok: false, changed, error: untracked.stderr.trim() }
  for (const rel of untracked.stdout.split('\0').filter(Boolean)) {
    try {
      await mkdir(dirname(join(to, rel)), { recursive: true })
      await copyFile(join(from, rel), join(to, rel))
      changed++
    } catch (err) {
      return { ok: false, changed, error: `could not copy ${rel}: ${String(err)}` }
    }
  }
  return { ok: true, changed }
}

/**
 * The GitHub web address of a checkout's `origin` ("https://github.com/owner/name"),
 * or null when origin isn't on GitHub. Reads both https and ssh remotes. Used to
 * link a commit's "(#123)" to its pull request.
 */
export function parseGithubRemote(remote: string): string | null {
  const m =
    /^(?:https?:\/\/(?:[^@/]+@)?|ssh:\/\/git@|git@)github\.com[/:]([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/.exec(
      remote.trim()
    )
  return m ? `https://github.com/${m[1]}/${m[2]}` : null
}

export async function githubRepoUrl(worktreePath: string): Promise<string | null> {
  const res = await run('git', ['-C', worktreePath, 'remote', 'get-url', 'origin'])
  return res.code === 0 ? parseGithubRemote(res.stdout) : null
}

/**
 * `git pull --ff-only`: moves the branch forward to its upstream, or refuses.
 * It can never create a merge commit, so it can never surprise anyone.
 */
export async function gitPullFastForward(worktreePath: string): Promise<GitOpResult> {
  const res = await run('git', ['-C', worktreePath, 'pull', '--ff-only'], { timeoutMs: 120_000 })
  if (res.code === 0) return { ok: true }
  const lines = (res.stderr || res.stdout).trim().split('\n').filter(Boolean)
  return { ok: false, error: lines.slice(-2).join(' ') || 'git pull failed' }
}
