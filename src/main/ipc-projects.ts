import { ipcMain, shell } from 'electron'
import { homedir } from 'node:os'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { getState, mutate } from './store/store'
import {
  listWorktrees,
  getDefaultBranch,
  mergedBranches,
  prStatesForBranches,
  hasUncommittedChanges,
  lastCommitTime,
  deleteMergedBranch,
  pullRequestsByBranch,
  pruneWorktrees,
  gitStatus,
  uncommittedChanges,
  headContainedIn
} from './exec/git'
import { run } from './exec/run'
import { readPromptActivity } from './exec/promptActivity'
import { killPane } from './exec/tmux'
import { handoffGitSummary } from './exec/sessionGit'
import { openInEditor } from './exec/editor'
import { mainStatus, openCleanMain, updateCleanMain, type CleanMainMode } from './exec/cleanMain'
import { discoverLiveSessions } from './engine/discovery'
import {
  removeWorktreeFully,
  retireSessionsInWorktree,
  shelveSessionsInWorktree
} from './engine/sessions'
import type { LiveSession, PinnedLink } from './store/types'

export interface RemoveWorktreesOutcome {
  removed: string[]
  branchesDeleted: string[]
  failed: { path: string; reason: string }[]
}

interface WrapUpOutcome {
  ok: boolean
  error?: string
  branchDeleted: boolean
  note?: string
}

// A worktree path as git reports it, resolved and with any trailing slash
// stripped, so it compares equal to a session's cwd or stored worktreePath
// even when one side went through a symlink or kept its trailing slash.
function normalizePath(p: string): string {
  return path.resolve(p).replace(/[/\\]+$/, '')
}

// The sessions running in a worktree: every alive one whose path — its
// record's worktreePath if it has one, else its own cwd — is that worktree or
// something inside it. Matching by cwd too catches a session with no record
// (started outside the app) and a stored path that differs from git's only by
// a trailing slash or a symlink.
function sessionsIn(worktreePath: string, liveSessions: LiveSession[]): LiveSession[] {
  const target = normalizePath(worktreePath)
  return liveSessions.filter((s) => {
    if (!s.alive) return false
    const sessionPath = normalizePath(s.record?.worktreePath ?? s.cwd)
    return sessionPath === target || sessionPath.startsWith(target + path.sep)
  })
}

/**
 * Claude is doing something, or waiting on an answer, so removing its
 * worktree would pull the floor out from under it. Anything else — sitting at
 * its prompt, marked done, a plain shell tab — is fine to stop. "Mark as
 * done" leaves Claude running at its prompt, so treating every running
 * process as in use made a done, merged worktree impossible to clean up.
 */
function isBusy(s: LiveSession): boolean {
  if (s.status === 'working' || s.status === 'needs_attention') return true
  // Started outside the app: the status says nothing, the raw one might.
  if (s.status === 'external')
    return s.rawStatus === 'busy' || s.rawStatus === 'waiting' || s.rawStatus === 'blocked'
  return false
}

function busySessionIn(
  worktreePath: string,
  liveSessions: LiveSession[]
): { key: string; title: string | null; waiting: boolean } | null {
  const s = sessionsIn(worktreePath, liveSessions).find(isBusy)
  if (!s) return null
  return {
    key: s.key,
    title: s.record?.title ?? s.agentName,
    waiting:
      s.status === 'needs_attention' || s.rawStatus === 'waiting' || s.rawStatus === 'blocked'
  }
}

/** Ends whatever still runs in a worktree's panes once its records are shelved:
 * a Claude with no record, or a shell tab. Left alone, they sat in a folder
 * that no longer existed. */
async function closePanesIn(worktreePath: string, liveSessions: LiveSession[]): Promise<void> {
  for (const s of sessionsIn(worktreePath, liveSessions)) {
    if (s.tmux?.paneId) await killPane(s.tmux.paneId)
  }
}

/**
 * The one safe way to remove worktrees in bulk: the Clean up dialog and the
 * auto-tidy pass both come through here. Every path is re-checked against the
 * project's current worktree list, a busy Claude blocks it, and uncommitted
 * changes block it unless the path is in `discardPaths`. The project's cleanup
 * command runs in each folder first. Branches stay unless `deleteBranches`.
 */
