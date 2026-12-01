import { BrowserWindow, ipcMain } from 'electron'
import { existsSync } from 'node:fs'
import { getState, mutate } from '../store/store'
import { log } from '../log'
import {
  addWorktreeExistingLocalBranchResult,
  hasUncommittedChanges,
  lastCommitTime,
  listWorktrees,
  pruneWorktrees,
  pullRequestsByBranch
} from '../exec/git'
import { removeProjectWorktrees } from '../ipc-projects'
import { discoverLiveSessions } from './discovery'
import { shouldTidy } from './tidyRule'
import type { LiveSession, Project } from '../store/types'

// Auto-tidy (opt-in, per project): the poller removes worktrees whose pull
// request merged and that nothing has touched for a week. It checks on a slow
// clock because each check asks GitHub.
const TIDY_EVERY_MS = 30 * 60 * 1000
const UNDO_WINDOW_MS = 24 * 60 * 60 * 1000

let lastRun = 0
let running = false

function normalize(p: string): string {
  return p.replace(/\/+$/, '')
}

function busyIn(path: string, sessions: LiveSession[]): boolean {
  const root = normalize(path)
  return sessions.some((s) => {
    if (!s.alive) return false
    const at = normalize(s.record?.worktreePath ?? s.cwd)
    if (at !== root && !at.startsWith(root + '/')) return false
    if (s.status === 'working' || s.status === 'needs_attention') return true
    return (
      s.status === 'external' &&
      (s.rawStatus === 'busy' || s.rawStatus === 'waiting' || s.rawStatus === 'blocked')
    )
  })
}

/** Called from the poller's tick. Cheap when no project has opted in. */
export function maybeTidy(): void {
  if (running || Date.now() - lastRun < TIDY_EVERY_MS) return
  if (!getState().projects.some((p) => p.autoTidyMerged)) return
  lastRun = Date.now()
  running = true
  void tidyAll()
    .catch((err) => log.error('tidy: pass failed', { error: String(err) }))
    .finally(() => {
      running = false
    })
}

async function tidyAll(): Promise<void> {
  for (const project of getState().projects.filter((p) => p.autoTidyMerged)) {
    await tidyProject(project.id).catch((err) =>
      log.error('tidy: project failed', { projectId: project.id, error: String(err) })
    )
  }
}

/**
 * One project's pass. Returns the removed paths. Exported so a dev check can
 * run it; the user-facing way to reach it is the poller.
 */
export async function tidyProject(projectId: string, now = Date.now()): Promise<string[]> {
  const project = getState().projects.find((p) => p.id === projectId)
  if (!project || !project.autoTidyMerged) return []

  const [worktrees, prs, live] = await Promise.all([
    listWorktrees(project.repoPath),
    pullRequestsByBranch(project.repoPath),
    discoverLiveSessions()
  ])
  // gh down or signed out: an empty map says nothing, so tidy nothing.
  if (prs.size === 0) return []

  const records = getState().sessions.filter((s) => s.projectId === projectId && !s.deletedAt)
  const eligible: { path: string; branch: string }[] = []
  for (const w of worktrees) {
    if (w.bare || w.path === project.repoPath || w.prunable || !w.branch) continue
    const branch = w.branch.replace(/^refs\/heads\//, '')
    const pr = prs.get(branch)
    const [dirty, lastCommitAt] = await Promise.all([
      hasUncommittedChanges(w.path),
      lastCommitTime(w.path)
    ])
    const here = records.filter((r) => normalize(r.worktreePath) === normalize(w.path))
    const ok = shouldTidy({
      prState: pr?.state ?? null,
      dirty,
      busy: busyIn(w.path, live),
      openSession: here.some((r) => !r.archivedAt),
      lastCommitAt,
      headMatchesPr: pr?.headRefOid && w.head ? pr.headRefOid === w.head : null,
      isMain: false,
      missing: false,
      now
    })
    if (ok) eligible.push({ path: w.path, branch })
  }
  if (eligible.length === 0) return []

  // The same removal Clean up uses: it runs the cleanup command, stops and
  // shelves sessions, and keeps branches (deleteBranches false).
  const result = await removeProjectWorktrees(
    projectId,
    eligible.map((e) => e.path),
    false
  )
  const done = eligible.filter((e) => result.removed.includes(e.path))
  for (const e of done) {
    log.info('tidy: removed merged worktree', {
      project: project.name,
      branch: e.branch,
      path: e.path
    })
  }
  for (const f of result.failed) {
    log.warn('tidy: could not remove worktree', { path: f.path, reason: f.reason })
  }
  if (done.length === 0) return []

  mutate((draft) => {
    const target = draft.projects.find((p) => p.id === projectId)
    if (!target) return
    const earlier =
      target.tidyUndo && now - target.tidyUndo.at < UNDO_WINDOW_MS ? target.tidyUndo.items : []
    target.tidyUndo = { at: now, items: [...earlier, ...done] }
  })
  for (const win of BrowserWindow.getAllWindows()) {
    win.webContents.send('worktrees:tidied', {
      projectId,
      projectName: project.name,
      count: done.length
    })
  }
  return done.map((d) => d.path)
}

/** Puts back what the last tidy removed, each worktree on its own branch. */
export async function undoTidy(
  projectId: string,
  now = Date.now()
): Promise<{ restored: number; failed: number }> {
  const project: Project | undefined = getState().projects.find((p) => p.id === projectId)
  const undo = project?.tidyUndo
  if (!project || !undo || now - undo.at >= UNDO_WINDOW_MS) return { restored: 0, failed: 0 }
  await pruneWorktrees(project.repoPath)
  let restored = 0
  let failed = 0
  const stillGone: typeof undo.items = []
  for (const item of undo.items) {
    if (existsSync(item.path)) continue
    // `git worktree add <path> <branch>`: tidy never deletes branches.
    const res = await addWorktreeExistingLocalBranchResult(project.repoPath, item.path, item.branch)
    if (res.ok) {
      restored++
      log.info('tidy: restored worktree', { branch: item.branch, path: item.path })
    } else {
      failed++
      stillGone.push(item)
      log.warn('tidy: could not restore worktree', { path: item.path, error: res.error })
    }
  }
  mutate((draft) => {
    const target = draft.projects.find((p) => p.id === projectId)
    if (!target) return
    // The sessions tidy shelved have a folder again.
    const paths = new Set(undo.items.map((i) => normalize(i.path)))
    for (const s of draft.sessions) {
      if (s.projectId === projectId && paths.has(normalize(s.worktreePath))) {
        if (!stillGone.some((i) => normalize(i.path) === normalize(s.worktreePath)))
          s.worktreeRemovedAt = null
      }
    }
    target.tidyUndo = stillGone.length > 0 ? { at: undo.at, items: stillGone } : undefined
  })
  return { restored, failed }
}

export function registerTidyIpc(): void {
  ipcMain.handle('worktrees:undoTidy', (_evt, projectId: string) => undoTidy(projectId))
}
