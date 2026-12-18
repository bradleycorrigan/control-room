import { useMemo } from 'react'
import { useStoredState } from '../state/useStoredState'
import { Avatar } from './backlogGlyphs'
import { statusKind } from './backlogStatus'
import type { LiveSession } from '../../../main/store/types'
import type { JiraBoardData } from '../api'
import { PanelHeader, StatusDot } from '../components/primitives'
import { loadTicketPullRequests, openExternal, type JiraIssue } from '../api'
import { sessionsForTicket } from './backlog/ticketSessions'
import { relativeTime } from '../lib/format-time'
import { sessionTitle } from '../lib/session-title'
import { statusWord } from '../lib/statusWords'
import { savedLabel, useSavedMessages } from '../state/savedMessages'
import { needsYou } from '../lib/needsYou'
import { useQueue } from '../state/useQueue'
import { useChiefUi } from '../state/useChief'
import { QUEUE_DOT, queueAge, type QueueRow } from '../lib/queueRows'

function Empty({ children }: { children: string }): React.JSX.Element {
  return <p className="day-widget-empty">{children}</p>
}

/**
 * What needs you: the chief's queue, the same rows the title bar's "N need you"
 * counts, so the two always agree. Below them, finished sessions you haven't
 * opened, which are not counted: reading them is optional.
 */
export function NeedsYouWidget({
  sessions,
  onOpenSession
}: {
  sessions: LiveSession[]
  onOpenSession?: (liveKey: string) => void
}): React.JSX.Element {
  const { queue } = useQueue()
  const chiefUi = useChiefUi()
  const rows = queue.needs
  const inQueue = new Set(rows.map((r) => r.liveKey).filter(Boolean))
  const unread = sessions
    .filter(
      (s) =>
        needsYou(s) &&
        !inQueue.has(s.key) &&
        s.status !== 'needs_attention' &&
        s.status !== 'errored'
    )
    .sort((a, b) => (b.activityAt ?? 0) - (a.activityAt ?? 0))
  // A question or a failure is answered in its session. Anything else (a draft,
  // work to review, your plan) is acted on in the queue, so open that.
  const open = (r: QueueRow): void => {
    if (r.liveKey && (r.kind === 'asks' || r.kind === 'failed')) onOpenSession?.(r.liveKey)
    else chiefUi.openReview()
  }
  return (
    <section className="day-widget-body" aria-label="Needs you" data-widget-body="needs">
      <PanelHeader title="Needs you" sub={rows.length > 0 ? String(rows.length) : undefined} />
      {rows.length === 0 && <Empty>Nothing needs you.</Empty>}
      {rows.map((r) => {
        const status = QUEUE_DOT[r.kind]
        return (
          <button
            key={r.key}
            type="button"
            className="day-w-row cr-list-row cr-list-row--line"
            data-needs-item={r.key}
            data-needs-kind={r.kind}
            data-needs-live={r.liveKey ?? undefined}
            onClick={() => open(r)}
          >
            {status ? (
              <StatusDot status={status} size={8} />
            ) : (
              <span className="queue-dot" aria-hidden="true" />
            )}
            <span className="day-w-text">{r.title}</span>
            <span
              className="cr-tag day-w-tag"
              style={
                {
                  '--tag-tone':
                    r.kind === 'failed'
                      ? 'var(--status-error)'
                      : r.kind === 'asks'
                        ? 'var(--status-attention)'
                        : 'var(--text-muted)'
                } as React.CSSProperties
              }
            >
              {r.word}
            </span>
            <span className="cr-list-row__fact">{queueAge(r.at, chiefUi.chief.now)}</span>
          </button>
        )
      })}
      {unread.length > 0 && <p className="cr-caption day-w-caption">Unread · {unread.length}</p>}
      {unread.map((s) => (
        <button
          key={s.key}
          type="button"
          className="day-w-row cr-list-row cr-list-row--line"
          data-needs-item={s.key}
          data-needs-kind="unread"
          onClick={() => onOpenSession?.(s.key)}
        >
          <StatusDot status={s.status} size={8} read={!s.unread} />
          <span className="day-w-text">{sessionTitle(s)}</span>
          <span
            className="cr-tag day-w-tag"
            style={{ '--tag-tone': 'var(--text-muted)' } as React.CSSProperties}
          >
            {statusWord(s.status)}
          </span>
          {s.activityAt ? (
            <span className="cr-list-row__fact">{relativeTime(s.activityAt)}</span>
          ) : null}
        </button>
      ))}
    </section>
  )
}

