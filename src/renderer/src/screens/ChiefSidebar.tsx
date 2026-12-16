import { Icon } from '../components/primitives'
import { SidebarPortal } from '../components/SidebarSlot'
import type { ReviewQueue } from '../state/useReviewQueue'
import type { ChiefMessage } from '../../../main/engine/chiefLogic'
import type { Proposal } from '../../../main/engine/proposals'
import { dayLabel } from '../lib/dayLabel'
import { SidebarSection } from './backlog/CycleSidebar'
import { ProposalMessage } from './ChiefProposals'
import { DeliveryThread } from './ChiefThread'
import ReviewList from './ReviewScreen'

/**
 * The Chief tab's sidebar, drawn into the frame's sidebar column like Tickets'
 * and Settings': the same sections, captions and counts, the same hide
 * toggle (⌘B) and resize handle.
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
  return (
    <SidebarPortal>
      <nav className="projects-rail chief-sidebar" aria-label="Chief sidebar">
        <div className="chief-sidebar-body">
          <SidebarSection id="chief-waiting" title="Waiting on you" count={proposals.length} first>
            {proposals.length === 0 ? (
              <p className="chief-side-empty">Nothing drafted. Ask the chief for something.</p>
            ) : (
              <div className="chief-screen-cards" role="list">
                {proposals.map((p) => (
                  <ProposalMessage key={p.id} p={p} />
                ))}
              </div>
            )}
          </SidebarSection>
          <SidebarSection id="chief-threads" title="Threads" count={threads.length}>
            {threads.length === 0 ? (
              <p className="chief-side-empty">No threads with sessions yet.</p>
            ) : (
              <div className="chief-screen-cards">
                {threads.map((m) => (
                  <DeliveryThread key={m.id} message={m} />
                ))}
              </div>
            )}
          </SidebarSection>
          <SidebarSection id="chief-review" title="To review" count={review.groups.length}>
            <ReviewList queue={review} onOpenBranch={onOpenBranch} />
          </SidebarSection>
          {previous.length > 0 && (
            <SidebarSection id="chief-previous" title="Previous days">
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
                        <Icon name="CalendarClock" size={16} />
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
