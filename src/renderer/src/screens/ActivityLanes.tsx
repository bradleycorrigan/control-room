import { useEffect, useMemo, useState } from 'react'
import type { LiveSession } from '../../../main/store/types'
import type { ActivityEvent } from '../../../main/exec/activityEvents'
import { Badge, Icon, SegmentedControl } from '../components/primitives'
import { getSessionActivity } from '../api'
import { useStoredState } from '../state/useStoredState'
import {
  LANE_WINDOWS,
  MARK_LABEL,
  STRETCH_LABEL,
  buildMarks,
  buildStretches,
  clock,
  isQuiet,
  laneFraction,
  laneTicks,
  rightNow,
  sortLanes,
  windowSpanMs,
  type LaneMark,
  type LaneWindow,
  type MarkKind,
  type Stretch,
  type StretchKind
} from '../lib/lanes'

// Refreshed while the lanes are on screen. Reads transcript tails only.
const REFRESH_MS = 15_000

const STRETCH_KINDS: StretchKind[] = ['read', 'edit', 'run']
const MARK_KINDS: MarkKind[] = ['prompt', 'ask', 'failed', 'passed', 'commit']

interface Props {
  sessions: LiveSession[]
  projectNameFor: (s: LiveSession) => string | null
  onFocusSession?: (liveKey: string) => void
  onOpenSession: (liveKey: string, background?: boolean) => void
}

interface Hover {
  title: string
  time: string
  lines: string[]
  x: number
  y: number
}

interface Loaded {
  events: Record<string, ActivityEvent[]>
  now: number
  span: number
}

function range(start: number, end: number): string {
  return end - start < 60_000 ? clock(start) : `${clock(start)} to ${clock(end)}`
}

