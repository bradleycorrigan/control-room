import { GitHubGlyph } from '../screens/backlogGlyphs'
import { useEffect, useRef, useState } from 'react'
import type { LiveSession } from '../../../main/store/types'
import type { LinkedPullRequest } from '../../../main/exec/pullRequests'
import {
  getShipInfo,
  pushSessionBranch,
  markPullRequestReady,
  getPullRequestStatus,
  convertPullRequestToDraft,
  closePullRequest,
  mergePullRequest,
  type MergeMethod,
  type PrStatusResult,
  type ShipInfo
} from '../api-sessions'
import {
  getSessionPullRequest,
  getSessionTicketLinks,
  loadJiraBoard,
  addJiraComment,
  moveJiraIssue,
  openExternal,
  type PullRequestInfo,
  type JiraBoardData,
  type JiraIssue
} from '../api'
import { Button, Icon, IconButton, Modal, Popover, Skeleton } from './primitives'
import PrStatusStrip from './PrStatusStrip'
import { useShowDelay } from '../lib/useShowDelay'
import { MenuItems } from './MenuItems'
import './ship-panel.css'
import type { PushToast } from '../state/useToasts'

interface Props {
  session: LiveSession
  branch: string
  ticketKey: string | null
  jiraReady: boolean
  onClose: () => void
  onOpenDiff: () => void
  pushToast?: PushToast
  /**
   * A pull request the agent opened somewhere other than this session's own
   * branch (usually another repo). The panel is then about that PR: no commits
   * to review or push, since they live in a checkout this session doesn't own.
   */
  linkedPr?: LinkedPullRequest
  /** Shown before a linked PR's number when it's in a repo other than the project's. */
  linkedRepo?: string
}

type ButtonState = 'idle' | 'busy' | 'done' | 'error'

/**
 * A step's number, which turns into a tick once that step is done. The key
 * swap remounts the badge, so the change plays its short entrance once.
 */
function StepBadge({ n, done }: { n: number; done: boolean }): React.JSX.Element {
  return done ? (
    <span key="done" className="ship-panel-step ship-panel-step--done" role="img" aria-label="Done">
      <Icon name="Check" size={11} strokeWidth={2.25} />
    </span>
  ) : (
    <span key="number" className="ship-panel-step">
      {n}
    </span>
  )
}

/**
 * A pull request's panel, opened from its pill in the session header (or the
 * "Open pull request" pill before there is one): review, open the PR, tell
 * Jira, tell Slack — one panel instead of four separate places to remember.
 * Each PR pill opens its own, so a session with several PRs gets one each.
 * Every
 * section only appears once it has something real to do (CLAUDE.md: a
 * control exists only if it works) — no Jira section on an unlinked
 * session, no Slack section without a Slack link on the ticket.
 */