export async function removeProjectWorktrees(
  projectId: string,
  worktreePaths: string[],
  deleteBranches: boolean,
  discardPaths: string[] = []
): Promise<RemoveWorktreesOutcome> {
  const project = getState().projects.find((p) => p.id === projectId)
  if (!project) return { removed: [], branchesDeleted: [], failed: [] }
  const discard = new Set(discardPaths)

  const [worktrees, defaultBranch, liveSessions] = await Promise.all([
    listWorktrees(project.repoPath),
    getDefaultBranch(project.repoPath),
    discoverLiveSessions()
  ])
  const byPath = new Map(worktrees.map((w) => [w.path, w]))
  // A squash-merged PR's branch counts too: git can't see that merge.
  const [merged, prs] = await Promise.all([
    mergedBranches(project.repoPath, defaultBranch),
    deleteBranches ? pullRequestsByBranch(project.repoPath) : Promise.resolve(new Map())
  ])

  const removed: string[] = []
  const branchesDeleted: string[] = []
  const failed: { path: string; reason: string }[] = []

  for (const wtPath of worktreePaths) {
    const w = byPath.get(wtPath)
    if (!w || wtPath === project.repoPath || w.bare) {
      failed.push({ path: wtPath, reason: 'not a worktree of this project' })
      continue
    }
    const busy = busySessionIn(wtPath, liveSessions)
    if (busy) {
      failed.push({
        path: wtPath,
        reason: busy.waiting ? 'Claude is waiting on you in it' : 'Claude is working in it'
      })
      continue
    }
    const dirty = !w.prunable && (await hasUncommittedChanges(wtPath))
    if (dirty && !discard.has(wtPath)) {
      failed.push({ path: wtPath, reason: 'has uncommitted changes' })
      continue
    }
    // Its sessions are stopped first and kept as done: Resume rebuilds
    // the worktree from the branch. Only a deleted branch ends them.
    await shelveSessionsInWorktree(wtPath)
    await closePanesIn(wtPath, liveSessions)
    // Cleanup command, build output, the removal itself and the check that
    // the folder went: the same steps as every other removal.
    const result = await removeWorktreeFully(project, wtPath)
    if (!result.ok) {
      failed.push({ path: wtPath, reason: result.error ?? 'git worktree remove failed' })
      continue
    }
    removed.push(wtPath)

    const branch = w.branch?.replace(/^refs\/heads\//, '')
    if (deleteBranches && branch && (merged.has(branch) || prs.get(branch)?.state === 'MERGED')) {
      const branchResult = await deleteMergedBranch(project.repoPath, branch, prs.get(branch))
      if (branchResult.ok) {
        branchesDeleted.push(branch)
        await retireSessionsInWorktree(wtPath)
      }
    }
  }

  await pruneWorktrees(project.repoPath)
  return { removed, branchesDeleted, failed }
}

/**
 * IPC handlers added in the projects round. Registered from registerIpcHandlers
 * (ipc.ts) so that file only needs the one call.
 */
export function registerProjectsIpc(): void {
  // Display-only: the renderer swaps this for "~" in long paths rather than
  // shortening them from the wrong end. It never acts on this path itself.
  ipcMain.handle('projects:appInfo', () => ({ homeDir: homedir() }))

  // The Projects heat map: prompt times per project from Claude's history.
  ipcMain.handle('projects:promptActivity', () =>
    readPromptActivity(
      getState().projects.map((p) => ({
        id: p.id,
        repoPath: p.repoPath,
        worktreeRoot: p.worktreeRoot
      }))
    )
  )

  // "Reveal in Finder" on a project's header. The renderer sends the project
  // id, never a path — main resolves it from the store, same as every other
  // handler that touches disk. `shell.openPath` is the same Electron API
  // app:openDataFolder already uses for this in ipc.ts; not a spawn, so it
  // doesn't go through exec/run.ts.
  ipcMain.handle('projects:revealInFinder', (_evt, projectId: string) => {
    const project = getState().projects.find((p) => p.id === projectId)
    if (!project) return 'Project not found.'
    return shell.openPath(project.repoPath)
  })

  // The worktree overlay. Every handler takes a path the renderer got from
  // worktrees:list, and acts only if git still lists it as one of this
  // project's worktrees (never the main checkout).
  const projectWorktree = async (
    projectId: string,
    worktreePath: string
  ): Promise<{ repoPath: string; baseRef: string } | null> => {
    const project = getState().projects.find((p) => p.id === projectId)
    if (!project || worktreePath === project.repoPath) return null
    const listed = await listWorktrees(project.repoPath)
    if (!listed.some((w) => w.path === worktreePath && !w.bare)) return null
    return { repoPath: project.repoPath, baseRef: project.baseRef ?? 'origin/main' }
  }

  ipcMain.handle('worktrees:detail', async (_evt, projectId: string, worktreePath: string) => {
    const wt = await projectWorktree(projectId, worktreePath)
    if (!wt) return null
    const [git, status, changes, lastCommitAt] = await Promise.all([
      handoffGitSummary(worktreePath, wt.baseRef),
      gitStatus(worktreePath),
      uncommittedChanges(worktreePath),
      lastCommitTime(worktreePath)
    ])
    return {
      baseRef: wt.baseRef,
      git,
      upstream: status.upstream,
      ahead: status.ahead,
      behind: status.behind,
      // Enough to see what's uncommitted; the count says if there's more.
      changes: (changes ?? []).slice(0, 50).map((c) => ({ path: c.path, code: c.code.trim() })),
      changeCount: changes?.length ?? 0,
      lastCommitAt
    }
  })

  ipcMain.handle('worktrees:openIde', async (_evt, projectId: string, worktreePath: string) => {
    if (!(await projectWorktree(projectId, worktreePath)))
      return { ok: false, error: 'not a worktree of this project' }
    return openInEditor({ folder: worktreePath })
  })

  // The project's own folder, for "Open project in editor".
  ipcMain.handle('projects:openIde', async (_evt, projectId: string) => {
    const project = getState().projects.find((p) => p.id === projectId)
    if (!project) return { ok: false, error: 'project not found' }
    return openInEditor({ folder: project.repoPath })
  })

  ipcMain.handle('worktrees:reveal', async (_evt, projectId: string, worktreePath: string) => {
    if (!(await projectWorktree(projectId, worktreePath))) return 'Not a worktree of this project.'
    return shell.openPath(worktreePath)
  })

  // "Clean up worktrees" dialog (plan 7 step 2). Lists every worktree under
  // this project except the main checkout, with everything the dialog needs
  // to decide whether removing it is safe. The renderer never sees a raw
  // filesystem path it didn't already have — every path returned here is one
  // `git worktree list` reported for this project, so `projects:removeWorktrees`
  // below can re-validate against the same list rather than trust the caller.
  ipcMain.handle('projects:worktreesForCleanup', async (_evt, projectId: string) => {
    const project = getState().projects.find((p) => p.id === projectId)
    if (!project) return []
    const baseRef = project.baseRef ?? 'origin/main'

    const [worktrees, defaultBranch, liveSessions] = await Promise.all([
      listWorktrees(project.repoPath),
      getDefaultBranch(project.repoPath),
      discoverLiveSessions()
    ])
    const candidates = worktrees.filter((w) => w.path !== project.repoPath && !w.bare)
    if (candidates.length === 0) return []

    const merged = await mergedBranches(project.repoPath, defaultBranch)
    const prStates = await prStatesForBranches(project.repoPath)
    const records = getState().sessions.filter((s) => s.projectId === projectId && !s.deletedAt)

    return Promise.all(
      candidates.map(async (w) => {
        const branch = w.branch?.replace(/^refs\/heads\//, '') ?? null
        const isMerged = branch ? merged.has(branch) : false
        const prState = branch ? (prStates.get(branch) ?? null) : null
        const missing = w.prunable
        const [changes, lastCommitAt, contained] = await Promise.all([
          missing ? Promise.resolve([]) : uncommittedChanges(w.path),
          missing ? Promise.resolve(null) : lastCommitTime(w.path),
          missing ? Promise.resolve(false) : headContainedIn(w.path, baseRef)
        ])
        const changeList = changes ?? []
        const dirty = changeList.length > 0
        const busy = busySessionIn(w.path, liveSessions)
        // Claude processes that removing it will stop: not shell tabs.
        const running = sessionsIn(w.path, liveSessions).filter((s) => s.status !== 'shell').length
        const here = records.filter((r) => normalizePath(r.worktreePath) === normalizePath(w.path))
        // A session you haven't marked done: removing it is allowed (it's
        // kept, and Resume rebuilds the worktree), but never pre-ticked.
        const openSession = here.find((r) => !r.archivedAt) ?? null
        const doneSession = here.find((r) => r.archivedAt) ?? null
        // Nothing to lose: the folder's gone, or its work landed (merged, a
        // merged or closed PR, or no commits of its own), with nothing
        // uncommitted, Claude not busy, and every session in it marked done.
        const finished = isMerged || prState === 'MERGED' || prState === 'CLOSED' || contained
        const preselect = missing || (finished && !dirty && !busy && !openSession)
        return {
          path: w.path,
          branch,
          merged: isMerged,
          prState,
          contained,
          dirty,
          changes: changeList.slice(0, 20).map((c) => ({ path: c.path, code: c.code.trim() })),
          changeCount: changeList.length,
          busy,
          running,
          openSessionTitle: openSession?.title ?? null,
          doneSessionTitle: doneSession?.title ?? null,
          missing,
          lastCommitAt,
          preselect
        }
      })
    )
  })

  // Runs the bulk removal the dialog above confirmed. `worktreePaths`,
  // `deleteBranches` and `discardPaths` come from the renderer, but every path
  // is re-checked against this project's own current worktree list and
  // re-tested for uncommitted changes and a busy Claude — the dialog's
  // snapshot could be stale by the time the user presses the button. A
  // worktree with changes is forced only when it's in `discardPaths`: the
  // person saw those changes in the dialog and ticked it anyway.
  ipcMain.handle(
    'projects:removeWorktrees',
    (
      _evt,
      projectId: string,
      worktreePaths: string[],
      deleteBranches: boolean,
      discardPaths: string[] = []
    ) => removeProjectWorktrees(projectId, worktreePaths, deleteBranches, discardPaths)
  )

  // "Wrap up" for a worktree whose pull request merged: end its sessions,
  // remove the worktree and delete the local branch. The merge is re-read
  // from GitHub here, never taken from the renderer or the card cache.
  // Uncommitted changes block it unless `discardChanges`: the confirm dialog
  // said they would be lost and the person went ahead.
  ipcMain.handle(
    'worktrees:wrapUp',
    async (_evt, projectId: string, worktreePath: string, discardChanges = false) => {
      const fail = (error: string): WrapUpOutcome => ({ ok: false, error, branchDeleted: false })
      const wt = await projectWorktree(projectId, worktreePath)
      if (!wt) return fail('Not a worktree of this project.')
      const listed = await listWorktrees(wt.repoPath)
      const branch = listed
        .find((w) => w.path === worktreePath)
        ?.branch?.replace(/^refs\/heads\//, '')
      if (!branch) return fail('This worktree has no branch.')
      const pr = (await pullRequestsByBranch(wt.repoPath)).get(branch)
      if (pr?.state !== 'MERGED') return fail('Could not confirm the pull request is merged.')
      if (!discardChanges && (await hasUncommittedChanges(worktreePath)))
        return fail('This worktree has uncommitted changes. Commit or discard them first.')
      const project = getState().projects.find((p) => p.id === projectId)
      if (!project) return fail('Project not found.')

      const liveSessions = await discoverLiveSessions()
      const busy = busySessionIn(worktreePath, liveSessions)
      if (busy)
        return fail(
          busy.waiting
            ? 'Claude is waiting on you in this worktree. Answer it or stop it first.'
            : 'Claude is still working in this worktree. Let it finish or stop it first.'
        )

      await retireSessionsInWorktree(worktreePath)
      await closePanesIn(worktreePath, liveSessions)
      const removed = await removeWorktreeFully(project, worktreePath)
      if (!removed.ok) return fail(removed.error ?? 'Could not remove the worktree.')

      const branchDeleted = (await deleteMergedBranch(wt.repoPath, branch, pr)).ok
      return {
        ok: true,
        branchDeleted,
        note: branchDeleted
          ? undefined
          : `Kept the branch ${branch}: it has commits that are not on GitHub.`
      }
    }
  )

  // Pin a session (plan 7 step 3): a session-level preference, independent
  // of a project's own `pinned` above — keeps it at the top of Home's
  // recent list and the Sessions page. Same shape as sessions:archive and
  // sessions:rename in ipc.ts: look the record up, mutate the one field.
  ipcMain.handle('sessions:setPinned', (_evt, id: string, pinned: boolean) => {
    const record = getState().sessions.find((s) => s.id === id)
    if (!record) return { ok: false, error: 'session not found' }
    mutate((draft) => {
      const target = draft.sessions.find((s) => s.id === id)
      if (target) target.pinned = pinned
    })
    return { ok: true }
  })

  // "Main": the default branch's state, and one clean worktree of it for the
  // editor. The renderer sends the project id and a mode word, never a path.
  ipcMain.handle('main:status', async (_evt, projectId: string) => {
    const project = getState().projects.find((p) => p.id === projectId)
    if (!project) return null
    return mainStatus(project, (path) => {
      const s = getState().sessions.find((r) => r.worktreePath === path && !r.deletedAt)
      return s?.id ?? null
    })
  })
  const MODES: CleanMainMode[] = ['normal', 'anyway', 'discard']
  const cleanMainAction =
    (open: boolean) => async (_evt: unknown, projectId: string, mode?: string) => {
      const project = getState().projects.find((p) => p.id === projectId)
      if (!project) return { ok: false, error: 'Project not found.' }
      const m = MODES.find((x) => x === mode) ?? 'normal'
      return open ? openCleanMain(project, m) : updateCleanMain(project, m)
    }
  ipcMain.handle('main:open', cleanMainAction(true))
  ipcMain.handle('main:update', cleanMainAction(false))

  // The Overview's header: the branch new work starts from. The pull request
  // and session counts come from lookups the page already makes.
  ipcMain.handle('projects:defaultBranch', async (_evt, projectId: string) => {
    const project = getState().projects.find((p) => p.id === projectId)
    if (!project) return null
    return (
      project.worktreeBaseBranch?.replace(/^origin\//, '') || getDefaultBranch(project.repoPath)
    )
  })

  // The project's Markdown note. The renderer sends the id and the text; main
  // finds the project, so nothing here acts on a path the renderer chose.
  ipcMain.handle('projects:setNotes', (_evt, projectId: string, notes: string) => {
    if (typeof notes !== 'string') return { ok: false, error: 'notes must be text' }
    if (!getState().projects.some((p) => p.id === projectId))
      return { ok: false, error: 'project not found' }
    mutate((draft) => {
      const target = draft.projects.find((p) => p.id === projectId)
      if (target) target.notes = notes.slice(0, MAX_NOTES_CHARS)
    })
    return { ok: true }
  })

  // Pinned links, saved whole in the order the person arranged them. Only web
  // links are kept: they open through app:openExternal, which refuses the rest.
  ipcMain.handle('projects:setPinnedLinks', (_evt, projectId: string, links: PinnedLink[]) => {
    if (!Array.isArray(links)) return { ok: false, error: 'links must be a list' }
    if (!getState().projects.some((p) => p.id === projectId))
      return { ok: false, error: 'project not found' }
    const clean: PinnedLink[] = []
    for (const l of links.slice(0, 50)) {
      let url: URL
      try {
        url = new URL(String(l?.url ?? ''))
      } catch {
        return { ok: false, error: `"${String(l?.url ?? '')}" is not a web link` }
      }
      if (url.protocol !== 'http:' && url.protocol !== 'https:')
        return { ok: false, error: 'only http and https links can be pinned' }
      clean.push({
        id: typeof l.id === 'string' && l.id ? l.id : randomUUID(),
        title:
          String(l.title ?? '')
            .trim()
            .slice(0, 200) || url.hostname,
        url: url.toString()
      })
    }
    mutate((draft) => {
      const target = draft.projects.find((p) => p.id === projectId)
      if (target) target.pinnedLinks = clean
    })
    return { ok: true, links: clean }
  })

  // Disk size of one worktree, for its card and the cleanup total. Real size,
  // node_modules included: it is what removing the folder frees.
  ipcMain.handle('worktrees:size', async (_evt, projectId: string, worktreePath: string) => {
    if (!(await projectWorktree(projectId, worktreePath))) return null
    return worktreeSizeKb(worktreePath)
  })
}

const MAX_NOTES_CHARS = 200_000
const SIZE_CACHE_MS = 10 * 60 * 1000
const sizeCache = new Map<string, { at: number; kb: number | null }>()
const sizeInFlight = new Map<string, Promise<number | null>>()
// A few `du` runs at once: a project with 30 worktrees must not start 30.
let sizeRunning = 0
const sizeQueue: Array<() => void> = []

/** `du -sk` of a folder, in kilobytes, cached 10 minutes. null when du cannot read it. */
async function worktreeSizeKb(dir: string): Promise<number | null> {
  const hit = sizeCache.get(dir)
  if (hit && Date.now() - hit.at < SIZE_CACHE_MS) return hit.kb
  const pending = sizeInFlight.get(dir)
  if (pending) return pending
  const job = (async () => {
    if (sizeRunning >= 3) await new Promise<void>((resolve) => sizeQueue.push(resolve))
    sizeRunning++
    try {
      const res = await run('du', ['-sk', dir], { timeoutMs: 120_000 })
      // du exits 1 when it could not read one subfolder but still prints a total.
      const kb = Number(res.stdout.trim().split(/\s+/)[0])
      const value = Number.isFinite(kb) && res.stdout.trim() !== '' ? kb : null
      sizeCache.set(dir, { at: Date.now(), kb: value })
      return value
    } finally {
      sizeRunning--
      sizeQueue.shift()?.()
      sizeInFlight.delete(dir)
    }
  })()
  sizeInFlight.set(dir, job)
  return job
}
