import { useCallback, useEffect, useState } from 'react'
import {
  cleanupSessionBranch,
  getSessionBranches,
  listWorktreePullRequests,
  previewCleanup,
  type SessionBranch,
  type WorktreePullRequest
} from '../api'
import { useConfirm } from '../components/primitives'
import { cleanUpWithChoice, useCleanupChoice } from './useCleanupChoice'
import type { PushToast } from './useToasts'

// The last branch list per project, so coming back to the page shows it at
// once while the fresh one loads.
const branchCache = new Map<string, SessionBranch[]>()

/**
 * A project's session branches and their pull requests, plus "clean up": the
 * confirm-then-delete that the sidebar's row and the branch header share.
 * Render `confirmNode` once, anywhere under the page.
 */
export function useProjectBranches(
  projectId: string,
  opts: {
    pushToast?: PushToast
    onSessionsChanged?: () => void
    /** Called after a branch is cleaned up, with its session id. */
    onCleaned?: (sessionId: string) => void
    /** "See changes" in the clean-up dialog: show that branch. */
    onSeeChanges?: (sessionId: string) => void
  }
): {
  branches: SessionBranch[] | null
  prs: Record<string, WorktreePullRequest>
  cleaning: boolean
  cleanUp: (sessionId: string) => Promise<void>
  /** Reads the branches' pull requests again, after one changed. */
  refreshPrs: () => void
  confirmNode: React.ReactNode
} {
  const { pushToast, onSessionsChanged, onCleaned, onSeeChanges } = opts
  const [branches, setBranches] = useState<SessionBranch[] | null>(
    () => branchCache.get(projectId) ?? null
  )
  const [prs, setPrs] = useState<Record<string, WorktreePullRequest>>({})
  const [confirmNode, confirm] = useConfirm()
  const [choiceNode, askChoice] = useCleanupChoice()
  const [cleaning, setCleaning] = useState(false)
  const [prTick, setPrTick] = useState(0)

  // The branches load after the rest of the page; PR states fill in after
  // that, because gh can take seconds.
  useEffect(() => {
    let cancelled = false
    getSessionBranches(projectId)
      .then((r) => {
        if (cancelled) return
        branchCache.set(projectId, r)
        setBranches(r)
      })
      .catch(() => {
        if (!cancelled) setBranches([])
      })
    listWorktreePullRequests(projectId)
      .then((r) => {
        if (!cancelled) setPrs(r)
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [projectId, prTick])

  // Closes out a session's worktree and branch, after saying exactly what goes.
  const cleanUp = useCallback(
    async (id: string): Promise<void> => {
      if (cleaning) return
      const target = branches?.find((b) => b.sessionId === id)
      const preview = await previewCleanup(id)
      if (!preview.ok) {
        pushToast?.(preview.error ?? 'Could not check what clean-up would remove.', {
          tone: 'error'
        })
        return
      }
      const detached = preview.detached === true
      const changed = preview.changed ?? 0
      const unpushed = preview.unpushed ?? 0
      const openPr =
        target && !detached && prs[target.branch]?.state === 'OPEN' ? prs[target.branch] : undefined
      // Commits not on GitHub are never lost: they are kept as a backup tag.
      const lost = [changed ? `${changed} unsaved change${changed === 1 ? '' : 's'}` : ''].filter(
        Boolean
      )
      // Unsaved changes: name the files and offer see / put aside / discard.
      let choice: 'aside' | 'discard' | 'force' | null = null
      if (changed > 0 && preview.folder) {
        const picked = await askChoice(id, preview)
        if (picked === 'see') onSeeChanges?.(id)
        if (picked === 'see' || picked === 'cancel') return
        choice = picked
      }
      const verb = detached
        ? 'Delete worktree'
        : preview.folder
          ? 'Delete worktree and branch'
          : 'Delete branch'
      const label = lost.length ? `Delete with ${lost.join(' and ')}` : verb
      const ok = choice
        ? true
        : await confirm({
            title: preview.folder ? 'Clean up this session?' : 'Delete this branch?',
            danger: true,
            confirmLabel: preview.inUse ? `Close session and ${label.toLowerCase()}` : label,
            body: (
              <div className="git-cleanup" data-git-cleanup>
                {detached ? (
                  <p>
                    This removes the worktree folder. The folder is not on a branch, so no branch is
                    deleted.
                  </p>
                ) : (
                  <p>
                    {preview.folder
                      ? 'This removes the worktree folder and deletes the local branch '
                      : 'This deletes the local branch '}
                    <span className="git-tab-branch">{preview.branch}</span>.
                  </p>
                )}
                <ul className="git-cleanup-list">
                  {preview.folder && (
                    <li>
                      {changed
                        ? `${changed} file${changed === 1 ? '' : 's'} with uncommitted changes`
                        : 'No uncommitted changes'}
                    </li>
                  )}
                  {!detached && (
                    <li>
                      {unpushed
                        ? `${unpushed} commit${unpushed === 1 ? '' : 's'} not pushed`
                        : 'Every commit is pushed'}
                    </li>
                  )}
                  <li>
                    {openPr ? `Pull request #${openPr.number} is open` : 'No open pull request'}
                  </li>
                </ul>
                {lost.length > 0 && (
                  <p className="git-cleanup-warn">The {lost.join(' and ')} will be lost.</p>
                )}
                {unpushed > 0 && !detached && (
                  <p data-git-cleanup-backup>
                    The {unpushed === 1 ? 'commit is' : 'commits are'} kept as the tag
                    cleanup-backup/{preview.branch}.
                  </p>
                )}
                {preview.inUse && (
                  <p className="git-cleanup-warn">
                    A session is still open in this folder. Cleaning up closes it first.
                  </p>
                )}
              </div>
            )
          })
      if (!ok) return
      setCleaning(true)
      try {
        const r = choice
          ? await cleanUpWithChoice(id, projectId, choice, Boolean(preview.inUse), changed)
          : await cleanupSessionBranch(id, {
              discardChanges: changed > 0,
              closeSession: Boolean(preview.inUse),
              keepCommits: unpushed > 0
            })
        if (!r.ok) {
          pushToast?.(r.error ?? 'Could not clean up.', { tone: 'error' })
          return
        }
        const left = (branches ?? []).filter((b) => b.sessionId !== id)
        branchCache.set(projectId, left)
        setBranches(left)
        onCleaned?.(id)
        onSessionsChanged?.()
        getSessionBranches(projectId)
          .then((fresh) => {
            branchCache.set(projectId, fresh)
            setBranches(fresh)
          })
          .catch(() => undefined)
      } finally {
        setCleaning(false)
      }
    },
    [
      askChoice,
      branches,
      cleaning,
      confirm,
      onCleaned,
      onSeeChanges,
      onSessionsChanged,
      projectId,
      prs,
      pushToast
    ]
  )

  const refreshPrs = useCallback(() => setPrTick((n) => n + 1), [])
  return {
    branches,
    prs,
    cleaning,
    cleanUp,
    refreshPrs,
    confirmNode: (
      <>
        {confirmNode}
        {choiceNode}
      </>
    )
  }
}
