import {
  existsSync,
  symlinkSync,
  writeFileSync,
  mkdirSync,
  rmSync,
  readdirSync,
  cpSync,
  type Dirent
} from 'node:fs'
import { closeDbtWindow } from '../exec/dbtRun'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { randomUUID, randomInt, randomBytes } from 'node:crypto'
import { BrowserWindow } from 'electron'
import { run } from '../exec/run'
import { holdMessage, settleMessage } from '../unsent'
import {
  fetchOriginResult,
  localBranchExists,
  remoteBranchExists,
  addWorktreeNewBranchResult,
  addWorktreeExistingLocalBranchResult,
  addWorktreeExistingRemoteBranchResult,
  addWorktreeDetachedResult,
  getDefaultBranch,
  setSparseCheckout,
  hasUncommittedChanges,
  removeWorktreeLikeWtrm,
  pruneWorktrees,
  isBranchCheckedOutElsewhere,
  branchOfWorktree,
  headCommit,
  copyWorkingChanges,
  type GitOpResult
} from '../exec/git'
import {
  newSession,
  newWindow,
  hasSession,
  sendKeysResult,
  killWindow,
  capturePane,
  deliverPrompt as pastePrompt
} from '../exec/tmux'
import { markSessionTransition, resolveClaudeBinary, resumeArgs } from '../exec/claude'
import { devContainerAvailability, devContainerCommand } from '../exec/devcontainer'
import { findSessionTranscriptPath } from '../exec/transcripts'
import { cutTranscript, removeCut } from '../exec/forkTranscript'
import { containerHookUrl } from './hooks-server'
import { getState, mutate } from '../store/store'
import { appendEvent } from './eventLog'
import { log } from '../log'
import type { Project, SessionRecord } from '../store/types'

// Our own word lists, in the shape Xirp uses for its auto-named sessions
// (adjective-noun-suffix). 40 x 40 x 36^4 is ~2.7 billion names, and a branch
// called "session/restless-kestrel-4f2a" reads far better than "feature-3" in
// `tmux list-windows` or `git worktree list`.
const BRANCH_ADJECTIVES = [
  'amber',
  'brisk',
  'candid',
  'dappled',
  'eager',
  'fabled',
  'gilded',
  'hushed',
  'idle',
  'jaunty',
  'keen',
  'lucid',
  'mellow',
  'nimble',
  'opal',
  'placid',
  'quiet',
  'restless',
  'silver',
  'tidal',
  'umber',
  'vivid',
  'wily',
  'zesty',
  'ancient',
  'bold',
  'crisp',
  'drifting',
  'ember',
  'fleet',
  'glassy',
  'hollow',
  'inked',
  'jagged',
  'lofty',
  'muted',
  'northern',
  'patient',
  'rustic',
  'sombre'
]

const BRANCH_NOUNS = [
  'alder',
  'basin',
  'cedar',
  'delta',
  'estuary',
  'fjord',
  'grove',
  'harbour',
  'inlet',
  'juniper',
  'kestrel',
  'lantern',
  'meadow',
  'narrows',
  'orchard',
  'prairie',
  'quarry',
  'ridge',
  'summit',
  'thicket',
  'vale',
  'willow',
  'yarrow',
  'anchor',
  'beacon',
  'cove',
  'dune',
  'ferry',
  'gully',
  'heath',
  'isle',
  'lagoon',
  'marsh',
  'nettle',
  'pier',
  'reef',
  'shoal',
  'tarn',
  'wharf',
  'yonder'
]

/** A readable, collision-resistant branch name for a session nobody named. */
export function generateBranchName(): string {
  const pick = <T>(xs: T[]): T => xs[randomInt(xs.length)]
  const suffix = randomBytes(3).toString('hex').slice(0, 4)
  return `session/${pick(BRANCH_ADJECTIVES)}-${pick(BRANCH_NOUNS)}-${suffix}`
}

const PROMPT_WAIT_TIMEOUT_MS = 20_000
// A dev container's first start builds its image, which can take minutes.
const DEV_CONTAINER_PROMPT_WAIT_TIMEOUT_MS = 10 * 60_000
// 150ms, not 500ms. This poll is what decides how long after the agent is
// actually ready we notice — at 500ms a session that booted in 2.1s was still
// being waited on at 2.5s, for nothing.
const PROMPT_WAIT_POLL_MS = 150

/** When origin was last fetched per repo, so back-to-back sessions do not each pay for it. */
const lastFetchedAt = new Map<string, number>()
const FETCH_CACHE_MS = 60_000

// Wall-clock per step, so "starting a session is slow" is a measurement
// rather than a feeling. Keyed by creationId because two creations can be in
// flight at once.
const creationStartedAt = new Map<string, number>()
const lastStepAt = new Map<string, number>()

function emitProgress(creationId: string, step: string, ok: boolean, message?: string): void {
  const now = Date.now()
  if (!creationStartedAt.has(creationId)) {
    creationStartedAt.set(creationId, now)
    lastStepAt.set(creationId, now)
  }
  const sinceStart = now - (creationStartedAt.get(creationId) ?? now)
  const sinceLast = now - (lastStepAt.get(creationId) ?? now)
  lastStepAt.set(creationId, now)
  log.info('session-create step', { step, ok, ms: sinceLast, totalMs: sinceStart, message })
  if (step === 'done') {
    creationStartedAt.delete(creationId)
    lastStepAt.delete(creationId)
  }

  const event = { creationId, step, ok, message: message ?? null, at: now, sinceStart }
  for (const win of BrowserWindow.getAllWindows()) {
    win.webContents.send('session:event', event)
  }
}

export interface CreateSessionInput {
  creationId: string
  projectId: string
  /** A name to start with — e.g. "PROJ-581 Clarify…" from a Jira issue. Kept
   * as a custom name, so the transcript's own title doesn't replace it. */
  title?: string
  // Required unless investigate is true — a session with no code changes
  // expected runs straight in the project's own checkout, no branch or
  // worktree involved.
  branch?: string
  /** 'auto': check the branch out if it exists (here or on origin), else make it. */
  basedOn?: 'new' | 'existing' | 'auto'
  prompt?: string
  investigate?: boolean
  // Home screen composer's model picker (plan 7, B1) — passed straight
  // through as `claude`'s own `--model` flag on the launch line typed into
  // the pane. Omitted keeps today's behaviour (whatever `claude` defaults
  // to / the project's own agentCommand).
  model?: 'opus' | 'sonnet' | 'haiku'
  // Home screen composer's plan mode toggle — adds --permission-mode plan
  // to the claude command line when true.
  planMode?: boolean
  // Home screen composer's thinking-level picker — passed straight through
  // as claude's own --effort flag. Verified against v2.1.274 in a throwaway
  // tmux pane (`claude --effort high` reports "high" in its status bar).
  effort?: 'low' | 'medium' | 'high' | 'xhigh' | 'max'
  // Home screen composer's attachments (paperclip / paste / drag-drop) —
  // absolute paths only, already validated by exec/attachments.ts before
  // the renderer ever held them. The agent is a CLI reading a tmux pane,
  // not an API that can receive a file, so these never travel any way
  // other than folded into the prompt text itself — see withAttachments.
  attachmentPaths?: string[]
  // Start the agent inside the folder's dev container (exec/devcontainer.ts).
  // Refused when the dev container can't work for this folder.
  devContainer?: boolean
  /** Set by forkSession, never by a screen: the conversation and work to copy. */
  fork?: SessionFork
}

