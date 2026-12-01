import { useCallback, useEffect, useRef, useState } from 'react'
import {
  commitFiles,
  getGitLog,
  getGitStatus,
  getSessionBranches,
  listWorktreePullRequests,
  pullGit,
  stageFiles,
  type GitLogCommit,
  type GitStatusFile,
  type GitStatusResult,
  type SessionBranch,
  type WorktreePullRequest
} from '../../api'
import { pushSessionBranch } from '../../api-sessions'
import { Button, Icon, Input, Popover, Skeleton } from '../../components/primitives'
import CopyButton from '../../components/CopyButton'
import PrChip from '../../components/PrChip'
import type { PushToast } from '../../state/useToasts'
import './GitTab.css'
import { relativeTime } from '../../lib/format-time'
import { avatarColour, groupByDay, initials, parseCommitSubject } from '../../lib/commit-log'

/** One checkout this tab can be pointed at, beyond the project's own. */
export interface GitWorktreeChoice {
  id: string
  title: string
  branch: string
}

interface Props {
  projectId: string
  /** Fixes the tab to one checkout and hides the picker. */
  sessionId?: string
  /** Offered in the picker alongside the project's main checkout. */
  worktrees?: GitWorktreeChoice[]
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
  sessionId: fixedSessionId,
  worktrees = [],
  pushToast,
  onOpenSession
}: Props): React.JSX.Element {
  // Which checkout this tab is looking at. The IPC layer has taken an optional
  // sessionId since it was written, and ProjectDetail simply never passed one —
  // so the tab always showed the project's main checkout, which is the one
  // place work is least likely to be. A tab called Git that can only ever show
  // you main is not much of a Git tab.
  const [pickedSessionId, setPickedSessionId] = useState<string | null>(null)
  const sessionId = fixedSessionId ?? pickedSessionId ?? undefined
  const [pickerOpen, setPickerOpen] = useState(false)
  const [pickerQuery, setPickerQuery] = useState('')
  const pickerAnchor = useRef<HTMLDivElement>(null)
  const picked = worktrees.find((w) => w.id === sessionId) ?? null
  // Matches on either half, because you might remember the branch or the
  // session's name and there is no reason to make you guess which.
  const query = pickerQuery.trim().toLowerCase()
  const matches = query
    ? worktrees.filter(
        (w) => w.title.toLowerCase().includes(query) || w.branch.toLowerCase().includes(query)
      )
    : worktrees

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

  const [branches, setBranches] = useState<SessionBranch[] | null>(null)
  const [prs, setPrs] = useState<Record<string, WorktreePullRequest>>({})
  const [showAllBranches, setShowAllBranches] = useState(false)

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

  // The session branches load after the rest of the tab; PR states fill in
  // after that, because gh can take seconds.
  useEffect(() => {
    let cancelled = false
    getSessionBranches(projectId)
      .then((r) => {
        if (!cancelled) setBranches(r)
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
  }, [projectId])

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
  const commitDisabled = committing || stagedFiles.length === 0 || message.trim().length === 0

  return (
    <div className="git-tab">
      {!fixedSessionId && (
        <>
          {/* Every session in the project with a branch of its own, whatever is
          picked below. Picking one here switches the checkout below to it, so
          the list and the checkout are one control, not two that look linked. */}
          <section className="git-tab-branches" aria-label="All session branches">
            <div className="git-tab-section-head">
              <h3 className="git-tab-log-heading">All session branches</h3>
              <span className="git-tab-muted">
                Every session in this project with its own branch. Pick one to see its changes and
                commits below.
              </span>
            </div>
            {branches === null && (
              <div className="git-tab-branch-skeleton">
                <Skeleton shape="row" height={36} />
                <Skeleton shape="row" height={36} />
              </div>
            )}
            {branches !== null && branches.length === 0 && (
              <div className="git-tab-empty">No session has its own branch yet.</div>
            )}
            {branches !== null && branches.length > 0 && (
              <ul className="git-tab-branch-list">
                {/* The project's own checkout first, so the list covers every
                checkout the box below can show. */}
                <li
                  className={
                    sessionId === undefined
                      ? 'git-tab-branch-item git-tab-branch-item--current'
                      : 'git-tab-branch-item'
                  }
                  role="button"
                  tabIndex={0}
                  aria-current={sessionId === undefined || undefined}
                  data-project-checkout
                  onClick={() => setPickedSessionId(null)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault()
                      setPickedSessionId(null)
                    }
                  }}
                >
                  <span className="git-tab-branch-name">Project checkout</span>
                  <span className="git-tab-branch-title">the repo itself, not a session</span>
                  <span className="git-tab-branch-state">
                    {sessionId === undefined && (
                      <span className="git-tab-branch-showing">Showing below</span>
                    )}
                  </span>
                </li>
                {(showAllBranches ? branches : branches.slice(0, BRANCH_CAP)).map((b) => (
                  <BranchRow
                    key={b.sessionId}
                    b={b}
                    pr={prs[b.branch]}
                    current={b.sessionId === sessionId}
                    onSelect={
                      worktrees.some((w) => w.id === b.sessionId)
                        ? () => setPickedSessionId(b.sessionId)
                        : undefined
                    }
                    onOpen={onOpenSession}
                  />
                ))}
              </ul>
            )}
            {branches !== null && branches.length > BRANCH_CAP && (
              <button
                type="button"
                className="git-tab-load-more"
                onClick={() => setShowAllBranches((v) => !v)}
              >
                {showAllBranches ? 'Show fewer' : `Show all ${branches.length}`}
              </button>
            )}
          </section>
        </>
      )}
      {/* The checkout picked above or in the menu: its state, changes and
          commits, together in one box so nothing outside it reads as part of it. */}
      <div className="git-tab-checkout">
        <section className="git-tab-status">
          <div className="git-tab-branch-row" ref={pickerAnchor}>
            {worktrees.length > 0 && !fixedSessionId && (
              <>
                <button
                  type="button"
                  className="git-tab-checkout-picker"
                  aria-haspopup="menu"
                  aria-expanded={pickerOpen}
                  onClick={() => {
                    setPickerQuery('')
                    setPickerOpen((v) => !v)
                  }}
                >
                  <Icon name="GitBranch" size={14} />
                  {picked ? picked.title : 'Project checkout'}
                  <Icon name="ChevronDown" size={14} />
                </button>
                <Popover
                  open={pickerOpen}
                  onClose={() => setPickerOpen(false)}
                  anchorRef={pickerAnchor}
                  placement="bottom-start"
                  className="git-tab-checkout-menu"
                  aria-label="Which checkout to show"
                >
                  {/* A project with thirty sessions makes this list unusable
                    without one. Only offered once there is enough here to be
                    worth searching. */}
                  {worktrees.length > 6 && (
                    <Input
                      className="git-tab-checkout-search"
                      placeholder="Search branches and sessions"
                      aria-label="Search checkouts"
                      value={pickerQuery}
                      onChange={(e) => setPickerQuery(e.target.value)}
                      autoFocus
                    />
                  )}
                  {!query && (
                    <button
                      type="button"
                      className="cr-popover-item"
                      onClick={() => {
                        setPickedSessionId(null)
                        setPickerOpen(false)
                      }}
                    >
                      <Icon name="Folder" size={14} />
                      Project checkout
                    </button>
                  )}
                  {matches.length === 0 && (
                    <div className="cr-popover-empty">Nothing matches “{pickerQuery}”.</div>
                  )}
                  {matches.map((w) => (
                    <button
                      key={w.id}
                      type="button"
                      className="cr-popover-item"
                      onClick={() => {
                        setPickedSessionId(w.id)
                        setPickerOpen(false)
                      }}
                    >
                      <Icon name="GitBranch" size={14} />
                      <span className="git-tab-checkout-name">{w.title}</span>
                      <span className="git-tab-checkout-branch">{w.branch}</span>
                    </button>
                  ))}
                </Popover>
              </>
            )}
            {statusLoading && <span className="git-tab-muted">Loading status…</span>}
            {!statusLoading && status && !clean && (
              <>
                <span className="git-tab-branch">{status.branch ?? 'detached HEAD'}</span>
                {status.upstream && <SyncPills ahead={status.ahead} behind={status.behind} />}
              </>
            )}
            {!statusLoading && !status && (
              <span className="git-tab-error">{statusError ?? 'Status unavailable.'}</span>
            )}
          </div>

          {stageError && <div className="git-tab-error">{stageError}</div>}

          {clean && status && (
            <div className="git-tab-clean">
              <Icon name="Check" size={16} className="git-tab-clean-check" />
              <span className="git-tab-clean-word">Working tree clean</span>
              <span className="git-tab-branch">{status.branch ?? 'detached HEAD'}</span>
              {status.upstream && <SyncPills ahead={status.ahead} behind={status.behind} />}
              {status.upstream && status.behind > 0 && (
                <Button
                  variant="outlined"
                  size="compact"
                  disabled={syncing !== null}
                  onClick={() => void sync('pull')}
                >
                  {syncing === 'pull' ? 'Pulling…' : 'Pull'}
                </Button>
              )}
              {sessionId && status.upstream && status.ahead > 0 && (
                <Button
                  variant="outlined"
                  size="compact"
                  disabled={syncing !== null}
                  onClick={() => void sync('push')}
                >
                  {syncing === 'push' ? 'Pushing…' : 'Push'}
                </Button>
              )}
            </div>
          )}

          {status && !clean && (
            <>
              <div className="git-tab-file-list">
                <FileGroup
                  title="Staged"
                  empty="No staged changes."
                  files={stagedFiles}
                  busyPaths={busyPaths}
                  bulkBusy={bulkBusy}
                  bulkLabel="Unstage all"
                  actionLabel="Unstage"
                  onBulk={() => bulkStage(false)}
                  onToggle={(path) => toggleFile(path, false)}
                />
                <FileGroup
                  title="Unstaged"
                  empty="No unstaged changes."
                  files={unstagedFiles}
                  busyPaths={busyPaths}
                  bulkBusy={bulkBusy}
                  bulkLabel="Stage all"
                  actionLabel="Stage"
                  onBulk={() => bulkStage(true)}
                  onToggle={(path) => toggleFile(path, true)}
                />
              </div>

              <div className="git-tab-commit">
                <textarea
                  className="git-tab-commit-message"
                  placeholder="Commit message"
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  rows={3}
                />
                <div className="git-tab-commit-row">
                  <button type="button" disabled={commitDisabled} onClick={handleCommit}>
                    {committing
                      ? 'Committing…'
                      : `Commit${stagedFiles.length > 0 ? ` (${stagedFiles.length})` : ''}`}
                  </button>
                  {commitError && <span className="git-tab-error">{commitError}</span>}
                </div>
              </div>
            </>
          )}
        </section>

        <section className="git-tab-log">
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
      </div>
    </div>
  )
}

