import { Button } from '../../components/primitives'
import { openExternal, type JiraSprint } from '../../api'
import { Avatar } from '../backlogGlyphs'
import { statusKind } from '../backlogStatus'
import { CycleLegend } from './CycleCalendar'
import { formatWork, hoursLeft, workingDays } from './cyclePlan'
import { barScale, daysText, wholeDays, type CycleGroupId } from './cycleWork'
import { BranchMark, LaneTitle, SessionChip, StatusCircle } from './ListRows'
import { cycleDates } from './recap'
import { RowActions, daysLeftText, ticketHandlers } from './shared'
import type { CyclePlaces, CycleTicket } from './useCyclePlaces'

/**
 * One cycle by what happens next: what needs you, what waits on others, what
 * is moving. Each bar is the working days since work began, against how long a
 * ticket usually takes.
 */
export function CycleView({
  cycle,
  places,
  collapsed,
  onToggle,
  now,
  ...p
}: {
  cycle: JiraSprint
  places: CyclePlaces
  collapsed: CycleGroupId[]
  onToggle: (id: CycleGroupId) => void
  now: number
} & RowActions): React.JSX.Element {
  const { groups, usual } = places
  const all = groups.flatMap((g) => g.tickets)
  const count = (category: string): number =>
    all.filter((t) => t.issue.statusCategory === category).length
  const barred = groups.filter((g) => g.id !== 'todo' && g.id !== 'done').flatMap((g) => g.tickets)
  const scale = barScale(
    barred.map((t) => t.days),
    usual
  )
  const mark = usual !== null && barred.length > 0 ? wholeDays(usual) : null

  const left = cycle.state === 'active' ? daysLeftText(cycle.endDate, now) : null
  const over = left?.text === 'Ended'
  const daysLeft = left && !over ? workingDays(new Date(now).toISOString(), cycle.endDate) : null
  const dates = cycleDates(cycle.startDate, cycle.endDate)
  const kinds = [...new Set(barred.flatMap((t) => t.stretches.map((s) => s.kind)))]

  return (
    <div className="cycle-view" data-cycle-view={cycle.id}>
      <section className="cycle-facts" aria-label={cycle.name}>
        <div className="cycle-facts-name">
          <h2>{cycle.name}</h2>
          {(dates || over) && <p>{[dates, over ? 'ended' : ''].filter(Boolean).join(', ')}</p>}
        </div>
        <Figure value={`${count('done')} of ${all.length}`} label="done" />
        {daysLeft !== null && (
          <Figure
            value={String(daysLeft)}
            label={daysLeft === 1 ? 'working day left' : 'working days left'}
          />
        )}
        <Figure value={String(count('indeterminate'))} label="started" extra />
        {count('new') > 0 && <Figure value={String(count('new'))} label="not started" extra />}
      </section>

      {places.historyError && (
        <p className="cycle-view-note" role="status">
          Jira didn’t send the history, so each bar starts at the ticket’s last move.
        </p>
      )}
      {all.length === 0 && <p className="cycle-view-note">No tickets here.</p>}

      <div className="cycle-chart">
        {mark !== null && (
          <div className="cycle-lane cycle-usual" aria-hidden="true">
            <span />
            <div className="cycle-track">
              <span
                className="cycle-usual-mark"
                data-cycle-usual={mark}
                style={{ left: `${Math.min(1, mark / scale) * 100}%` }}
              >
                <span>
                  Usually {mark} day{mark === 1 ? '' : 's'}
                </span>
              </span>
            </div>
          </div>
        )}
        {groups.map((g) => {
          if (g.tickets.length === 0) return null
          const plain = g.id === 'todo' || g.id === 'done'
          const closed = collapsed.includes(g.id)
          return (
            <section key={g.id} className="cycle-group" data-cycle-group={g.id}>
              <LaneTitle
                lane={{
                  id: g.id,
                  title: g.title,
                  items: g.tickets.map((t) => t.issue),
                  value: null
                }}
                collapsed={closed}
                onToggle={() => onToggle(g.id)}
                showWork={false}
                note={g.id === 'todo' ? estimateNote(g.tickets) : undefined}
              />
              {!closed &&
                g.tickets.map((t) => (
                  <CycleRow
                    key={t.issue.key}
                    ticket={t}
                    group={g.id}
                    plain={plain}
                    scale={scale}
                    usual={mark}
                    row={p}
                  />
                ))}
            </section>
          )
        })}
      </div>
      {kinds.length > 1 && <CycleLegend kinds={kinds} />}
    </div>
  )
}

