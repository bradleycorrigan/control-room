// Two ways to see a project's session branches: a list grouped by what each
// needs (it fills the project sidebar and picks what the page shows), and a
// graph of where each left main and what it holds since (it fills the page).

import { useEffect, useState } from 'react'
import type { SessionBranch, WorktreePullRequest } from '../../api'
import { Button, Icon, Input, Skeleton } from '../../components/primitives'
import type { ReviewGroup } from '../../state/useReviewQueue'
import { age, relativeTime } from '../../lib/format-time'
import {
  BRANCH_GROUPS,
  branchGroup,
  branchStateWords,
  groupBranches,
  isMerged,
  matchesFilter,
  timeline,
  toPush
} from '../../lib/gitBranches'

/** The project's own checkout, or a session's by its record id. */
export type CheckoutPick = { kind: 'project' } | { kind: 'session'; id: string }

interface ListProps {
  branches: SessionBranch[] | null
  prs: Record<string, WorktreePullRequest>
  /** The checkout showing on the right, or null when something else is. */
  current: CheckoutPick | null
  /** Files changed in the project's own checkout, when known. */
  projectChanged: number | null
  onPick: (pick: CheckoutPick) => void
  onOpenSession?: (sessionId: string) => void
  /** Closes out a session's worktree and branch (asks first). */
  onCleanup?: (sessionId: string) => void
  /** Drawn beside the filter: the List/Graph switch. */
  beside?: React.ReactNode
  /** Finished sessions with changes and no pull request, not yet marked "Looks good". */
  toReview?: ReviewGroup[]
}

