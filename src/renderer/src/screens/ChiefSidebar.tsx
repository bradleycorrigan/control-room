import { useState } from 'react'
import { Button, IconButton, StatusDot } from '../components/primitives'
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
        <>
          <textarea
            className="chief-quote-edit"
            data-chief-thread-input
            aria-label={`Reply to ${title}`}
            placeholder={`Reply to ${title}`}
            autoFocus
            rows={2}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault()
                send()
              }
            }}
          />
          <div className="chief-item-actions">
            <Button
              variant="filled"
              size="compact"
              data-chief-thread-send
              disabled={!draft.trim()}
              onClick={send}
            >
              Send
            </Button>
            <Button variant="ghost" size="compact" onClick={() => setReplying(false)}>
              Cancel
            </Button>
          </div>
        </>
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
  onView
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
}): React.JSX.Element {
  const nothing = proposals.length === 0 && threads.length === 0 && review.groups.length === 0
  return (
    <SidebarPortal>
      <nav className="projects-rail chief-sidebar" aria-label="Chief sidebar">
        <div className="chief-sidebar-body">
          {nothing && (
            <p className="sidebar-empty" data-chief-side-empty>
              Nothing waiting
            </p>
          )}
          {proposals.length > 0 && (
            <SidebarSection
              id="chief-waiting"
              title="Waiting on you"
              count={proposals.length}
              first
            >
              <div className="chief-side-cards" role="list">
                {proposals.map((p) => (
                  <ProposalMessage key={p.id} p={p} side />
                ))}
              </div>
            </SidebarSection>
          )}
          {threads.length > 0 && (
            <SidebarSection
              id="chief-threads"
              title="Threads"
              count={threads.length}
              first={proposals.length === 0}
            >
              <div className="chief-side-cards" role="list">
                {threads.map((m) =>
                  m.delivery && isGone(m.delivery) ? (
                    <DeadThread key={m.id} m={m} />
                  ) : (
                    <ThreadCard key={m.id} m={m} />
                  )
                )}
              </div>
            </SidebarSection>
          )}
          {review.groups.length > 0 && (
            <SidebarSection
              id="chief-review"
              title="To review"
              count={review.groups.length}
              first={proposals.length === 0 && threads.length === 0}
            >
              <ReviewList queue={review} onOpenBranch={onOpenBranch} />
            </SidebarSection>
          )}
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
