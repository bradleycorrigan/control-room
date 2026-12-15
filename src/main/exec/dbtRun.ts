// Runs dbt for a session: `dbt deps` when the worktree has no packages yet,
// and the model runs asked for from the lineage panel.
//
// Both go to a tmux window of their own beside the session's agent window,
// typed in like any other command. A real interactive shell is the point:
// people run dbt through shell functions and aliases (and an environment that
// direnv or mise loads on cd), and only a shell they'd use themselves has all
// of those. The window is named after the session, so it is found again after
// the app restarts, and it is closed when the session is deleted.

import { existsSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { runTmux } from './run'
import { DBT_WINDOW_PREFIX, newWindowOrSession, sendKeysResult } from './tmux'
import { DBT_DEPS_COMMAND, readDbtOutput, type DbtJob, type DbtStatus } from './dbtLineage'

export type { DbtJob, DbtStatus }

const FS = '\x1f'
const SHELLS = new Set(['zsh', 'bash', 'fish', 'sh', 'dash', 'ksh', 'tcsh', 'nu'])

interface Entry {
  paneId: string | null
  job: DbtJob | null
  lastRun: DbtJob | null
  /** Polls in a row that found the shell idle; two make a job finished. */
  idlePolls: number
  stopping: boolean
}

const entries = new Map<string, Entry>()

const entryOf = (sessionId: string): Entry => {
  let e = entries.get(sessionId)
  if (!e) {
    e = { paneId: null, job: null, lastRun: null, idlePolls: 0, stopping: false }
    entries.set(sessionId, e)
  }
  return e
}

/**
 * The dbt window's name for a session: short, and unique to it. The prefix is
 * what keeps it out of discovery (listPanes in tmux.ts): it sits in the
 * session's own worktree, and a second pane at that path would make the
 * folder fallback ambiguous and turn the session "external".
 */
export const dbtWindowName = (sessionId: string): string =>
  `${DBT_WINDOW_PREFIX}${sessionId.slice(0, 8)}`

function packagesNeeded(worktree: string): boolean {
  return ['packages.yml', 'dependencies.yml'].some((f) => existsSync(join(worktree, f)))
}

function packagesInstalled(worktree: string): boolean {
  const dir = join(worktree, 'dbt_packages')
  try {
    return statSync(dir).isDirectory() && readdirSync(dir).length > 0
  } catch {
    return false
  }
}

async function findWindowPane(tmuxSession: string, name: string): Promise<string | null> {
  const res = await runTmux([
    'list-windows',
    '-t',
    `=${tmuxSession}`,
    '-F',
    `#{window_name}${FS}#{pane_id}`
  ])
  if (res.code !== 0) return null
  for (const line of res.stdout.split('\n')) {
    const [w, pane] = line.split(FS)
    if (w === name && pane) return pane
  }
  return null
}

async function paneAlive(paneId: string): Promise<boolean> {
  const res = await runTmux(['display-message', '-p', '-t', paneId, '#{pane_id}'])
  return res.code === 0 && res.stdout.trim() === paneId
}

async function ensurePane(
  sessionId: string,
  tmuxSession: string,
  worktree: string
): Promise<{ paneId: string | null; error: string | null }> {
  const e = entryOf(sessionId)
  if (e.paneId && (await paneAlive(e.paneId))) return { paneId: e.paneId, error: null }
  const name = dbtWindowName(sessionId)
  const found = await findWindowPane(tmuxSession, name)
  if (found) {
    e.paneId = found
    return { paneId: found, error: null }
  }
  const created = await newWindowOrSession(tmuxSession, name, worktree)
  if (!created) return { paneId: null, error: `couldn't open a tmux window in "${tmuxSession}"` }
  e.paneId = created.paneId
  return { paneId: created.paneId, error: null }
}

async function start(
  sessionId: string,
  tmuxSession: string,
  worktree: string,
  kind: DbtJob['kind'],
  command: string,
  model: string | null
): Promise<{ ok: boolean; error: string | null }> {
  const e = entryOf(sessionId)
  if (e.job?.outcome === 'running') return { ok: false, error: 'dbt is still running' }
  const pane = await ensurePane(sessionId, tmuxSession, worktree)
  if (!pane.paneId) return { ok: false, error: pane.error }
  // A fresh shell for every run: the output view then holds this run alone,
  // and its lines can be read without telling it apart from the last one.
  const respawn = await runTmux(['respawn-pane', '-k', '-c', worktree, '-t', pane.paneId])
  if (respawn.code !== 0) {
    return { ok: false, error: respawn.stderr.trim() || 'tmux respawn-pane failed' }
  }
  await runTmux(['clear-history', '-t', pane.paneId])
  const sent = await sendKeysResult(pane.paneId, command)
  if (!sent.ok) return { ok: false, error: sent.error }
  e.idlePolls = 0
  e.stopping = false
  e.job = {
    kind,
    command,
    model,
    startedAt: Date.now(),
    endedAt: null,
    outcome: 'running',
    summary: null,
    models: {}
  }
  if (kind === 'run') e.lastRun = e.job
  return { ok: true, error: null }
}

/** Runs a model command the person typed or kept. */
export function runDbt(
  sessionId: string,
  tmuxSession: string,
  worktree: string,
  command: string,
  model: string
): Promise<{ ok: boolean; error: string | null }> {
  return start(sessionId, tmuxSession, worktree, 'run', command, model)
}

/** `dbt deps` again, after a failed install. */
export function installDbtPackages(
  sessionId: string,
  tmuxSession: string,
  worktree: string
): Promise<{ ok: boolean; error: string | null }> {
  return start(sessionId, tmuxSession, worktree, 'deps', DBT_DEPS_COMMAND, null)
}

/** Ctrl-C in the dbt window, as you'd press it there. */
export async function stopDbt(sessionId: string): Promise<boolean> {
  const e = entries.get(sessionId)
  if (!e?.paneId || e.job?.outcome !== 'running') return false
  e.stopping = true
  const res = await runTmux(['send-keys', '-t', e.paneId, 'C-c'])
  return res.code === 0
}

async function refreshJob(e: Entry): Promise<void> {
  const job = e.job
  if (!job || job.outcome !== 'running' || !e.paneId) return
  const cap = await runTmux(['capture-pane', '-p', '-J', '-t', e.paneId, '-S', '-5000'])
  const reading = readDbtOutput(cap.code === 0 ? cap.stdout : '')
  job.models = reading.models
  job.summary = reading.summary
  const cmd = await runTmux(['display-message', '-p', '-t', e.paneId, '#{pane_current_command}'])
  const current = cmd.code === 0 ? cmd.stdout.trim().replace(/^-/, '') : ''
  const idle = cmd.code !== 0 || SHELLS.has(current)
  // Twice in a row, and not in the first seconds: a shell function runs
  // several programs, and the shell is briefly in front between them.
  e.idlePolls = idle ? e.idlePolls + 1 : 0
  if (e.idlePolls < 2 || Date.now() - job.startedAt < 3000) return
  job.endedAt = Date.now()
  job.outcome = e.stopping ? 'stopped' : (reading.verdict ?? 'finished')
  // Anything dbt left as running never finished.
  for (const [name, state] of Object.entries(job.models)) {
    if (state === 'running') job.models[name] = 'skipped'
  }
}

/**
 * Where dbt is for this session. Called on a poll while a dbt session is
 * open; the first call starts `dbt deps` when the project needs packages and
 * the worktree has none.
 */
export async function dbtStatus(
  sessionId: string,
  tmuxSession: string,
  worktree: string
): Promise<DbtStatus> {
  const e = entryOf(sessionId)
  await refreshJob(e)
  const needed = packagesNeeded(worktree)
  const installed = needed && packagesInstalled(worktree)
  const depsJob = e.job?.kind === 'deps' ? e.job : null
  if (needed && !installed && !depsJob && e.job?.outcome !== 'running') {
    await start(sessionId, tmuxSession, worktree, 'deps', DBT_DEPS_COMMAND, null)
  }
  const deps = e.job?.kind === 'deps' ? e.job : null
  const packages: DbtStatus['packages'] = !needed
    ? 'none'
    : deps?.outcome === 'running'
      ? 'installing'
      : packagesInstalled(worktree)
        ? 'installed'
        : deps
          ? 'failed'
          : 'missing'
  return { paneId: e.paneId, packages, job: e.job, lastRun: e.lastRun }
}

/** Closes the session's dbt window, if it has one. */
export async function closeDbtWindow(sessionId: string, tmuxSession: string): Promise<void> {
  const e = entries.get(sessionId)
  entries.delete(sessionId)
  const pane = e?.paneId ?? (await findWindowPane(tmuxSession, dbtWindowName(sessionId)))
  if (pane) await runTmux(['kill-window', '-t', pane])
}
