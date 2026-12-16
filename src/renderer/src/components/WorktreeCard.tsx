import type { LiveSession } from '../../../main/store/types'
import type { ProjectWorktree, WorktreePullRequest } from '../api'
import { Badge } from './primitives'
import { openExternal } from '../api'
import { useState } from 'react'
import { isReadyToRemove } from '../lib/worktreeGroup'
import { formatKb } from '../lib/format-size'

/** No commit for this long reads as abandoned. Same bar as the cleanup dialog. */
const UNTOUCHED_DAYS = 14
const DAY_MS = 24 * 60 * 60 * 1000

interface Props {
  worktree: ProjectWorktree
  branch: string | null
  /** The session it belongs to, open or done, for the heading. */
  sessionTitle: string | null
  /** Claude running in it, if any: from its record, or matched by folder. */
  claude: LiveSession | undefined
  pr: WorktreePullRequest | undefined
  /** Disk size in KB. Undefined while it is being measured, null when it cannot be read. */
  sizeKb?: number | null
  ticket: string | null
  onOpen: () => void
  onOpenTicket?: (key: string) => void
  onOpenSession: (key: string) => void
  onStartAgent: () => void
  /** Set when a session ran here and can start again. */
  onResume?: () => void
  onRemove: () => void
  onWrapUp: (prNumber: number) => void
}

/**
 * One worktree: what it's for (the session's title, the branch under it),
 * where it stands in one word, what it's tied to, and the one thing you'd do
 * next. The folder path lives in the overlay, not here.
 */
export default function WorktreeCard({
  worktree: w,
  branch,
  sessionTitle,
  claude,
  pr,
  sizeKb,
  ticket,
  onOpen,
  onOpenTicket,
  onOpenSession,
  onStartAgent,
  onResume,
  onRemove,
  onWrapUp
}: Props): React.JSX.Element {
  // Read once: "untouched for 3 weeks" doesn't need to tick.
  const [now] = useState(() => Date.now())
  const ready = isReadyToRemove(w, pr, claude)
  const busy = claude?.status === 'working' || claude?.status === 'needs_attention'
  const untouchedDays = w.lastCommitAt === null ? 0 : Math.floor((now - w.lastCommitAt) / DAY_MS)
  const merged = pr?.state === 'MERGED'

  // The status line: one verdict, always a word with its colour.
  const verdict = ready ? (
    <span className="cr-worktree-card-verdict cr-worktree-card-verdict--ready">
      <span className="cr-worktree-card-verdict-dot" aria-hidden />
      Ready to remove
    </span>
  ) : claude ? (
    <Badge status={claude.status} variant="bare" />
  ) : w.dirty ? (
    <span className="cr-worktree-card-verdict cr-worktree-card-verdict--warn">
      <span className="cr-worktree-card-verdict-dot" aria-hidden />
      Uncommitted changes
    </span>
  ) : (
    <span className="cr-worktree-card-verdict">
      <span className="cr-worktree-card-verdict-dot" aria-hidden />
      {untouchedDays >= UNTOUCHED_DAYS
        ? `Untouched for ${untouchedDays >= 28 ? `${Math.floor(untouchedDays / 7)} weeks` : `${untouchedDays} days`}`
        : 'Idle'}
    </span>
  )

  // At most two buttons, each with one plain rule:
  //   carry on  — Open session while Claude runs here, else Resume when a
  //               session ran here, else Start agent when none ever did;
  //   remove    — Wrap up when the PR is merged (also deletes the local
  //               branch), else Remove. Never both. Hidden while Claude is
  //               busy: removing would pull the folder out from under it.
  // The main style goes to removal when there's nothing left to do here.
  const carryOn: { label: string; run: () => void } | null = claude
    ? { label: 'Open session', run: () => onOpenSession(claude.key) }
    : onResume
      ? { label: 'Resume', run: onResume }
      : !w.sessionId
        ? { label: 'Start agent', run: onStartAgent }
        : null
  const removal: { label: string; run: () => void } | null = busy
    ? null
    : merged
      ? { label: 'Wrap up', run: () => onWrapUp(pr!.number) }
      : { label: 'Remove', run: onRemove }
  const buttons = (ready ? [removal, carryOn] : [carryOn, removal]).filter(
    (b): b is { label: string; run: () => void } => b !== null
  )

  return (
    <div
      className={`cr-worktree-card cr-worktree-card--clickable${ready ? ' cr-worktree-card--ready' : ''}`}
      role="button"
      tabIndex={0}
      aria-label={`Details for ${sessionTitle ?? branch ?? 'this worktree'}`}
      // The card opens its overlay; the buttons on it do their own thing.
      onClick={(e) => {
        if (!(e.target as HTMLElement).closest('button')) onOpen()
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && e.target === e.currentTarget) onOpen()
      }}
    >
      <div className="cr-worktree-card-head">
        <div className="cr-worktree-card-title" title={sessionTitle ?? branch ?? undefined}>
          <bdi>{sessionTitle ?? branch ?? 'Detached worktree'}</bdi>
        </div>
        <div className="cr-worktree-card-branch" title={w.path}>
          <bdi>{branch ?? 'no branch'}</bdi>
        </div>
      </div>

      <div className="cr-worktree-card-session">{verdict}</div>

      {/* What removing it would free, and how long it has sat. The size
          arrives after the card does (a `du` per folder), so it can be empty
          for a moment. */}
      {(sizeKb !== undefined || w.lastCommitAt !== null) && (
        <div className="cr-worktree-card-facts">
          {typeof sizeKb === 'number' && (
            <span className="cr-worktree-card-size" title="Disk space this worktree takes">
              {formatKb(sizeKb)}
            </span>
          )}
          {w.lastCommitAt !== null && (
            <span
              className="cr-worktree-card-age"
              title={`Last commit ${new Date(w.lastCommitAt).toLocaleString()}`}
            >
              {untouchedDays === 0
                ? 'touched today'
                : `${untouchedDays} day${untouchedDays === 1 ? '' : 's'} untouched`}
            </span>
          )}
        </div>
      )}

      {(pr || ticket || (w.dirty && claude)) && (
        <div className="cr-worktree-card-links">
          {pr && (
            <button
              type="button"
              className={`cr-worktree-card-pr cr-worktree-card-pr--${pr.state.toLowerCase()}`}
              title="Open the pull request on GitHub"
              onClick={() => void openExternal(pr.url)}
            >
              <span className="cr-worktree-card-pr-dot" aria-hidden />
              PR #{pr.number} {pr.state.toLowerCase()}
            </button>
          )}
          {ticket &&
            (onOpenTicket ? (
              <button
                type="button"
                className="cr-worktree-card-ticket cr-tag"
                title={`Open ${ticket} in Tickets`}
                onClick={() => onOpenTicket(ticket)}
              >
                {ticket}
              </button>
            ) : (
              <span className="cr-worktree-card-ticket cr-tag">{ticket}</span>
            ))}
          {/* Said here only when the status line is about something else. */}
          {w.dirty && claude && <span className="cr-worktree-card-dirty">uncommitted changes</span>}
        </div>
      )}

      <div className="cr-worktree-card-actions">
        {buttons.map((b, i) => (
          <button
            key={b.label}
            type="button"
            className={i === 0 ? 'cr-worktree-card-primary' : undefined}
            onClick={b.run}
          >
            {b.label}
          </button>
        ))}
      </div>
    </div>
  )
}
