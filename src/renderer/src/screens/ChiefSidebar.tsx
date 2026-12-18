import { useState } from 'react'
import { IconButton, StatusDot } from '../components/primitives'
import { SidebarPortal } from '../components/SidebarSlot'
import type { ReviewQueue } from '../state/useReviewQueue'
import type { ChiefMessage } from '../../../main/engine/chiefLogic'
import type { Proposal } from '../../../main/engine/proposals'
import type { SessionStatus } from '../../../main/store/types'
import { useChiefUi } from '../state/useChief'
import { dayLabel } from '../lib/dayLabel'
import { deliveryLine, deliveryTitle, isGone } from '../lib/deliveryLine'
import { SidebarSection } from '../components/SidebarSection'
import ChiefSays from './ChiefSays'
import ChiefQuote from './ChiefQuote'
import ChiefActions, { type ChiefAction } from './ChiefActions'
import { ProposalMessage } from './ChiefProposals'
import ReviewList from './ReviewScreen'
import ChiefSessionCard from './ChiefSessionCard'
import ChiefDone from './ChiefDone'
import ChiefUpdates from './ChiefUpdates'
import ChiefBatchCard from './ChiefBatchCard'
import { batchProposals } from '../lib/batchProposals'
import { pendingIds, useBatchRuns, useSplitIds } from './batchRuns'
import type { HandledRecord } from '../../../main/days'
import ThreadReplyBox from './ThreadReplyBox'
import { mergeSessionCards } from '../lib/sessionCards'

/** A thread whose session is gone: one quiet row. Nothing to reply to or open. */
function DeadThread({ m }: { m: ChiefMessage }): React.JSX.Element | null {
  const d = m.delivery
  if (!d) return null
  return (
    <div className="chief-dead" role="listitem" data-chief-thread-row={d.sessionId} data-dead>
      <StatusDot status="errored" size={8} aria-label="undeliverable" />
      <span className="chief-dead-text">
        <span className="chief-dead-name">{deliveryTitle(d)}</span>
        <span className="chief-dead-why">{deliveryLine(d)}</span>
      </span>
      <IconButton
        icon="X"
        label="Dismiss"
        size={28}
        variant="ghost"
        className="chief-dead-x"
        data-chief-thread-dismiss
        onClick={() => void window.api.invoke('delivery:dismissThread', d.sessionId)}
      />
    </div>
  )
}

function ThreadCard({ m }: { m: ChiefMessage }): React.JSX.Element | null {
  const ui = useChiefUi()
  const d = m.delivery
  const [replying, setReplying] = useState(false)
  const [draft, setDraft] = useState('')
  if (!d) return null
  const live = ui.sessions.find((s) => s.record?.id === d.sessionId)
  const status = (live?.status ?? 'stopped') as SessionStatus
  const openSession = (): void => ui.openSessionKey(live?.key ?? `record:${d.sessionId}`)
  const resume = d.state === 'failed' && d.canResume
  const title = deliveryTitle(d)
  const send = (): void => {
    const text = draft.trim()
    if (!text) return
    setDraft('')
    setReplying(false)
    void window.api.invoke('delivery:send', d.sessionId, text)
  }
  const actions: ChiefAction[] = [
    resume
      ? {
          label: 'Resume and send',
          primary: true,
          onClick: () => {
            void window.api
              .invoke('sessions:resume', d.sessionId)
              .then(() => window.api.invoke('delivery:retry', m.id))
          },
          attrs: { 'data-chief-resume': true }
        }
      : {
          label: 'Reply',
          primary: true,
          outlined: true,
          onClick: () => setReplying(true),
          attrs: { 'data-chief-thread-reply': true }
        },
    {
      label: 'Open session',
      extra: true,
      onClick: openSession,
      attrs: { 'data-chief-open-session': true }
    }
  ]
  return (
    <ChiefSays
      at={m.at}
      dot={status}
      title={title}
      what={deliveryLine(d)}
      time={false}
      boxed
      onOpenTitle={openSession}
      role="listitem"
      data-chief-thread-row={d.sessionId}
    >
      <ChiefQuote text={d.state === 'replied' && d.reply ? d.reply : m.text} />
      {replying ? (
        <ThreadReplyBox
          title={title}
          draft={draft}
          setDraft={setDraft}
          send={send}
          cancel={() => setReplying(false)}
        />
      ) : (
        <ChiefActions actions={actions} menuLabel={`More for ${title}`} />
      )}
    </ChiefSays>
  )
}

/**
 * The Chief tab's sidebar, drawn into the frame's sidebar column like Tickets'
 * and Settings': the same sections, captions and counts, the same hide
 * toggle (⌘B) and resize handle. Each item is a card with its own buttons.
 */
