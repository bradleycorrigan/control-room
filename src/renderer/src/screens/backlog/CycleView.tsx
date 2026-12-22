import { useEffect, useRef, useState } from 'react'
import { StatusDot } from '../../components/primitives'
import { STATUS_WORDS } from '../../components/primitives/Badge'
import { type JiraIssue, type JiraSprint } from '../../api'
import { Avatar } from '../backlogGlyphs'
import { statusKind, type StatusKind } from '../backlogStatus'
import { formatWork, hoursLeft } from './cyclePlan'
import {
  cycleDays,
  dayPosition,
  spanText,
  statusPeriods,
  timelineBars,
  type TimelineBar
} from './cycleTimeline'
import { StatusCircle } from './ListRows'
import { cycleDates } from './recap'
import { RowActions, daysLeftText, ticketHandlers } from './shared'
import { useStatusHistory } from './useStatusHistory'

const LEGEND: [StatusKind, string][] = [
  ['progress', 'In progress'],
  ['review', 'In review'],
  ['blocked', 'Blocked'],
  ['done', 'Done']
]

const kindOf = (i: JiraIssue): StatusKind => statusKind(i.status, i.statusCategory)
const dayName = (t: number): string =>
  new Date(t).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric' })

/**
 * One cycle, day by day: a lane per ticket, with a bar for each stretch of
 * time it spent being worked on, in review or blocked. The figures at the
 * top are the whole cycle's; the lanes follow the filters.
 */