interface SessionFork {
  parentId: string
  claudeSessionId: string
  /** The parent's worktree: its uncommitted work comes along. */
  from: string
  /** The commit the parent is on; the fork's new branch starts there. Absent when it shares the parent's folder. */
  baseCommit?: string
  /** A cut copy of the conversation (cutTranscript), deleted once the fork has read it. */
  discard?: string
}

export interface CreateSessionResult {
  ok: boolean
  error?: string
  record?: SessionRecord
  /** When the branch's worktree is already there: the session that last ran in it, to resume instead. */
  existingSessionId?: string
}

/** The most recent session that ran in this worktree and wasn't deleted. */
/**
 * A branch name whose worktree folder is free in this project: the name as
 * given, else it with -2, -3… added. A name the composer suggests (from a
 * ticket) used to fail at Start when an earlier session's worktree had it.
 * `takenBy` is that earlier session, so you can still resume it instead.
 */
export function freeBranchName(
  projectId: string,
  branch: string
): { branch: string; takenBy: string | null } {
  const project = getState().projects.find((p) => p.id === projectId)
  const name = branch.trim()
  if (!project || !name) return { branch: name, takenBy: null }
  const folder = (b: string): string => `${project.worktreeRoot}/${b.replaceAll('/', '-')}`
  if (!existsSync(folder(name))) return { branch: name, takenBy: null }
  const takenBy = sessionInWorktree(folder(name))?.id ?? null
  for (let n = 2; n <= 50; n++) {
    const next = `${name}-${n}`
    if (!existsSync(folder(next))) return { branch: next, takenBy }
  }
  return { branch: name, takenBy }
}

export function sessionInWorktree(worktreePath: string): SessionRecord | null {
  return (
    getState()
      .sessions.filter((s) => s.worktreePath === worktreePath && !s.deletedAt)
      .sort((a, b) => b.createdAt - a.createdAt)[0] ?? null
  )
}

/**
 * Types a message into a pane once the agent there is ready for one, which can
 * take several seconds. Null once it's in, else why it isn't.
 */
export async function deliverWhenReady(
  paneId: string,
  prompt: string,
  inDevContainer = false
): Promise<string | null> {
  const wait = inDevContainer ? DEV_CONTAINER_PROMPT_WAIT_TIMEOUT_MS : PROMPT_WAIT_TIMEOUT_MS
  if (!(await waitForPrompt(paneId, wait))) {
    log.warn('sessions: agent never reached a prompt, message not sent', { paneId })
    return 'Claude didn’t start'
  }
  const delivered = await pastePrompt(paneId, prompt)
  if (delivered.ok) return null
  log.warn('sessions: message not taken', { error: delivered.error })
  return delivered.error ?? 'the terminal didn’t take it'
}

interface WriteWorkspaceFileResult {
  file: string | null
  error?: string
}

function writeWorkspaceFile(
  target: string,
  workspacesDir: string,
  dirName: string
): WriteWorkspaceFileResult {
  try {
    if (!existsSync(workspacesDir)) mkdirSync(workspacesDir, { recursive: true })
    const workspaceFile = join(workspacesDir, `${dirName}.code-workspace`)

    const workspace: Record<string, unknown> = { folders: [{ path: target }] }

    const venvPython = join(target, '.venv', 'bin', 'python')
    if (existsSync(venvPython)) {
      workspace.settings = { 'python.defaultInterpreterPath': venvPython }
    }

    // An optional personal hook: if ~/.zsh/wt-setup.sh exists, the editor
    // runs it when it opens the worktree (README, "Per-worktree setup"),
    // with the worktree path as its one argument. Machines without it get a
    // workspace file with no tasks.
    const wtSetup = join(homedir(), '.zsh', 'wt-setup.sh')
    if (existsSync(wtSetup)) {
      workspace.tasks = {
        version: '2.0.0',
        tasks: [
          {
            label: 'wt-setup',
            type: 'shell',
            command: wtSetup,
            args: [target],
            runOptions: { runOn: 'folderOpen' }
          }
        ]
      }
    }

    writeFileSync(workspaceFile, JSON.stringify(workspace, null, 2))
    return { file: workspaceFile }
  } catch (err) {
    const error = String(err)
    log.warn('sessions:create — failed to write .code-workspace', { error })
    return { file: null, error }
  }
}

// The dbt-style per-worktree setup (mise trust, direnv allow, dbt deps, dbt
// parse) runs as a `folderOpen` task inside a Cursor window in the maintainer's
// terminal workflow — but a session-creation flow that opens an editor for
// every session is unusable. Run the same script headless, in the tmux pane,
// chained ahead of the agent with `&&` so a non-zero exit stops the agent
// from starting in a half-set-up worktree instead of silently swallowing it.
/**
 * Per-project setup to run before the agent. **Empty by default, deliberately.**
 *
 * This used to default to `~/.zsh/wt-setup.sh`, which is the user's Cursor
 * workflow: `dbt deps` plus `dbt parse`, one to three minutes of work that makes
 * an editor useful the moment it opens. Chaining it as `<setup> && <agent>` made
 * every session creation take that long before the agent even started, and any
 * failure in it meant no agent at all.
 *
 * An agent does not need that. It can run `dbt deps` itself, when and if it
 * needs to, and it can say so while it does. So creation starts the agent
 * immediately and a project only runs setup when it explicitly asks for one via
 * `Project.setupCommand`.
 */
function resolveSetupCommand(project: Project): string {
  return project.setupCommand ?? ''
}

export interface CarryIgnoredFilesResult {
  ok: boolean
  message?: string
}

/**
 * Plan 4 §7.1 — carries top-level gitignored entries (e.g. `.venv`, `.env`)
 * from `repo` into a freshly created `worktree`, replacing the old hardcoded
 * `.venv`/`.env` special case. `git check-ignore` alone decides what
 * counts, so there is no list to maintain and any repo works unconfigured.
 * `mode: 'none'` carries nothing. Top-level only, by design (plan): fast,
 * predictable, and covers every case seen so far.
 */
/**
 * Git-ignored entries we must never carry into a worktree.
 *
 * `carryIgnoredFiles` symlinks every ignored entry in the repo root, which
 * swept up build output as well as credentials. That breaks the tools that own
 * those directories: `dbt deps` starts by removing `dbt_packages`, hits a
 * symlink, and dies with "Cannot call rmtree on a symbolic link". Because
 * per-worktree setup runs as `<setupCommand> && <agentCommand>`, a non-zero
 * setup meant the agent never started at all — every step ticked green and the
 * session arrived stopped with no pane.
 *
 * The things worth carrying are credentials, environments and caches a new
 * worktree cannot regenerate for itself (.env, .venv, .envrc). Anything a build
 * tool generates, it should generate here too.
 */
