import { openExternal } from '../api'
import { prChipWords, usePullRequest } from '../state/usePullRequest'
import './pr-chip.css'

export type PrChipState = 'OPEN' | 'MERGED' | 'CLOSED' | null

const PR_WORDS: Record<'OPEN' | 'MERGED' | 'CLOSED', string> = {
  OPEN: 'open',
  MERGED: 'merged',
  CLOSED: 'closed'
}

const CHECK_WORDS = {
  passing: 'checks passing',
  running: 'checks running',
  failing: 'checks failing'
}

export interface PrChipProps {
  pr: {
    number: number
    url: string
    state: PrChipState
    /** An open pull request still in draft reads "draft", not "open". */
    isDraft?: boolean
    /** Worst check state, when the list already has it. Nothing is fetched for this. */
    checks?: 'passing' | 'running' | 'failing' | null
  }
  /** Shown before the number when the PR is in a repo other than the session's own. */
  repo?: string
  /** 20 to sit beside the session header's ticket pill; 22 in lists. */
  size?: 20 | 22
  /** Replaces opening GitHub: the session header opens the PR's panel instead. */
  onOpen?: () => void
  /** Replaces "PR #12 open" with the chip's own words ("#12 · 1 check failed"). */
  words?: string
}

/**
 * A session's pull requests where there's room for one: the first (an open one
 * if there is one) as a chip, then "+N" for the rest, named in its tooltip.
 */
export function PrChips({
  prs,
  size = 22,
  onOpen
}: {
  prs: PrChipProps['pr'][]
  size?: 20 | 22
  /** Replaces opening GitHub: opens that PR's panel instead. */
  onOpen?: (pr: PrChipProps['pr']) => void
}): React.JSX.Element | null {
  if (prs.length === 0) return null
  const first = prs.find((p) => p.state === 'OPEN') ?? prs[0]
  const rest = prs.filter((p) => p !== first)
  return (
    <>
      <PrChip pr={first} size={size} onOpen={onOpen ? () => onOpen(first) : undefined} />
      {rest.length > 0 && (
        <span
          className={`cr-pr-chip-more${size === 20 ? ' cr-pr-chip-more--20' : ''}`}
          title={rest
            .map((p) => `PR #${p.number}${p.state ? ` ${PR_WORDS[p.state]}` : ''}`)
            .join('\n')}
        >
          +{rest.length}
        </span>
      )}
    </>
  )
}

/** Dot, number and state. A button, so it opens the PR without opening the row. */
export default function PrChip({
  pr,
  repo,
  size = 22,
  onOpen,
  words
}: PrChipProps): React.JSX.Element {
  const state = pr.state ? pr.state.toLowerCase() : 'unknown'
  const name = repo ? `${repo} #${pr.number}` : `#${pr.number}`
  return (
    <button
      type="button"
      className={`cr-pr-chip cr-tag cr-pr-chip--${state}${size === 20 ? ' cr-pr-chip--20' : ''}`}
      title={`${onOpen ? `Pull request ${name}` : `Open pull request ${name} on GitHub`}${
        pr.checks && pr.state === 'OPEN' ? `, ${CHECK_WORDS[pr.checks]}` : ''
      }`}
      onClick={(e) => {
        e.stopPropagation()
        if (onOpen) onOpen()
        else void openExternal(pr.url)
      }}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <span className="cr-pr-chip-dot" aria-hidden="true" />
      {repo && <span className="cr-pr-chip-repo">{repo}</span>}
      {words ??
        `PR #${pr.number}${pr.state ? ` ${pr.isDraft && pr.state === 'OPEN' ? 'draft' : PR_WORDS[pr.state]}` : ''}`}
      {!words && pr.checks && pr.state === 'OPEN' && (
        <>
          <span
            className={`cr-pr-chip-checks cr-pr-chip-checks--${pr.checks}`}
            aria-hidden="true"
          />
          <span className="sr-only">, {CHECK_WORDS[pr.checks]}</span>
        </>
      )}
    </button>
  )
}

/**
 * The session header's chip for one pull request: its number and the one thing
 * to know about it ("#641 · 1 check failed"), read from the shared PR store, so
 * it agrees with the card it opens.
 */
export function PrHeaderChip({
  sessionId,
  prRef,
  pr,
  repo,
  onOpen
}: {
  sessionId: string
  prRef: number | string
  pr: PrChipProps['pr']
  repo?: string
  onOpen: () => void
}): React.JSX.Element {
  const snap = usePullRequest(sessionId, prRef, pr.state === 'OPEN')
  const words =
    pr.state === 'OPEN'
      ? prChipWords(pr.number, snap)
      : `#${pr.number} · ${pr.state ? PR_WORDS[pr.state] : 'unknown'}`
  const failing = snap.status?.chips.checkState
  return (
    <span data-pr-header-chip={pr.number}>
      <PrChip
        pr={{
          ...pr,
          checks: failing && failing !== 'none' ? failing : pr.checks
        }}
        repo={repo}
        size={20}
        words={words}
        onOpen={onOpen}
      />
    </span>
  )
}
