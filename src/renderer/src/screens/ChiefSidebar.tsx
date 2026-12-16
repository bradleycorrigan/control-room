import { Icon } from '../components/primitives'
import { SidebarPortal } from '../components/SidebarSlot'
import type { ReviewQueue } from '../state/useReviewQueue'
import type { ChiefMessage, Delivery } from '../../../main/engine/chiefLogic'
import { isEditable, primaryLabel, type Proposal } from '../../../main/engine/proposals'
import type { SessionStatus } from '../../../main/store/types'
import { archiveSession } from '../api'
import { seeChanges } from '../components/useSessionActions'
import type { MenuItem } from '../components/MenuItems'
import { useChiefUi } from '../state/useChief'
import { dayLabel } from '../lib/dayLabel'
import { SidebarSection } from './backlog/CycleSidebar'
import { ChiefSideRow } from './ChiefSideRow'
import { firstLine } from '../lib/firstLine'
import ReviewList from './ReviewScreen'

/** What is open in the Chief tab's main area, from a sidebar row. */
export type ChiefOpen =
  { kind: 'proposal'; id: string; edit?: boolean } | { kind: 'thread'; id: string }

function ProposalRow({
  p,
  selected,
  onOpen
}: {
  p: Proposal
  selected: boolean
  onOpen: (o: ChiefOpen) => void
}): React.JSX.Element {
  const ui = useChiefUi()
  const pr = ui.chief.proposals
  const busy = pr.busy.has(p.id)
  const failed = p.state === 'failed'
  const sid = p.sessionId
  const openId = sid ?? p.prs?.[0]?.sessionId ?? p.startedSessionId ?? null
  const menu: MenuItem[] = []
  if (isEditable(p))
    menu.push({
      label: 'Edit',
      disabled: busy ? 'Working' : undefined,
      onClick: () => onOpen({ kind: 'proposal', id: p.id, edit: true })
    })
  menu.push({
    label: 'Skip',
    disabled: busy ? 'Working' : undefined,
    onClick: () => void pr.skip(p)
  })
  if (p.action === 'merge' && p.prs?.[0])
    menu.push({ label: 'See changes', onClick: () => seeChanges(p.prs![0].sessionId) })
  if (p.action === 'ship' && sid)
    menu.push({ label: 'See changes', onClick: () => seeChanges(sid) })
  if (p.action === 'nudge' && sid)
    menu.push({
      label: 'Close session',
      disabled: busy ? 'Working' : undefined,
      onClick: () => {
        void archiveSession(sid).then((r) => {
          if (r.ok) void pr.skip(p)
        })
      }
    })
  menu.push({
    label: 'Open session',
    disabled: openId ? undefined : 'Nothing to open yet',
    onClick: () => openId && ui.openSessionKey(`record:${openId}`)
  })
  return (
    <ChiefSideRow
      dot={p.dot as SessionStatus}
      title={p.title}
      sub={firstLine(failed && p.result ? p.result : p.payload) || p.reason || p.what}
      selected={selected}
      onOpen={() => onOpen({ kind: 'proposal', id: p.id })}
      primary={{
        label: busy ? 'Working…' : failed ? 'Try again' : primaryLabel(p),
        disabled: busy,
        onClick: () => void pr.approve(p)
      }}
      menu={menu}
      menuLabel={`More for ${p.title}`}
      data-chief-proposal-row={p.id}
      data-chief-action={p.action}
    />
  )
}

function stateLine(d: Delivery): string {
  switch (d.state) {
    case 'sending':
      return 'Sending…'
    case 'delivered':
      return 'Delivered, waiting for a reply'
    case 'replied':
      return 'Replied'
    case 'failed':
      return `Couldn't deliver: ${d.reason ?? 'no reason given'}`
  }
}

function ThreadRow({
  m,
  selected,
  onOpen
}: {
  m: ChiefMessage
  selected: boolean
  onOpen: (o: ChiefOpen) => void
}): React.JSX.Element | null {
  const ui = useChiefUi()
  const d = m.delivery
  if (!d) return null
  const live = ui.sessions.find((s) => s.record?.id === d.sessionId)
  const status = (live?.status ?? 'stopped') as SessionStatus
  const openSession = (): void => ui.openSessionKey(live?.key ?? `record:${d.sessionId}`)
  const resume = d.state === 'failed' && d.canResume
  const sub = d.state === 'replied' && d.reply ? firstLine(d.reply) : stateLine(d)
  return (
    <ChiefSideRow
      dot={status}
      title={d.title}
      sub={sub}
      selected={selected}
      onOpen={() => onOpen({ kind: 'thread', id: m.id })}
      primary={
        resume
          ? {
              label: 'Resume and send',
              onClick: () => {
                void window.api
                  .invoke('sessions:resume', d.sessionId)
                  .then(() => window.api.invoke('delivery:retry', m.id))
              }
            }
          : { label: 'Reply', onClick: () => onOpen({ kind: 'thread', id: m.id }) }
      }
      menu={[{ label: 'Open session', onClick: openSession }]}
      menuLabel={`More for ${d.title}`}
      data-chief-thread-row={d.sessionId}
    />
  )
}

/**
 * The Chief tab's sidebar, drawn into the frame's sidebar column like Tickets'
 * and Settings': the same sections, captions and counts, the same hide
 * toggle (⌘B) and resize handle. Items are compact rows; a click opens the
 * full card in the main area.
 */
export default function ChiefSidebar({
  proposals,
  threads,
  review,
  onOpenBranch,
  previous,
  viewing,
  onView,
  open,
  onOpenItem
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
  open: ChiefOpen | null
  onOpenItem: (o: ChiefOpen) => void
}): React.JSX.Element {
  return (
    <SidebarPortal>
      <nav className="projects-rail chief-sidebar" aria-label="Chief sidebar">
        <div className="chief-sidebar-body">
          <SidebarSection id="chief-waiting" title="Waiting on you" count={proposals.length} first>
            {proposals.length === 0 ? (
              <p className="chief-side-empty">Nothing drafted. Ask the chief for something.</p>
            ) : (
              <div className="chief-srows">
                {proposals.map((p) => (
                  <ProposalRow
                    key={p.id}
                    p={p}
                    selected={open?.kind === 'proposal' && open.id === p.id}
                    onOpen={onOpenItem}
                  />
                ))}
              </div>
            )}
          </SidebarSection>
          <SidebarSection id="chief-threads" title="Threads" count={threads.length}>
            {threads.length === 0 ? (
              <p className="chief-side-empty">No threads with sessions yet.</p>
            ) : (
              <div className="chief-srows">
                {threads.map((m) => (
                  <ThreadRow
                    key={m.id}
                    m={m}
                    selected={open?.kind === 'thread' && open.id === m.id}
                    onOpen={onOpenItem}
                  />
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
