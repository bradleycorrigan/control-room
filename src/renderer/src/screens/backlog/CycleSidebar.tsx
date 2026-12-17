import { useState } from 'react'
import { Icon, IconButton } from '../../components/primitives'
import { type JiraBoardData, type JiraIssue } from '../../api'
import { useStoredState } from '../../state/useStoredState'
import { DRAG_TYPE } from '../backlogStatus'
import { burnup, burnupPoints } from './burnup'
import { useDropHighlight } from './useDropHighlight'
import { SidebarPortal } from '../../components/SidebarSlot'
import { CycleFilter, LaneValue, NO_EPIC, Who, daysLeftText, useSettledOrder } from './shared'

/**
 * The Backlog's sidebar: whose tickets and saved views, the cycles and the
 * epics. Each cycle and epic is a filter to click and a place to drop a
 * ticket — onto an epic to set it, onto a cycle to move it in or out.
 *
 * Built from the Sessions rail's own parts (projects-rail, its rows and
 * section titles) and drawn into the same frame column App.tsx mounts beside
 * the main panel (SidebarPortal), so the two read as one app.
 */
export function BacklogSidebar({
  board,
  who,
  onWho,
  counts,
  views,
  cycle,
  onCycle,
  activeSprint,
  allTickets,
  epicTickets,
  epicFilter,
  settleKey,
  onEpic,
  onDrop,
  onPlanCycle
}: {
  board: JiraBoardData
  /** The tab the people filter sits on; null once it has moved off every tab. */
  who: Who | null
  onWho: (w: Who) => void
  counts: Record<Who, number>
  views: React.ReactNode
  /** The one cycle picked; null when the filter has several. */
  cycle: CycleFilter | null
  onCycle: (c: CycleFilter) => void
  activeSprint: { id: number; name: string; endDate?: string } | null
  allTickets: JiraIssue[]
  /** The tickets every other filter lets through, for the epic counts. */
  epicTickets: JiraIssue[]
  epicFilter: string | null
  /** Changes when the view does; until then the epic list holds its order. */
  settleKey: string
  onEpic: (key: string | null) => void
  onDrop: (key: string, value: LaneValue) => void
  /** Opens the planning view for that cycle — the sidebar row's hover action. */
  onPlanCycle: (sprintId: number) => void
}): React.JSX.Element {
  const [showEmpty, setShowEmpty] = useState(false)
  const epics = new Map<string, string>()
  for (const e of board.epics) epics.set(e.key, e.summary)
  for (const i of allTickets) if (i.parent) epics.set(i.parent.key, i.parent.summary)
  const epicRows = [...epics.entries()]
    .map(([key, summary]) => {
      const mine = allTickets.filter((i) => i.parent?.key === key)
      return {
        key,
        summary,
        count: epicTickets.filter((i) => i.parent?.key === key).length,
        done: mine.filter((i) => i.statusCategory === 'done').length,
        total: mine.length
      }
    })
    .sort((a, b) => b.count - a.count || a.summary.localeCompare(b.summary))
  // Sorted by count when you arrive, then held still: moving a ticket only
  // changes the numbers, and an epic whose last ticket left stays put at 0
  // until you change the view.
  const epicOrder = useSettledOrder(
    epicRows.filter((e) => e.count > 0 || e.key === epicFilter).map((e) => e.key),
    settleKey
  )
  const withTickets = epicOrder
    .map((key) => epicRows.find((e) => e.key === key))
    .filter((e): e is (typeof epicRows)[number] => Boolean(e))
  const empty = epicRows.filter((e) => !epicOrder.includes(e.key))
  const noEpic = epicTickets.filter((i) => !i.parent).length
  const inCycle = allTickets.filter((i) => i.sprint?.state === 'active')
  const activeSprintFull = activeSprint
    ? (board.sprints.find((sp) => sp.id === activeSprint.id) ?? activeSprint)
    : null
  const [now] = useState(() => Date.now())
  return (
    <SidebarPortal>
      <nav className="projects-rail backlog-sidebar" aria-label="Tickets sidebar">
        <SidebarSection id="views" title="Views" first>
          <div
            className="projects-rail-items backlog-rail-items"
            role="radiogroup"
            aria-label="Whose tickets"
          >
            {(
              [
                ['all', 'Everyone', 'Users'],
                ['mine', 'Mine', 'User'],
                ['unassigned', 'Unassigned', 'UserX']
              ] as const
            ).map(([value, label, icon]) => (
              <button
                key={value}
                type="button"
                role="radio"
                aria-checked={who === value}
                className={`projects-rail-item backlog-filter${who === value ? ' projects-rail-item-selected backlog-filter--selected' : ''}`}
                onClick={() => onWho(value)}
              >
                <span className="projects-rail-label-wrapper">
                  <Icon name={icon} size={16} />
                  <span className="projects-rail-label backlog-rail-label">{label}</span>
                </span>
                <span className="projects-rail-count">{counts[value]}</span>
              </button>
            ))}
            {views}
          </div>
        </SidebarSection>

        <SidebarSection id="cycles" title="Cycles">
          <div className="projects-rail-items backlog-rail-items">
            {activeSprintFull && (
              <SidebarItem
                label={activeSprintFull.name}
                active={cycle === 'current'}
                onClick={() => onCycle('current')}
                drop={{ kind: 'cycle', sprintId: activeSprintFull.id }}
                onDrop={onDrop}
                dataCycle="current"
                onPlan={() => onPlanCycle(activeSprintFull.id)}
                card
                icon={null}
              >
                <CycleCard sprint={activeSprintFull} issues={inCycle} now={now} />
              </SidebarItem>
            )}
            <SidebarItem
              label="All open"
              icon={<Icon name="Layers" size={16} />}
              count={allTickets.length}
              active={cycle === 'all'}
              onClick={() => onCycle('all')}
            />
            {board.sprints
              .filter((sp) => sp.state !== 'active')
              .map((sp) => (
                <SidebarItem
                  key={sp.id}
                  label={sp.name}
                  icon={<Icon name="CalendarClock" size={16} />}
                  count={allTickets.filter((i) => i.sprint?.id === sp.id).length}
                  active={cycle === `sprint:${sp.id}`}
                  onClick={() => onCycle(`sprint:${sp.id}`)}
                  drop={{ kind: 'cycle', sprintId: sp.id }}
                  onDrop={onDrop}
                  dataCycle={`sprint-${sp.id}`}
                  onPlan={() => onPlanCycle(sp.id)}
                />
              ))}
            <SidebarItem
              label="Backlog"
              icon={<Icon name="Inbox" size={16} />}
              count={allTickets.filter((i) => !i.sprint).length}
              active={cycle === 'backlog'}
              onClick={() => onCycle('backlog')}
              drop={{ kind: 'cycle', sprintId: null }}
              onDrop={onDrop}
              dataCycle="backlog"
            />
          </div>
        </SidebarSection>

        <SidebarSection id="epics" title="Epics">
          <div className="projects-rail-items backlog-rail-items">
            <SidebarItem
              label="All epics"
              icon={<Icon name="Diamond" size={16} />}
              active={!epicFilter}
              onClick={() => onEpic(null)}
            />
            {withTickets.map((e) => (
              <SidebarItem
                key={e.key}
                label={e.summary}
                title={`${e.key}, ${e.done} of ${e.total} done`}
                icon={<EpicRing done={e.done} total={e.total} />}
                count={e.count}
                active={epicFilter === e.key}
                onClick={() => onEpic(epicFilter === e.key ? null : e.key)}
                drop={{ kind: 'epic', key: e.key }}
                onDrop={onDrop}
                dataEpic={e.key}
              />
            ))}
            <SidebarItem
              label="No epic"
              icon={<span className="backlog-epic-mark backlog-epic-mark--none" />}
              count={noEpic}
              active={epicFilter === NO_EPIC}
              onClick={() => onEpic(epicFilter === NO_EPIC ? null : NO_EPIC)}
              drop={{ kind: 'epic', key: null }}
              onDrop={onDrop}
              dataEpic="none"
            />
            {empty.length > 0 && (
              <button
                type="button"
                className="projects-rail-item backlog-sidebar-more"
                onClick={() => setShowEmpty((v) => !v)}
              >
                <span className="projects-rail-label backlog-rail-label">
                  {showEmpty ? 'Hide' : 'Show'} {empty.length} epics with nothing here
                </span>
              </button>
            )}
            {showEmpty &&
              empty.map((e) => (
                <SidebarItem
                  key={e.key}
                  label={e.summary}
                  title={`${e.key}, ${e.done} of ${e.total} done`}
                  icon={<EpicRing done={e.done} total={e.total} />}
                  count={0}
                  active={false}
                  onClick={() => onEpic(e.key)}
                  drop={{ kind: 'epic', key: e.key }}
                  onDrop={onDrop}
                  dataEpic={e.key}
                />
              ))}
          </div>
        </SidebarSection>
      </nav>
    </SidebarPortal>
  )
}
export function SidebarItem({
  label,
  title,
  icon,
  count,
  active,
  onClick,
  drop,
  onDrop,
  dataEpic,
  dataCycle,
  onPlan,
  card = false,
  children
}: {
  label: string
  title?: string
  icon: React.ReactNode
  count?: number
  active: boolean
  onClick: () => void
  drop?: LaneValue
  onDrop?: (key: string, value: LaneValue) => void
  dataEpic?: string
  dataCycle?: string
  /** A cycle row only: opens its planning view. Shows on hover/focus. */
  onPlan?: () => void
  /** The row is a card: its children are the whole content, with no icon or label row. */
  card?: boolean
  children?: React.ReactNode
}): React.JSX.Element {
  const { over, enter, leave, clear } = useDropHighlight()
  return (
    <div
      className={[
        'backlog-sidebar-item-wrap',
        onPlan ? 'backlog-sidebar-item-wrap--plannable' : ''
      ].join(' ')}
    >
      <button
        type="button"
        className={[
          'projects-rail-item',
          'backlog-sidebar-item',
          active ? 'projects-rail-item-selected' : '',
          card ? 'backlog-sidebar-item--card' : '',
          over ? 'backlog-sidebar-item--over' : ''
        ].join(' ')}
        aria-pressed={active}
        title={title ?? label}
        data-sidebar-epic={dataEpic}
        data-sidebar-cycle={dataCycle}
        onClick={onClick}
        onDragOver={(e) => {
          if (!drop || !e.dataTransfer.types.includes(DRAG_TYPE)) return
          e.preventDefault()
          enter()
        }}
        onDragLeave={leave}
        onDrop={(e) => {
          if (!drop || !onDrop) return
          e.preventDefault()
          clear()
          const key = e.dataTransfer.getData(DRAG_TYPE)
          if (key) onDrop(key, drop)
        }}
      >
        {card ? (
          children
        ) : (
          <>
            <span className="projects-rail-label-wrapper">
              <span className="backlog-sidebar-icon">{icon}</span>
              <span className="projects-rail-label backlog-rail-label">{label}</span>
            </span>
            {count !== undefined && <span className="projects-rail-count">{count}</span>}
          </>
        )}
      </button>
      {onPlan && (
        <IconButton
          icon="LayoutList"
          label={`Plan ${label}`}
          tooltip="Plan cycle"
          size={28}
          className="backlog-sidebar-item-plan"
          data-sidebar-plan={dataCycle}
          onClick={(e) => {
            e.stopPropagation()
            onPlan()
          }}
        />
      )}
    </div>
  )
}
/** A sidebar section: a small muted label that folds the section (remembered). */
export function SidebarSection({
  id,
  title,
  first = false,
  count,
  defaultFolded = false,
  children
}: {
  id: string
  title: string
  first?: boolean
  /** Starts folded until the person opens it. */
  defaultFolded?: boolean
  /** A number after the label, as on the rows. */
  count?: number
  children: React.ReactNode
}): React.JSX.Element {
  const [folded, setFolded] = useStoredState<boolean>(`backlog-sidebar-fold-${id}`, defaultFolded)
  return (
    <section
      className="backlog-sidebar-section"
      data-sidebar-section={id}
      data-count={count ?? undefined}
    >
      <h2
        className={`projects-rail-header backlog-rail-section${first ? ' backlog-rail-section--first' : ''}`}
      >
        <button
          type="button"
          className="backlog-sidebar-section-head"
          aria-expanded={!folded}
          onClick={() => setFolded(!folded)}
        >
          <span className="projects-rail-title">{title}</span>
          {count !== undefined && <span className="projects-rail-count">{count}</span>}
          <Icon name={folded ? 'ChevronRight' : 'ChevronDown'} size={12} />
        </button>
      </h2>
      {!folded && children}
    </section>
  )
}
/** Done out of total, as a small ring before the epic's name. */
export function EpicRing({ done, total }: { done: number; total: number }): React.JSX.Element {
  const r = 5
  const c = 2 * Math.PI * r
  const share = total > 0 ? done / total : 0
  return (
    <svg
      className="backlog-epic-ring"
      width={14}
      height={14}
      viewBox="0 0 14 14"
      aria-hidden="true"
      data-epic-ring={`${done}/${total}`}
    >
      <circle className="backlog-epic-ring-track" cx={7} cy={7} r={r} />
      {share > 0 && (
        <circle
          className="backlog-epic-ring-done"
          cx={7}
          cy={7}
          r={r}
          strokeDasharray={`${(share * c).toFixed(2)} ${c.toFixed(2)}`}
          transform="rotate(-90 7 7)"
        />
      )}
    </svg>
  )
}
/** The current cycle in the sidebar: days left, a burn-up line, done out of total. */
export function CycleCard({
  sprint,
  issues,
  now
}: {
  sprint: { name: string; startDate?: string; endDate?: string }
  issues: JiraIssue[]
  now: number
}): React.JSX.Element {
  const left = daysLeftText(sprint.endDate, now)
  const end = sprint.endDate ? Date.parse(sprint.endDate) : NaN
  const startParsed = sprint.startDate ? Date.parse(sprint.startDate) : NaN
  const start = Number.isFinite(startParsed)
    ? startParsed
    : Number.isFinite(end)
      ? end - 14 * 86_400_000
      : NaN
  const done = issues.filter((i) => i.statusCategory === 'done').length
  const series =
    Number.isFinite(start) && Number.isFinite(end) && issues.length > 0
      ? burnup({ startMs: start, endMs: end, nowMs: now, issues })
      : null
  const W = 140
  const H = 28
  const line = series
    ? (series.done.length === 1 ? `0,${H - 2} ` : '') + burnupPoints(series, W, H - 2)
    : ''
  return (
    <span className="backlog-cycle-card">
      <span className="backlog-cycle-card-top">
        <span className="backlog-cycle-card-name">{sprint.name}</span>
        {left && (
          <span
            className={
              left.soon ? 'backlog-cycle-days backlog-cycle-days--soon' : 'backlog-cycle-days'
            }
          >
            {left.text}
          </span>
        )}
      </span>
      {series && (
        <svg
          className="backlog-burnup"
          viewBox={`0 0 ${W} ${H}`}
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <line className="backlog-burnup-scope" x1={0} y1={1} x2={W} y2={1} />
          <polyline className="backlog-burnup-done" points={line} />
        </svg>
      )}
      <span className="backlog-cycle-card-done">
        {done} of {issues.length} done
      </span>
    </span>
  )
}
