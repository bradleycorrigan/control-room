import { useMemo } from 'react'
import type { LiveSession } from '../../../main/store/types'
import type { JiraBoardData } from '../api'
import { StatusDot } from '../components/primitives'
import { relativeTime } from '../lib/format-time'
import { sessionTitle } from '../lib/session-title'
import { statusWord } from '../lib/statusWords'
import { savedLabel, useSavedMessages } from '../state/savedMessages'
import { useChiefUi } from '../state/useChief'
import { KIND_WORD, type FeedKind } from '../../../main/engine/chiefLogic'
import type { SessionStatus } from '../../../main/store/types'

const DOT: Record<FeedKind, SessionStatus> = {
  question: 'needs_attention',
  error: 'errored',
  ready: 'ready',
  finished: 'done'
}

function Empty({ children }: { children: string }): React.JSX.Element {
  return <p className="day-widget-empty">{children}</p>
}

/** What is waiting on you, from the chief's feed. */
export function NeedsYouWidget(): React.JSX.Element {
  const ui = useChiefUi()
  const waiting = ui.chief.feed.filter((f) => !f.handled)
  return (
    <section className="day-widget-body" aria-label="Needs you" data-widget-body="needs">
      <h2 className="day-section-title">Needs you</h2>
      {waiting.length === 0 && <Empty>Nothing is waiting on you.</Empty>}
      {waiting.map((item) => (
        <button
          key={item.id}
          type="button"
          className="day-w-row"
          data-needs-item={item.id}
          onClick={() => ui.openSession(item)}
        >
          <StatusDot status={DOT[item.kind]} size={8} aria-label={KIND_WORD[item.kind]} />
          <span className="day-w-text">{item.title}</span>
          <span className="day-w-meta">
            {KIND_WORD[item.kind]} · {relativeTime(item.at)}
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
          className="day-w-row"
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

/** The active cycle and your tickets in it. Only offered when Jira is connected. */
export function ThisCycleWidget({
  board,
  onOpenTicket
}: {
  board: JiraBoardData | null
  onOpenTicket?: (key: string) => void
}): React.JSX.Element {
  const sprint = board?.sprints.find((s) => s.state === 'active') ?? null
  const mine = useMemo(
    () =>
      board && sprint
        ? board.issues.filter((i) => i.sprint?.id === sprint.id && i.assignedToMe && !i.isEpic)
        : [],
    [board, sprint]
  )
  const done = mine.filter((i) => i.statusCategory === 'done').length
  return (
    <section className="day-widget-body" aria-label="This cycle" data-widget-body="cycle">
      <h2 className="day-section-title">
        This cycle{sprint ? ` · ${sprint.name}` : ''}
        {mine.length > 0 ? ` · ${done} of ${mine.length} done` : ''}
      </h2>
      {!sprint && <Empty>No cycle is running.</Empty>}
      {sprint && mine.length === 0 && <Empty>Nothing in this cycle is assigned to you.</Empty>}
      {mine.map((i) => (
        <button
          key={i.key}
          type="button"
          className="day-w-row"
          data-cycle-item={i.key}
          onClick={() => onOpenTicket?.(i.key)}
        >
          <span className="day-key">{i.key}</span>
          <span className="day-w-text">{i.summary}</span>
          <span className="day-w-meta">{i.status}</span>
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
            className="day-w-row"
            data-saved-item={m.id}
            onClick={() => onOpenSession?.(`record:${m.sessionId}`)}
          >
            <span className="day-w-text">{savedLabel(m, 70)}</span>
            <span className="day-w-meta">{m.sessionTitle}</span>
          </button>
        ) : (
          <div key={m.id} className="day-w-row" data-saved-item={m.id}>
            <span className="day-w-text">{savedLabel(m, 70)}</span>
            <span className="day-w-meta">{m.sessionTitle}</span>
          </div>
        )
      )}
    </section>
  )
}
