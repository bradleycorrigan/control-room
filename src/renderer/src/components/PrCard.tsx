import { useRef, useState } from 'react'
import { continueWithSession, openExternal } from '../api'
import {
  closePullRequest,
  convertPullRequestToDraft,
  getFailedCheckLog,
  markPullRequestReady,
  mergePullRequest,
  type MergeMethod,
  type PrCheck,
  type PrReviewer
} from '../api-sessions'
import { tickTodayLinesFor } from '../lib/todayLine'
import {
  markPullRequestFinished,
  refreshPullRequest,
  usePullRequest
} from '../state/usePullRequest'
import type { PushToast } from '../state/useToasts'
import { GitHubGlyph } from '../screens/backlogGlyphs'
import { MenuItems } from './MenuItems'
import { Button, Icon, IconButton, Popover, Skeleton, useConfirm } from './primitives'
import './pr-card.css'

/** The pull request as the card needs to know it before GitHub is asked. */
export interface PrCardPr {
  number: number
  url: string
  title?: string | null
  state: 'OPEN' | 'MERGED' | 'CLOSED'
  isDraft?: boolean
}

interface Props {
  /** The session the PR belongs to: gh runs from its folder. */
  sessionId: string
  pr: PrCardPr
  /** The branch's own PR by number; a PR in another repo by its address. */
  prRef: number | string
  /** Shown before the number when the PR is in another repo. */
  repoName?: string
  /** After merging: closes out this session's folder and branch (asks first). */
  onCleanUp?: (sessionId: string) => void
  /** Called after the PR changed on GitHub, so lists that show it read again. */
  onChanged?: () => void
  pushToast?: PushToast
  /** The popover's card sits tighter and has no outer border. */
  bare?: boolean
}

const MERGE_WORDS: Record<MergeMethod, string> = {
  squash: 'Squash and merge',
  merge: 'Merge',
  rebase: 'Rebase and merge'
}

const person = (login: string): string => login.charAt(0).toUpperCase() + login.slice(1)

const REVIEWER_WORDS: Record<PrReviewer['state'], string> = {
  approved: 'approved',
  changes: 'asked for changes',
  commented: 'commented',
  requested: 'asked to review'
}

const duration = (ms: number | null): string => {
  if (ms === null) return ''
  const s = Math.round(ms / 1000)
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`
}

/** The instruction Claude gets with a failed check's log. */
function fixMessage(pr: PrCardPr, check: PrCheck, log: string | null): string {
  const head = `The "${check.name}" check failed on #${pr.number}${pr.title ? ` (${pr.title})` : ''}. Find the cause, fix it, and push to the same branch.`
  return log ? `${head}\n\nEnd of the log:\n\n${log}` : `${head} ${check.url ?? ''}`.trim()
}

/**
 * One pull request, wherever it shows: number and title, what GitHub says
 * (checks, review), one main button that follows the state (merge, ask Claude
 * to fix, or who it is waiting on), and the few things around it. The branch
 * view, the session header's popover and the ship flow all draw this one card
 * from the same shared read (state/usePullRequest).
 */
