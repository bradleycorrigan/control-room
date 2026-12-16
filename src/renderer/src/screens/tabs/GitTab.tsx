import { useCallback, useEffect, useState } from 'react'
import {
  commitFiles,
  getGitFileDiff,
  getGitLog,
  openExternal,
  openSessionInIde,
  getGitStatus,
  pullGit,
  stageFiles,
  type GitLogCommit,
  type GitStatusFile,
  type GitStatusResult,
  type SessionBranch,
  type WorktreePullRequest
} from '../../api'
import { pushSessionBranch } from '../../api-sessions'
import { openProjectInIde } from '../../api-projects'
import { lineClass, splitPatchByFile } from '../../lib/patch'
import { Button, Icon } from '../../components/primitives'
import { isMerged, mergedWords, toPush } from '../../lib/gitBranches'
import CopyButton from '../../components/CopyButton'
import PrChip from '../../components/PrChip'
import type { PushToast } from '../../state/useToasts'
import './GitTab.css'
import { relativeTime } from '../../lib/format-time'
import { avatarColour, groupByDay, initials, parseCommitSubject } from '../../lib/commit-log'

interface Props {
  projectId: string
  /** The session whose checkout to show; none means the project's own. */
  sessionId?: string
  /** Every session branch of the project, as the sidebar lists them. */
  branches: SessionBranch[] | null
  prs: Record<string, WorktreePullRequest>
  cleaning: boolean
  /** Closes out the session's worktree and branch (asks first). */
  onCleanUp: (sessionId: string) => void
  /** Reports a failed pull or push. */
  pushToast?: PushToast
  /** Opens a session by its record id. */
  onOpenSession?: (sessionId: string) => void
}

const LOG_PAGE_SIZE = 30

// Single-letter git status codes -> a short human word. Status is always a
// word, never colour alone (CLAUDE.md non-negotiable).
function describeStatus(file: GitStatusFile): string {
  const code = file.staged ? file.index : file.worktree
  switch (code) {
    case 'A':
      return 'added'
    case 'M':
      return 'modified'
    case 'D':
      return 'deleted'
    case 'R':
      return 'renamed'
    case 'C':
      return 'copied'
    case 'U':
      return 'conflict'
    case '?':
      return 'untracked'
    default:
      return code ? code.toLowerCase() : 'changed'
  }
}

