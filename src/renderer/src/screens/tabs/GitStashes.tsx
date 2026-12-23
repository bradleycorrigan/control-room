import { useState } from 'react'
import type { StashEntry } from '../../api'
import { Button } from '../../components/primitives'
import { age } from '../../lib/format-time'

/**
 * "Put aside": changes saved away with `git stash`. This branch's first, then
 * a fold for the rest of the project.
 */
export default function GitStashes({
  stashes,
  branch,
  busy,
  onBringBack,
  onThrowAway
}: {
  stashes: StashEntry[]
  /** The checkout's branch: its entries show first, everything else folds. */
  branch: string | null
  busy: boolean
  onBringBack: (s: StashEntry) => void
  onThrowAway: (s: StashEntry) => void
}): React.JSX.Element | null {
  const [showAll, setShowAll] = useState(false)
  const mine = stashes.filter((s) => s.branch === branch)
  const others = stashes.filter((s) => s.branch !== branch)
  if (stashes.length === 0) return null

  const row = (s: StashEntry): React.JSX.Element => (
    <li key={s.ref} className="git-stash-row" data-git-stash={s.ref}>
      <span className="git-stash-main">
        <span className="git-stash-message">{s.message}</span>
        <span className="git-stash-meta">
          {s.branch ? `${s.branch} · ` : ''}
          {age(s.at)} · {s.files} file{s.files === 1 ? '' : 's'}
        </span>
      </span>
      <Button
        variant="outlined"
        size="compact"
        disabled={busy}
        onClick={() => onBringBack(s)}
        data-git-stash-pop
      >
        Bring back
      </Button>
      <Button
        variant="ghost"
        size="compact"
        disabled={busy}
        onClick={() => onThrowAway(s)}
        data-git-stash-drop
      >
        Throw away
      </Button>
    </li>
  )

  return (
    <section className="git-stashes" data-git-stashes>
      <h4 className="git-stashes-heading">
        Put aside <span className="cr-caption-count">{mine.length}</span>
      </h4>
      {mine.length > 0 ? (
        <ul className="git-stash-list">{mine.map(row)}</ul>
      ) : (
        <p className="git-tab-muted git-stashes-none">Nothing put aside from this branch.</p>
      )}
      {others.length > 0 && (
        <>
          <button
            type="button"
            className="git-stashes-fold"
            aria-expanded={showAll}
            onClick={() => setShowAll((v) => !v)}
          >
            All put-aside changes in this project · {stashes.length}
            <span className="git-stashes-fold-action">{showAll ? 'Hide' : 'Show'}</span>
          </button>
          {showAll && <ul className="git-stash-list">{stashes.map(row)}</ul>}
        </>
      )}
    </section>
  )
}