/** Sessions running right now. */
export function WorkingNowWidget({
  sessions,
  onOpenSession
}: {
  sessions: LiveSession[]
  onOpenSession?: (liveKey: string) => void
}): React.JSX.Element {
  const working = sessions.filter((s) => s.status === 'working' && !s.record?.archivedAt)
  return (
    <section className="day-widget-body" aria-label="Working now" data-widget-body="working">
      <h2 className="day-section-title">Working now</h2>
      {working.length === 0 && <Empty>No session is running.</Empty>}
      {working.map((s) => (
        <button
          key={s.key}
          type="button"
          className="day-w-row cr-list-row cr-list-row--line"
          data-working-item={s.key}
          onClick={() => onOpenSession?.(s.key)}
        >
          <StatusDot status={s.status} size={8} read />
          <span className="day-w-text">{sessionTitle(s)}</span>
          <span className="day-w-meta">{statusWord(s.status)}</span>
        </button>
      ))}
    </section>
  )
}

/** Not done first: in progress, then to do. Review sits after progress. Done last. */
function cycleRank(i: { status: string; statusCategory: string }): number {
  if (i.statusCategory === 'done') return 3
  if (i.statusCategory === 'new') return 2
  return /review/i.test(i.status) ? 1 : 0
}

async function openPr(issue: JiraIssue): Promise<void> {
  const result = await loadTicketPullRequests(issue.key)
  if (!result.ok || result.value.length === 0) return
  const want = issue.pullRequests === 'open' ? 'OPEN' : 'MERGED'
  await openExternal((result.value.find((p) => p.status === want) ?? result.value[0]).url)
}