const NEVER_CARRY = new Set([
  'dbt_packages',
  'target',
  'logs',
  'node_modules',
  'dist',
  'build',
  '__pycache__',
  '.pytest_cache',
  '.mypy_cache',
  '.ruff_cache',
  '.turbo',
  '.next'
])

export async function carryIgnoredFiles(
  repo: string,
  worktree: string,
  mode: 'symlink' | 'copy' | 'none'
): Promise<CarryIgnoredFilesResult> {
  if (mode === 'none') return { ok: true, message: 'skipped (ignoredFilesMode: none)' }

  let entries: Dirent[]
  try {
    entries = readdirSync(repo, { withFileTypes: true })
  } catch (err) {
    const message = `couldn't read ${repo}: ${String(err)}`
    log.warn('sessions:carryIgnoredFiles — failed to read repo dir', { repo, error: String(err) })
    return { ok: false, message }
  }

  const failed: string[] = []
  for (const entry of entries) {
    if (entry.name.startsWith('.git')) continue
    if (NEVER_CARRY.has(entry.name)) continue

    const ignored = await run('git', ['check-ignore', '-q', '--', entry.name], { cwd: repo })
    if (ignored.code !== 0) continue // not ignored -> not ours to carry

    const src = join(repo, entry.name)
    const dest = join(worktree, entry.name)
    if (existsSync(dest)) continue

    try {
      if (mode === 'symlink') {
        symlinkSync(src, dest)
      } else {
        cpSync(src, dest, { recursive: entry.isDirectory() })
      }
    } catch (err) {
      log.warn('sessions:carryIgnoredFiles — failed to carry entry', {
        name: entry.name,
        mode,
        error: String(err)
      })
      failed.push(entry.name)
    }
  }

  if (failed.length > 0) {
    return { ok: false, message: `couldn't carry: ${failed.join(', ')}` }
  }
  return { ok: true }
}

/**
 * Copies the main checkout's `.claude/settings.local.json` into a new
 * worktree. That file is where Claude Code saves "don't ask again"
 * approvals, and it saves them per folder, so without this every new
 * session starts with none and asks for everything again.
 *
 * A copy, not a symlink: Claude Code refuses to write settings through a
 * symlink, so a linked file would break the next approval made in the
 * worktree. Best-effort: a missing source or a failed copy only logs.
 */
export function carryClaudeLocalSettings(repo: string, worktree: string): void {
  const src = join(repo, '.claude', 'settings.local.json')
  const dest = join(worktree, '.claude', 'settings.local.json')
  if (!existsSync(src) || existsSync(dest)) return
  try {
    mkdirSync(join(worktree, '.claude'), { recursive: true })
    cpSync(src, dest)
  } catch (err) {
    log.warn('sessions:carryClaudeLocalSettings — copy failed', { worktree, error: String(err) })
  }
}

/** Plan 4 §7.6 — the running `claude --version`, captured at session creation. */
async function captureHarnessVersion(): Promise<string | undefined> {
  const bin = await resolveClaudeBinary()
  if (!bin) return undefined
  const res = await run(bin, ['--version'])
  if (res.code !== 0) return undefined
  const version = res.stdout.trim()
  return version || undefined
}

/**
 * Folds attachment paths into the literal prompt text `deliverPrompt` types
 * into the pane. `deliverPrompt` (exec/tmux.ts) pastes it, then presses Enter —
 * argv element followed by a separate Enter — reliable for an ordinary
 * prompt, but with two known rough edges: a very long literal can be typed
 * unreliably, and a string that ends in `;` can confuse it. Attachments make
 * both more likely, since each one adds a full absolute path — so this stays
 * short and one line per file (the composer also caps how many files can be
 * attached at once, keeping the total bounded), and always ends in a plain
 * sentence, never a bare path, so a trailing `;` in this block never happens
 * regardless of what an individual filename ends with.
 */
export function withAttachments(
  prompt: string | undefined,
  attachmentPaths: string[] | undefined
): string {
  const text = prompt ?? ''
  if (!attachmentPaths || attachmentPaths.length === 0) return text
  const list = attachmentPaths.map((p) => `- ${p}`).join('\n')
  const block = `Attached files - read these from disk before you start:\n${list}\n\nLook at each one above before continuing.`
  return text ? `${text}\n\n${block}` : block
}

/**
 * Does the git/tmux work itself in Node rather than shelling out to
 * `zsh -ic wta` — `-i` sources the whole interactive rc (mise, direnv, fzf,
 * prompt) and inherits the GUI app's broken PATH, with unreliable exit codes.
 */
/** A branch name from a session's title, or null when the title is only a placeholder. */
export function branchNameFromTitle(title: string): string | null {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  if (!slug || /^(project-checkout|session-|investigate-)/.test(slug)) return null
  if (slug.length <= 40) return slug
  const cut = slug.slice(0, 40)
  return cut.includes('-') ? cut.slice(0, cut.lastIndexOf('-')) : cut
}

export type MoveToWorktreeResult =
  { ok: true; worktreePath: string; branch: string; base: string } | { ok: false; error: string }

// One move per session at a time: Claude can send several edits at once, and
// each one's hook would otherwise make a worktree of its own.
const movesInFlight = new Map<string, Promise<MoveToWorktreeResult>>()

/**
 * An investigate session runs in the project's own checkout, shared with
 * every other investigate session there. When one starts editing files, this
 * gives it a worktree and branch of its own, set up as createSession sets one
 * up, and turns the record into an ordinary worktree session. Claude moves
 * itself there with EnterWorktree (hooks-server.ts tells it to).
 */
export function moveInvestigationToWorktree(recordId: string): Promise<MoveToWorktreeResult> {
  const pending = movesInFlight.get(recordId)
  if (pending) return pending
  const move = doMoveInvestigationToWorktree(recordId).finally(() => movesInFlight.delete(recordId))
  movesInFlight.set(recordId, move)
  return move
}