export default function ChiefSidebar({
  proposals,
  threads,
  review,
  onOpenBranch,
  previous,
  viewing,
  onView,
  done,
  doneTitle
}: {
  proposals: Proposal[]
  threads: ChiefMessage[]
  review: ReviewQueue
  onOpenBranch: (sessionId: string) => boolean
  /** Earlier days' conversations, newest first. */
  previous: { day: string; claudeSessionId: string }[]
  /** The earlier day on show, if any. */
  viewing: string | null
  onView: (claudeSessionId: string | null) => void
  /** What the chief's cards came to on the day shown, newest first. */
  done: HandledRecord[]
  doneTitle: string
}): React.JSX.Element {
  const merged = mergeSessionCards(threads, proposals, review.groups)
  const card = (id: string): React.JSX.Element => {
    const x = merged.get(id)!
    return (
      <ChiefSessionCard key={`s-${id}`} thread={x.thread} group={x.group} proposals={x.props} />
    )
  }
  // Many cards of one action, made in one go, are one batch card; a run's own card holds its rows until it ends.
  const runs = useBatchRuns()
  const split = useSplitIds()
  const running = pendingIds(runs)
  const batched = batchProposals(
    proposals,
    (p) => split.has(p.id) || running.has(p.id) || merged.has(p.sessionId ?? '')
  )
  const rest = batched.rest.filter((p) => !running.has(p.id))
  const runNodes = runs.map((r) => <ChiefBatchCard key={r.key} run={r} />)
  const seen = new Set<string>()
  const waiting = rest.flatMap((p) => {
    const sid = p.sessionId
    if (!sid || !merged.has(sid))
      return [{ key: p.id, node: <ProposalMessage key={p.id} p={p} side /> }]
    if (seen.has(sid)) return []
    seen.add(sid)
    return [{ key: `s-${sid}`, node: card(sid) }]
  })
  const batchNodes = batched.batches.map((b) => <ChiefBatchCard key={b.key} batch={b} />)
  // Each batch counts once, however many cards it holds.
  const waitingCount = batchNodes.length + waiting.length
  const threadItems = threads.flatMap((m) => {
    const sid = m.delivery?.sessionId
    if (sid && merged.has(sid)) {
      if (seen.has(sid)) return []
      seen.add(sid)
      return [{ key: `s-${sid}`, node: card(sid) }]
    }
    return [
      {
        key: m.id,
        node:
          m.delivery && isGone(m.delivery) ? (
            <DeadThread key={m.id} m={m} />
          ) : (
            <ThreadCard key={m.id} m={m} />
          )
      }
    ]
  })
  const toReview = { ...review, groups: review.groups.filter((g) => !merged.has(g.sessionId)) }
  const nothing =
    waitingCount === 0 &&
    runs.length === 0 &&
    threadItems.length === 0 &&
    toReview.groups.length === 0
  return (
    <SidebarPortal>
      <nav className="projects-rail chief-sidebar" aria-label="Chief sidebar">
        <div className="chief-sidebar-body">
          {nothing && (
            <SidebarSection id="chief-waiting-empty" title="Waiting on you" fold={false} first>
              <p className="sidebar-empty" data-chief-side-empty>
                Nothing waiting
              </p>
            </SidebarSection>
          )}
          {(waitingCount > 0 || runs.length > 0) && (
            <SidebarSection
              id="chief-waiting"
              title="Waiting on you"
              count={waitingCount > 0 ? waitingCount : undefined}
              first
            >
              <div className="chief-side-cards" role="list">
                {runNodes}
                {batchNodes}
                {waiting.map((x) => x.node)}
              </div>
            </SidebarSection>
          )}
          {threadItems.length > 0 && (
            <SidebarSection
              id="chief-threads"
              title="Threads"
              count={threadItems.length}
              first={waitingCount === 0}
            >
              <div className="chief-side-cards" role="list">
                {threadItems.map((x) => x.node)}
              </div>
            </SidebarSection>
          )}
          {toReview.groups.length > 0 && (
            <SidebarSection
              id="chief-review"
              title="To review"
              count={toReview.groups.length}
              first={waitingCount === 0 && threadItems.length === 0}
            >
              <ReviewList queue={toReview} onOpenBranch={onOpenBranch} />
            </SidebarSection>
          )}
          <ChiefUpdates />
          <ChiefDone rows={done} title={doneTitle} first={false} />
          {previous.length > 0 && (
            <SidebarSection id="chief-previous" title="Previous days" defaultFolded>
              <div className="projects-rail-items chief-previous">
                {previous.map((p) => {
                  const selected = viewing === p.claudeSessionId
                  return (
                    <button
                      key={p.claudeSessionId}
                      type="button"
                      className={`projects-rail-item${selected ? ' projects-rail-item-selected' : ''}`}
                      aria-current={selected ? 'page' : undefined}
                      data-chief-previous={p.day}
                      onClick={() => onView(selected ? null : p.claudeSessionId)}
                    >
                      <span className="projects-rail-label-wrapper">
                        <span className="projects-rail-label">{dayLabel(p.day)}</span>
                      </span>
                    </button>
                  )
                })}
              </div>
            </SidebarSection>
          )}
        </div>
      </nav>
    </SidebarPortal>
  )
}
