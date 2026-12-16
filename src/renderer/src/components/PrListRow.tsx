import { usePullRequest } from '../state/usePullRequest'

/** "2 checks failed", "checks running", "3 checks passing"; empty until GitHub answers. */
function checksWords(snap: ReturnType<typeof usePullRequest>): string {
  const chips = snap.status?.chips
  if (!chips) return ''
  if (chips.failed > 0) return `${chips.failed} check${chips.failed === 1 ? '' : 's'} failed`
  if (chips.checks.some((c) => /running/.test(c.label))) return 'checks running'
  const passed = chips.checks.find((c) => /passed/.test(c.label))
  const n = passed ? Number(/^(\d+)/.exec(passed.label)?.[1] ?? 0) : 0
  return n > 0 ? `${n} check${n === 1 ? '' : 's'} passing` : ''
}

/**
 * One pull request in the session header's list: repo and number, title, then
 * its state and checks in lowercase. Reads GitHub through the same shared
 * snapshot as the card, so opening the card after is instant.
 */
export default function PrListRow({
  sessionId,
  prRef,
  number,
  repoName,
  title,
  word,
  onOpen
}: {
  sessionId: string
  prRef: number | string
  number: number
  repoName: string
  title: string | null | undefined
  /** open, merged, draft or closed. */
  word: string
  onOpen: () => void
}): React.JSX.Element {
  const snap = usePullRequest(sessionId, prRef, word === 'open' || word === 'draft')
  const state = snap.finished ? snap.finished.toLowerCase() : word
  const checks = state === 'merged' || state === 'closed' ? '' : checksWords(snap)
  return (
    <button
      type="button"
      role="menuitem"
      className="cr-popover-item cr-pr-list-row"
      data-pr-list-row={number}
      onClick={onOpen}
    >
      <span className={`cr-pr-chip-dot cr-pr-chip-dot--${state}`} aria-hidden="true" />
      <span className="cr-pr-list-main">
        <span className="cr-pr-list-title">
          <span className="cr-pr-list-number">
            {repoName} #{number}
          </span>{' '}
          {title ?? ''}
        </span>
        <span className="cr-pr-list-meta">
          {state}
          {checks ? ` · ${checks}` : ''}
        </span>
      </span>
    </button>
  )
}