async function doMoveInvestigationToWorktree(recordId: string): Promise<MoveToWorktreeResult> {
  const record = getState().sessions.find((s) => s.id === recordId)
  if (!record) return { ok: false, error: 'session not found' }
  const project = getState().projects.find((p) => p.id === record.projectId)
  if (!project) return { ok: false, error: 'project not found' }
  if (!record.investigation) {
    return { ok: true, worktreePath: record.worktreePath, branch: record.branch, base: '' }
  }

  const defaultBranch = await getDefaultBranch(project.repoPath)
  // A session started on a branch other than the default keeps building on it.
  const base =
    record.branch &&
    record.branch !== defaultBranch &&
    (await localBranchExists(project.repoPath, record.branch))
      ? record.branch
      : (project.worktreeBaseBranch ?? `origin/${defaultBranch}`)
  if (base.startsWith('origin/') && project.worktreeFetchBeforeCreate !== false) {
    const fetchedAt = lastFetchedAt.get(project.repoPath) ?? 0
    if (Date.now() - fetchedAt >= FETCH_CACHE_MS) {
      const fetched = await fetchOriginResult(project.repoPath)
      if (fetched.ok) lastFetchedAt.set(project.repoPath, Date.now())
    }
  }

  let branch = branchNameFromTitle(record.title) ?? generateBranchName()
  const taken = async (name: string): Promise<boolean> =>
    existsSync(`${project.worktreeRoot}/${name.replaceAll('/', '-')}`) ||
    (await localBranchExists(project.repoPath, name)) ||
    (await remoteBranchExists(project.repoPath, name))
  if (await taken(branch)) branch = `${branch}-${randomBytes(2).toString('hex')}`
  if (await taken(branch)) return { ok: false, error: `branch ${branch} already exists` }
  const dirName = branch.replaceAll('/', '-')
  const target = `${project.worktreeRoot}/${dirName}`

  const added = await addWorktreeNewBranchResult(project.repoPath, target, branch, base)
  if (!added.ok) return { ok: false, error: `git worktree add failed: ${added.error}` }

  if (project.worktreeSparseDirectories && project.worktreeSparseDirectories.length > 0) {
    await setSparseCheckout(target, project.worktreeSparseDirectories)
  }
  await carryIgnoredFiles(project.repoPath, target, project.ignoredFilesMode ?? 'symlink')
  carryClaudeLocalSettings(project.repoPath, target)
  await run('mise', ['trust', join(target, 'mise.toml')])
  await run('direnv', ['allow', target])
  const { file: workspaceFile } = writeWorkspaceFile(target, project.workspacesDir, dirName)

  mutate((draft) => {
    const r = draft.sessions.find((s) => s.id === recordId)
    if (!r) return
    r.movedFromCheckout = r.worktreePath
    r.worktreePath = target
    r.branch = branch
    r.dirName = dirName
    r.investigation = false
    if (workspaceFile) r.workspaceFile = workspaceFile
  })
  log.info('sessions: investigate session moved to a worktree', { recordId, branch, base })
  return { ok: true, worktreePath: target, branch, base }
}