/** The left-hand list: the project checkout, then branches grouped by what they need. */
export function BranchList({
  branches,
  prs,
  current,
  projectChanged,
  onPick,
  onOpenSession,
  onCleanup,
  beside,
  toReview = []
}: ListProps): React.JSX.Element {
  const [filter, setFilter] = useState('')
  const [showQuiet, setShowQuiet] = useState(false)
  const [showGone, setShowGone] = useState(false)
  // A branch waiting for review is listed once, in "To review", not again by its state.
  const reviewIds = new Set(toReview.map((g) => g.sessionId))
  const reviewRows = (branches ?? []).filter(
    (b) => reviewIds.has(b.sessionId) && matchesFilter(b, filter)
  )
  const shown = (branches ?? []).filter(
    (b) => !reviewIds.has(b.sessionId) && matchesFilter(b, filter)
  )
  const groups = groupBranches(shown, prs)
  // A filter is a search: quiet branches it matches show without asking.
  const searching = filter.trim() !== ''
  const projectCurrent = current?.kind === 'project'
  const currentId = current?.kind === 'session' ? current.id : null

  // J/K or the arrow keys step through what is on screen, while a branch is
  // the page.
  const visible: CheckoutPick[] = [
    { kind: 'project' },
    ...reviewRows.map((b): CheckoutPick => ({ kind: 'session', id: b.sessionId })),
    ...BRANCH_GROUPS.flatMap(({ id }) =>
      !searching && ((id === 'quiet' && !showQuiet) || (id === 'gone' && !showGone))
        ? []
        : groups[id].map((b): CheckoutPick => ({ kind: 'session', id: b.sessionId }))
    )
  ]
  const same = (a: CheckoutPick, b: CheckoutPick): boolean =>
    a.kind === b.kind && (a.kind === 'project' || (b.kind === 'session' && a.id === b.id))
  useEffect(() => {
    if (!current) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return
      const t = e.target as HTMLElement | null
      if (t && t.closest('input, textarea, select, [contenteditable="true"], .cm-editor')) return
      const step =
        e.key === 'j' || e.key === 'ArrowDown' ? 1 : e.key === 'k' || e.key === 'ArrowUp' ? -1 : 0
      if (!step) return
      const at = visible.findIndex((v) => same(v, current))
      const next = visible[at + step]
      if (!next) return
      e.preventDefault()
      onPick(next)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  return (
    <div className="git-branches" role="group" aria-label="Session branches">
      <div className="project-sidebar-caption sidebar-caption-type">
        <span className="project-sidebar-caption-word">Branches</span>
        <span className="project-sidebar-caption-count">{branches?.length ?? ''}</span>
        <span className="project-sidebar-caption-spacer" />
        {beside}
      </div>
      <div className="git-branches-top">
        <Input
          className="git-branches-filter"
          placeholder="Filter"
          title={`Filter ${branches?.length ?? 0} branches by session or branch name`}
          aria-label="Filter branches"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
      </div>
      <ul className="git-branches-list">
        <li>
          <button
            type="button"
            className={
              'git-tab-branch-item cr-list-row' +
              (projectCurrent ? ' cr-list-row--selected git-tab-branch-item--current' : '')
            }
            aria-current={projectCurrent || undefined}
            data-project-checkout
            onClick={() => onPick({ kind: 'project' })}
          >
            <span className="git-branches-line">
              <span className="git-branches-title cr-list-row__title">Project checkout</span>
              {projectChanged ? (
                <span className="git-branches-state cr-tag" data-group="changed">
                  {projectChanged} changed
                </span>
              ) : null}
            </span>
            <span className="git-branches-sub cr-list-row__sub">
              the repo itself, not a session
            </span>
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
      {reviewRows.length > 0 && (
        <section className="git-branches-group" data-branch-group="to-review">
          <h3 className="git-branches-group-head sidebar-caption-type">
            To review <span className="cr-caption-count">{reviewRows.length}</span>
          </h3>
          <ul className="git-branches-list">
            {reviewRows.map((b) => {
              const g = toReview.find((x) => x.sessionId === b.sessionId)
              const current = b.sessionId === currentId
              return (
                <li key={b.sessionId} className="git-branches-row">
                  <button
                    type="button"
                    className={
                      'git-tab-branch-item cr-list-row' +
                      (current ? ' cr-list-row--selected git-tab-branch-item--current' : '')
                    }
                    aria-current={current || undefined}
                    data-session-branch={b.branch}
                    data-to-review={b.sessionId}
                    onClick={() => onPick({ kind: 'session', id: b.sessionId })}
                  >
                    <span className="git-branches-line">
                      <span className="git-branches-title cr-list-row__title">{b.title}</span>
                      <span className="git-branches-state cr-tag" data-group="review">
                        review
                      </span>
                    </span>
                    <span className="git-branches-line">
                      <span className="git-tab-branch-name cr-list-row__sub">
                        {g ? `${g.files.length + g.newFiles.length} files` : b.branch}
                      </span>
                      <span className="git-branches-when cr-list-row__fact">
                        {g?.finishedAt ? `finished ${relativeTime(g.finishedAt)}` : ''}
                      </span>
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>
        </section>
      )}
      {BRANCH_GROUPS.map(({ id, label }) => {
        const list = groups[id]
        if (list.length === 0) return null
        const folded =
          !searching && ((id === 'quiet' && !showQuiet) || (id === 'gone' && !showGone))
        return (
          <section key={id} className="git-branches-group" data-branch-group={id}>
            <h3 className="git-branches-group-head sidebar-caption-type">
              {id === 'quiet' || id === 'gone' ? (
                <button
                  type="button"
                  className="git-branches-fold"
                  aria-expanded={!folded}
                  onClick={() => (id === 'gone' ? setShowGone((v) => !v) : setShowQuiet((v) => !v))}
                >
                  <Icon name={folded ? 'ChevronRight' : 'ChevronDown'} size={12} />
                  {label} <span className="cr-caption-count">{list.length}</span>
                </button>
              ) : (
                <>
                  {label} <span className="cr-caption-count">{list.length}</span>
                </>
              )}
            </h3>
            {folded && id === 'quiet' && (
              <p className="git-branches-fold-summary" data-quiet-summary>
                {quietSummary(list, prs)}
                <button type="button" onClick={() => setShowQuiet(true)}>
                  Show
                </button>
              </p>
            )}
            {!folded && (
              <ul className="git-branches-list">
                {list.map((b) => {
                  const pr = prs[b.branch]
                  const current = b.sessionId === currentId
                  const active = b.lastActivityAt || b.createdAt
                  return (
                    <li key={b.sessionId} className="git-branches-row">
                      <button
                        type="button"
                        className={
                          'git-tab-branch-item cr-list-row' +
                          (current ? ' cr-list-row--selected git-tab-branch-item--current' : '')
                        }
                        aria-current={current || undefined}
                        data-session-branch={b.branch}
                        data-last-active={active}
                        onClick={() => onPick({ kind: 'session', id: b.sessionId })}
                      >
                        <span className="git-branches-line">
                          <span className="git-branches-title cr-list-row__title">{b.title}</span>
                          <span
                            className="git-branches-state cr-tag"
                            data-group={branchGroup(b, pr)}
                          >
                            {branchStateWords(b, pr)}
                          </span>
                        </span>
                        <span className="git-branches-line">
                          <span className="git-tab-branch-name cr-list-row__sub">{b.branch}</span>
                          <span className="git-branches-when cr-list-row__fact" data-branch-when>
                            {age(active)}
                          </span>
                        </span>
                      </button>
                      <span className="git-branches-actions">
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
                        {onCleanup && (
                          <button
                            type="button"
                            className="git-tab-branch-open"
                            aria-label={`Clean up ${b.title}`}
                            title={b.worktreeGone ? 'Delete branch' : 'Clean up'}
                            data-row-cleanup
                            onClick={() => onCleanup(b.sessionId)}
                          >
                            <Icon name="Trash2" size={14} />
                          </button>
                        )}
                      </span>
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
    </div>
  )
}

/** "Merged 6 · Nothing new 27": the quiet branches counted by why they are quiet. */
function quietSummary(list: SessionBranch[], prs: Record<string, WorktreePullRequest>): string {
  const merged = list.filter((b) => isMerged(b, prs[b.branch])).length
  const parts = [
    merged > 0 ? `Merged ${merged}` : '',
    list.length - merged > 0 ? `Nothing new ${list.length - merged}` : ''
  ].filter(Boolean)
  return parts.join(' · ') + ' '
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
  const active = branches.filter((b) => !['quiet', 'gone'].includes(branchGroup(b, prs[b.branch])))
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
        <Button
          variant="ghost"
          size="compact"
          className="git-branches-quiet"
          onClick={() => setShowQuiet((v) => !v)}
        >
          {showQuiet ? 'Hide quiet branches' : `Show ${quiet} quiet branches`}
        </Button>
      )}
    </section>
  )
}
