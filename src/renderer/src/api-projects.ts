import type { SessionActionResult } from './api'

// The projects team's own IPC wrappers — new handlers live in
// src/main/ipc-projects.ts, called through window.api.invoke like every
// other renderer call. See api.ts for the pattern this follows.

export function getAppInfo(): Promise<{ homeDir: string }> {
  return window.api.invoke<{ homeDir: string }>('projects:appInfo')
}

/** '' on success, an error message on failure (mirrors shell.openPath). */
export function revealProjectInFinder(projectId: string): Promise<string> {
  return window.api.invoke<string>('projects:revealInFinder', projectId)
}

export interface WorktreeCleanupCandidate {
  path: string
  branch: string | null
  merged: boolean
  prState: string | null
  /** Its current commit is already on the base branch: no commits of its own. */
  contained: boolean
  dirty: boolean
  /** The first 20 uncommitted files, and how many there are in all. */
  changes: { path: string; code: string }[]
  changeCount: number
  /** Claude is working or waiting on you in it: the one thing that blocks removal. */
  busy: { key: string; title: string | null; waiting: boolean } | null
  /** Claude processes still running in it that removing it will stop. */
  running: number
  /** A session in it you haven't marked done. */
  openSessionTitle: string | null
  doneSessionTitle: string | null
  /** The worktree's folder is already gone on disk (git reports it prunable). */
  missing: boolean
  /** When its latest commit was made (epoch ms), or null when git can't say. */
  lastCommitAt: number | null
  preselect: boolean
}

export function listWorktreesForCleanup(projectId: string): Promise<WorktreeCleanupCandidate[]> {
  return window.api.invoke<WorktreeCleanupCandidate[]>('projects:worktreesForCleanup', projectId)
}

export interface RemoveWorktreesResult {
  removed: string[]
  branchesDeleted: string[]
  failed: { path: string; reason: string }[]
}

export function removeWorktrees(
  projectId: string,
  worktreePaths: string[],
  deleteBranches: boolean,
  /** Of those, the ones whose uncommitted changes the person agreed to throw away. */
  discardPaths: string[] = []
): Promise<RemoveWorktreesResult> {
  return window.api.invoke<RemoveWorktreesResult>(
    'projects:removeWorktrees',
    projectId,
    worktreePaths,
    deleteBranches,
    discardPaths
  )
}

export interface WrapUpResult {
  ok: boolean
  error?: string
  branchDeleted: boolean
  note?: string
}

/** Ends a merged worktree's sessions, removes it and deletes its local branch. */
export function wrapUpWorktree(
  projectId: string,
  worktreePath: string,
  /** The confirm dialog said its uncommitted changes would be lost. */
  discardChanges = false
): Promise<WrapUpResult> {
  return window.api.invoke<WrapUpResult>(
    'worktrees:wrapUp',
    projectId,
    worktreePath,
    discardChanges
  )
}

/** Pin a session so it sorts first on Home and the Sessions page. */
export function setSessionPinned(id: string, pinned: boolean): Promise<SessionActionResult> {
  return window.api.invoke<SessionActionResult>('sessions:setPinned', id, pinned)
}

export interface WorktreeDetail {
  baseRef: string
  /** Commits and diffstat since the base; null when it shares no history with it. */
  git: {
    commits: { sha: string; subject: string }[]
    commitsCapped: boolean
    filesChanged: number
    added: number
    removed: number
  } | null
  upstream: string | null
  ahead: number
  behind: number
  changes: { path: string; code: string }[]
  changeCount: number
  lastCommitAt: number | null
}

/** What's in a worktree: commits since the base, uncommitted files, push state. */
export function getWorktreeDetail(projectId: string, path: string): Promise<WorktreeDetail | null> {
  return window.api.invoke<WorktreeDetail | null>('worktrees:detail', projectId, path)
}

export function openWorktreeInIde(
  projectId: string,
  path: string
): Promise<{ ok: boolean; error?: string }> {
  return window.api.invoke<{ ok: boolean; error?: string }>('worktrees:openIde', projectId, path)
}

/** '' on success, an error message on failure. */
export function revealWorktree(projectId: string, path: string): Promise<string> {
  return window.api.invoke<string>('worktrees:reveal', projectId, path)
}

/** The branch new work starts from, or null when the project is gone. */
export function getProjectDefaultBranch(projectId: string): Promise<string | null> {
  return window.api.invoke<string | null>('projects:defaultBranch', projectId)
}

export function setProjectNotes(
  projectId: string,
  notes: string
): Promise<{ ok: boolean; error?: string }> {
  return window.api.invoke<{ ok: boolean; error?: string }>('projects:setNotes', projectId, notes)
}

export interface PinnedLinkItem {
  id: string
  title: string
  url: string
}

/** Saves the whole list in order. `links` comes back cleaned (ids, titles, normalised URLs). */
export function setProjectPinnedLinks(
  projectId: string,
  links: PinnedLinkItem[]
): Promise<{ ok: boolean; error?: string; links?: PinnedLinkItem[] }> {
  return window.api.invoke<{ ok: boolean; error?: string; links?: PinnedLinkItem[] }>(
    'projects:setPinnedLinks',
    projectId,
    links
  )
}

/** Disk size of one worktree in kilobytes (`du -sk`, cached 10 minutes in main). null when unknown. */
export function getWorktreeSizeKb(projectId: string, path: string): Promise<number | null> {
  return window.api.invoke<number | null>('worktrees:size', projectId, path)
}

/** Puts back what the last auto-tidy removed, each worktree on its branch. */
export function undoWorktreeTidy(projectId: string): Promise<{ restored: number; failed: number }> {
  return window.api.invoke<{ restored: number; failed: number }>('worktrees:undoTidy', projectId)
}

export function onWorktreesTidied(
  fn: (e: { projectId: string; projectName: string; count: number }) => void
): () => void {
  return window.api.on('worktrees:tidied', (payload) =>
    fn(payload as { projectId: string; projectName: string; count: number })
  )
}

/** The default branch against origin, where it is checked out, and the clean copy's state. */
export interface MainStatus {
  branch: string
  words: string
  state: 'ok' | 'behind' | 'changed'
  checkedOut: { path: string; isProject: boolean; sessionId: string | null } | null
  clean: { exists: boolean; changes: number; behind: number }
  recent: { sha: string; subject: string; authorName: string; authoredAt: number }[]
}
export type CleanMainMode = 'normal' | 'anyway' | 'discard'
export interface CleanMainResult {
  ok: boolean
  error?: string
  changes?: number
}

export function getMainStatus(projectId: string): Promise<MainStatus | null> {
  return window.api.invoke<MainStatus | null>('main:status', projectId)
}
export function openCleanMain(projectId: string, mode?: CleanMainMode): Promise<CleanMainResult> {
  return window.api.invoke<CleanMainResult>('main:open', projectId, mode)
}
export function updateCleanMain(projectId: string, mode?: CleanMainMode): Promise<CleanMainResult> {
  return window.api.invoke<CleanMainResult>('main:update', projectId, mode)
}

/** Opens the project's own folder in the editor chosen in Settings. */
export function openProjectInIde(projectId: string): Promise<{ ok: boolean; error?: string }> {
  return window.api.invoke<{ ok: boolean; error?: string }>('projects:openIde', projectId)
}