export async function createSession(input: CreateSessionInput): Promise<CreateSessionResult> {
  const { creationId, projectId, basedOn, model, planMode, effort, attachmentPaths, fork } = input
  let investigate = input.investigate
  const prompt = withAttachments(input.prompt, attachmentPaths)
  let branch = input.branch
  const project = getState().projects.find((p) => p.id === projectId)
  if (!project) {
    emitProgress(creationId, 'validate', false, 'project not found')
    return { ok: false, error: 'project not found' }
  }
  if (input.devContainer) {
    // Checked against the main checkout: a new worktree gets the same
    // devcontainer.json, and it doesn't exist yet to look in.
    const container = await devContainerAvailability(project.repoPath, getState().settings)
    if (!container.available) {
      const error = `can't start in a dev container: ${container.reason}`
      emitProgress(creationId, 'validate', false, error)
      return { ok: false, error }
    }
  }

  let target: string
  let dirName: string
  let winName: string
  let recordBranch: string
  // On no branch, at an existing branch's commit (see below).
  let detached = false

  // "On a branch": the branch the project's own checkout already has runs
  // right there — git can't check it out a second time, and there's no
  // need to. Any other branch gets a worktree of its own below.
  if (!investigate && basedOn === 'existing' && branch && project.id !== 'general') {
    if ((await branchOfWorktree(project.repoPath)) === branch) investigate = true
  }

  if (investigate) {
    // No code changes expected — run straight in the project's own
    // checkout rather than fail (or silently share a branch with) whatever
    // is already checked out there. No isolation: concurrent sessions here
    // share one working tree. deleteSession refuses to ever remove this
    // path (worktreePath === project.repoPath is checked there), so this
    // can never be cleaned up as if it were a disposable worktree.
    target = project.repoPath
    // Distinct per session, not a hardcoded 'investigate' — every
    // Investigate/Home session in a project shares `target`, and a hardcoded
    // name meant they all wrote (and clobbered) the same `.code-workspace`
    // file, so they all shared one `cursorTheme` too.
    dirName = `investigate-${randomUUID().slice(0, 8)}`
    winName = `investigate-${Date.now().toString(36)}`
    recordBranch = (await branchOfWorktree(project.repoPath)) ?? '(unknown)'
    emitProgress(creationId, 'validate', true, 'investigate mode: no worktree')
    emitProgress(creationId, 'fetch', true, 'skipped (investigate mode)')
    emitProgress(creationId, 'worktree', true, 'skipped (investigate mode)')
  } else {
    // No branch given (the Home composer never sends one) — name it ourselves
    // rather than refusing. A worktree session always needs a branch; which
    // branch is only the user's problem when they care.
    // A name we just invented cannot already exist, so it is always a new
    // branch — whatever the caller did or did not say about basedOn. Without
    // this, a caller that left basedOn out fell through to the existing-branch
    // path and failed with "branch 'session/…' not found locally or on origin",
    // naming a branch it had itself made up a line earlier.
    let branchIsNew = basedOn === 'new'
    let autoNamed = false
    if (!branch) {
      branch = generateBranchName()
      branchIsNew = true
      autoNamed = true
      emitProgress(creationId, 'validate', true, `named the branch ${branch}`)
    }
    dirName = branch.replaceAll('/', '-')
    winName = dirName.replace(/[:.]/g, '-')
    target = `${project.worktreeRoot}/${dirName}`
    recordBranch = branch

    // An existing branch whose worktree is already there gets a detached
    // worktree of its own below, rather than this error.
    const mayBeExisting = !branchIsNew && !autoNamed
    if (existsSync(target) && !mayBeExisting) {
      // Named in the user's own terms. This used to report the bare worktree
      // path — a filesystem location they never typed, with no hint that the
      // branch name was the thing to change, and no way to tell it apart from
      // a disk error.
      const existing = sessionInWorktree(target)
      const error = existing
        ? `A worktree for '${branch}' already exists, from an earlier session.`
        : `A worktree for '${branch}' already exists. Pick a different branch name.`
      emitProgress(creationId, 'validate', false, error)
      return { ok: false, error, existingSessionId: existing?.id }
    }
    emitProgress(creationId, 'validate', true)

    // Plan 4 §7.2 worktreeFetchBeforeCreate — default true, today's behaviour.
    if (fork) {
      emitProgress(creationId, 'fetch', true, 'skipped: a fork starts from a local commit')
    } else if (project.worktreeFetchBeforeCreate !== false) {
      const fetchedAt = lastFetchedAt.get(project.repoPath) ?? 0
      const age = Date.now() - fetchedAt
      if (age < FETCH_CACHE_MS) {
        // Measured at ~1.3s on a real repo, and it is the single largest
        // fixed cost of starting a session. Starting two sessions a minute
        // apart does not need origin fetched twice; the second one would be
        // paying over a second for a base ref that cannot have moved much.
        emitProgress(creationId, 'fetch', true, `skipped: fetched ${Math.round(age / 1000)}s ago`)
      } else {
        const fetchResult = await fetchOriginResult(project.repoPath)
        if (!fetchResult.ok) {
          const error = `git fetch origin failed: ${fetchResult.error}`
          emitProgress(creationId, 'fetch', false, error)
          return { ok: false, error }
        }
        lastFetchedAt.set(project.repoPath, Date.now())
        emitProgress(creationId, 'fetch', true)
      }
    } else {
      emitProgress(creationId, 'fetch', true, 'skipped (worktreeFetchBeforeCreate disabled)')
    }

    // A name typed or picked in the composer: an existing branch (here or,
    // after the fetch above, on origin) is checked out; anything else is new.
    if (basedOn === 'auto' && !autoNamed) {
      branchIsNew = !(
        (await localBranchExists(project.repoPath, branch)) ||
        (await remoteBranchExists(project.repoPath, branch))
      )
      log.info(branchIsNew ? `new branch ${branch}` : `checking out existing ${branch}`)
    }

    if (branchIsNew && existsSync(target)) {
      const existing = sessionInWorktree(target)
      const error = existing
        ? `A worktree for '${branch}' already exists, from an earlier session.`
        : `A worktree for '${branch}' already exists. Pick a different branch name.`
      emitProgress(creationId, 'worktree', false, error)
      return { ok: false, error, existingSessionId: existing?.id }
    }

    // A branch already checked out elsewhere (main, in another session's
    // worktree, is the usual one): git won't check it out twice, so this
    // session gets its own worktree at that branch's commit, on no branch.
    // Any number of sessions can start from main this way without sharing
    // files. The agent makes a branch when it has something to commit.
    if (!branchIsNew) {
      const busyAt = existsSync(target)
        ? target
        : await isBranchCheckedOutElsewhere(project.repoPath, branch)
      if (busyAt) {
        detached = true
        dirName = `${dirName}-${randomUUID().slice(0, 6)}`
        winName = dirName.replace(/[:.]/g, '-')
        target = `${project.worktreeRoot}/${dirName}`
        log.info(`${branch} is checked out at ${busyAt}: starting a detached worktree`)
      }
    }

    let worktreeResult: GitOpResult = { ok: false }
    if (detached) {
      const ref = (await localBranchExists(project.repoPath, branch)) ? branch : `origin/${branch}`
      worktreeResult = await addWorktreeDetachedResult(project.repoPath, target, ref)
    } else if (branchIsNew) {
      // Plan 4 §7.2 worktreeBaseBranch — falls back to the remote's actual
      // default branch, never a hardcoded "main".
      const baseBranch =
        fork?.baseCommit ??
        project.worktreeBaseBranch ??
        `origin/${await getDefaultBranch(project.repoPath)}`
      worktreeResult = await addWorktreeNewBranchResult(
        project.repoPath,
        target,
        branch,
        baseBranch
      )
    } else if (await localBranchExists(project.repoPath, branch)) {
      worktreeResult = await addWorktreeExistingLocalBranchResult(project.repoPath, target, branch)
    } else if (await remoteBranchExists(project.repoPath, branch)) {
      worktreeResult = await addWorktreeExistingRemoteBranchResult(project.repoPath, target, branch)
    } else {
      const error = `branch '${branch}' not found locally or on origin`
      emitProgress(creationId, 'worktree', false, error)
      return { ok: false, error }
    }
    if (!worktreeResult.ok) {
      // The single most common cause: the branch is already checked out
      // somewhere else (often the main checkout itself) — git refuses to
      // check the same branch out twice. Name that explicitly instead of
      // a bare "git worktree add failed", since the fix is different
      // (pick a different branch, or use investigate mode instead of a
      // worktree at all) from a generic failure.
      const checkedOutElsewhere = await isBranchCheckedOutElsewhere(project.repoPath, branch)
      const error = checkedOutElsewhere
        ? `'${branch}' is already checked out at ${checkedOutElsewhere} - git can't check the same branch out twice. Use "Investigate" mode instead if you don't need an isolated worktree, or pick a different branch.`
        : `git worktree add failed: ${worktreeResult.error}`
      emitProgress(creationId, 'worktree', false, error)
      return { ok: false, error }
    }
    emitProgress(creationId, 'worktree', true)

    if (project.worktreeSparseDirectories && project.worktreeSparseDirectories.length > 0) {
      const sparseOk = await setSparseCheckout(target, project.worktreeSparseDirectories)
      if (sparseOk) {
        log.info(`Configured sparse checkout for: ${project.worktreeSparseDirectories.join(', ')}`)
      }
      emitProgress(
        creationId,
        'sparse',
        sparseOk,
        sparseOk ? undefined : 'git sparse-checkout set failed'
      )
    }

    const carried = await carryIgnoredFiles(
      project.repoPath,
      target,
      project.ignoredFilesMode ?? 'symlink'
    )
    emitProgress(creationId, 'symlinks', carried.ok, carried.message)
    carryClaudeLocalSettings(project.repoPath, target)

    if (fork) {
      // The work the conversation talks about: without it, the fork would
      // remember edits its folder doesn't have.
      const copied = await copyWorkingChanges(fork.from, target)
      emitProgress(
        creationId,
        'changes',
        copied.ok,
        copied.ok
          ? `${copied.changed} uncommitted file${copied.changed === 1 ? '' : 's'} copied`
          : `could not copy uncommitted work: ${copied.error}`
      )
    }

    // Best-effort, non-fatal — harmless if either tool isn't installed (a
    // missing binary or a real config problem both just show up as a
    // non-zero exit here, since `run()` never throws). Report exactly what
    // happened rather than a blanket tick; never fail the whole creation
    // over either of these.
    const miseTrust = await run('mise', ['trust', join(target, 'mise.toml')])
    const direnvAllow = await run('direnv', ['allow', target])
    const describeTrustFailure = (
      label: string,
      res: { code: number; stderr: string }
    ): string | null => {
      if (res.code === 0) return null
      const detail = res.stderr.trim()
      return detail ? `${label}: ${detail}` : `${label} exited ${res.code}`
    }
    const trustIssues = [
      describeTrustFailure('mise trust', miseTrust),
      describeTrustFailure('direnv allow', direnvAllow)
    ].filter((issue): issue is string => issue !== null)
    emitProgress(
      creationId,
      'trust',
      trustIssues.length === 0,
      trustIssues.length === 0
        ? undefined
        : `best-effort, session continues: ${trustIssues.join('; ')}`
    )
  }

  const { file: workspaceFile, error: workspaceError } = writeWorkspaceFile(
    target,
    project.workspacesDir,
    dirName
  )
  emitProgress(
    creationId,
    'workspace',
    workspaceFile !== null,
    workspaceFile !== null ? undefined : (workspaceError ?? 'failed to write .code-workspace file')
  )

  const sessionStatus = await hasSession(project.tmuxSession)
  const created = sessionStatus.exists
    ? await newWindow(project.tmuxSession, winName, target)
    : await newSession(project.tmuxSession, winName, target)

  if (!created) {
    const error = 'failed to create tmux session/window'
    emitProgress(creationId, 'tmux', false, error)
    return { ok: false, error }
  }
  emitProgress(creationId, 'tmux', true)

  // Investigate mode skips setupCommand too — it's meant for preparing a
  // fresh worktree (installing deps, etc.), and this session isn't one.
  const setupCommand = investigate ? null : resolveSetupCommand(project)
  let agentCommand = project.agentCommand
  if (fork) agentCommand += ` ${resumeArgs(fork.claudeSessionId, true).join(' ')}`
  if (model) agentCommand += ` --model ${model}`
  if (planMode) agentCommand += ` --permission-mode plan`
  if (effort) agentCommand += ` --effort ${effort}`
  // In a dev container the agent runs inside it; setup still runs here, on
  // this Mac, before the container starts. Its hooks post to this record's
  // id, so the id is made now rather than with the record below.
  const recordId = randomUUID()
  if (input.devContainer) {
    agentCommand = devContainerCommand(
      agentCommand,
      target,
      getState().settings,
      containerHookUrl(recordId)
    )
  }
  const launchCommand = setupCommand ? `${setupCommand} && ${agentCommand}` : agentCommand
  // `-P -F` gives us "@<window>\x1f%<pane>"; if that ever fails to split we used
  // to carry `undefined` all the way into send-keys and into the saved record,
  // which is how sessions ended up persisted with no pane at all.
  if (!created.paneId || !/^%\d+$/.test(created.paneId)) {
    const error = `tmux did not return a usable pane id (got ${JSON.stringify(created.paneId)} from ${JSON.stringify(created.windowId)})`
    log.error('sessions: unusable pane id from tmux', {
      windowId: created.windowId,
      paneId: created.paneId,
      tmuxSession: project.tmuxSession
    })
    emitProgress(creationId, 'launch', false, error)
    return { ok: false, error }
  }

  const launched = await sendKeysResult(created.paneId, launchCommand)
  emitProgress(
    creationId,
    'launch',
    launched.ok,
    launched.ok ? undefined : `could not type the agent command into the pane: ${launched.error}`
  )
  if (!launched.ok) {
    log.error('sessions: could not type the agent command into the pane', {
      paneId: created.paneId,
      windowId: created.windowId,
      tmuxSession: project.tmuxSession,
      launchCommand,
      error: launched.error
    })
  } else {
    log.info('sessions: agent command sent', { paneId: created.paneId, launchCommand })
  }

  // Everything below this point is deliberately NOT awaited before the session
  // is returned. Waiting for the agent's prompt took up to 20 seconds and
  // captureHarnessVersion shells out again; neither is needed to hand the user a
  // working session, and blocking on them is why creation felt like it hung.
  // The record is persisted first, then the prompt is delivered in the
  // background — the session is already visible and usable while that happens.
  const deliverPrompt = async (recordId: string): Promise<void> => {
    if (!prompt) return
    const promptReady = await waitForPrompt(
      created.paneId,
      input.devContainer ? DEV_CONTAINER_PROMPT_WAIT_TIMEOUT_MS : PROMPT_WAIT_TIMEOUT_MS
    )
    if (promptReady) {
      const delivered = await pastePrompt(created.paneId, prompt)
      if (!delivered.ok) {
        log.warn('sessions: prompt not taken', { error: delivered.error })
        settleMessage(
          holdMessage(recordId, prompt),
          delivered.error ?? 'the terminal didn’t take it'
        )
      }
      emitProgress(creationId, 'prompt', delivered.ok, delivered.error ?? undefined)
      return
    }
    {
      // The agent never got as far as a prompt. Overwhelmingly this means the
      // setup command failed, because it is chained as `<setup> && <agent>` —
      // so the shell is sitting at its own prompt with the error above it and
      // no agent was ever started. Showing the tail of the pane turns a silent
      // dead session into something the user can act on; it is the only place
      // that error exists.
      const tail = (await capturePane(created.paneId, 40))
        .split('\n')
        .map((line) => line.trimEnd())
        .filter(Boolean)
        .slice(-4)
        .join(' · ')
      emitProgress(
        creationId,
        'prompt',
        false,
        tail
          ? `the agent never started - setup likely failed. Last output: ${tail}`
          : 'timed out waiting for the agent to start - open the session and check its terminal'
      )
      log.warn('sessions: agent never reached a prompt', { recordId, paneId: created.paneId })
      settleMessage(holdMessage(recordId, prompt), 'Claude didn’t start')
    }
  }

  const record: SessionRecord = {
    id: recordId,
    projectId,
    // Named after where it runs, not after the internal flag. "Investigate"
    // was a mode name that appeared nowhere else in the UI, so a list of them
    // told you nothing about what any one of them was.
    title: input.title?.trim() || (investigate ? 'Project checkout' : dirName),
    ...(input.title?.trim() ? { isCustomName: true } : {}),
    branch: recordBranch,
    dirName,
    worktreePath: target,
    investigation: Boolean(investigate),
    ...(detached ? { detached: true } : {}),
    workspaceFile,
    tmuxSessionName: project.tmuxSession,
    tmuxWindowName: winName,
    tmuxWindowId: created.windowId,
    tmuxPaneId: created.paneId,
    claudeSessionId: null, // backfilled by discovery once the pid shows up
    origin: 'app',
    createdAt: Date.now(),
    archivedAt: null,
    lastPrompt: prompt || null,
    originalClaudeSessionId: null,
    startKind: fork ? 'fork' : 'create',
    waitingReason: null,
    isCustomName: false, // plan 4 §7.3 — the rename IPC handler flips this true
    parentSessionId: fork?.parentId ?? null,
    harnessVersion: undefined, // backfilled below, best-effort
    ...(input.devContainer ? { devContainer: true } : {})
  }

  markSessionTransition(record.id) // guards a resume racing this creation

  mutate((draft) => {
    draft.sessions.push(record)
  })
  // A start the chief drafted and you approved counts as the chief's.
  const byChief = (getState().proposals ?? []).some(
    (p) => p.action === 'start' && p.byChief && p.state === 'open' && p.title === record.title
  )
  appendEvent({
    type: 'session.started',
    actor: byChief ? 'chief' : 'you',
    sessionId: record.id,
    title: record.title,
    data: { projectId, kind: record.startKind ?? 'create', ...(fork ? { fork: true } : {}) }
  })

  if (!launched.ok) {
    // The worktree, the window and the record all exist and are usable — the pane
    // is a working shell in the right directory. Report the failure rather than
    // rolling any of it back, so the session is visible and can be retried.
    emitProgress(creationId, 'done', false, 'session created, but the agent never started')
    return {
      ok: false,
      error: `the agent never started: ${launched.error}. The worktree and its terminal are ready - open the session and start it yourself, or delete it.`,
      record
    }
  }

  // Hand the session back now. The prompt and the harness version arrive on
  // their own; the user already has a live agent in a real worktree.
  emitProgress(creationId, 'done', true)

  // The fork has its own copy of the conversation once Claude is up; the cut
  // it started from would otherwise sit in History as a stray conversation.
  const discard = fork?.discard
  if (discard) {
    void waitForPrompt(created.paneId, PROMPT_WAIT_TIMEOUT_MS)
      .catch(() => false)
      .then(() => removeCut(discard))
  }

  void deliverPrompt(record.id).catch((err) =>
    log.warn('sessions: prompt delivery failed', { recordId: record.id, error: String(err) })
  )
  void captureHarnessVersion()
    .then((harnessVersion) => {
      if (!harnessVersion) return
      mutate((draft) => {
        const target = draft.sessions.find((x) => x.id === record.id)
        if (target) target.harnessVersion = harnessVersion
      })
    })
    .catch(() => {
      /* best-effort — a missing version never blocks a session */
    })

  return { ok: true, record }
}