export default function ShipPanel({
  session,
  branch,
  ticketKey: propTicketKey,
  jiraReady,
  onClose,
  onOpenDiff,
  pushToast,
  linkedPr,
  linkedRepo
}: Props): React.JSX.Element {
  const recordId = session.record!.id

  // A linked PR's panel starts with everything it will ever load; the panel
  // is keyed on the PR, so a different one mounts a fresh panel.
  const [info, setInfo] = useState<ShipInfo | null | undefined>(linkedPr ? null : undefined)
  const [existingPr, setExistingPr] = useState<PullRequestInfo | null | undefined>(() =>
    linkedPr
      ? {
          number: linkedPr.number,
          url: linkedPr.url,
          title: linkedPr.title ?? `${linkedPr.repository} #${linkedPr.number}`,
          state: linkedPr.state ?? 'OPEN',
          isDraft: linkedPr.isDraft
        }
      : undefined
  )
  const [board, setBoard] = useState<JiraBoardData | null>(null)
  // The header's own ticketKey (useTicketKey in SessionDetail) only refetches
  // on recordId/title/branch/ticketRefresh — linking a ticket while the panel
  // is open doesn't touch any of those, so it can go stale under this panel.
  // Fetch the link ourselves on mount, same as HandoffNoteDialog, and prefer
  // it; fall back to the prop for a key found in the title or branch instead
  // of a stored link.
  const [linkedTicketKey, setLinkedTicketKey] = useState<string | null | undefined>(undefined)
  useEffect(() => {
    let cancelled = false
    void getSessionTicketLinks().then((links) => {
      if (!cancelled) setLinkedTicketKey(links[recordId] ?? null)
    })
    return () => {
      cancelled = true
    }
  }, [recordId])
  const ticketKey =
    linkedTicketKey !== undefined ? (linkedTicketKey ?? propTicketKey) : propTicketKey

  useEffect(() => {
    // A PR in another repo: what gh said about it is all there is (initial state above).
    if (linkedPr) return
    let cancelled = false
    void Promise.all([getShipInfo(recordId), getSessionPullRequest(recordId)]).then(
      ([shipInfo, pr]) => {
        if (cancelled) return
        setInfo(shipInfo)
        setExistingPr(pr)
      }
    )
    return () => {
      cancelled = true
    }
  }, [recordId, linkedPr])

  useEffect(() => {
    if (!ticketKey || !jiraReady) return
    let cancelled = false
    void loadJiraBoard().then((r) => {
      if (!cancelled && r.ok) setBoard(r.value)
    })
    return () => {
      cancelled = true
    }
  }, [ticketKey, jiraReady])

  const issue: JiraIssue | null = ticketKey
    ? (board?.issues.find((i) => i.key === ticketKey) ?? null)
    : null

  // With a pull request already open: push new commits to it, take it out
  // of draft.
  const [prAction, setPrAction] = useState<'push' | 'ready' | 'draft' | 'merge' | 'close' | null>(
    null
  )
  const [prActionError, setPrActionError] = useState<string | null>(null)
  const pushToPr = async (): Promise<void> => {
    setPrAction('push')
    setPrActionError(null)
    const result = await pushSessionBranch(recordId)
    setPrAction(null)
    if (!result.ok) return setPrActionError(result.error ?? 'Could not push.')
    setInfo((cur) => (cur ? { ...cur, unpushed: 0 } : cur))
    pushToast?.('Pushed to the pull request.')
  }
  const markReady = async (): Promise<void> => {
    if (!existingPr) return
    setPrAction('ready')
    setPrActionError(null)
    const result = await markPullRequestReady(
      recordId,
      linkedPr ? existingPr.url : existingPr.number
    )
    setPrAction(null)
    if (!result.ok) return setPrActionError(result.error ?? 'Could not mark it ready.')
    setExistingPr({ ...existingPr, isDraft: false })
    pushToast?.('Marked ready for review.')
  }

  // Merge, close, back to draft. Merge shows only when GitHub would take it;
  // otherwise the line beside the buttons says why not.
  const prRef = existingPr ? (linkedPr ? existingPr.url : existingPr.number) : null
  const [mergeStatus, setMergeStatus] = useState<Extract<
    PrStatusResult,
    { ok: true }
  >['value'] | null>(null)
  const openNow = existingPr?.state === 'OPEN'
  // Asked when the panel opens and whenever the PR changes, then every 30
  // seconds while it stays open. A failed refresh keeps what it last knew.
  useEffect(() => {
    if (prRef === null || !openNow) return
    let cancelled = false
    const refresh = (): void => {
      void getPullRequestStatus(recordId, prRef).then((r) => {
        if (cancelled) return
        if (r.ok) setMergeStatus(r.value)
      })
    }
    refresh()
    const timer = setInterval(refresh, 30_000)
    return () => {
      cancelled = true
      clearInterval(timer)
    }
  }, [recordId, prRef, openNow, existingPr?.isDraft, info?.unpushed])
  const [confirming, setConfirming] = useState<'merge' | 'close' | null>(null)
  const [deleteBranch, setDeleteBranch] = useState(true)
  const [prMenuOpen, setPrMenuOpen] = useState(false)
  const prMenuAnchor = useRef<HTMLDivElement>(null)
  const mergeVerb: Record<MergeMethod, string> = {
    squash: 'Squash and merge',
    merge: 'Merge',
    rebase: 'Rebase and merge'
  }
  const toDraft = async (): Promise<void> => {
    if (!existingPr || prRef === null) return
    setPrAction('draft')
    setPrActionError(null)
    const result = await convertPullRequestToDraft(recordId, prRef)
    setPrAction(null)
    if (!result.ok) return setPrActionError(result.error ?? 'Could not convert it to a draft.')
    setExistingPr({ ...existingPr, isDraft: true })
    pushToast?.('Back to draft.')
  }
  const finish = async (kind: 'merge' | 'close'): Promise<void> => {
    if (!existingPr || prRef === null) return
    if (kind === 'merge' && !mergeStatus?.method) return
    setPrAction(kind)
    setPrActionError(null)
    const result =
      kind === 'merge'
        ? await mergePullRequest(recordId, prRef, mergeStatus!.method!, deleteBranch)
        : await closePullRequest(recordId, prRef, deleteBranch)
    setPrAction(null)
    if (!result.ok)
      return setPrActionError(
        result.error ?? (kind === 'merge' ? 'Could not merge it.' : 'Could not close it.')
      )
    setConfirming(null)
    setExistingPr({ ...existingPr, state: kind === 'merge' ? 'MERGED' : 'CLOSED' })
    const what = `${kind === 'merge' ? 'Merged' : 'Closed'} #${existingPr.number}`
    pushToast?.(
      result.branchError ?? (deleteBranch ? `${what} and deleted its branch.` : `${what}.`)
    )
  }

  const projectKey = ticketKey?.split('-')[0] ?? null
  const reviewStatus =
    projectKey && board
      ? (board.projectStatuses[projectKey]?.find((s) => /review/i.test(s)) ?? null)
      : null

  const [commentState, setCommentState] = useState<ButtonState>('idle')
  const [commentError, setCommentError] = useState<string | null>(null)
  const handleComment = async (): Promise<void> => {
    if (!ticketKey || !existingPr) return
    setCommentState('busy')
    // An internal note: the team sees it, a service desk's requester doesn't.
    const result = await addJiraComment(ticketKey, `PR ready for review: ${existingPr.url}`, true)
    if (result.ok) setCommentState('done')
    else {
      setCommentState('error')
      setCommentError(result.error)
    }
  }

  const [moveState, setMoveState] = useState<ButtonState>('idle')
  const [moveError, setMoveError] = useState<string | null>(null)
  const handleMove = async (): Promise<void> => {
    if (!ticketKey || !reviewStatus) return
    setMoveState('busy')
    const result = await moveJiraIssue(ticketKey, reviewStatus)
    if (result.ok) setMoveState('done')
    else {
      setMoveState('error')
      setMoveError(result.error)
    }
  }

  const slackLink =
    issue?.links.find((l) => /slack/i.test(l.title) || /slack\.com/i.test(l.url)) ?? null

  const [copied, setCopied] = useState(false)
  const handleCopyMessage = async (): Promise<void> => {
    if (!existingPr) return
    try {
      // The way review requests go out in Slack: the PR's title, then its
      // changes link on the next line.
      await navigator.clipboard.writeText(
        `:github: ${existingPr.title}\n:pr-arrow: ${existingPr.url}/changes`
      )
      setCopied(true)
      pushToast?.('Message copied.')
    } catch {
      pushToast?.('Could not copy - try selecting the text by hand.')
    }
  }

  const commits = info?.git?.commits ?? []
  const loadingReview = info === undefined
  const showReviewSkeleton = useShowDelay(loadingReview)
  const showPrSkeleton = useShowDelay(existingPr === undefined)
  const showStripSkeleton = useShowDelay(openNow && mergeStatus === null)
  // Only an OPEN pull request means "already exists" — a CLOSED or MERGED one
  // for this branch shouldn't hide the create form or block a new one.
  const openPr = existingPr && existingPr.state === 'OPEN' ? existingPr : null
  const prStateLabel: Record<string, string> = { CLOSED: 'Closed', MERGED: 'Merged' }

  // When each step counts as done, from the state the panel already has.
  const [diffOpened, setDiffOpened] = useState(false)
  const showReview = !linkedPr
  const reviewDone = commits.length > 0 && (info?.unpushed === 0 || diffOpened)
  const prDone =
    Boolean(existingPr && (existingPr.state === 'OPEN' || existingPr.state === 'MERGED')) &&
    (Boolean(linkedPr) || info?.unpushed === 0)
  const showJira = Boolean(ticketKey && jiraReady)
  const jiraDone = commentState === 'done' || moveState === 'done'
  // Copying the review message doesn't need a ticket: it's just the PR's
  // title and link. The ticket only adds the thread to post it in.
  const showSlack = Boolean(slackLink || existingPr)
  const slackDone = copied
  const allDone =
    (!showReview || reviewDone) && prDone && (!showJira || jiraDone) && (!showSlack || slackDone)
  // Steps are numbered by what's shown, so a linked PR's panel starts at 1.
  const stepNumber = {
    review: 1,
    pr: showReview ? 2 : 1,
    jira: showReview ? 3 : 2,
    slack: (showReview ? 3 : 2) + (showJira ? 1 : 0)
  }
  const prName = existingPr
    ? `${linkedRepo ? `${linkedRepo} ` : ''}PR #${existingPr.number}`
    : 'New pull request'
  // Once every step shown is done, the panel says so until it closes, even
  // if something later (a new commit) would undo a step.
  const [shipped, setShipped] = useState(false)
  if (allDone && !shipped) setShipped(true)

  return (
    <Modal
      title={shipped ? 'Shipped' : existingPr === undefined && !linkedPr ? 'Pull request' : prName}
      glyph={
        shipped ? (
          <Icon name="Check" size={20} className="ship-panel-shipped-icon" />
        ) : (
          <GitHubGlyph size={18} />
        )
      }
      className={`ship-panel${shipped ? ' ship-panel--shipped' : ''}`}
      trapFocus
      onClose={onClose}
    >
      <div className="ship-panel-main">
        {/* What GitHub says about it now: checks, review, mergeability. */}
        {openNow && mergeStatus && <PrStatusStrip chips={mergeStatus.chips} />}
        {openNow && !mergeStatus && showStripSkeleton && (
          <div className="ship-panel-strip" aria-hidden="true">
            <Skeleton shape="row" height={24} width={88} />
            <Skeleton shape="row" height={24} width={72} />
            <Skeleton shape="row" height={24} width={104} />
          </div>
        )}
          {/* 1. Review — this branch's commits; a linked PR's live elsewhere. */}
          {showReview && (
            <section className="ship-panel-section">
              <h3 className="ship-panel-section-title">
                <StepBadge n={stepNumber.review} done={reviewDone} />
                Review
              </h3>
              {loadingReview ? (
                showReviewSkeleton ? (
                  <div className="ship-panel-skeleton" aria-busy="true" aria-label="Loading commits">
                    <Skeleton shape="row" height={18} />
                    <Skeleton shape="row" height={18} width="80%" />
                    <Skeleton shape="row" height={28} width={96} />
                  </div>
                ) : null
              ) : (
                <>
                  <div className="ship-panel-commits">
                    {commits.length === 0 ? (
                      <p className="ship-panel-muted">
                        {session.record?.detached
                          ? `No commits yet. This session started from ${branch} and isn't on a branch of its own yet.`
                          : `No commits yet on ${branch}.`}
                      </p>
                    ) : (
                      commits.map((c) => (
                        <div key={c.sha} className="ship-panel-commit">
                          <span className="ship-panel-commit-sha">{c.sha}</span>
                          <span className="ship-panel-commit-subject">{c.subject}</span>
                        </div>
                      ))
                    )}
                  </div>
                  <div className="ship-panel-inline">
                    <Button
                      variant="outlined"
                      size="compact"
                      onClick={() => {
                        setDiffOpened(true)
                        onOpenDiff()
                      }}
                    >
                      View diff
                    </Button>
                    {info?.git && info.git.filesChanged > 0 && (
                      <p className="ship-panel-diffstat">
                        {info.git.filesChanged} file{info.git.filesChanged === 1 ? '' : 's'}{' '}
                        changed, <span className="ship-panel-add">+{info.git.added}</span>{' '}
                        <span className="ship-panel-remove">−{info.git.removed}</span>
                      </p>
                    )}
                  </div>
                </>
              )}
            </section>
          )}

          {/* 2. Pull request */}
          <section className="ship-panel-section">
            <h3 className="ship-panel-section-title">
              <StepBadge n={stepNumber.pr} done={prDone} />
              Pull request
            </h3>
            {existingPr === undefined ? (
              showPrSkeleton ? (
                <div
                  className="ship-panel-skeleton"
                  aria-busy="true"
                  aria-label="Checking for an existing pull request"
                >
                  <Skeleton shape="row" height={20} width="70%" />
                  <Skeleton shape="row" height={28} width={180} />
                </div>
              ) : null
            ) : (
              <>
                {existingPr && (
                  <div className="ship-panel-pr-existing">
                    <a
                      href={existingPr.url}
                      onClick={(e) => {
                        e.preventDefault()
                        void openExternal(existingPr.url)
                      }}
                    >
                      <span className="ship-panel-pr-number">#{existingPr.number}</span>
                      {existingPr.title}
                    </a>
                    <span className="ship-panel-pr-state">
                      {existingPr.isDraft
                        ? 'Draft'
                        : existingPr.state === 'OPEN'
                          ? 'Open'
                          : (prStateLabel[existingPr.state] ?? existingPr.state)}
                    </span>
                  </div>
                )}
                {openPr && confirming && (
                  <div className="ship-panel-pr-confirm" role="group" aria-label="Confirm">
                    <span className="ship-panel-pr-confirm-text">
                      {confirming === 'merge'
                        ? `${mergeVerb[mergeStatus?.method ?? 'merge']} #${openPr.number}?`
                        : `Close #${openPr.number} without merging?`}
                    </span>
                    <label className="ship-panel-check">
                      <input
                        type="checkbox"
                        checked={deleteBranch}
                        onChange={(e) => setDeleteBranch(e.target.checked)}
                      />
                      Delete branch
                    </label>
                    <span className="ship-panel-pr-confirm-buttons">
                      <Button
                        variant="ghost"
                        size="compact"
                        onClick={() => setConfirming(null)}
                        disabled={prAction !== null}
                      >
                        Cancel
                      </Button>
                      <Button
                        variant={confirming === 'merge' ? 'filled' : 'outlined'}
                        size="compact"
                        className={confirming === 'close' ? 'ship-panel-danger' : undefined}
                        onClick={() => void finish(confirming)}
                        disabled={prAction !== null}
                      >
                        {prAction === 'merge'
                          ? 'Merging…'
                          : prAction === 'close'
                            ? 'Closing…'
                            : confirming === 'merge'
                              ? mergeVerb[mergeStatus?.method ?? 'merge']
                              : 'Close pull request'}
                      </Button>
                    </span>
                    {prActionError && <p className="ship-panel-error">{prActionError}</p>}
                  </div>
                )}
                {openPr && !confirming && (
                  <div className="ship-panel-pr-actions">
                    {!linkedPr && (info?.unpushed ?? 0) > 0 && (
                      <Button
                        size="compact"
                        onClick={() => void pushToPr()}
                        disabled={prAction !== null}
                      >
                        {prAction === 'push'
                          ? 'Pushing…'
                          : `Push ${info!.unpushed} new commit${info!.unpushed === 1 ? '' : 's'}`}
                      </Button>
                    )}
                    {openPr.isDraft && (
                      <Button
                        variant="outlined"
                        size="compact"
                        onClick={() => void markReady()}
                        disabled={prAction !== null}
                      >
                        {prAction === 'ready' ? 'Marking ready…' : 'Mark ready for review'}
                      </Button>
                    )}
                    {/* Never with commits still to push: they'd be left out. */}
                    {!openPr.isDraft &&
                      mergeStatus?.method &&
                      (linkedPr || (info !== undefined && (info?.unpushed ?? 0) === 0)) && (
                        <Button
                          variant="filled"
                          size="compact"
                          onClick={() => {
                            setPrActionError(null)
                            setConfirming('merge')
                          }}
                          disabled={prAction !== null || Boolean(mergeStatus.blocked)}
                          aria-describedby={
                            mergeStatus.blocked ? 'ship-panel-merge-reason' : undefined
                          }
                        >
                          <Icon name="GitMerge" size={13} />
                          Merge
                        </Button>
                      )}
                    <Button
                      variant="outlined"
                      size="compact"
                      onClick={() => void openExternal(openPr.url)}
                    >
                      <GitHubGlyph size={13} />
                      Open in GitHub
                    </Button>
                    <div className="ship-panel-pr-more" ref={prMenuAnchor}>
                      <IconButton
                        icon="MoreHorizontal"
                        label="More pull request actions"
                        size={28}
                        variant="ghost"
                        onClick={() => setPrMenuOpen((v) => !v)}
                      />
                      <Popover
                        open={prMenuOpen}
                        onClose={() => setPrMenuOpen(false)}
                        anchorRef={prMenuAnchor}
                        placement="bottom-end"
                        aria-label="Pull request actions"
                      >
                        <MenuItems
                          onPicked={() => setPrMenuOpen(false)}
                          items={[
                            ...(openPr.isDraft
                              ? []
                              : [
                                  {
                                    label: 'Convert to draft',
                                    icon: 'FilePen' as const,
                                    onClick: () => void toDraft()
                                  }
                                ]),
                            {
                              label: 'Close pull request…',
                              icon: 'CircleX' as const,
                              danger: true,
                              group: 'end',
                              onClick: () => {
                                setPrActionError(null)
                                setConfirming('close')
                              }
                            }
                          ]}
                        />
                      </Popover>
                    </div>
                    {prAction === 'draft' ? (
                      <span className="ship-panel-muted">Converting to draft…</span>
                    ) : !openPr.isDraft && mergeStatus?.blocked ? (
                      <span id="ship-panel-merge-reason" className="ship-panel-muted">
                        {mergeStatus.blocked}
                      </span>
                    ) : (
                      !linkedPr &&
                      info?.unpushed === 0 &&
                      !openPr.isDraft &&
                      !mergeStatus?.method && (
                        <span className="ship-panel-muted">
                          Up to date with your latest commit.
                        </span>
                      )
                    )}
                    {prActionError && <p className="ship-panel-error">{prActionError}</p>}
                  </div>
                )}
                {existingPr && !openPr && (
                  <div className="ship-panel-pr-actions">
                    <Button
                      variant="outlined"
                      size="compact"
                      onClick={() => void openExternal(existingPr.url)}
                    >
                      <GitHubGlyph size={13} />
                      Open in GitHub
                    </Button>
                  </div>
                )}
                {!existingPr && (
                  <p className="ship-panel-muted">
                    No pull request for this branch yet. Ask Claude to open one.
                  </p>
                )}
              </>
            )}
          </section>

          {/* 3. Jira */}
          {showJira && (
            <section className="ship-panel-section">
              <h3 className="ship-panel-section-title">
                <StepBadge n={stepNumber.jira} done={jiraDone} />
                Jira
              </h3>
              <div className="ship-panel-jira-row">
                <Button
                  variant="outlined"
                  size="compact"
                  disabled={!existingPr || commentState === 'busy' || commentState === 'done'}
                  title={
                    !existingPr ? 'Open the pull request to add its link as a note.' : undefined
                  }
                  onClick={() => void handleComment()}
                >
                  {commentState === 'busy'
                    ? 'Adding note…'
                    : commentState === 'done'
                      ? 'Note added'
                      : 'Add internal note with the PR link'}
                </Button>
                {reviewStatus && (
                  <Button
                    variant="outlined"
                    size="compact"
                    disabled={moveState === 'busy' || moveState === 'done'}
                    onClick={() => void handleMove()}
                  >
                    {moveState === 'busy'
                      ? 'Moving…'
                      : moveState === 'done'
                        ? `Moved to ${reviewStatus}`
                        : `Move to ${reviewStatus}`}
                  </Button>
                )}
              </div>
              {commentState === 'error' && <p className="ship-panel-error">{commentError}</p>}
              {moveState === 'error' && <p className="ship-panel-error">{moveError}</p>}
            </section>
          )}

          {/* 4. Slack */}
          {showSlack && (
            <section className="ship-panel-section">
              <h3 className="ship-panel-section-title">
                <StepBadge n={stepNumber.slack} done={slackDone} />
                Slack
              </h3>
              <div className="ship-panel-jira-row">
                {slackLink && (
                  <Button
                    variant="outlined"
                    size="compact"
                    onClick={() => void openExternal(slackLink.url)}
                  >
                    Open Slack thread
                  </Button>
                )}
                <Button
                  variant="outlined"
                  size="compact"
                  disabled={!existingPr}
                  onClick={() => void handleCopyMessage()}
                >
                  Copy message
                </Button>
              </div>
            </section>
          )}
      </div>
    </Modal>
  )
}
