// What the app does to a session, as plain functions. The IPC handlers call
// them for the renderer, and the card runner (actionRunner.ts) calls them with
// no window involved.

import { existsSync } from 'node:fs'
import { getState, mutate } from '../store/store'
import type { Project } from '../store/types'
import { appendEvent, type EventActor } from './eventLog'
import { currentBranch } from './sessionBranch'
import { removeWorktreeFully, retireSessionsInWorktree } from './sessions'
import { cleanupBranchFor } from '../exec/gitActions'
import { cleanupLosses } from '../exec/sessionGit'
import {
  branchTip,
  tagBranchBackup,
  forceDeleteBranch,
  gitStatus,
  localBranchExists,
  pullRequestsByBranch,
  removeWorktreeClean
} from '../exec/git'
import { isSecretPath } from '../exec/reviewFilter'
import { resolveProjectPath } from '../exec/files'
import { noteEffect } from './effectLog'
import { commitPathsAndPush, pushAndCreatePr, type ShipResult } from '../exec/ship'

/** Archive: the session leaves its project's Active board; nothing is stopped or deleted. */
export function archiveSessionRecord(
  id: string,
  actor: EventActor = 'you'
): { ok: boolean; error?: string } {
  const record = getState().sessions.find((s) => s.id === id)
  if (!record) return { ok: false, error: 'session not found' }
  if (record.archivedAt) return { ok: false, error: 'this session is already archived' }
  mutate((draft) => {
    const target = draft.sessions.find((s) => s.id === id)
    if (target) target.archivedAt = Date.now()
  })
  appendEvent({
    type: 'session.closed',
    actor,
    sessionId: id,
    title: record.title,
    data: { how: 'archived' }
  })
  return { ok: true }
}

/** A small fix made in the diff view, or the chief's Ship: commit these files, push. */
export async function commitPushFiles(
  id: string,
  paths: string[],
  message: string
): Promise<ShipResult> {
  const record = getState().sessions.find((s) => s.id === id)
  if (!record) return { ok: false, error: 'Session not found.' }
  if (!Array.isArray(paths) || paths.length === 0) return { ok: false, error: 'Nothing to commit.' }
  if (paths.some((p) => typeof p !== 'string' || !resolveProjectPath([record.worktreePath], p)))
    return { ok: false, error: "A file is outside this session's worktree." }
  const key = paths.find(isSecretPath)
  if (key) return { ok: false, error: `${key} looks like a key file. Not committed.` }
  const text = typeof message === 'string' ? message.trim() : ''
  if (!text) return { ok: false, error: 'Write a commit message first.' }
  const branch = await currentBranch(record)
  if (!branch) return { ok: false, error: "This session isn't on a branch of its own yet." }
  return commitPathsAndPush(record.worktreePath, branch, paths, text)
}

/** Push the session's branch and open its pull request. */
export async function shipBranch(
  id: string,
  title: string,
  body: string,
  draft: boolean
): Promise<ShipResult> {
  const record = getState().sessions.find((s) => s.id === id)
  if (!record) return { ok: false, error: 'Session not found.' }
  const branch = await currentBranch(record)
  if (!branch) {
    return {
      ok: false,
      error: `This session isn't on a branch of its own yet. Ask the agent to make one (git switch -c <name>), then ship.`
    }
  }
  return pushAndCreatePr(record.worktreePath, branch, title, body, draft)
}

/**
 * Ships a session's changed files: commit them, push the branch, open a pull
 * request. The chief's Ship card and the review sheet's Ship button both come
 * through here, so the two do the same thing and fail with the same words.
 */
export async function shipFiles(
  sessionId: string,
  files: string[],
  subject: string
): Promise<{ ok: true; pr?: ShipResult['pr'] } | { ok: false; error: string }> {
  if (!Array.isArray(files) || files.length === 0) return { ok: false, error: 'Failed: no files' }
  await noteEffect('sessions:commitPush', sessionId, files, subject)
  const committed = await commitPushFiles(sessionId, files, subject)
  if (!committed.ok) return { ok: false, error: committed.error ?? 'Failed: commit' }
  const body = `Changed files:\n${files.map((f) => `- ${f}`).join('\n')}`
  await noteEffect('sessions:ship', sessionId, subject, body, false)
  const opened = await shipBranch(sessionId, subject, body, false)
  if (!opened.ok) return { ok: false, error: opened.error ?? 'Failed: no PR opened' }
  return { ok: true, pr: opened.pr }
}

// ---- clean up ---------------------------------------------------------------

