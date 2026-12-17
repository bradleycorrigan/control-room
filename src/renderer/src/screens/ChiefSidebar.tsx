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
import type { HandledRecord } from '../../../main/days'
import ThreadReplyBox from './ThreadReplyBox'
import type { ReviewGroup } from '../state/useReviewQueue'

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
  // A session with a thread reply and finished work is one card, whatever else it has.
  const groupOf = new Map(review.groups.map((g) => [g.sessionId, g]))
  const merged = new Map<string, { thread: ChiefMessage; group: ReviewGroup; props: Proposal[] }>()
  for (const m of threads) {
    const d = m.delivery
    const group = d && groupOf.get(d.sessionId)
    if (d && group && d.state !== 'failed')
      merged.set(d.sessionId, {
        thread: m,
        group,
        props: proposals.filter((p) => p.sessionId === d.sessionId)
      })
  }
  const card = (id: string): React.JSX.Element => {
    const x = merged.get(id)!
    return (
      <ChiefSessionCard key={`s-${id}`} thread={x.thread} group={x.group} proposals={x.props} />
    )
  }
  const seen = new Set<string>()
  const waiting = proposals.flatMap((p) => {
    const sid = p.sessionId
    if (!sid || !merged.has(sid))
      return [{ key: p.id, node: <ProposalMessage key={p.id} p={p} side /> }]
    if (seen.has(sid)) return []
    seen.add(sid)
    return [{ key: `s-${sid}`, node: card(sid) }]
  })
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
  const nothing = waiting.length === 0 && threadItems.length === 0 && toReview.groups.length === 0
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
          {waiting.length > 0 && (
            <SidebarSection id="chief-waiting" title="Waiting on you" count={waiting.length} first>
              <div className="chief-side-cards" role="list">
                {waiting.map((x) => x.node)}
              </div>
            </SidebarSection>
          )}
          {threadItems.length > 0 && (
            <SidebarSection
              id="chief-threads"
              title="Threads"
              count={threadItems.length}
              first={waiting.length === 0}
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
              first={waiting.length === 0 && threadItems.length === 0}
            >
              <ReviewList queue={toReview} onOpenBranch={onOpenBranch} />
            </SidebarSection>
          )}
          <ChiefDone
            rows={done}
            title={doneTitle}
            first={false}
          />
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