export default function ActivityLanes({
  sessions,
  projectNameFor,
  onFocusSession,
  onOpenSession
}: Props): React.JSX.Element {
  const [win, setWin] = useStoredState<LaneWindow>('lanes-window', '1h')
  const [loaded, setLoaded] = useState<Loaded>(() => ({
    events: {},
    now: Date.now(),
    span: windowSpanMs(win, Date.now())
  }))
  const [hover, setHover] = useState<Hover | null>(null)
  const [quietOpen, setQuietOpen] = useState(false)

  // One batched read for every lane. Keyed by what the sessions are and the
  // window, so a status change does not restart the timer.
  const ids = sessions.flatMap((s) => (s.claudeSessionId ? [s.claudeSessionId] : []))
  const idsKey = ids.join('|')
  useEffect(() => {
    let cancelled = false
    const load = (): void => {
      const now = Date.now()
      const span = windowSpanMs(win, now)
      void getSessionActivity(idsKey ? idsKey.split('|') : [], span)
        .then((events) => {
          if (!cancelled) setLoaded({ events, now, span })
        })
        .catch(() => undefined)
    }
    load()
    const timer = setInterval(load, REFRESH_MS)
    return () => {
      cancelled = true
      clearInterval(timer)
    }
  }, [idsKey, win])

  const { events, now, span } = loaded
  const ticks = laneTicks(span, now)

  const lanes = useMemo(
    () =>
      sortLanes(
        sessions.map((session) => ({
          key: session.key,
          status: session.status,
          activityAt: session.activityAt,
          events: session.claudeSessionId ? (events[session.claudeSessionId] ?? []) : [],
          session
        }))
      ),
    [sessions, events]
  )
  const busy = lanes.filter((l) => !isQuiet(l))
  const quiet = lanes.filter(isQuiet)
  const windowWords = LANE_WINDOWS.find((w) => w.value === win)!.label.toLowerCase()

  const showHover = (el: HTMLElement, h: Omit<Hover, 'x' | 'y'>): void => {
    const r = el.getBoundingClientRect()
    setHover({ ...h, x: r.left + r.width / 2, y: r.top })
  }

  const renderLane = (lane: (typeof lanes)[number]): React.JSX.Element => {
    const { session } = lane
    const title = session.record?.title ?? session.agentName ?? session.cwd
    const project = projectNameFor(session)
    const stretches = buildStretches(lane.events, {
      spanMs: span,
      now,
      working: session.status === 'working'
    })
    const marks = buildMarks(lane.events)
    const open = (background: boolean): void => {
      onFocusSession?.(session.key)
      onOpenSession(session.key, background)
    }
    const stretchHover = (el: HTMLElement, s: Stretch): void =>
      showHover(el, {
        title: STRETCH_LABEL[s.kind],
        time: range(s.start, s.end),
        lines: [...s.items, ...(s.more ? [`and ${s.more} more`] : [])]
      })
    const markHover = (el: HTMLElement, m: LaneMark): void =>
      showHover(el, {
        title: MARK_LABEL[m.kind],
        time: clock(m.at),
        lines: m.label ? [m.label] : []
      })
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
          <span className="cr-lane-title">{title}</span>
          <span className="cr-lane-sub">
            {project && <span className="cr-lane-project">{project} · </span>}
            <Badge status={session.status} variant="bare" read={!session.unread} />
          </span>
        </div>
        <div className="cr-lane-strip">
          <div className="cr-lane-grid" aria-hidden="true" />
          {stretches.map((s) => {
            const left = laneFraction(s.start, now, span)
            const right = laneFraction(s.end, now, span)
            return (
              <span
                key={`${s.kind}-${s.start}`}
                className="cr-lane-bar"
                data-kind={s.kind}
                style={{ left: `${left * 100}%`, width: `${(right - left) * 100}%` }}
                onMouseEnter={(e) => stretchHover(e.currentTarget, s)}
                onMouseLeave={() => setHover(null)}
              />
            )
          })}
          {marks.map((m, i) => (
            <span
              key={`${m.kind}-${m.at}-${i}`}
              className="cr-lane-mark"
              data-kind={m.kind}
              style={{ left: `${laneFraction(m.at, now, span) * 100}%` }}
              onMouseEnter={(e) => markHover(e.currentTarget, m)}
              onMouseLeave={() => setHover(null)}
            >
              <i />
            </span>
          ))}
          {lane.events.length === 0 && (
            <span className="cr-lane-empty">Nothing in the last {windowWords}</span>
          )}
        </div>
        <div className="cr-lane-now">
          {rightNow({
            status: session.status,
            waitingFor: session.waitingFor,
            activityAt: session.activityAt,
            events: lane.events,
            now
          })}
        </div>
      </div>
    )
  }

  return (
    <div className="cr-lanes" data-lanes>
      <div className="cr-lanes-body">
        <div className="cr-lanes-head">
          <SegmentedControl<LaneWindow>
            aria-label="Time window"
            value={win}
            onChange={setWin}
            options={LANE_WINDOWS}
          />
          <div className="cr-lanes-key" aria-hidden="true">
            {STRETCH_KINDS.map((kind) => (
              <span key={kind} className="cr-lanes-key-item">
                <span className="cr-lane-bar cr-lane-bar--key" data-kind={kind} />
                {STRETCH_LABEL[kind]}
              </span>
            ))}
            {MARK_KINDS.map((kind) => (
              <span key={kind} className="cr-lanes-key-item">
                <span className="cr-lane-mark cr-lane-mark--key" data-kind={kind}>
                  <i />
                </span>
                {MARK_LABEL[kind]}
              </span>
            ))}
          </div>
        </div>

        <div className="cr-lanes-axis" aria-hidden="true">
          <div className="cr-lanes-axis-gap" />
          <div className="cr-lanes-axis-strip">
            {ticks.map((t) => (
              <span
                key={t.label}
                className={'cr-lanes-tick' + (t.label === 'now' ? ' cr-lanes-tick--now' : '')}
                style={{ left: `${t.fraction * 100}%` }}
              >
                {t.label}
              </span>
            ))}
          </div>
          <div className="cr-lanes-axis-head">Right now</div>
        </div>

        {busy.map(renderLane)}

        {quiet.length > 0 && (
          <>
            <button
              type="button"
              className="cr-lanes-quiet"
              aria-expanded={quietOpen}
              onClick={() => setQuietOpen(!quietOpen)}
            >
              <Icon name={quietOpen ? 'ChevronDown' : 'ChevronRight'} size={14} />
              {quiet.length} quiet {quiet.length === 1 ? 'session' : 'sessions'}
            </button>
            {quietOpen && quiet.map(renderLane)}
          </>
        )}
      </div>

      {hover && (
        <div className="cr-lane-tip" role="tooltip" style={{ left: hover.x, top: hover.y }}>
          <div className="cr-lane-tip-head">
            <span>{hover.title}</span>
            <span className="cr-lane-tip-time">{hover.time}</span>
          </div>
          {hover.lines.map((l, i) => (
            <div key={i} className="cr-lane-tip-line">
              {l}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