/**
 * What a clean-up would remove and whether a session still has the folder open.
 * Ids in, numbers out.
 */
export async function cleanupTarget(sessionId: string): Promise<
  | { error: string }
  | {
      project: Project
      /** The branch to delete: the one the folder is on now, not the one it started on. Null when detached. */
      branch: string | null
      dir: string | null
      title: string
      inUse: boolean
    }
> {
  const record = getState().sessions.find((s) => s.id === sessionId)
  const project = record && getState().projects.find((p) => p.id === record.projectId)
  if (!record || !project) return { error: 'session not found' }
  if (record.investigation || !record.branch || record.worktreePath === project.repoPath)
    return { error: 'this checkout is not a session branch' }
  const dir =
    !record.worktreeRemovedAt && existsSync(record.worktreePath) ? record.worktreePath : null
  const picked = await cleanupBranchFor(dir, record.branch, project.baseRef)
  if (picked.error) return { error: picked.error }
  const target = record.worktreePath.replace(/\/+$/, '')
  const sharing = getState().sessions.filter(
    (s) => s.worktreePath.replace(/\/+$/, '') === target && !s.deletedAt
  )
  return {
    project,
    branch: picked.branch,
    dir,
    title: record.title,
    inUse: sharing.some((s) => !s.archivedAt && Boolean(s.tmuxWindowId))
  }
}

export async function cleanupPreview(sessionId: string): Promise<Record<string, unknown>> {
  const t = await cleanupTarget(sessionId)
  if ('error' in t) return { ok: false, error: t.error }
  const losses = await cleanupLosses(t.dir, t.project.repoPath, t.branch ?? '', t.project.baseRef)
  // A squash merge leaves the branch's own commits off the default branch, so
  // they count as unpushed. When the branch still points at the exact commit its
  // merged pull request ended on, GitHub has every one of them: nothing to lose.
  let inMergedPr = false
  if (losses.unpushed > 0 && t.branch) {
    const pr = (await pullRequestsByBranch(t.project.repoPath)).get(t.branch)
    if (pr?.state === 'MERGED' && pr.headRefOid) {
      const tip = await branchTip(t.project.repoPath, t.branch)
      if (tip === pr.headRefOid) {
        inMergedPr = true
        losses.unpushed = 0
      }
    }
  }
  // Which files hold the changes, so the dialog can name them.
  const paths = t.dir && losses.changed > 0 ? (await gitStatus(t.dir)).files.map((f) => f.path) : []
  return {
    ok: true,
    branch: t.branch,
    detached: t.branch === null,
    folder: t.dir !== null,
    inUse: t.inUse,
    files: paths.slice(0, 20),
    keyFiles: paths.filter(isSecretPath),
    inMergedPr,
    ...losses
  }
}

export async function cleanupRun(
  sessionId: string,
  opts: { discardChanges?: boolean; closeSession?: boolean; keepCommits?: boolean }
): Promise<{ ok: boolean; error?: string; inUse?: boolean; backupTag?: string }> {
  const t = await cleanupTarget(sessionId)
  if ('error' in t) return { ok: false, error: t.error }
  if (t.inUse && !opts?.closeSession)
    return { ok: false, inUse: true, error: 'A session is still open in this folder.' }
  if (t.dir) {
    const losses = await cleanupLosses(t.dir, t.project.repoPath, t.branch ?? '', t.project.baseRef)
    if (losses.changed > 0 && !opts?.discardChanges)
      return { ok: false, error: 'The folder has changes that were not confirmed as lost.' }
    // Close the open session first: it holds the folder.
    await retireSessionsInWorktree(t.dir)
    const removal = opts?.discardChanges
      ? await removeWorktreeFully(t.project, t.dir)
      : await removeWorktreeClean(t.project.repoPath, t.dir)
    if (!removal.ok) return { ok: false, error: removal.error }
  }
  // A detached folder has no branch: only the folder goes.
  let backupTag: string | undefined
  if (t.branch && (await localBranchExists(t.project.repoPath, t.branch))) {
    // Remove anyway: the branch's commits are kept under a tag before it goes.
    if (opts?.keepCommits) {
      const kept = await tagBranchBackup(t.project.repoPath, t.branch)
      if (!kept.ok) return { ok: false, error: kept.error }
      backupTag = kept.tag
    }
    const del = await forceDeleteBranch(t.project.repoPath, t.branch)
    if (!del.ok) return { ok: false, error: del.error }
  }
  return { ok: true, ...(backupTag ? { backupTag } : {}) }
}