/** "About 1d 2h, 2 without an estimate": estimates are rough, so it says so. */
function estimateNote(tickets: CycleTicket[]): string | undefined {
  const work = formatWork(hoursLeft(tickets.map((t) => t.issue)))
  if (!work) return undefined
  const without = tickets.filter((t) => !t.issue.estimate).length
  return `About ${work}${without ? `, ${without} without an estimate` : ''}`
}

function CycleRow({
  ticket,
  group,
  plain,
  scale,
  usual,
  row: p
}: {
  ticket: CycleTicket
  group: CycleGroupId
  /** No bar: it hasn't started, or it's done. */
  plain: boolean
  scale: number
  usual: number | null
  row: RowActions
}): React.JSX.Element {
  const { issue, stretches, days } = ticket
  const selected = p.openKey === issue.key
  const picked = p.selected.includes(issue.key)
  // A bar past the end of the scale is squeezed to fit; its count still says how long.
  const full = Math.max(scale, days)
  const long = usual !== null && wholeDays(days) > usual
  return (
    <div
      className={[
        'cycle-lane cycle-lane--ticket',
        plain ? 'cycle-lane--plain' : '',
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
        <StatusCircle issue={issue} selecting={p.selected.length > 0} onFinish={p.onFinish} />
        <span className="cycle-lane-title" title={`${issue.key} ${issue.summary}`}>
          {issue.summary}
        </span>
        {plain && <span className="backlog-row-key">{issue.key}</span>}
        <Avatar name={issue.assignee} />
      </div>
      {!plain && (
        <>
          <div className="cycle-track">
            {stretches.length > 0 && (
              <div className="cycle-spent">
                {stretches.map((s, n) => (
                  <span
                    key={n}
                    className={`cycle-bar cycle-bar--${s.kind}`}
                    style={{ width: `calc(${(s.days / full) * 100}% - 2px)` }}
                    title={`${s.status}, ${daysText(s.days)}`}
                  />
                ))}
                <span
                  className={long ? 'cycle-spent-days cycle-spent-days--long' : 'cycle-spent-days'}
                  title={long ? `Usually ${usual} day${usual === 1 ? '' : 's'}` : undefined}
                >
                  {daysText(days)}
                </span>
              </div>
            )}
          </div>
          <CycleState ticket={ticket} group={group} row={p} />
        </>
      )}
    </div>
  )
}

/** Why a ticket is in its group, and the one button that moves it on. */
function CycleState({
  ticket,
  group,
  row: p
}: {
  ticket: CycleTicket
  group: CycleGroupId
  row: RowActions
}): React.JSX.Element {
  const { issue, pr, prNeedsYou } = ticket
  const entries = p.sessionsFor(issue)
  const session = entries[0]?.session
  const kind = statusKind(issue.status, issue.statusCategory)
  const mark = (
    <BranchMark issue={issue} entries={entries} prFor={p.prFor} onCopy={p.onCopy} words />
  )
  const chip = <SessionChip entries={entries} onOpenSession={p.onOpenSession} />
  const state =
    prNeedsYou && pr ? (
      mark
    ) : group === 'you' ? (
      chip
    ) : kind === 'blocked' ? (
      <span className="cycle-state-blocked">Blocked for {daysText(ticket.daysHere)}</span>
    ) : kind === 'review' ? (
      pr || issue.pullRequests ? (
        mark
      ) : (
        <span>In review</span>
      )
    ) : session ? (
      chip
    ) : (
      <span>No session</span>
    )
  return (
    <div className="cycle-state">
      {state}
      {group === 'you' && (
        <span className="cycle-state-action">
          {prNeedsYou && pr ? (
            <Button
              variant="outlined"
              size="compact"
              onClick={(e) => {
                e.stopPropagation()
                void openExternal(pr.url)
              }}
            >
              Open PR
            </Button>
          ) : session ? (
            <Button
              variant="outlined"
              size="compact"
              onClick={(e) => {
                e.stopPropagation()
                p.onOpenSession(session.key)
              }}
            >
              Open session
            </Button>
          ) : null}
        </span>
      )}
    </div>
  )
}

/** A number with its label under it, for the top of the Cycle view and the recap. */
export function Figure({
  value,
  label,
  extra = false
}: {
  value: string
  label: string
  /** Left out when the view is narrow. */
  extra?: boolean
}): React.JSX.Element {
  return (
    <div className={extra ? 'cycle-figure cycle-figure--extra' : 'cycle-figure'}>
      <strong>{value}</strong>
      <span>{label}</span>
    </div>
  )
}
