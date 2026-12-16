// The Git tab's two ways to see a project's session branches: a list grouped
// by what each needs (beside the checkout it picks), and a graph of where each
// left main and what it holds since.

import { useState } from 'react'
import type { SessionBranch, WorktreePullRequest } from '../../api'
import { Icon, Input, Skeleton } from '../../components/primitives'
import {
  BRANCH_GROUPS,
  branchGroup,
  branchStateWords,
  groupBranches,
  matchesFilter,
  timeline,
  toPush
} from '../../lib/gitBranches'

/** The project's own checkout, or a session's by its record id. */
export type CheckoutPick = { kind: 'project' } | { kind: 'session'; id: string }

interface ListProps {
  branches: SessionBranch[] | null
  prs: Record<string, WorktreePullRequest>
  /** Session id of the checkout showing on the right; undefined for the project's own. */
  currentId: string | undefined
  /** Files changed in the project's own checkout, when known. */
  projectChanged: number | null
  /** Whether a session's checkout can be shown here (it has a worktree on disk). */
  canShow: (sessionId: string) => boolean
  onPick: (pick: CheckoutPick) => void
  onOpenSession?: (sessionId: string) => void
  /** Drawn beside the filter: the List/Graph switch. */
  beside?: React.ReactNode
}

/** The left-hand list: the project checkout, then branches grouped by what they need. */
export function BranchList({
  branches,
  prs,
  currentId,
  projectChanged,
  canShow,
  onPick,
  onOpenSession,
  beside
}: ListProps): React.JSX.Element {
  const [filter, setFilter] = useState('')
  const [showQuiet, setShowQuiet] = useState(false)
  const shown = (branches ?? []).filter((b) => matchesFilter(b, filter))
  const groups = groupBranches(shown, prs)
  // A filter is a search: quiet branches it matches show without asking.
  const quietOpen = showQuiet || filter.trim() !== ''

  return (
    <aside className="git-branches" aria-label="Session branches">
      <div className="git-branches-top">
        <Input
          className="git-branches-filter"
          placeholder="Filter"
          title={`Filter ${branches?.length ?? 0} branches by session or branch name`}
          aria-label="Filter branches"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
        {beside}
      </div>
      <ul className="git-branches-list">
        <li>
          <button
            type="button"
            className={
              'git-tab-branch-item' +
              (currentId === undefined ? ' git-tab-branch-item--current' : '')
            }
            aria-current={currentId === undefined || undefined}
            data-project-checkout
            onClick={() => onPick({ kind: 'project' })}
          >
            <span className="git-branches-line">
              <span className="git-branches-title">Project checkout</span>
              {projectChanged ? (
                <span className="git-branches-state" data-group="changed">
                  {projectChanged} changed
                </span>
              ) : null}
            </span>
            <span className="git-branches-sub">the repo itself, not a session</span>
          </button>
        </li>
      </ul>
      {branches === null && (
        <div className="git-tab-branch-skeleton">
          <Skeleton shape="row" height={44} />
          <Skeleton shape="row" height={44} />
        </div>
      )}
      {branches !== null && branches.length === 0 && (
        <div className="git-tab-empty">No session has its own branch yet.</div>
      )}
      {BRANCH_GROUPS.map(({ id, label }) => {
        const list = groups[id]
        if (list.length === 0) return null
        const folded = id === 'quiet' && !quietOpen
        return (
          <section key={id} className="git-branches-group" data-branch-group={id}>
            <h3 className="git-branches-group-head">
              {id === 'quiet' ? (
                <button
                  type="button"
                  className="git-branches-fold"
                  aria-expanded={!folded}
                  onClick={() => setShowQuiet((v) => !v)}
                >
                  <Icon name={folded ? 'ChevronRight' : 'ChevronDown'} size={12} />
                  {label} · {list.length}
                </button>
              ) : (
                <>
                  {label} · {list.length}
                </>
              )}
            </h3>
            {!folded && (
              <ul className="git-branches-list">
                {list.map((b) => {
                  const pr = prs[b.branch]
                  const current = b.sessionId === currentId
                  const showable = canShow(b.sessionId)
                  return (
                    <li key={b.sessionId} className="git-branches-row">
                      <button
                        type="button"
                        className={
                          'git-tab-branch-item' + (current ? ' git-tab-branch-item--current' : '')
                        }
                        aria-current={current || undefined}
                        data-session-branch={b.branch}
                        title={showable ? undefined : 'Its worktree is gone: opens the session'}
                        onClick={() =>
                          showable
                            ? onPick({ kind: 'session', id: b.sessionId })
                            : onOpenSession?.(b.sessionId)
                        }
                      >
                        <span className="git-branches-line">
                          <span className="git-branches-title">{b.title}</span>
                          <span className="git-branches-state" data-group={branchGroup(b, pr)}>
                            {branchStateWords(b, pr)}
                          </span>
                        </span>
                        <span className="git-tab-branch-name">{b.branch}</span>
                      </button>
                      {onOpenSession && (
                        <button
                          type="button"
                          className="git-tab-branch-open"
                          aria-label={`Open ${b.title}`}
                          title="Open session"
                          onClick={() => onOpenSession(b.sessionId)}
                        >
                          <Icon name="ExternalLink" size={14} />
                        </button>
                      )}
                    </li>
                  )
                })}
              </ul>
            )}
          </section>
        )
      })}
      {branches !== null && branches.length > 0 && shown.length === 0 && (
        <div className="git-tab-empty">Nothing matches “{filter}”.</div>
      )}
    </aside>
  )
}

