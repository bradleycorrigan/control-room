import { useState } from 'react'
import { type JiraColumn, type JiraIssue } from '../../api'
import { statusKind } from '../backlogStatus'
import { statusPeriods, timeIn } from './cycleTimeline'
import { spentText, weekdaysBetween } from './cycleWork'
import { type StatusOption } from './shared'
import { useStatusHistory } from './useStatusHistory'

/** The most steps the strip shows; a longer workflow shows the ones around the ticket. */
const MOST = 5

/**
 * Where a ticket is on its way to done: one step per board column, with the
 * time it spent in each. Click any other step to move it there.
 */
export function TicketPath({
  issue,
  columns,
  statuses,
  onMove
}: {
  issue: JiraIssue
  columns: JiraColumn[]
  /** The statuses this ticket's project has. */
  statuses: StatusOption[]
  onMove: (to: StatusOption) => void
}): React.JSX.Element | null {
  const { movesFor } = useStatusHistory([issue])
  const [now] = useState(() => Date.now())
  const moves = movesFor(issue.key)
  const periods = statusPeriods(issue, moves, now)

  const all = columns.flatMap((c) => {
    const here = c.statuses
      .map((name) => statuses.find((s) => s.name === name))
      .filter((s): s is StatusOption => Boolean(s))
    const current = here.find((s) => s.name === issue.status)
    // The step a ticket passes through on the way: "To Do" rather than
    // "Backlog", and never Cancelled or Blocked unless that's where it is.
    const step =
      current ??
      here.find(
        (s) => !['backlog', 'blocked', 'cancelled'].includes(statusKind(s.name, s.category))
      ) ??
      here.find((s) => statusKind(s.name, s.category) === 'backlog')
    return step ? [{ step, names: here.map((s) => s.name), current: Boolean(current) }] : []
  })
  const rank = (s: StatusOption): number =>
    s.category === 'new' ? 0 : s.category === 'done' ? 2 : 1
  const ordered = [...all].sort((a, b) => rank(a.step) - rank(b.step))
  const at = ordered.findIndex((s) => s.current)
  if (at < 0 || ordered.length < 2) return null
  const from = Math.max(0, Math.min(at - 2, ordered.length - MOST))
  const steps = ordered.slice(from, from + MOST)
  const last = periods[periods.length - 1]

  return (
    <div className="backlog-next-status ticket-path" role="group" aria-label="Move to">
      <span
        className="ticket-path-here"
        aria-hidden="true"
        style={{
          width: `calc((100% - 6px) / ${steps.length})`,
          transform: `translateX(${(at - from) * 100}%)`
        }}
      />
      {steps.map(({ step, names, current }, n) => {
        const past = from + n < at
        const spent = past ? timeIn(periods, names, now) : null
        const note = current
          ? last
            ? step.category === 'done'
              ? now - last.from < 3_600_000
                ? 'Just now'
                : `${spentText(weekdaysBetween(last.from, now))} ago`
              : now - last.from < 3_600_000
                ? 'Just now'
                : spentText(weekdaysBetween(last.from, now))
            : 'Now'
          : past
            ? spent !== null
              ? spentText(spent)
              : moves
                ? 'Skipped'
                : 'Earlier'
            : 'Move here'
        const body = (
          <>
            <span className="ticket-path-name">{step.name}</span>
            <span className="ticket-path-note">{note}</span>
          </>
        )
        return current ? (
          <span key={step.name} className="ticket-path-step" aria-current="step" title={step.name}>
            {body}
          </span>
        ) : (
          <button
            key={step.name}
            type="button"
            className={
              past
                ? 'ticket-path-step ticket-path-step--past'
                : 'ticket-path-step backlog-next-status-option'
            }
            title={`Move to ${step.name}`}
            onClick={() => onMove(step)}
          >
            {body}
          </button>
        )
      })}
    </div>
  )
}
