import { attentionRank, wantsYou, type LiveSession } from '../../../main/store/types'
import { Pill } from '../components/primitives'
import { useProjects } from '../state/useProjects'
import { useStoredState } from '../state/useStoredState'
import { useTicketKeys } from '../state/useTicketKeys'
import { SessionCard } from './SessionsScreen'
import HomeTickets from './HomeTickets'
import type { JiraBoardData } from '../api'
import type { ComposerSeed } from './backlog/ticketSessions'
import type { PushToast } from '../state/useToasts'
import '../components/session-card.css'

/**
 * "Recent sessions" and "Your tickets", the two lists Home showed before it
 * became the day. They sit under the notes, folded away.
 */
export default function HomeRecent({
  sessions,
  board,
  ticketLinks,
  onOpenSession,
  onViewAllSessions,
  onSessionsChanged,
  onStartTicketSession,
  onOpenTicket,
  pushToast
}: {
  sessions: LiveSession[]
  board: JiraBoardData | null
  ticketLinks: Record<string, string>
  onOpenSession?: (liveKey: string, background?: boolean) => void
  onViewAllSessions?: () => void
  onSessionsChanged?: () => void
  onStartTicketSession?: (seed: ComposerSeed) => void
  onOpenTicket?: (key: string) => void
  pushToast?: PushToast
}): React.JSX.Element {
  const ticketKeyOf = useTicketKeys()
  const { projects } = useProjects()
  const [homeFilter, setHomeFilter] = useStoredState<'all' | 'unread' | 'your-turn'>(
    'home-recent-filter',
    'all'
  )
  // Needs-you first, then ready, then everything else by recency. Stopped and
  // missing sessions are left out: this is a place to resume from. So are the
  // ones you have marked done.
  const resumable = sessions.filter(
    (s) => s.status !== 'stopped' && s.status !== 'missing' && !s.record?.archivedAt
  )
  const recency = (s: LiveSession): number =>
    // Working is as recent as it gets. Never `updatedAt`: it is stamped with
    // now on every poll, so it sorted nothing.
    s.status === 'working' ? Number.MAX_SAFE_INTEGER : (s.activityAt ?? s.record?.createdAt ?? 0)
  const recent = resumable
    .filter((s) =>
      homeFilter === 'unread'
        ? s.unread
        : homeFilter === 'your-turn'
          ? wantsYou(s.status) || s.status === 'idle'
          : true
    )
    // Pinned sorts first, ahead of attention rank.
    .sort(
      (a, b) =>
        Number(Boolean(b.record?.pinned)) - Number(Boolean(a.record?.pinned)) ||
        attentionRank(a.status) - attentionRank(b.status) ||
        recency(b) - recency(a)
    )
    .slice(0, 6)
  const toggleFilter = (next: 'unread' | 'your-turn'): void =>
    setHomeFilter(homeFilter === next ? 'all' : next)

  return (
    <>
      {resumable.length > 0 && (
        <div className="home-recent">
          <div className="home-recent-header">
            <h2 className="home-recent-title">Recent sessions</h2>
            <div className="home-recent-filters" role="toolbar" aria-label="Filter recent sessions">
              <Pill
                active={homeFilter === 'unread'}
                aria-pressed={homeFilter === 'unread'}
                onClick={() => toggleFilter('unread')}
              >
                Unread
              </Pill>
              <Pill
                active={homeFilter === 'your-turn'}
                aria-pressed={homeFilter === 'your-turn'}
                onClick={() => toggleFilter('your-turn')}
              >
                Your turn
              </Pill>
            </div>
            <button type="button" className="home-view-all" onClick={onViewAllSessions}>
              View all
            </button>
          </div>
          {recent.length === 0 && (
            <p className="home-recent-empty">
              {homeFilter === 'unread'
                ? 'Nothing unread.'
                : homeFilter === 'your-turn'
                  ? 'Nothing is waiting on you.'
                  : 'No sessions right now.'}
            </p>
          )}
          {/* The same card the project page's Active board uses: one shape for
              "a session you might go back to", wherever you meet it. */}
          <div className="cr-active-grid">
            {recent.map((session) => (
              <SessionCard
                key={session.key}
                session={session}
                onOpen={(background) => onOpenSession?.(session.key, background)}
                projectName={projects.find((p) => p.id === session.record?.projectId)?.name ?? null}
                ticketKey={ticketKeyOf(session.record)}
                onOpenTicket={onOpenTicket}
                onChanged={() => onSessionsChanged?.()}
                pushToast={pushToast}
              />
            ))}
          </div>
        </div>
      )}
      {onStartTicketSession && onOpenTicket && (
        <HomeTickets
          issues={board?.issues ?? null}
          links={ticketLinks}
          sessions={sessions}
          onOpenSession={(key, background) => onOpenSession?.(key, background)}
          onStartSession={onStartTicketSession}
          onOpenTicket={onOpenTicket}
        />
      )}
    </>
  )
}