interface GraphProps {
  branches: SessionBranch[] | null
  prs: Record<string, WorktreePullRequest>
  now: number
  /** Opens a branch in the list view. */
  onPick: (sessionId: string) => void
}

/**
 * One row per branch on a shared timeline: where it left main, a dot per
 * commit since, and a ring at the end for work not yet committed or pushed.
 * Quiet branches stay out unless asked for.
 */
export function BranchGraph({ branches, prs, now, onPick }: GraphProps): React.JSX.Element {
  const [showQuiet, setShowQuiet] = useState(false)
  if (branches === null) return <Skeleton shape="row" height={200} />
  const active = branches.filter((b) => branchGroup(b, prs[b.branch]) !== 'quiet')
  const quiet = branches.length - active.length
  const rows = showQuiet ? branches : active
  const line = timeline(rows, now)
  const pct = (t: number): string => `${(line.at(t) * 100).toFixed(2)}%`

  return (
    <section className="git-graph" aria-label="Branch graph">
      <div className="git-graph-legend">
        <span className="git-graph-key">
          <span className="git-graph-dot" aria-hidden="true" />
          commit
        </span>
        <span className="git-graph-key">
          <span className="git-graph-ring git-graph-ring--push" aria-hidden="true" />
          not pushed
        </span>
        <span className="git-graph-key">
          <span className="git-graph-ring git-graph-ring--changed" aria-hidden="true" />
          not committed
        </span>
        <span className="git-graph-key-spacer" />
        <span>
          {rows.length} of {branches.length} branches
        </span>
      </div>
      <div className="git-graph-table">
        <div className="git-graph-row git-graph-row--head">
          <span>Session</span>
          <span className="git-graph-track">
            {line.ticks.map((k) => (
              <span key={k.t} className="git-graph-tick" style={{ left: pct(k.t) }}>
                {k.label}
              </span>
            ))}
            <span className="git-graph-tick git-graph-tick--now">now</span>
          </span>
          <span>Where it stands</span>
        </div>
        {rows.length === 0 && (
          <div className="git-tab-empty">
            No branch has anything new. Show the quiet ones below.
          </div>
        )}
        {rows.map((b) => {
          const pr = prs[b.branch]
          const group = branchGroup(b, pr)
          const from = b.forkedAt ?? b.createdAt
          const pushed = b.commitTimes.length - Math.min(b.commitTimes.length, toPush(b))
          return (
            <button
              key={b.sessionId}
              type="button"
              className="git-graph-row"
              data-graph-branch={b.branch}
              onClick={() => onPick(b.sessionId)}
            >
              <span className="git-graph-label">
                <span className="git-branches-title">{b.title}</span>
                <span className="git-tab-branch-name">{b.branch}</span>
              </span>
              <span className="git-graph-track" aria-hidden="true">
                <span className="git-graph-fork" style={{ left: pct(from) }} />
                <span
                  className="git-graph-line"
                  data-group={group}
                  style={{ left: pct(from), right: 0 }}
                />
                {b.commitTimes.map((t, i) => (
                  <span
                    key={`${t}-${i}`}
                    // Newest first: the first ones not yet on GitHub get a ring.
                    className={
                      i < b.commitTimes.length - pushed
                        ? 'git-graph-ring git-graph-ring--push'
                        : 'git-graph-dot'
                    }
                    style={{ left: pct(t) }}
                  />
                ))}
                {b.changed > 0 && (
                  <span
                    className="git-graph-ring git-graph-ring--changed git-graph-ring--end"
                    style={{ left: '100%' }}
                  />
                )}
              </span>
              <span className="git-branches-state" data-group={group}>
                {branchStateWords(b, pr)}
                {b.behindBase ? ` · ${b.behindBase} behind main` : ''}
              </span>
            </button>
          )
        })}
      </div>
      {quiet > 0 && (
        <button type="button" className="git-tab-load-more" onClick={() => setShowQuiet((v) => !v)}>
          {showQuiet ? 'Hide quiet branches' : `Show ${quiet} quiet branches`}
        </button>
      )}
    </section>
  )
}