/**
 * A copy of a session to try something else in: the same conversation,
 * carried on separately (`claude --resume … --fork-session`), and the
 * original carries on untouched. Given `at` (one of Claude's messages), the
 * copy remembers the conversation only up to there.
 *
 * Where it runs follows the original. A session in a worktree gets a new one,
 * on a new branch from the session's commit, with its uncommitted work copied
 * over. A session in the project's own folder (General, or a project
 * checkout) has no branch of its own to copy, so the fork runs there too.
 */
export async function forkSession(
  id: string,
  creationId: string,
  at?: string
): Promise<CreateSessionResult> {
  const parent = getState().sessions.find((s) => s.id === id)
  if (!parent) return { ok: false, error: 'session not found' }
  const parentConversation = parent.claudeSessionId ?? parent.originalClaudeSessionId
  if (!parentConversation) return { ok: false, error: 'it has no conversation to copy yet' }
  if (!existsSync(parent.worktreePath))
    return { ok: false, error: 'its folder is gone, so there is no work to copy' }

  let claudeSessionId = parentConversation
  let discard: string | undefined
  if (at) {
    const source = findSessionTranscriptPath(parentConversation)
    if (!source) return { ok: false, error: 'could not find its conversation' }
    const cut = cutTranscript(source, at)
    if (!cut.ok) return { ok: false, error: cut.error }
    claudeSessionId = cut.claudeSessionId
    discard = cut.path
  }
  const title = `${parent.title} (fork)`

  let result: CreateSessionResult
  if (parent.investigation) {
    result = await createSession({
      creationId,
      projectId: parent.projectId,
      title,
      investigate: true,
      devContainer: parent.devContainer,
      fork: { parentId: parent.id, claudeSessionId, from: parent.worktreePath, discard }
    })
  } else {
    const baseCommit = await headCommit(parent.worktreePath)
    if (!baseCommit) {
      if (discard) removeCut(discard)
      return { ok: false, error: 'Git could not say which commit it is on' }
    }
    const stem =
      parent.detached || !parent.branch || parent.branch === '(unknown)'
        ? generateBranchName()
        : parent.branch
    result = await createSession({
      creationId,
      projectId: parent.projectId,
      title,
      branch: `${stem}-fork-${randomBytes(2).toString('hex')}`,
      basedOn: 'new',
      devContainer: parent.devContainer,
      fork: { parentId: parent.id, claudeSessionId, from: parent.worktreePath, baseCommit, discard }
    })
  }
  // Nothing started that would read it.
  if (discard && !result.record) removeCut(discard)
  return result
}

