import { useMemo } from 'react'
import { useStoredState } from '../state/useStoredState'
import { StatusGlyph } from './backlogGlyphs'
import { statusKind } from './backlogStatus'
import type { LiveSession } from '../../../main/store/types'
import type { JiraBoardData } from '../api'
import { StatusDot } from '../components/primitives'
import { relativeTime } from '../lib/format-time'
import { sessionTitle } from '../lib/session-title'
import { statusWord } from '../lib/statusWords'
import { savedLabel, useSavedMessages } from '../state/savedMessages'
import { attentionRank } from '../../../main/store/types'
import { needsYou } from '../lib/needsYou'

function Empty({ children }: { children: string }): React.JSX.Element {
  return <p className="day-widget-empty">{children}</p>
}

/**
 * What needs you: sessions waiting on you (a question, a permission, an error),
 * then finished ones you haven't opened. The same test as the sidebar's
 * "needs you" box, plus errors, so the counts agree.
 */
export function NeedsYouWidget({
  sessions,
  onOpenSession
}: {
  sessions: LiveSession[]
  onOpenSession?: (liveKey: string) => void
}): React.JSX.Element {
  const waiting = sessions
    .filter(
      (s) => !s.record?.archivedAt && (s.status === 'needs_attention' || s.status === 'errored')
    )
    .sort(
      (a, b) =>
        attentionRank(a.status) - attentionRank(b.status) ||
        (b.activityAt ?? 0) - (a.activityAt ?? 0)
    )
  const unread = sessions
    .filter((s) => needsYou(s) && !waiting.includes(s))
    .sort((a, b) => (b.activityAt ?? 0) - (a.activityAt ?? 0))
  const rows = [...waiting, ...unread]
  return (
    <section className="day-widget-body" aria-label="Needs you" data-widget-body="needs">
      <h2 className="day-section-title">Needs you{rows.length > 0 ? ` · ${rows.length}` : ''}</h2>
      {rows.length === 0 && <Empty>Nothing needs you and nothing unread.</Empty>}
      {rows.map((s) => (
        <button
          key={s.key}
          type="button"
          className="day-w-row cr-list-row cr-list-row--line"
          data-needs-item={s.key}
          data-needs-kind={waiting.includes(s) ? 'waiting' : 'unread'}
          onClick={() => onOpenSession?.(s.key)}
        >
          <StatusDot status={s.status} size={8} read={!s.unread} />
          <span className="day-w-text">{sessionTitle(s)}</span>
          <span className="day-w-meta">
            {statusWord(s.status)}
            {s.activityAt ? ` · ${relativeTime(s.activityAt)}` : ''}
          </span>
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

/** The active cycle and your tickets in it. Only offered when Jira is connected. */
export function ThisCycleWidget({
  board,
  onOpenTicket
}: {
  board: JiraBoardData | null
  onOpenTicket?: (key: string) => void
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
          <span
            className="day-w-status"
            data-cycle-status
            data-kind={statusKind(i.status, i.statusCategory)}
          >
            <StatusGlyph name={i.status} category={i.statusCategory} size={12} />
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