export default function PrCard({
  sessionId,
  pr,
  prRef,
  repoName,
  onCleanUp,
  onChanged,
  pushToast,
  bare
}: Props): React.JSX.Element {
  const snap = usePullRequest(sessionId, prRef, pr.state === 'OPEN')
  const state = snap.finished ?? pr.state
  const open = state === 'OPEN'
  const chips = snap.status?.chips ?? snap.details?.chips ?? null
  const checks = snap.details?.checks ?? []
  const reviewers = snap.details?.reviewers ?? []
  const failedChecks = checks.filter((c) => c.state === 'failed')
  const [checksOpen, setChecksOpen] = useState<boolean | null>(null)
  const [reviewersOpen, setReviewersOpen] = useState(false)
  const showChecks = checksOpen ?? failedChecks.length > 0
  const [logs, setLogs] = useState<Record<string, { log?: string; error?: string }>>({})
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [merged, setMerged] = useState(false)
  const [ticked, setTicked] = useState<string | null>(null)
  const [moreOpen, setMoreOpen] = useState(false)
  const moreRef = useRef<HTMLDivElement>(null)
  const [confirmNode, confirm] = useConfirm()
  const name = repoName ? `${repoName} #${pr.number}` : `#${pr.number}`

  const loadLog = async (check: PrCheck): Promise<string | null> => {
    const key = check.name
    if (logs[key]?.log !== undefined) return logs[key].log ?? null
    const r = await getFailedCheckLog(sessionId, prRef, check.url)
    setLogs((cur) => ({ ...cur, [key]: r.ok ? { log: r.log } : { error: r.error } }))
    return r.ok ? r.log : null
  }
  const toggleCheck = (check: PrCheck): void => {
    if (check.state !== 'failed') return
    if (logs[check.name]) {
      setLogs((cur) => {
        const next = { ...cur }
        delete next[check.name]
        return next
      })
      return
    }
    void loadLog(check)
  }

  // Ask Claude to fix: the instruction is drafted with the failed check's log,
  // shown for you to adjust, then sent to the session like a message you typed.
  const [draft, setDraft] = useState<string | null>(null)
  const askFix = async (): Promise<void> => {
    const check = failedChecks[0]
    if (!check) return
    setBusy('fix')
    setError(null)
    const log = await loadLog(check)
    setBusy(null)
    setDraft(fixMessage(pr, check, log))
  }
  const sendFix = async (): Promise<void> => {
    if (!draft?.trim()) return
    setBusy('send')
    setError(null)
    const r = await continueWithSession(sessionId, draft.trim(), [])
    setBusy(null)
    if (!r.ok) return setError(r.error ?? 'Could not send it to Claude.')
    setDraft(null)
    pushToast?.('Sent the failed check’s log to Claude.')
  }

  const doMerge = async (): Promise<void> => {
    const method = snap.status?.method
    if (!method) return
    const ok = await confirm({
      title: `${MERGE_WORDS[method]} ${name}?`,
      confirmLabel: MERGE_WORDS[method],
      body: <p>This merges the pull request on GitHub and deletes its branch there.</p>
    })
    if (!ok) return
    setBusy('merge')
    setError(null)
    const r = await mergePullRequest(sessionId, prRef, method, true)
    setBusy(null)
    if (!r.ok) return setError(r.error ?? 'Could not merge it.')
    markPullRequestFinished(sessionId, prRef, 'MERGED')
    setMerged(true)
    const line = await tickTodayLinesFor(sessionId).catch(() => null)
    setTicked(line)
    pushToast?.(
      r.branchError ??
        (line ? `Merged ${name}. Ticked “${line}” on today’s list.` : `Merged ${name}.`)
    )
    onChanged?.()
  }

  const finish = async (kind: 'close' | 'draft' | 'ready'): Promise<void> => {
    setBusy(kind)
    setError(null)
    const r =
      kind === 'close'
        ? await closePullRequest(sessionId, prRef, false)
        : kind === 'draft'
          ? await convertPullRequestToDraft(sessionId, prRef)
          : await markPullRequestReady(sessionId, prRef)
    setBusy(null)
    if (!r.ok) return setError(r.error ?? 'GitHub said no.')
    if (kind === 'close') markPullRequestFinished(sessionId, prRef, 'CLOSED')
    refreshPullRequest(sessionId, prRef)
    onChanged?.()
  }

  const copySlack = async (): Promise<void> => {
    try {
      // The way review requests go out in Slack: the title, then the changes link.
      await navigator.clipboard.writeText(
        `:github: ${pr.title ?? `Pull request ${name}`}\n:pr-arrow: ${pr.url}/changes`
      )
      pushToast?.('Message copied.')
    } catch {
      pushToast?.('Could not copy. Try selecting the text by hand.')
    }
  }

  // The one main button follows the state.
  const approved =
    chips?.review?.label === 'Approved' || reviewers.some((r) => r.state === 'approved')
  const green = chips
    ? chips.failed === 0 && !chips.checks.some((c) => /running/.test(c.label))
    : false
  const canMerge =
    open &&
    !pr.isDraft &&
    Boolean(snap.status?.method) &&
    !snap.status?.blocked &&
    approved &&
    green
  const waitingOn = reviewers.filter((r) => r.state === 'requested' || r.state === 'changes')
  const waitingLine = !open
    ? null
    : pr.isDraft
      ? 'This is a draft.'
      : chips && chips.failed === 0 && chips.checks.some((c) => /running/.test(c.label))
        ? 'Waiting on checks to finish.'
        : snap.status?.blocked && !failedChecks.length
          ? snap.status.blocked
          : waitingOn.length > 0
            ? `Waiting on a review from ${waitingOn.map((r) => person(r.login)).join(' and ')}.`
            : 'Waiting on a review.'
  const mainButton = ((): React.ReactNode => {
    if (!open) return null
    if (pr.isDraft)
      return (
        <Button
          variant="filled"
          size="compact"
          disabled={busy !== null}
          onClick={() => void finish('ready')}
        >
          {busy === 'ready' ? 'Marking ready…' : 'Mark ready for review'}
        </Button>
      )
    if (failedChecks.length > 0)
      return (
        <Button
          variant="filled"
          size="compact"
          data-pr-main="fix"
          disabled={busy !== null}
          onClick={() => void askFix()}
        >
          <Icon name="Send" size={13} />
          {busy === 'fix' ? 'Reading the log…' : 'Ask Claude to fix'}
        </Button>
      )
    if (canMerge)
      return (
        <Button
          variant="filled"
          size="compact"
          data-pr-main="merge"
          disabled={busy !== null}
          onClick={() => void doMerge()}
        >
          <Icon name="GitMerge" size={13} />
          {busy === 'merge'
            ? 'Merging…'
            : snap.status?.method
              ? MERGE_WORDS[snap.status.method]
              : 'Merge'}
        </Button>
      )
    return (
      <span className="pr-card-waiting" data-pr-main="waiting">
        {waitingLine}
      </span>
    )
  })()

  const stateWord =
    merged || state === 'MERGED'
      ? 'Merged'
      : state === 'CLOSED'
        ? 'Closed'
        : pr.isDraft
          ? 'Draft'
          : 'Open'

  return (
    <section
      className={`pr-card${bare ? ' pr-card--bare' : ''}`}
      data-pr-card={pr.number}
      aria-label={`Pull request ${name}`}
    >
      {confirmNode}
      <header className="pr-card-head">
        <Icon name="GitPullRequest" size={16} className="pr-card-icon" />
        <a
          className="pr-card-title"
          href={pr.url}
          onClick={(e) => {
            e.preventDefault()
            void openExternal(pr.url)
          }}
        >
          <span className="pr-card-number">{name}</span> {pr.title ?? ''}
        </a>
        <span className="pr-card-state cr-tag" data-pr-state={stateWord.toLowerCase()}>
          {stateWord}
        </span>
      </header>

      {open && (
        <div className="pr-card-status" data-pr-status>
          {!snap.loaded && !chips && <Skeleton shape="row" height={18} width={220} />}
          {snap.loaded && !chips && snap.error && (
            <span className="pr-card-muted" data-pr-error>
              {snap.error}
            </span>
          )}
          {chips && (
            <>
              {chips.checks.length > 0 && (
                <button
                  type="button"
                  className="pr-card-part"
                  data-pr-part="checks"
                  aria-expanded={showChecks}
                  onClick={() => setChecksOpen(!showChecks)}
                >
                  {chips.checks.map((c, i) => (
                    <span key={c.label} className={`pr-card-part-word pr-card-tone--${c.tone}`}>
                      {i > 0 && <span className="pr-card-sep">·</span>}
                      {c.label.replace(/^(\d+) (failed|passed|running)$/, (_m, n, w) =>
                        w === 'failed' ? `${n} check${n === '1' ? '' : 's'} failed` : `${n} ${w}`
                      )}
                    </span>
                  ))}
                </button>
              )}
              {chips.review && (
                <>
                  <span className="pr-card-sep">·</span>
                  <button
                    type="button"
                    className={`pr-card-part pr-card-tone--${chips.review.tone}`}
                    data-pr-part="review"
                    aria-expanded={reviewersOpen}
                    onClick={() => setReviewersOpen((v) => !v)}
                  >
                    {chips.review.label.toLowerCase()}
                  </button>
                </>
              )}
              {reviewers.length > 0 && (
                <>
                  <span className="pr-card-sep">·</span>
                  {reviewers.map((r, i) => (
                    <button
                      key={r.login}
                      type="button"
                      className="pr-card-part"
                      data-pr-part="person"
                      title={`${person(r.login)} ${REVIEWER_WORDS[r.state]}`}
                      onClick={() => void openExternal(`https://github.com/${r.login}`)}
                    >
                      {person(r.login)}
                      {i < reviewers.length - 1 ? ',' : ''}
                    </button>
                  ))}
                </>
              )}
              {chips.merge && chips.merge.tone === 'bad' && (
                <>
                  <span className="pr-card-sep">·</span>
                  <span className="pr-card-tone--bad">{chips.merge.label.toLowerCase()}</span>
                </>
              )}
            </>
          )}
        </div>
      )}

      {open && showChecks && checks.length > 0 && (
        <ul className="pr-card-checks" data-pr-checks aria-label="Checks">
          {[...checks]
            .sort((a, b) => Number(b.state === 'failed') - Number(a.state === 'failed'))
            .map((c) => {
              const l = logs[c.name]
              return (
                <li key={c.name} className="pr-card-check" data-pr-check={c.state}>
                  <button
                    type="button"
                    className="pr-card-check-row cr-list-row"
                    disabled={c.state !== 'failed'}
                    aria-expanded={c.state === 'failed' ? Boolean(l) : undefined}
                    onClick={() => toggleCheck(c)}
                  >
                    <span className={`pr-card-dot pr-card-dot--${c.state}`} aria-hidden="true" />
                    <span className="pr-card-check-name cr-list-row__title">{c.name}</span>
                    <span className="pr-card-check-word">
                      {c.state === 'passed'
                        ? 'passed'
                        : c.state === 'failed'
                          ? 'failed'
                          : 'running'}
                    </span>
                    <span className="pr-card-check-time cr-list-row__fact">
                      {duration(c.durationMs)}
                    </span>
                  </button>
                  {c.state === 'failed' && l && (
                    <div className="pr-card-log" data-pr-log>
                      {l.error ? (
                        <p className="pr-card-muted">{l.error}</p>
                      ) : (
                        <pre className="pr-card-log-text">{l.log}</pre>
                      )}
                      {c.url && (
                        <Button
                          variant="ghost"
                          size="compact"
                          onClick={() => void openExternal(c.url!)}
                        >
                          Open the run on GitHub
                        </Button>
                      )}
                    </div>
                  )}
                </li>
              )
            })}
        </ul>
      )}

      {open && reviewersOpen && (
        <ul className="pr-card-reviewers" data-pr-reviewers aria-label="Reviewers">
          {reviewers.length === 0 && (
            <li className="pr-card-muted">Nobody has been asked to review yet.</li>
          )}
          {reviewers.map((r) => (
            <li key={r.login} className="pr-card-reviewer">
              <span className="cr-list-row__title">{person(r.login)}</span>
              <span className="pr-card-check-word">{REVIEWER_WORDS[r.state]}</span>
            </li>
          ))}
        </ul>
      )}

      <div className="pr-card-actions">
        {mainButton}
        {merged && onCleanUp && (
          <Button
            variant="filled"
            size="compact"
            data-pr-cleanup
            onClick={() => onCleanUp(sessionId)}
          >
            Clean up
          </Button>
        )}
        <span className="pr-card-spacer" />
        <Button variant="outlined" size="compact" onClick={() => void openExternal(pr.url)}>
          <GitHubGlyph size={13} />
          Open on GitHub
        </Button>
        <Button variant="outlined" size="compact" data-pr-slack onClick={() => void copySlack()}>
          <Icon name="Copy" size={13} />
          Copy Slack message
        </Button>
        {open && (
          <div ref={moreRef} className="pr-card-more">
            <IconButton
              icon="MoreHorizontal"
              label="More pull request actions"
              size={28}
              variant="ghost"
              onClick={() => setMoreOpen((v) => !v)}
            />
            <Popover
              open={moreOpen}
              onClose={() => setMoreOpen(false)}
              anchorRef={moreRef}
              placement="bottom-end"
              aria-label="Pull request actions"
            >
              <MenuItems
                onPicked={() => setMoreOpen(false)}
                items={[
                  ...(pr.isDraft
                    ? []
                    : [
                        {
                          label: 'Convert to draft',
                          icon: 'FilePen' as const,
                          onClick: () => void finish('draft')
                        }
                      ]),
                  {
                    label: 'Close pull request',
                    icon: 'CircleX' as const,
                    danger: true,
                    group: 'end',
                    onClick: () => void finish('close')
                  }
                ]}
              />
            </Popover>
          </div>
        )}
      </div>
      {draft !== null && (
        <div className="pr-card-draft" data-pr-draft>
          <textarea
            className="pr-card-draft-text"
            aria-label="Message to Claude"
            rows={6}
            autoFocus
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
          />
          <div className="pr-card-draft-actions">
            <Button variant="ghost" size="compact" onClick={() => setDraft(null)}>
              Cancel
            </Button>
            <Button
              variant="filled"
              size="compact"
              data-pr-send
              disabled={busy !== null || !draft.trim()}
              onClick={() => void sendFix()}
            >
              {busy === 'send' ? 'Sending…' : 'Send to Claude'}
            </Button>
          </div>
        </div>
      )}
      {merged && (
        <p className="pr-card-muted" data-pr-merged>
          {onCleanUp ? 'Clean up removes this session’s folder and branch.' : 'Merged.'}
          {ticked ? ` Ticked “${ticked}” on today’s list.` : ''}
        </p>
      )}
      {error && <p className="pr-card-error">{error}</p>}
    </section>
  )
}