const BRANCH_CAP = 5

function SyncPills({ ahead, behind }: { ahead: number; behind: number }): React.JSX.Element {
  if (ahead === 0 && behind === 0) return <span className="git-tab-pill">up to date</span>
  return (
    <>
      {behind > 0 && <span className="git-tab-pill">{behind} behind</span>}
      {ahead > 0 && <span className="git-tab-pill">{ahead} ahead</span>}
    </>
  )
}

function FileGroup({
  title,
  empty,
  files,
  busyPaths,
  bulkBusy,
  bulkLabel,
  actionLabel,
  onBulk,
  onToggle
}: {
  title: string
  empty: string
  files: GitStatusFile[]
  busyPaths: Set<string>
  bulkBusy: boolean
  bulkLabel: string
  actionLabel: string
  onBulk: () => void
  onToggle: (path: string) => void
}): React.JSX.Element {
  // An empty list is one muted line, not a box with nothing in it.
  if (files.length === 0) return <div className="git-tab-empty">{empty}</div>
  return (
    <div className="git-tab-file-group">
      <div className="git-tab-file-group-header">
        <span>
          {title} ({files.length})
        </span>
        <button type="button" disabled={bulkBusy} onClick={onBulk}>
          {bulkLabel}
        </button>
      </div>
      {files.map((file) => (
        <FileRow
          key={file.path}
          file={file}
          busy={busyPaths.has(file.path)}
          onToggle={() => onToggle(file.path)}
          actionLabel={actionLabel}
        />
      ))}
    </div>
  )
}

