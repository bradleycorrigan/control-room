import { ipcMain } from 'electron'
import { getState } from './store/store'
import type { Project } from './store/types'
import { gitLog, githubRepoUrl, type GitLogResult } from './exec/git'
import {
  commitDetail,
  commitFileDiff,
  countCommits,
  discardPaths,
  ownCommitsBase,
  stashDrop,
  stashList,
  stashPop,
  stashPut,
  heldPath,
  planSwitch,
  switchableBranches,
  switchBranch,
  type SessionFolder
} from './exec/gitActions'

// The branch view's actions: discard, put aside, a branch's own commits, one
// commit. The renderer sends a project id, an optional session id and relative
// paths; the checkout folder is resolved here (and refused when it is outside
// the project), as with every other git handler.

type Resolve = (project: Project, sessionId?: string) => string | null

export interface BranchLogResult extends GitLogResult {
  /** Commits on this branch beyond the default branch. */
  ownCount: number
  /** The checkout is the default branch itself: the log is its whole history. */
  onDefault: boolean
}

export function registerGitIpc(resolveFilesRoot: Resolve): void {
  const rootOf = (projectId: string, sessionId?: string): string | null => {
    const project = getState().projects.find((p) => p.id === projectId)
    return (project && resolveFilesRoot(project, sessionId)) || null
  }
  const defaultOf = (projectId: string): string =>
    (getState().projects.find((p) => p.id === projectId)?.baseRef ?? 'main').replace(
      /^origin\//,
      ''
    )

  ipcMain.handle(
    'git:discard',
    async (_evt, projectId: string, sessionId: string | undefined, paths: string[]) => {
      const root = rootOf(projectId, sessionId)
      if (!root || !Array.isArray(paths))
        return { ok: false, error: 'unknown checkout', skipped: [] }
      return discardPaths(
        root,
        paths.filter((p) => typeof p === 'string')
      )
    }
  )

  // The project's own folder only: a session folder is its branch.
  const sessionFolders = (projectId: string): SessionFolder[] =>
    getState()
      .sessions.filter((s) => s.projectId === projectId && !s.deletedAt && !s.investigation)
      .map((s) => ({ id: s.id, title: s.title, path: s.worktreePath }))
  ipcMain.handle('git:switchableBranches', async (_evt, projectId: string) => {
    const root = rootOf(projectId)
    return root ? switchableBranches(root, sessionFolders(projectId)) : []
  })
  ipcMain.handle('git:switchPlan', async (_evt, projectId: string, branch: string) => {
    const root = rootOf(projectId)
    return root ? planSwitch(root, String(branch), sessionFolders(projectId)) : { kind: 'unknown' }
  })
  ipcMain.handle(
    'git:switchBranch',
    async (_evt, projectId: string, branch: string, free?: boolean) => {
      const root = rootOf(projectId)
      if (!root) return { ok: false, error: 'Failed: unknown checkout' }
      return switchBranch(root, String(branch), sessionFolders(projectId), free === true)
    }
  )
  // "Open in editor" on the folder that holds a branch.
  ipcMain.handle('git:openHolder', async (_evt, projectId: string, branch: string) => {
    const root = rootOf(projectId)
    const path = root ? await heldPath(root, String(branch)) : null
    if (!path) return { ok: false, error: 'Failed: no folder' }
    const { openInEditor } = await import('./exec/editor')
    return openInEditor({ folder: path })
  })

  ipcMain.handle('git:stashList', async (_evt, projectId: string, sessionId?: string) => {
    const root = rootOf(projectId, sessionId)
    return root ? stashList(root) : []
  })
  ipcMain.handle(
    'git:stashPut',
    async (_evt, projectId: string, sessionId: string | undefined, label: string) => {
      const root = rootOf(projectId, sessionId)
      if (!root) return { ok: false, error: 'unknown checkout' }
      return stashPut(root, String(label).slice(0, 200))
    }
  )
  ipcMain.handle(
    'git:stashPop',
    async (_evt, projectId: string, sessionId: string | undefined, ref: string) => {
      const root = rootOf(projectId, sessionId)
      return root ? stashPop(root, ref) : { ok: false, error: 'unknown checkout' }
    }
  )
  ipcMain.handle(
    'git:stashDrop',
    async (_evt, projectId: string, sessionId: string | undefined, ref: string) => {
      const root = rootOf(projectId, sessionId)
      return root ? stashDrop(root, ref) : { ok: false, error: 'unknown checkout' }
    }
  )

  // The branch's own commits (default branch's merge-base..HEAD), or with
  // `earlier` the history already on the default branch.
  ipcMain.handle(
    'git:branchLog',
    async (
      _evt,
      projectId: string,
      sessionId: string | undefined,
      opts?: { skip?: number; limit?: number; earlier?: boolean }
    ): Promise<BranchLogResult> => {
      const empty: BranchLogResult = {
        commits: [],
        hasMore: false,
        repoUrl: null,
        ownCount: 0,
        onDefault: false
      }
      const root = rootOf(projectId, sessionId)
      if (!root) return empty
      const { base, onDefault } = await ownCommitsBase(root, defaultOf(projectId))
      if (onDefault || !base) {
        // The default branch itself (or no shared history): the whole log.
        const all = await gitLog(root, { skip: opts?.skip, limit: opts?.limit })
        return { ...all, ownCount: 0, onDefault }
      }
      const range = opts?.earlier ? base : `${base}..HEAD`
      const log = await gitLog(root, { skip: opts?.skip, limit: opts?.limit, rev: range })
      const ownCount = opts?.earlier ? 0 : await countCommits(root, range)
      return { ...log, repoUrl: log.repoUrl ?? (await githubRepoUrl(root)), ownCount, onDefault }
    }
  )
  ipcMain.handle(
    'git:commitDetail',
    async (_evt, projectId: string, sessionId: string | undefined, sha: string) => {
      const root = rootOf(projectId, sessionId)
      return root ? commitDetail(root, sha) : null
    }
  )
  ipcMain.handle(
    'git:commitFileDiff',
    async (_evt, projectId: string, sessionId: string | undefined, sha: string, path: string) => {
      const root = rootOf(projectId, sessionId)
      return root ? commitFileDiff(root, sha, path) : { patch: '', truncated: false }
    }
  )
}