async function waitForPrompt(paneId: string, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const pane = await capturePane(paneId, 200)
    if (/❯\s*$/.test(pane.trimEnd()) || pane.includes('Try "')) return true
    await new Promise((resolve) => setTimeout(resolve, PROMPT_WAIT_POLL_MS))
  }
  return false
}

export interface DeleteSessionInput {
  id: string
  removeWorktree: boolean
  discardChanges: boolean
}

export interface DeleteSessionResult {
  ok: boolean
  error?: string
  warning?: string
}

/**
 * After a worktree is removed, the sessions that ran in it have nowhere to
 * resume. File each one the way deleteSession does (archived and deleted, so
 * History shows it under Ended), and close any tmux window it left behind.
 * Only for a worktree already checked to have no live session.
 */
/**
 * Removing a worktree to clean up, keeping its sessions: each one's Claude is
 * stopped (its tmux window closed) and it's kept as done, marked as having no
 * worktree. Resume rebuilds the worktree from the branch (restoreWorktree).
 */
export async function shelveSessionsInWorktree(worktreePath: string): Promise<void> {
  const target = worktreePath.replace(/\/+$/, '')
  const records = getState().sessions.filter(
    (s) => s.worktreePath.replace(/\/+$/, '') === target && !s.deletedAt && !s.investigation
  )
  if (records.length === 0) return
  for (const r of records) {
    if (r.tmuxWindowId) await killWindow(r.tmuxWindowId)
    await closeDbtWindow(r.id, r.tmuxSessionName)
  }
  const ids = new Set(records.map((r) => r.id))
  const now = Date.now()
  mutate((draft) => {
    for (const s of draft.sessions) {
      if (!ids.has(s.id)) continue
      s.archivedAt ??= now
      s.worktreeRemovedAt = now
      s.tmuxWindowId = null
      s.tmuxPaneId = null
    }
  })
}

/**
 * A kept session whose worktree was removed: put the worktree back at the
 * same path from its branch (local, else origin's), so Claude's conversation,
 * filed under that path, resumes as it was. Nothing to do when it's there.
 *
 * `reopen`: you asked for a deleted session's chat back. Its branch has often
 * gone too, so the same name is cut again from the project's base branch.
 */
export async function restoreWorktree(recordId: string, reopen = false): Promise<GitOpResult> {
  const record = getState().sessions.find((s) => s.id === recordId)
  if (!record) return { ok: false, error: 'session not found' }
  if (existsSync(record.worktreePath)) return { ok: true }
  if (record.deletedAt && !reopen) return { ok: false, error: 'this session was deleted' }
  const project = getState().projects.find((p) => p.id === record.projectId)
  if (!project) return { ok: false, error: 'its project is no longer registered' }
  const branch = record.branch
  if (!branch || record.investigation)
    return { ok: false, error: 'it has no branch to rebuild its worktree from' }
  await pruneWorktrees(project.repoPath)
  let result: GitOpResult
  if (await localBranchExists(project.repoPath, branch)) {
    result = await addWorktreeExistingLocalBranchResult(
      project.repoPath,
      record.worktreePath,
      branch
    )
  } else {
    await fetchOriginResult(project.repoPath)
    if (await remoteBranchExists(project.repoPath, branch))
      result = await addWorktreeExistingRemoteBranchResult(
        project.repoPath,
        record.worktreePath,
        branch
      )
    else if (reopen)
      result = await addWorktreeNewBranchResult(
        project.repoPath,
        record.worktreePath,
        branch,
        await reopenBase(project)
      )
    else result = { ok: false, error: `its branch ${branch} no longer exists` }
  }
  if (!result.ok) return result
  if (reopen) {
    // As a new session's folder gets: a deleted session's was cleared out.
    if (project.worktreeSparseDirectories && project.worktreeSparseDirectories.length > 0)
      await setSparseCheckout(record.worktreePath, project.worktreeSparseDirectories)
    await carryIgnoredFiles(
      project.repoPath,
      record.worktreePath,
      project.ignoredFilesMode ?? 'symlink'
    )
  }
  carryClaudeLocalSettings(project.repoPath, record.worktreePath)
  mutate((draft) => {
    const target = draft.sessions.find((s) => s.id === recordId)
    if (target) target.worktreeRemovedAt = null
  })
  return { ok: true }
}