function BranchRow({
  b,
  pr,
  current,
  onSelect,
  onOpen
}: {
  b: SessionBranch
  pr: WorktreePullRequest | undefined
  /** This branch's checkout is the one showing below. */
  current: boolean
  /** Shows this branch's checkout below; absent when it has no worktree to show. */
  onSelect?: () => void
  onOpen?: (sessionId: string) => void
}): React.JSX.Element {
  const choose = (): void => (onSelect ? onSelect() : onOpen?.(b.sessionId))
  return (
    <li
      className={
        current ? 'git-tab-branch-item git-tab-branch-item--current' : 'git-tab-branch-item'
      }
      role="button"
      tabIndex={0}
      aria-current={current || undefined}
      data-session-branch={b.branch}
      onClick={choose}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          choose()
        }
      }}
    >
      <span className="git-tab-branch-name">{b.branch}</span>
      <span className="git-tab-branch-title">{b.title}</span>
      <span className="git-tab-branch-state">
        {b.hasUpstream ? (
          <SyncPills ahead={b.ahead} behind={b.behind} />
        ) : (
          <span className="git-tab-pill">
            {b.unpushed === null
              ? 'not pushed'
              : b.unpushed === 0
                ? 'no new commits'
                : `${b.unpushed} unpushed commit${b.unpushed === 1 ? '' : 's'}`}
          </span>
        )}
        {pr && <PrChip pr={{ number: pr.number, url: pr.url, state: pr.state }} size={20} />}
        {current && <span className="git-tab-branch-showing">Showing below</span>}
        {onSelect && onOpen && (
          <button
            type="button"
            className="git-tab-branch-open"
            aria-label={`Open ${b.title}`}
            title="Open session"
            onClick={(e) => {
              e.stopPropagation()
              onOpen(b.sessionId)
            }}
          >
            <Icon name="ExternalLink" size={14} />
          </button>
        )}
      </span>
    </li>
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

function FileRow({
  file,
  busy,
  onToggle,
  actionLabel
}: {
  file: GitStatusFile
  busy: boolean
  onToggle: () => void
  actionLabel: string
}): React.JSX.Element {
  return (
    <div className="git-tab-file-row">
      <span className="git-tab-file-status">{describeStatus(file)}</span>
      <span className="git-tab-file-path">
        {file.renamedFrom && (
          <span className="git-tab-file-renamed-from">{file.renamedFrom} → </span>
        )}
        {file.path}
      </span>
      <button type="button" disabled={busy} onClick={onToggle}>
        {actionLabel}
      </button>
    </div>
  )
}
