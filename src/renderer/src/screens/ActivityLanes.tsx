import { useEffect, useState } from 'react'
import type { LiveSession } from '../../../main/store/types'
import {
  ACTIVITY_WINDOW_MS,
  axisTicks,
  timeToFraction,
  type ActivityEvent,
  type ActivityKind
} from '../../../main/exec/activityEvents'
import { Badge } from '../components/primitives'
import { getSessionActivity } from '../api'

// Refreshed while the lanes are on screen. Reads transcript tails only.
const REFRESH_MS = 15_000

const KIND_LABEL: Record<ActivityKind, string> = {
  tool: 'Tool call',
  edit: 'Edit',
  reply: 'Reply',
  prompt: 'Your prompt',
  question: 'Question'
}

// Drawn in this order so the rarer, louder marks sit on top of the busy ones.
const KIND_ORDER: ActivityKind[] = ['tool', 'edit', 'reply', 'prompt', 'question']

interface Props {
  sessions: LiveSession[]
  projectNameFor: (s: LiveSession) => string | null
  onFocusSession?: (liveKey: string) => void
  onOpenSession: (liveKey: string, background?: boolean) => void
}

interface Hover {
  kind: ActivityKind
  at: number
  x: number
  y: number
}

function clock(at: number): string {
  return new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}

export default function ActivityLanes({
  sessions,
  projectNameFor,
  onFocusSession,
  onOpenSession
}: Props): React.JSX.Element {
  const [events, setEvents] = useState<Record<string, ActivityEvent[]>>({})
  const [now, setNow] = useState(() => Date.now())
  const [hover, setHover] = useState<Hover | null>(null)

  // One batched read for every lane. Keyed by what the sessions are, so a
  // status change does not restart the timer.
  const ids = sessions.flatMap((s) => (s.claudeSessionId ? [s.claudeSessionId] : []))
  const idsKey = ids.join('|')
  useEffect(() => {
    let cancelled = false
    const load = (): void => {
      void getSessionActivity(idsKey ? idsKey.split('|') : [])
        .then((got) => {
          if (cancelled) return
          setEvents(got)
          setNow(Date.now())
        })
        .catch(() => undefined)
    }
    load()
    const timer = setInterval(load, REFRESH_MS)
    return () => {
      cancelled = true
      clearInterval(timer)
    }
  }, [idsKey])

  const ticks = axisTicks()

  return (
    <div className="cr-lanes" data-lanes>
      <div className="cr-lanes-axis" aria-hidden="true">
        <div className="cr-lanes-axis-gap" />
        <div className="cr-lanes-axis-strip">
          {ticks.map((t, i) => (
            <span
              key={t.label}
              className={
                'cr-lanes-tick' +
                (i === 0
                  ? ' cr-lanes-tick--first'
                  : i === ticks.length - 1
                    ? ' cr-lanes-tick--last'
                    : '')
              }
              style={{ left: `${t.fraction * 100}%` }}
            >
              {t.label}
            </span>
          ))}
        </div>
      </div>

      {sessions.map((session) => {
        const title = session.record?.title ?? session.agentName ?? session.cwd
        const project = projectNameFor(session)
        const marks = session.claudeSessionId ? (events[session.claudeSessionId] ?? []) : []
        const open = (background: boolean): void => {
          onFocusSession?.(session.key)
          onOpenSession(session.key, background)
        }
        return (
          <div
            key={session.key}
            className="cr-lane"
            data-session-item
            data-session-key={session.key}
            role="button"
            tabIndex={0}
            aria-label={`Open ${title}`}
            onClick={(e) => open(e.metaKey || e.ctrlKey)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault()
                open(false)
              }
            }}
          >
            <div className="cr-lane-who">
              <Badge status={session.status} variant="bare" read={!session.unread} />
              <span className="cr-lane-title">{title}</span>
              {project && <span className="cr-lane-project">{project}</span>}
            </div>
            <div className="cr-lane-strip">
              <div className="cr-lane-grid" aria-hidden="true" />
              {KIND_ORDER.flatMap((kind) =>
                marks
                  .filter((m) => m.kind === kind)
                  .map((m) => (
                    <span
                      key={`${kind}-${m.at}`}
                      className="cr-lane-mark"
                      data-kind={kind}
                      style={{ left: `${timeToFraction(m.at, now, ACTIVITY_WINDOW_MS) * 100}%` }}
                      onMouseEnter={(e) => {
                        const r = e.currentTarget.getBoundingClientRect()
                        setHover({ kind, at: m.at, x: r.left + r.width / 2, y: r.top })
                      }}
                      onMouseLeave={() => setHover(null)}
                    >
                      <i />
                    </span>
                  ))
              )}
              {marks.length === 0 && (
                <span className="cr-lane-empty">Nothing in the last hour</span>
              )}
            </div>
          </div>
        )
      })}

      <div className="cr-lanes-key" aria-hidden="true">
        {KIND_ORDER.map((kind) => (
          <span key={kind} className="cr-lanes-key-item">
            <span className="cr-lane-mark cr-lane-mark--key" data-kind={kind}>
              <i />
            </span>
            {KIND_LABEL[kind]}
          </span>
        ))}
      </div>

      {hover && (
        <div className="cr-lane-tip" role="tooltip" style={{ left: hover.x, top: hover.y }}>
          <span>{KIND_LABEL[hover.kind]}</span>
          <span className="cr-lane-tip-time">{clock(hover.at)}</span>
        </div>
      )}
    </div>
  )
}