/** The active cycle and your tickets in it. Only offered when Jira is connected. */
export function ThisCycleWidget({
  board,
  sessions = [],
  ticketLinks = {},
  onOpenTicket,
  onOpenSession
}: {
  board: JiraBoardData | null
  sessions?: LiveSession[]
  ticketLinks?: Record<string, string>
  onOpenTicket?: (key: string) => void
  onOpenSession?: (liveKey: string) => void
}): React.JSX.Element {
  const [hideDone, setHideDone] = useStoredState<boolean>('cr:cycle-hide-done', false)
  const sprint = board?.sprints.find((s) => s.state === 'active') ?? null
  const mine = useMemo(
    () =>
      board && sprint
        ? board.issues
            .filter((i) => i.sprint?.id === sprint.id && i.assignedToMe && !i.isEpic)
            .sort((a, b) => cycleRank(a) - cycleRank(b))
        : [],
    [board, sprint]
  )
  // A session linked to the ticket, and its pull request, as chips that open them.
  const chips = (i: JiraIssue): React.JSX.Element => {
    const session = sessionsForTicket(i, sessions, ticketLinks)[0]?.session
    return (
      <>
        {session && (
          <span
            role="button"
            tabIndex={0}
            className="cr-tag day-w-chip"
            data-cycle-session={session.key}
            title={`Open session: ${sessionTitle(session)}`}
            onClick={(e) => {
              e.stopPropagation()
              onOpenSession?.(session.key)
            }}
            onKeyDown={(e) => {
              if (e.key !== 'Enter' && e.key !== ' ') return
              e.preventDefault()
              e.stopPropagation()
              onOpenSession?.(session.key)
            }}
          >
            <StatusDot status={session.status} size={8} read />
            {statusWord(session.status)}
          </span>
        )}
        {i.pullRequests && (
          <span
            role="button"
            tabIndex={0}
            className="cr-tag day-w-chip"
            data-cycle-pr={i.pullRequests}
            style={
              {
                '--tag-tone': i.pullRequests === 'open' ? 'var(--status-done)' : 'var(--accent)'
              } as React.CSSProperties
            }
            title="Open the pull request"
            onClick={(e) => {
              e.stopPropagation()
              void openPr(i)
            }}
            onKeyDown={(e) => {
              if (e.key !== 'Enter' && e.key !== ' ') return
              e.preventDefault()
              e.stopPropagation()
              void openPr(i)
            }}
          >
            {i.pullRequests === 'open' ? 'PR open' : 'PR merged'}
          </span>
        )}
      </>
    )
  }
  const done = mine.filter((i) => i.statusCategory === 'done').length
  const shown = hideDone ? mine.filter((i) => i.statusCategory !== 'done') : mine
  return (
    <section className="day-widget-body" aria-label="This cycle" data-widget-body="cycle">
      <h2 className="day-section-title day-cycle-head">
        <span data-cycle-head>
          This cycle{sprint ? ` · ${sprint.name}` : ''}
          {mine.length > 0
            ? hideDone
              ? ` · ${done} of ${mine.length} done · ${mine.length - done} to go`
              : ` · ${done} of ${mine.length} done`
            : ''}
        </span>
        {done > 0 && (
          <button
            type="button"
            className="day-cycle-toggle"
            data-cycle-hide-done
            aria-pressed={hideDone}
            onClick={() => setHideDone(!hideDone)}
          >
            {hideDone ? 'Show done' : 'Hide done'}
          </button>
        )}
      </h2>
      {!sprint && <Empty>No cycle is running.</Empty>}
      {sprint && mine.length === 0 && <Empty>Nothing in this cycle is assigned to you.</Empty>}
      {shown.map((i) => (
        <button
          key={i.key}
          type="button"
          className="day-w-row cr-list-row cr-list-row--line"
          data-cycle-item={i.key}
          data-cycle-done={i.statusCategory === 'done' ? 'true' : undefined}
          onClick={() => onOpenTicket?.(i.key)}
        >
          <span className="day-key">{i.key}</span>
          <span className="day-w-text" title={i.summary}>
            {i.summary}
          </span>
          {i.parent && (
            <span className="day-w-epic" data-cycle-epic title={i.parent.summary}>
              {i.parent.summary}
            </span>
          )}
          {chips(i)}
          <Avatar name={i.assignee} size={18} />
          <span
            className="day-w-status"
            data-cycle-status
            data-kind={statusKind(i.status, i.statusCategory)}
          >
            <span className="day-w-status-dot" aria-hidden />
            {i.status}
          </span>
        </button>
      ))}
    </section>
  )
}

/** Messages you starred in chats. */
export function SavedWidget({
  onOpenSession
}: {
  onOpenSession?: (liveKey: string) => void
}): React.JSX.Element {
  const saved = useSavedMessages()
  return (
    <section className="day-widget-body" aria-label="Saved messages" data-widget-body="saved">
      <h2 className="day-section-title">Saved messages</h2>
      {saved.list.length === 0 && <Empty>Star a message in a chat and it shows here.</Empty>}
      {saved.list.slice(0, 20).map((m) =>
        m.sessionId ? (
          <button
            key={m.id}
            type="button"
            className="day-w-row cr-list-row cr-list-row--line"
            data-saved-item={m.id}
            onClick={() => onOpenSession?.(`record:${m.sessionId}`)}
          >
            <span className="day-w-text">{savedLabel(m, 70)}</span>
            <span className="day-w-meta">{m.sessionTitle}</span>
          </button>
        ) : (
          <div
            key={m.id}
            className="day-w-row cr-list-row cr-list-row--line"
            data-saved-item={m.id}
          >
            <span className="day-w-text">{savedLabel(m, 70)}</span>
            <span className="day-w-meta">{m.sessionTitle}</span>
          </div>
        )
      )}
    </section>
  )
}