export function CycleView({
  cycle,
  issues,
  all,
  categoryOf,
  now,
  ...p
}: {
  cycle: JiraSprint
  /** The lanes, in order. */
  issues: JiraIssue[]
  /** Every ticket in the cycle, whatever the filters say. */
  all: JiraIssue[]
  categoryOf: (status: string) => string
  now: number
} & RowActions): React.JSX.Element {
  const history = useStatusHistory(all)
  const headRef = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(800)
  useEffect(() => {
    const el = headRef.current
    if (!el) return
    const ro = new ResizeObserver(() => setWidth(el.clientWidth))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const end = cycle.endDate ? Date.parse(cycle.endDate) : NaN
  const planned = cycle.startDate ? Date.parse(cycle.startDate) : NaN
  const start = Number.isFinite(planned)
    ? planned
    : Number.isFinite(end)
      ? end - 14 * 86_400_000
      : NaN
  const days = Number.isFinite(start)
    ? cycleDays(start, Number.isFinite(end) ? end : start + 14 * 86_400_000, now)
    : []
  const running = days.length > 0 && now >= days[0] && now < days[days.length - 1] + 86_400_000
  const today = running ? dayPosition(now, days) : null
  const todayIndex = running
    ? Math.min(days.length - 1, days.filter((d) => d <= now).length - 1)
    : -1
  // As many day names as fit: today's always, and none so close it touches.
  const every = Math.max(1, Math.ceil((days.length * 54) / Math.max(width, 1)))
  const named = (i: number): boolean =>
    i === todayIndex ||
    (i % every === 0 && (every === 1 || todayIndex < 0 || Math.abs(i - todayIndex) >= every))

  const left = cycle.state === 'active' ? daysLeftText(cycle.endDate, now) : null
  const work = formatWork(hoursLeft(all))
  const done = all.filter((i) => i.statusCategory === 'done').length
  const notStarted = all.filter((i) => i.statusCategory === 'new').length
  const dates = cycleDates(cycle.startDate, cycle.endDate)

  const lanes = issues.map((issue) => {
    const periods = statusPeriods(issue, history.movesFor(issue.key), now)
    return { issue, periods, bars: timelineBars(periods, days, now, categoryOf) }
  })
  // The one that has been in progress longest gets said out loud.
  const longest = lanes
    .filter((l) => ['progress', 'review'].includes(kindOf(l.issue)) && l.periods.length > 0)
    .sort((a, b) => since(a.periods) - since(b.periods))[0]

  const note = ({ issue, periods }: (typeof lanes)[number]): React.ReactNode => {
    if (issue.statusCategory === 'done') return null
    const session = p.sessionsFor(issue)[0]?.session
    if (session) {
      return (
        <button
          type="button"
          className="cycle-note cycle-note--session"
          title={`Open session: ${session.record?.title ?? ''}`}
          onClick={(e) => {
            e.stopPropagation()
            p.onOpenSession(session.key)
          }}
        >
          <StatusDot
            status={session.status}
            size={8}
            read={!session.unread}
            aria-label={session.unread ? 'unread' : undefined}
          />
          <span className="cycle-note-word">{STATUS_WORDS[session.status]}</span>
        </button>
      )
    }
    if (periods.length === 0) return null
    if (kindOf(issue) === 'blocked') {
      return (
        <span className="cycle-note cycle-note--blocked">
          Blocked since {dayName(since(periods))}
        </span>
      )
    }
    if (longest?.issue === issue && now - since(periods) >= 3 * 86_400_000) {
      return <span className="cycle-note">{spanText(now - since(periods))}, longest here</span>
    }
    return null
  }

  return (
    <div className="cycle-view" data-cycle-view={cycle.id}>
      <section className="cycle-facts" aria-label={cycle.name}>
        <div className="cycle-facts-name">
          <h2>{cycle.name}</h2>
          {(dates || left) && <p>{[dates, left?.text].filter(Boolean).join(', ')}</p>}
        </div>
        <Figure value={`${done} of ${all.length}`} label="done" />
        {work && <Figure value={work} label="of work left" />}
        {notStarted > 0 && <Figure value={String(notStarted)} label="not started" />}
      </section>

      {history.error && (
        <p className="cycle-view-note" role="status">
          Jira didn’t send the history, so each bar starts at the ticket’s last move.
        </p>
      )}
      {days.length === 0 ? (
        <p className="cycle-view-note">
          {cycle.name} has no dates yet, so there are no days to show.
        </p>
      ) : (
        <div
          className={
            today !== null && today > 0.8 ? 'cycle-chart cycle-chart--late' : 'cycle-chart'
          }
        >
          <div className="cycle-lane cycle-lane--head">
            <span />
            <div className="cycle-track" ref={headRef}>
              {days.map((d, i) =>
                named(i) ? (
                  <span
                    key={d}
                    className={i === todayIndex ? 'cycle-day cycle-day--today' : 'cycle-day'}
                    style={{ left: `${(i / days.length) * 100}%` }}
                  >
                    {dayName(d)}
                  </span>
                ) : null
              )}
            </div>
          </div>
          {lanes.map((lane) => {
            const { issue, bars } = lane
            const selected = p.openKey === issue.key
            const picked = p.selected.includes(issue.key)
            return (
              <div
                key={issue.key}
                className={[
                  'cycle-lane cycle-lane--ticket',
                  issue.statusCategory === 'done' ? 'cycle-lane--done' : '',
                  selected || picked ? 'cycle-lane--selected' : ''
                ].join(' ')}
                data-issue={issue.key}
                data-nav-item=""
                aria-current={selected || undefined}
                aria-selected={picked || undefined}
                {...ticketHandlers(issue, p)}
              >
                <div className="cycle-lane-name">
                  <StatusCircle
                    issue={issue}
                    selecting={p.selected.length > 0}
                    onFinish={p.onFinish}
                  />
                  <span className="cycle-lane-title" title={`${issue.key} ${issue.summary}`}>
                    {issue.summary}
                  </span>
                  <Avatar name={issue.assignee} />
                </div>
                <div className="cycle-track">
                  {bars.map((b) => (
                    <span
                      key={`${b.from}-${b.status}`}
                      className={`cycle-bar cycle-bar--${b.kind}`}
                      style={{ left: `${b.left * 100}%`, width: `calc(${b.width * 100}% - 2px)` }}
                      title={barTitle(b, now)}
                    />
                  ))}
                  <span
                    className="cycle-note-slot"
                    style={{
                      left: `${Math.max(today ?? 0, ...bars.map((b) => b.left + b.width)) * 100}%`
                    }}
                  >
                    {note(lane)}
                  </span>
                </div>
              </div>
            )
          })}
          {today !== null && (
            <div className="cycle-lane cycle-today" aria-hidden="true">
              <span />
              <div className="cycle-track">
                <span className="cycle-today-line" style={{ left: `${today * 100}%` }} />
              </div>
            </div>
          )}
        </div>
      )}
      {days.length > 0 && (
        <div className="cycle-legend">
          {LEGEND.map(([kind, word]) => (
            <span key={kind}>
              <span className={`cycle-bar cycle-bar--${kind}`} aria-hidden="true" />
              {word}
            </span>
          ))}
        </div>
      )}
    </div>
  )
}

const since = (periods: { from: number }[]): number => periods[periods.length - 1].from

function barTitle(b: TimelineBar, now: number): string {
  if (b.kind === 'done' || b.kind === 'cancelled') return `${b.status} on ${dayName(b.from)}`
  return b.to === null
    ? `${b.status} since ${dayName(b.from)}, ${spanText(now - b.from)}`
    : `${b.status}, ${dayName(b.from)} to ${dayName(b.to)}, ${spanText(b.to - b.from)}`
}

/** A number with its label under it, for the top of the Cycle view and the recap. */
export function Figure({ value, label }: { value: string; label: string }): React.JSX.Element {
  return (
    <div className="cycle-figure">
      <strong>{value}</strong>
      <span>{label}</span>
    </div>
  )
}
