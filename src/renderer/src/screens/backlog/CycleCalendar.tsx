import { useEffect, useRef, useState } from 'react'
import type { JiraIssue, JiraSprint } from '../../api'
import { StatusGlyph } from '../backlogGlyphs'
import type { StatusKind } from '../backlogStatus'
import { cycleDays, spanText, statusPeriods, timelineBars, type TimelineBar } from './cycleTimeline'
import type { StatusHistory } from './useStatusHistory'

const BAR_WORDS: [StatusKind, string][] = [
  ['progress', 'In progress'],
  ['review', 'In review'],
  ['blocked', 'Blocked'],
  ['done', 'Done']
]

const dayName = (t: number): string =>
  new Date(t).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric' })

/** A cycle looked back on, day by day: when each ticket was worked on, in review or blocked. */
export function CycleCalendar({
  cycle,
  tickets,
  history,
  categoryOf,
  now
}: {
  cycle: JiraSprint
  tickets: JiraIssue[]
  history: StatusHistory
  categoryOf: (status: string) => string
  now: number
}): React.JSX.Element | null {
  const headRef = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(400)
  useEffect(() => {
    const el = headRef.current
    if (!el) return
    const ro = new ResizeObserver(() => setWidth(el.clientWidth))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const start = cycle.startDate ? Date.parse(cycle.startDate) : NaN
  const end = cycle.endDate ? Date.parse(cycle.endDate) : NaN
  if (!Number.isFinite(start) || !Number.isFinite(end)) return null
  const days = cycleDays(start, end, now)
  // As many day names as fit without touching.
  const every = Math.max(1, Math.ceil((days.length * 54) / Math.max(width, 1)))
  const lanes = tickets
    .map((issue) => ({
      issue,
      bars: timelineBars(
        statusPeriods(issue, history.movesFor(issue.key), now),
        days,
        now,
        categoryOf
      )
    }))
    .filter((l) => l.bars.length > 0)
    .sort((a, b) => a.bars[0].from - b.bars[0].from)
  if (lanes.length === 0) return null
  return (
    <div className="cycle-calendar" data-cycle-calendar>
      <div className="cycle-calendar-lane">
        <span />
        <div className="cycle-track" ref={headRef}>
          {days.map((d, i) =>
            i % every === 0 ? (
              <span key={d} className="cycle-day" style={{ left: `${(i / days.length) * 100}%` }}>
                {dayName(d)}
              </span>
            ) : null
          )}
        </div>
      </div>
      {lanes.map(({ issue, bars }) => (
        <div key={issue.key} className="cycle-calendar-lane" data-calendar-issue={issue.key}>
          <span className="cycle-calendar-name" title={`${issue.key} ${issue.summary}`}>
            <StatusGlyph name={issue.status} category={issue.statusCategory} />
            <span className="cycle-recap-ticket">{issue.summary}</span>
          </span>
          <div className="cycle-track">
            {bars.map((b) => (
              <span
                key={`${b.from}-${b.status}`}
                className={`cycle-bar cycle-bar--${b.kind}`}
                style={{ left: `${b.left * 100}%`, width: `calc(${b.width * 100}% - 2px)` }}
                title={barTitle(b, now)}
              />
            ))}
          </div>
        </div>
      ))}
      <CycleLegend />
    </div>
  )
}

/** What the bar colours mean. */
export function CycleLegend({ kinds }: { kinds?: StatusKind[] }): React.JSX.Element {
  return (
    <div className="cycle-legend">
      {BAR_WORDS.filter(([kind]) => !kinds || kinds.includes(kind)).map(([kind, word]) => (
        <span key={kind}>
          <span className={`cycle-bar cycle-bar--${kind}`} aria-hidden="true" />
          {word}
        </span>
      ))}
    </div>
  )
}

function barTitle(b: TimelineBar, now: number): string {
  if (b.kind === 'done' || b.kind === 'cancelled') return `${b.status} on ${dayName(b.from)}`
  return b.to === null
    ? `${b.status} since ${dayName(b.from)}, ${spanText(now - b.from)}`
    : `${b.status}, ${dayName(b.from)} to ${dayName(b.to)}, ${spanText(b.to - b.from)}`
}