export default function GitTab({
  projectId,
  sessionId,
  branches,
  prs,
  cleaning,
  onCleanUp,
  pushToast,
  onOpenSession
}: Props): React.JSX.Element {
  // Changes or Commits, and which changed file's diff shows, per checkout:
  // picking another branch starts it on its own defaults.
  const checkoutKey = sessionId ?? 'project'
  const [tabChoice, setTabChoice] = useState<{ key: string; tab: 'changes' | 'commits' } | null>(
    null
  )
  const [pickedPath, setPickedPath] = useState<{ key: string; path: string } | null>(null)
  const [diff, setDiff] = useState<{ key: string; patch: string; truncated: boolean } | null>(null)

  const [status, setStatus] = useState<GitStatusResult | null>(null)
  const [statusError, setStatusError] = useState<string | null>(null)
  const [statusLoading, setStatusLoading] = useState(true)
  const [busyPaths, setBusyPaths] = useState<Set<string>>(new Set())
  const [bulkBusy, setBulkBusy] = useState(false)

  const [message, setMessage] = useState('')
  const [committing, setCommitting] = useState(false)
  const [commitError, setCommitError] = useState<string | null>(null)

  const [commits, setCommits] = useState<GitLogCommit[]>([])
  const [logHasMore, setLogHasMore] = useState(false)
  const [logLoading, setLogLoading] = useState(true)
  const [logError, setLogError] = useState<string | null>(null)

  const [stageError, setStageError] = useState<string | null>(null)
  const [repoUrl, setRepoUrl] = useState<string | null>(null)
  const [syncing, setSyncing] = useState<'pull' | 'push' | null>(null)

  // Note: these don't flip the loading/error flags to true/null before the
  // first await — doing that synchronously from the mount effect below trips
  // react-hooks/set-state-in-effect. Initial state already covers "loading".
  const loadStatus = useCallback(async (): Promise<void> => {
    try {
      const result = await getGitStatus(projectId, sessionId)
      if (result === null) {
        setStatusError('Could not read git status for this project.')
        setStatus(null)
      } else {
        setStatus(result)
        setStatusError(null)
      }
    } catch {
      setStatusError('Could not read git status for this project.')
      setStatus(null)
    } finally {
      setStatusLoading(false)
    }
  }, [projectId, sessionId])

  const loadLog = useCallback(
    async (skip: number, append: boolean): Promise<void> => {
      try {
        const result = await getGitLog(projectId, { skip, limit: LOG_PAGE_SIZE }, sessionId)
        setCommits((prev) => (append ? [...prev, ...result.commits] : result.commits))
        setRepoUrl(result.repoUrl ?? null)
        setLogHasMore(result.hasMore)
        setLogError(null)
      } catch {
        setLogError('Could not load the commit log.')
      } finally {
        setLogLoading(false)
      }
    },
    [projectId, sessionId]
  )

  // Mounts the two initial fetches directly (rather than via loadStatus /
  // loadLog above) so setState only ever happens inside a promise callback,
  // never synchronously reachable from the effect body itself
  // (react-hooks/set-state-in-effect). loadStatus/loadLog are still reused
  // by the stage/commit/load-more handlers below, which are event handlers,
  // not effects.
  useEffect(() => {
    let cancelled = false

    getGitStatus(projectId, sessionId)
      .then((result) => {
        if (cancelled) return
        if (result === null) {
          setStatusError('Could not read git status for this project.')
          setStatus(null)
        } else {
          setStatus(result)
          setStatusError(null)
        }
      })
      .catch(() => {
        if (cancelled) return
        setStatusError('Could not read git status for this project.')
        setStatus(null)
      })
      .finally(() => {
        if (!cancelled) setStatusLoading(false)
      })

    getGitLog(projectId, { limit: LOG_PAGE_SIZE }, sessionId)
      .then((result) => {
        if (cancelled) return
        setCommits(result.commits)
        setRepoUrl(result.repoUrl ?? null)
        setLogHasMore(result.hasMore)
        setLogError(null)
      })
      .catch(() => {
        if (cancelled) return
        setLogError('Could not load the commit log.')
      })
      .finally(() => {
        if (!cancelled) setLogLoading(false)
      })

    return () => {
      cancelled = true
    }
  }, [projectId, sessionId])

  const row = branches?.find((b) => b.sessionId === sessionId) ?? null
  const gone = row?.worktreeGone ? row : null
  const rowPr = row ? prs[row.branch] : undefined

  const files = status?.files ?? []
  const stagedFiles = files.filter((f) => f.staged)
  const unstagedFiles = files.filter((f) => !f.staged)

  const setPathBusy = (path: string, busy: boolean): void => {
    setBusyPaths((prev) => {
      const next = new Set(prev)
      if (busy) next.add(path)
      else next.delete(path)
      return next
    })
  }

  const toggleFile = async (path: string, stage: boolean): Promise<void> => {
    setPathBusy(path, true)
    setStageError(null)
    try {
      const ok = await stageFiles(projectId, [path], stage, sessionId)
      if (!ok) {
        setStageError(`Failed to ${stage ? 'stage' : 'unstage'} file.`)
        return
      }
      await loadStatus()
    } finally {
      setPathBusy(path, false)
    }
  }

  const bulkStage = async (stage: boolean): Promise<void> => {
    const targets = (stage ? unstagedFiles : stagedFiles).map((f) => f.path)
    if (targets.length === 0) return
    setBulkBusy(true)
    setStageError(null)
    try {
      const ok = await stageFiles(projectId, targets, stage, sessionId)
      if (!ok) {
        setStageError(`Failed to ${stage ? 'stage' : 'unstage'} files.`)
        return
      }
      await loadStatus()
    } finally {
      setBulkBusy(false)
    }
  }

  const handleCommit = async (): Promise<void> => {
    if (stagedFiles.length === 0 || message.trim().length === 0) return
    setCommitting(true)
    setCommitError(null)
    try {
      const result = await commitFiles(projectId, message.trim(), sessionId)
      if (result.ok) {
        setMessage('')
        await loadStatus()
        setLogLoading(true)
        await loadLog(0, false)
      } else {
        setCommitError(result.error ?? 'Commit failed.')
      }
    } catch {
      setCommitError('Commit failed.')
    } finally {
      setCommitting(false)
    }
  }

  const sync = async (kind: 'pull' | 'push'): Promise<void> => {
    setSyncing(kind)
    try {
      const result =
        kind === 'pull'
          ? await pullGit(projectId, sessionId)
          : sessionId
            ? await pushSessionBranch(sessionId)
            : { ok: false, error: 'Nothing to push.' }
      if (!result.ok) {
        pushToast?.(result.error ?? `Could not ${kind}.`, { tone: 'error' })
        return
      }
      await loadStatus()
      if (kind === 'pull') await loadLog(0, false)
    } finally {
      setSyncing(null)
    }
  }

  const handleLoadMore = (): void => {
    setLogLoading(true)
    loadLog(commits.length, true)
  }

  const clean = status !== null && files.length === 0
  // One row per path: a file can be partly staged, so it shows up in both lists.
  const changed = [...new Map(files.map((f) => [f.path, f])).values()]
  const stagedPaths = new Set(stagedFiles.map((f) => f.path))
  const unstagedPaths = new Set(unstagedFiles.map((f) => f.path))
  const fullyStaged = (path: string): boolean => stagedPaths.has(path) && !unstagedPaths.has(path)
  const commitDisabled = committing || stagedPaths.size === 0 || message.trim().length === 0
  const tab =
    tabChoice?.key === checkoutKey ? tabChoice.tab : changed.length ? 'changes' : 'commits'
  const selectedPath =
    (pickedPath?.key === checkoutKey && changed.some((f) => f.path === pickedPath.path)
      ? pickedPath.path
      : changed[0]?.path) ?? null
  const diffKey = `${checkoutKey}|${selectedPath ?? ''}|${files.length}|${stagedPaths.size}`
  const diffLines =
    diff?.key === diffKey ? ([...splitPatchByFile(diff.patch).values()][0] ?? []) : null
  const pr = status?.branch ? prs[status.branch] : undefined
  const syncWords = !status
    ? ''
    : !status.upstream
      ? 'not on GitHub yet'
      : status.ahead === 0 && status.behind === 0
        ? 'up to date with GitHub'
        : [
            status.ahead ? `${status.ahead} to push` : '',
            status.behind ? `${status.behind} to pull` : ''
          ]
            .filter(Boolean)
            .join(', ')

  const toggleStaged = (path: string): void => {
    void toggleFile(path, !fullyStaged(path))
  }
  const openInEditor = async (): Promise<void> => {
    const r = sessionId ? await openSessionInIde(sessionId) : await openProjectInIde(projectId)
    if (!r.ok) pushToast?.(r.error ?? 'Could not open the editor.', { tone: 'error' })
  }

  // The selected file's diff. Read again when the file list or what's staged
  // changes, since either can change what the diff holds.
  useEffect(() => {
    if (!selectedPath) return
    let cancelled = false
    getGitFileDiff(projectId, selectedPath, sessionId)
      .then((r) => {
        if (!cancelled) setDiff({ key: diffKey, ...r })
      })
      .catch(() => {
        if (!cancelled) setDiff({ key: diffKey, patch: '', truncated: false })
      })
    return () => {
      cancelled = true
    }
  }, [projectId, sessionId, selectedPath, diffKey])

  return (
    <div className="git-tab">
      <div className="git-tab-checkout">
        <header className="git-checkout-head">
          <div className="git-checkout-name">
            <span className="git-tab-checkout-title">{row?.title ?? 'Project checkout'}</span>
            {gone && (
              <span className="git-checkout-sub">
                <span className="git-tab-branch">{gone.branch}</span>
                {' · folder removed'}
              </span>
            )}
            {!gone && statusLoading && <span className="git-tab-muted">Loading status…</span>}
            {!gone && !statusLoading && status && (
              <span className="git-checkout-sub">
                <span className="git-tab-branch">{status.branch ?? 'detached HEAD'}</span>
                {' · '}
                {syncWords}
                {row && isMerged(row, rowPr) && ` · ${mergedWords(rowPr)}`}
              </span>
            )}
            {!gone && !statusLoading && !status && (
              <span className="git-tab-error">{statusError ?? 'Status unavailable.'}</span>
            )}
          </div>
          <div className="git-checkout-actions">
            {!gone && status?.upstream && status.behind > 0 && (
              <Button
                variant="outlined"
                size="compact"
                disabled={syncing !== null}
                onClick={() => void sync('pull')}
              >
                {syncing === 'pull' ? 'Pulling…' : 'Pull'}
              </Button>
            )}
            {!gone && sessionId && status?.upstream && status.ahead > 0 && (
              <Button
                variant="outlined"
                size="compact"
                disabled={syncing !== null}
                onClick={() => void sync('push')}
              >
                {syncing === 'push' ? 'Pushing…' : 'Push'}
              </Button>
            )}
            {!gone && (
              <Button variant="outlined" size="compact" onClick={() => void openInEditor()}>
                Open in editor
              </Button>
            )}
            {pr && (pr.state === 'OPEN' || pr.state === 'MERGED') && (
              <Button variant="outlined" size="compact" onClick={() => void openExternal(pr.url)}>
                Open pull request
              </Button>
            )}
            {sessionId && onOpenSession && (
              <Button
                variant="ghost"
                size="compact"
                className="git-tab-open-session"
                onClick={() => onOpenSession(sessionId)}
              >
                Open session
              </Button>
            )}
            {sessionId && row && (
              <Button
                variant="outlined"
                size="compact"
                className="git-tab-cleanup"
                data-git-cleanup-button
                disabled={cleaning}
                onClick={() => onCleanUp(sessionId)}
              >
                {gone ? 'Delete branch' : 'Clean up'}
              </Button>
            )}
          </div>
        </header>

        {gone && (
          <div className="git-tab-gone git-checkout-pad" data-git-gone>
            <p>
              This session&apos;s folder was removed. The branch{' '}
              <span className="git-tab-branch">{gone.branch}</span> is still here.
            </p>
            {isMerged(gone, rowPr) && <p className="git-tab-muted">{mergedWords(rowPr)}.</p>}
            {toPush(gone) > 0 && !isMerged(gone, rowPr) && (
              <p className="git-tab-muted">
                {toPush(gone)} commit{toPush(gone) === 1 ? '' : 's'} not pushed.
              </p>
            )}
          </div>
        )}

        {!gone && (
          <div className="git-checkout-tabs" role="tablist" aria-label="Changes or commits">
            {(
              [
                ['changes', 'Changes', changed.length],
                ['commits', 'Commits', null]
              ] as const
            ).map(([id, label, count]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={tab === id}
                className="git-checkout-tab"
                data-git-tab={id}
                onClick={() => setTabChoice({ key: checkoutKey, tab: id })}
              >
                {label}
                {count ? <span className="git-checkout-tab-count">{count}</span> : null}
              </button>
            ))}
          </div>
        )}

        {stageError && <div className="git-tab-error git-checkout-pad">{stageError}</div>}

        {!gone && tab === 'changes' && (
          <section className="git-tab-status">
            {clean && status && (
              <div className="git-tab-clean git-checkout-pad">
                <Icon name="Check" size={16} className="git-tab-clean-check" />
                <span className="git-tab-clean-word">Working tree clean</span>
                <span className="git-tab-muted">Nothing to commit on this checkout.</span>
              </div>
            )}
            {status && !clean && row && isMerged(row, rowPr) && (
              <div className="git-tab-merged-note git-checkout-pad" data-git-merged-note>
                {mergedWords(rowPr)}. These changes were made after it merged.
              </div>
            )}
            {status && !clean && (
              <div className="git-changes">
                <div className="git-changes-side">
                  <label className="git-changes-all">
                    <input
                      type="checkbox"
                      checked={changed.every((f) => fullyStaged(f.path))}
                      ref={(el) => {
                        if (el)
                          el.indeterminate =
                            stagedPaths.size > 0 && !changed.every((f) => fullyStaged(f.path))
                      }}
                      disabled={bulkBusy}
                      onChange={() => void bulkStage(!changed.every((f) => fullyStaged(f.path)))}
                    />
                    <span>
                      {stagedPaths.size} of {changed.length} ticked to commit
                    </span>
                  </label>
                  <ul className="git-changes-files">
                    {changed.map((f) => (
                      <li
                        key={f.path}
                        className="git-changes-file"
                        data-selected={f.path === selectedPath || undefined}
                        data-git-file={f.path}
                      >
                        <input
                          type="checkbox"
                          aria-label={`Commit ${f.path}`}
                          checked={fullyStaged(f.path)}
                          ref={(el) => {
                            if (el)
                              el.indeterminate =
                                stagedPaths.has(f.path) && unstagedPaths.has(f.path)
                          }}
                          disabled={busyPaths.has(f.path)}
                          onChange={() => toggleStaged(f.path)}
                        />
                        <button
                          type="button"
                          className="git-changes-file-name"
                          title={f.renamedFrom ? `${f.renamedFrom} → ${f.path}` : f.path}
                          onClick={() => setPickedPath({ key: checkoutKey, path: f.path })}
                        >
                          <span
                            className="git-changes-code"
                            data-status={describeStatus(f)}
                            title={describeStatus(f)}
                          >
                            {statusLetter(f)}
                          </span>
                          <span className="git-changes-path">
                            <span className="git-changes-base">{baseName(f.path)}</span>
                            <span className="git-changes-dir">{dirName(f.path)}</span>
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                  <div className="git-tab-commit">
                    <textarea
                      className="git-tab-commit-message"
                      placeholder="Commit message"
                      aria-label="Commit message"
                      value={message}
                      onChange={(e) => setMessage(e.target.value)}
                      rows={3}
                    />
                    <Button
                      variant="filled"
                      className="git-tab-commit-button"
                      disabled={commitDisabled}
                      onClick={() => void handleCommit()}
                    >
                      {committing
                        ? 'Committing…'
                        : stagedPaths.size === 0
                          ? 'Tick files to commit'
                          : `Commit ${stagedPaths.size} file${stagedPaths.size === 1 ? '' : 's'}`}
                    </Button>
                    {commitError && <span className="git-tab-error">{commitError}</span>}
                  </div>
                </div>
                <div className="git-changes-diff" data-git-diff>
                  {!selectedPath ? null : selectedPath.endsWith('/') ? (
                    <div className="git-tab-muted git-checkout-pad">
                      A folder git does not track yet. Tick it to commit everything inside.
                    </div>
                  ) : diffLines === null ? (
                    <div className="git-tab-muted git-checkout-pad">Loading the diff…</div>
                  ) : diffLines.length === 0 ? (
                    <div className="git-tab-muted git-checkout-pad">
                      No line changes to show (a binary file, or only its mode changed).
                    </div>
                  ) : (
                    <pre className="git-diff">
                      {diffLines.map((line, i) => (
                        <div key={i} className={lineClass(line.text)}>
                          <span className="git-diff-num" aria-hidden="true">
                            {line.after ?? line.before ?? ''}
                          </span>
                          <span className="git-diff-text">{line.text || ' '}</span>
                        </div>
                      ))}
                      {diff?.truncated && (
                        <div className="git-tab-muted">
                          The diff is too long to show in full. Open it in your editor.
                        </div>
                      )}
                    </pre>
                  )}
                </div>
              </div>
            )}
          </section>
        )}

        {!gone && tab === 'commits' && (
          <section className="git-tab-log git-checkout-pad">
            <h3 className="git-tab-log-heading">
              Commits on <span className="git-tab-branch">{status?.branch ?? 'this checkout'}</span>
            </h3>
            {logError && <div className="git-tab-error">{logError}</div>}
            {commits.length === 0 && !logLoading && !logError && (
              <div className="git-tab-empty">No commits yet.</div>
            )}
            {groupByDay(commits).map((group) => (
              <div key={group.heading} className="git-tab-day">
                <h4 className="git-tab-day-heading">{group.heading}</h4>
                <ul className="git-tab-commit-list">
                  {group.items.map((commit) => (
                    <CommitRow key={commit.sha} commit={commit} repoUrl={repoUrl} />
                  ))}
                </ul>
              </div>
            ))}
            {logHasMore && (
              <button
                type="button"
                className="git-tab-load-more"
                disabled={logLoading}
                onClick={handleLoadMore}
              >
                {logLoading ? 'Loading…' : 'Load more'}
              </button>
            )}
          </section>
        )}
      </div>
    </div>
  )
}

function CommitRow({
  commit,
  repoUrl
}: {
  commit: GitLogCommit
  repoUrl: string | null
}): React.JSX.Element {
  const parsed = parseCommitSubject(commit.subject)
  const name = commit.authorName || 'Unknown'
  return (
    <li className="git-tab-commit-row-item" data-commit-prefix={parsed.type ?? undefined}>
      <span
        className="git-tab-avatar"
        style={{ '--avatar-colour': avatarColour(name) } as React.CSSProperties}
        title={name}
        aria-label={name}
      >
        {initials(name)}
      </span>
      {parsed.type && (
        <span className="git-tab-tag">
          {parsed.type}
          {parsed.scope ? `(${parsed.scope})` : ''}
        </span>
      )}
      <span className="git-tab-commit-subject" title={commit.subject}>
        {parsed.message}
      </span>
      {parsed.pr !== null &&
        (repoUrl ? (
          <PrChip
            pr={{ number: parsed.pr, url: `${repoUrl}/pull/${parsed.pr}`, state: null }}
            size={20}
          />
        ) : (
          <span className="git-tab-pill">#{parsed.pr}</span>
        ))}
      <span className="git-tab-commit-hash">
        <span className="git-tab-commit-sha">{commit.sha.slice(0, 7)}</span>
        <CopyButton text={commit.sha} label="Copy commit hash" />
      </span>
      <span className="git-tab-commit-date">{relativeTime(commit.authoredAt)}</span>
    </li>
  )
}

/** git's one-letter code for a changed file: M, A, D, R, U, or ? for untracked. */
function statusLetter(file: GitStatusFile): string {
  const code = (file.staged ? file.index : file.worktree) || 'M'
  return code === '?' ? 'U' : code
}

/** A folder (git lists an untracked one with a trailing slash) keeps its slash. */
function baseName(path: string): string {
  const folder = path.endsWith('/')
  const bare = folder ? path.slice(0, -1) : path
  return bare.slice(bare.lastIndexOf('/') + 1) + (folder ? '/' : '')
}

function dirName(path: string): string {
  const bare = path.endsWith('/') ? path.slice(0, -1) : path
  const i = bare.lastIndexOf('/')
  return i > 0 ? bare.slice(0, i) : ''
}
