import { useState } from 'react'
import { Button, Icon, Modal } from '../../components/primitives'
import type { JiraIssue, JiraSprint } from '../../api'
import { Avatar, StatusGlyph } from '../backlogGlyphs'
import { burnup, burnupPoints } from './burnup'
import { CycleCalendar } from './CycleCalendar'
import { Figure } from './CycleView'
import { statusPeriods, timeToFinish } from './cycleTimeline'
import { spentText } from './cycleWork'
import { buildRecap, recapForSlack } from './recap'
import { useStatusHistory } from './useStatusHistory'

/** The unfinished tickets named before "and N more". */
const NAMED = 5

/**
 * How a cycle went: what got finished, by whom, and what carries over. Shown
 * when a cycle is completed, and from the notice when everything in it is done.
 */
export function CycleRecap({
  cycle,
  tickets,
  hasSession,
  categoryOf,
  next,
  onCopy,
  onClose
}: {
  cycle: JiraSprint
  /** The cycle's tickets as they were when it ended. */
  tickets: JiraIssue[]
  hasSession: (issue: JiraIssue) => boolean
  categoryOf: (status: string) => string
  /** The one thing to do next: plan the next cycle, or complete this one. */
  next: { label: string; run: () => void } | null
  onCopy: (text: string, what: string) => void
  onClose: () => void
}): React.JSX.Element {
  const [now] = useState(() => Date.now())
  const history = useStatusHistory(tickets)
  const [calendar, setCalendar] = useState(false)
  const recap = buildRecap({
    name: cycle.name,
    startDate: cycle.startDate,
    endDate: cycle.endDate,
    tickets,
    hasSession: (key) => tickets.some((t) => t.key === key && hasSession(t)),
    timeToFinish: (key) => {
      const issue = tickets.find((t) => t.key === key)
      const moves = history.movesFor(key)
      return issue && moves ? timeToFinish(statusPeriods(issue, moves, now), categoryOf) : null
    }
  })
  const start = cycle.startDate ? Date.parse(cycle.startDate) : NaN
  const end = cycle.endDate ? Date.parse(cycle.endDate) : NaN
  const line =
    Number.isFinite(start) && Number.isFinite(end) && tickets.length > 0
      ? burnup({ startMs: start, endMs: end, nowMs: now, issues: tickets })
      : null
  const most = Math.max(1, ...recap.people.map((p) => p.count))
  const plural = (n: number): string => `${n} ticket${n === 1 ? '' : 's'}`

  return (
    <Modal
      title={`${cycle.name} is done`}
      width={680}
      trapFocus
      onClose={onClose}
      className="cycle-recap-modal"
    >
      <div className="cycle-recap" data-cycle-recap>
        <p className="cycle-recap-sub">
          {recap.finished.length} of {tickets.length} finished
          {recap.dates ? `, ${recap.dates}` : ''}
        </p>
        <div className="cycle-recap-figures">
          <Figure
            value={String(recap.finished.length)}
            label={recap.finished.length === 1 ? 'ticket finished' : 'tickets finished'}
          />
          {recap.withSession > 0 && (
            <Figure value={String(recap.withSession)} label="had a session" />
          )}
          {recap.typicalDays !== null && (
            <Figure value={spentText(recap.typicalDays)} label="typical time to finish" />
          )}
        </div>
        {line && (
          <svg
            className="cycle-recap-line"
            viewBox="0 0 600 120"
            preserveAspectRatio="none"
            role="img"
            aria-label={`${recap.finished.length} of ${tickets.length} tickets done by the end`}
          >
            <line x1={0} y1={1} x2={600} y2={1} />
            <polyline points={burnupPoints(line, 600, 118)} />
          </svg>
        )}
        {line && (
          <section>
            <button
              type="button"
              className="cycle-recap-toggle"
              aria-expanded={calendar}
              onClick={() => setCalendar((v) => !v)}
            >
              <Icon name={calendar ? 'ChevronDown' : 'ChevronRight'} size={14} />
              Day by day
            </button>
            {calendar && (
              <CycleCalendar
                cycle={cycle}
                tickets={tickets}
                history={history}
                categoryOf={categoryOf}
                now={now}
              />
            )}
          </section>
        )}
        <div className="cycle-recap-columns">
          {recap.people.length > 0 && (
            <section>
              <h3>Who finished what</h3>
              <ul>
                {recap.people.map((p) => (
                  <li key={p.name ?? ''} title={p.name ?? 'Unassigned'}>
                    <Avatar name={p.name} />
                    <span className="cycle-recap-bar" aria-hidden="true">
                      <span style={{ width: `${(p.count / most) * 100}%` }} />
                    </span>
                    <span className="cycle-recap-count">{plural(p.count)}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {recap.carrying.length > 0 && (
            <section>
              <h3>Carrying over</h3>
              <ul>
                {recap.carrying.slice(0, NAMED).map((t) => (
                  <li key={t.key} title={`${t.key} ${t.summary}`}>
                    <StatusGlyph name={t.status} category={t.statusCategory} />
                    <span className="cycle-recap-ticket">{t.summary}</span>
                  </li>
                ))}
                {recap.carrying.length > NAMED && (
                  <li className="cycle-recap-more">and {recap.carrying.length - NAMED} more</li>
                )}
              </ul>
            </section>
          )}
        </div>
        <div className="cycle-recap-actions">
          <Button
            variant="outlined"
            onClick={() => onCopy(recapForSlack(recap), 'the recap for Slack')}
          >
            Copy for Slack
          </Button>
          {next ? (
            <Button variant="filled" onClick={next.run}>
              {next.label}
            </Button>
          ) : (
            <Button variant="filled" onClick={onClose}>
              Done
            </Button>
          )}
        </div>
      </div>
    </Modal>
  )
}