/** What a reopened session starts from when its own branch is gone. */
const reopenBase = async (project: Project): Promise<string> =>
  project.worktreeBaseBranch ?? `origin/${await getDefaultBranch(project.repoPath)}`

export interface ChatOnDisk {
  /** Claude's record of the conversation is there and has somewhere to run. */
  canReopen: boolean
  /** Its branch is gone: what it would start from instead. */
  freshFrom: string | null
}

/** Whether a stopped, finished or deleted session's chat can be brought back. */
export async function chatOnDisk(recordId: string): Promise<ChatOnDisk> {
  const no: ChatOnDisk = { canReopen: false, freshFrom: null }
  const record = getState().sessions.find((s) => s.id === recordId)
  if (!record?.claudeSessionId || !findSessionTranscriptPath(record.claudeSessionId)) return no
  if (existsSync(record.worktreePath)) return { canReopen: true, freshFrom: null }
  const project = getState().projects.find((p) => p.id === record.projectId)
  if (!project || !record.branch || record.investigation) return no
  const branchThere =
    (await localBranchExists(project.repoPath, record.branch)) ||
    (await remoteBranchExists(project.repoPath, record.branch))
  return { canReopen: true, freshFrom: branchThere ? null : await reopenBase(project) }
}

export async function retireSessionsInWorktree(worktreePath: string): Promise<void> {
  const target = worktreePath.replace(/\/+$/, '')
  const records = getState().sessions.filter(
    (s) => s.worktreePath.replace(/\/+$/, '') === target && !s.deletedAt && !s.investigation
  )
  if (records.length === 0) return
  for (const r of records) {
    if (r.tmuxWindowId) await killWindow(r.tmuxWindowId)
    await closeDbtWindow(r.id, r.tmuxSessionName)
  }
  const ids = new Set(records.map((r) => r.id))
  const now = Date.now()
  mutate((draft) => {
    for (const s of draft.sessions) {
      if (!ids.has(s.id)) continue
      s.archivedAt ??= now
      s.deletedAt = now
    }
  })
  for (const r of records)
    appendEvent({
      type: 'session.closed',
      actor: 'app',
      sessionId: r.id,
      title: r.title,
      data: { how: 'worktree removed' }
    })
}

export interface WorktreeRemoval {
  ok: boolean
  error?: string
}

/**
 * Deletes a worktree the way the `wtrm` shell function does. Every removal in
 * the app comes through here, so none of them leaves a folder behind: the
 * project's cleanup command (Worktree settings), then removeWorktreeLikeWtrm
 * (clean, force-remove, prune, check the folder went), then the editor
 * workspace files of the sessions that ran in it.
 *
 * Forces, so callers check for uncommitted changes first unless the person
 * agreed to lose them. Never called on the main checkout.
 */
export async function removeWorktreeFully(
  project: Project,
  worktreePath: string
): Promise<WorktreeRemoval> {
  const target = worktreePath.replace(/\/+$/, '')
  if (target === project.repoPath.replace(/\/+$/, '')) {
    return { ok: false, error: "refusing to delete the main checkout - that's not a worktree" }
  }

  if (existsSync(target) && project.worktreePreDeleteCommand) {
    const pre = await run('sh', ['-c', project.worktreePreDeleteCommand], {
      cwd: target,
      timeoutMs: 30_000
    })
    if (pre.code !== 0) {
      log.warn('worktree removal: cleanup command failed, removing anyway', {
        command: project.worktreePreDeleteCommand,
        code: pre.code,
        stderr: pre.stderr.trim()
      })
    }
  }

  const removed = await removeWorktreeLikeWtrm(project.repoPath, target)
  if (!removed.ok) {
    log.warn('worktree removal: folder survived', { worktreePath: target, error: removed.error })
    return removed
  }

  for (const s of getState().sessions) {
    if (s.worktreePath.replace(/\/+$/, '') !== target || !s.workspaceFile) continue
    if (!existsSync(s.workspaceFile)) continue
    try {
      rmSync(s.workspaceFile)
    } catch (err) {
      log.warn('worktree removal: could not delete workspace file', { error: String(err) })
    }
  }
  return { ok: true }
}

export async function deleteSession(input: DeleteSessionInput): Promise<DeleteSessionResult> {
  const { id, removeWorktree, discardChanges } = input
  const record = getState().sessions.find((s) => s.id === id)
  if (!record) return { ok: false, error: 'session not found' }

  const project = getState().projects.find((p) => p.id === record.projectId)
  // Only refuse the part that would actually be destructive — removing "the
  // worktree" when it's really the main checkout (an investigation session,
  // or any record that otherwise ended up pointed at it) would delete the
  // user's real repo. Ending the session itself (kill its tmux window,
  // archive the record) is always safe and must still go through.
  if (removeWorktree && project && record.worktreePath === project.repoPath) {
    return { ok: false, error: "refusing to delete the main checkout - that's not a worktree" }
  }

  if (removeWorktree && !discardChanges) {
    const dirty = await hasUncommittedChanges(record.worktreePath)
    if (dirty) {
      return {
        ok: false,
        error: 'worktree has uncommitted changes - tick "Discard uncommitted changes" to proceed'
      }
    }
  }

  if (record.tmuxWindowId) {
    await killWindow(record.tmuxWindowId)
  }
  await closeDbtWindow(record.id, record.tmuxSessionName)

  let warning: string | undefined

  if (removeWorktree && project) {
    const removal = await removeWorktreeFully(project, record.worktreePath)
    if (!removal.ok) warning = removal.error
  }

  // Never hard-delete the record — the history still matters. But mark it
  // deleted as well as archived: archived alone put it in History's Done
  // bucket next to sessions you can pick up again, offering a Resume that
  // could only fail, because the worktree it would run in has just been
  // removed. `deletedAt` is what sends it to Ended instead.
  mutate((draft) => {
    const target = draft.sessions.find((s) => s.id === id)
    if (target) {
      target.archivedAt = Date.now()
      target.deletedAt = Date.now()
    }
    // Its Claude may run on in another terminal Control Room can't close (no
    // tmux window of ours). Hidden, it stays deleted instead of coming back
    // on the next poll as a session with no record.
    if (!record.tmuxWindowId && record.claudeSessionId) {
      draft.hiddenSessionIds ??= []
      if (!draft.hiddenSessionIds.includes(record.claudeSessionId)) {
        draft.hiddenSessionIds.push(record.claudeSessionId)
      }
    }
  })

  appendEvent({
    type: 'session.closed',
    actor: 'you',
    sessionId: id,
    title: record.title,
    data: { how: 'deleted', worktreeRemoved: Boolean(removeWorktree) }
  })
  return { ok: true, warning }
}
