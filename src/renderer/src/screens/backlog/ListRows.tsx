import { useEffect, useRef, useState } from 'react'
import { Icon, StatusDot } from '../../components/primitives'
import { STATUS_WORDS } from '../../components/primitives/Badge'
import {
  loadTicketPullRequests,
  openExternal,
  type PullRequestInfo,
  type JiraIssue
} from '../../api'
import { Avatar, EpicMark, PriorityGlyph, SlackGlyph, StatusGlyph } from '../backlogGlyphs'
import { DRAG_TYPE } from '../backlogStatus'
import { ageSource, ticketAge } from './ticketAge'
import { TITLE_COL, titleColumnEnd } from './rowColumns'
import { useDropHighlight } from './useDropHighlight'
import { type SessionEntry } from './ticketSessions'
import { PickCheck, SelectionAction, SelectionBar } from '../../components/selection'
import {
  CATEGORY_PHRASE,
  CycleFilter,
  EditField,
  GROUP_LABELS,
  GroupBy,
  Lane,
  LaneValue,
  RowActions,
  fullDate,
  rowHas,
  slackLink,
  ticketHandlers,
  typeName,
  when
} from './shared'

export function LaneMark({ lane }: { lane: Lane }): React.JSX.Element | null {
  const v = lane.value
  if (v?.kind === 'column') return <StatusGlyph name={v.column.name} category={v.category} />
  if (v?.kind === 'epic') return v.key ? <EpicMark /> : null
  if (lane.id === 'current') return <Icon name="RefreshCw" size={14} />
  if (lane.id === 'backlog') return <Icon name="Inbox" size={14} />
  return null
}
export function LaneTitle({
  lane,
  collapsed,
  onToggle,
  nested = false
}: {
  lane: Lane
  collapsed?: boolean
  onToggle?: () => void
  nested?: boolean
}): React.JSX.Element {
  const Tag = nested ? 'h3' : 'h2'
  return (
    <Tag
      className={[
        nested ? 'backlog-subgroup-title' : 'backlog-group-title',
        onToggle ? 'backlog-group-title--toggle' : ''
      ].join(' ')}
      onClick={onToggle}
    >
      {onToggle && (
        <button
          type="button"
          className="backlog-group-toggle"
          aria-expanded={!collapsed}
          aria-label={`${collapsed ? 'Expand' : 'Collapse'} ${lane.title}`}
          onClick={(e) => {
            e.stopPropagation()
            onToggle()
          }}
        >
          <Icon name={collapsed ? 'ChevronRight' : 'ChevronDown'} size={14} />
        </button>
      )}
      <LaneMark lane={lane} />
      {/* One line of text on a shared baseline: the name, its reference, the count. */}
      <span className="backlog-group-label">
        <span className="backlog-group-name">{lane.title}</span>
        {lane.hint && (
          <span
            className={
              lane.value?.kind === 'cycle'
                ? 'backlog-group-hint backlog-group-hint--name'
                : 'backlog-group-hint'
            }
          >
            {lane.hint}
          </span>
        )}
        <span className="backlog-group-count">{lane.items.length}</span>
      </span>
    </Tag>
  )
}
/** A group that is also a drop target: drop a ticket in and it joins. */
export function DropGroup({
  lane,
  values,
  nested = false,
  collapsed,
  onToggle,
  onDropIssue,
  extra,
  children
}: {
  lane: Lane
  /** Under the title: planning's facts and load for a cycle. */
  extra?: React.ReactNode
  /** Everything a ticket dropped here becomes: the group's, and its parent group's. */
  values: LaneValue[]
  nested?: boolean
  collapsed?: boolean
  onToggle?: () => void
  onDropIssue: (key: string, values: LaneValue[]) => void
  children: React.ReactNode
}): React.JSX.Element {
  const { over, enter, leave, clear } = useDropHighlight()
  // A drop in a group nested inside this one never reaches this one, so its
  // highlight stayed on after the drop. Any drag ending clears it.
  useEffect(() => {
    if (!over) return
    window.addEventListener('drop', clear, true)
    window.addEventListener('dragend', clear, true)
    return () => {
      window.removeEventListener('drop', clear, true)
      window.removeEventListener('dragend', clear, true)
    }
  }, [over, clear])
  const base = nested ? 'backlog-subgroup' : 'backlog-group'
  return (
    <section
      className={over ? `${base} ${base}--over` : base}
      data-lane={lane.id}
      onDragOver={(e) => {
        if (!values.some(Boolean) || !e.dataTransfer.types.includes(DRAG_TYPE)) return
        // The innermost group takes it.
        e.stopPropagation()
        e.preventDefault()
        e.dataTransfer.dropEffect = 'move'
        enter()
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) leave()
      }}
      onDrop={(e) => {
        e.preventDefault()
        e.stopPropagation()
        clear()
        const key = e.dataTransfer.getData(DRAG_TYPE)
        if (key) onDropIssue(key, values)
      }}
    >
      <LaneTitle lane={lane} nested={nested} collapsed={collapsed} onToggle={onToggle} />
      {extra}
      {children}
    </section>
  )
}
/** Where a dragged ticket can go that isn't on screen: empty groups, as chips. */
export function DragBar({
  getGroups,
  onDropIssue
}: {
  getGroups: () => { by: GroupBy; lanes: Lane[] }[]
  onDropIssue: (key: string, value: LaneValue) => void
}): React.JSX.Element | null {
  // Its own state: starting a drag shows the bar without re-rendering the
  // screen and every row on it (that was the pause as a drag began).
  const [groups, setGroups] = useState<{ by: GroupBy; lanes: Lane[] }[]>([])
  const latest = useRef(getGroups)
  useEffect(() => {
    latest.current = getGroups
  })
  useEffect(() => {
    let timer = 0
    // Not in the same tick: showing the bar changes the page, and Chromium
    // cancels a drag whose page changes as it starts (dragstart, then
    // dragend at once, and the ticket never moves). On the way out it waits
    // until the drop has been handled, or a drop on a chip would be lost.
    const start = (e: DragEvent): void => {
      if (!(e.target as HTMLElement | null)?.dataset?.issue) return
      window.clearTimeout(timer)
      timer = window.setTimeout(() => setGroups(latest.current()), 0)
    }
    const end = (): void => {
      window.clearTimeout(timer)
      timer = window.setTimeout(() => setGroups((g) => (g.length ? [] : g)), 0)
    }
    window.addEventListener('dragstart', start)
    window.addEventListener('dragend', end, true)
    window.addEventListener('drop', end, true)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('dragstart', start)
      window.removeEventListener('dragend', end, true)
      window.removeEventListener('drop', end, true)
    }
  }, [])
  if (groups.length === 0) return null
  return (
    <div className="backlog-drag-bar" role="group" aria-label="Drop into an empty group">
      {groups.map((g) => (
        <div key={g.by} className="backlog-drag-bar-row">
          <span className="backlog-drag-bar-label">{GROUP_LABELS[g.by]}</span>
          {g.lanes.map((lane) => (
            <DropChip key={lane.id} lane={lane} onDropIssue={onDropIssue} />
          ))}
        </div>
      ))}
    </div>
  )
}
export function DropChip({
  lane,
  onDropIssue
}: {
  lane: Lane
  onDropIssue: (key: string, value: LaneValue) => void
}): React.JSX.Element {
  const { over, enter, leave, clear } = useDropHighlight()
  return (
    <span
      className={over ? 'backlog-drop-chip backlog-drop-chip--over' : 'backlog-drop-chip'}
      data-drop-chip={lane.id}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes(DRAG_TYPE)) return
        e.stopPropagation()
        e.preventDefault()
        e.dataTransfer.dropEffect = 'move'
        enter()
      }}
      onDragLeave={leave}
      onDrop={(e) => {
        e.preventDefault()
        e.stopPropagation()
        clear()
        const key = e.dataTransfer.getData(DRAG_TYPE)
        if (key) onDropIssue(key, lane.value)
      }}
    >
      <LaneMark lane={lane} />
      <span className="backlog-group-name">{lane.title}</span>
    </span>
  )
}
/** The session a ticket is in: its status in colour and words, and a way in. */
export function SessionChip({
  entries,
  onOpenSession
}: {
  entries: SessionEntry[]
  onOpenSession: (liveKey: string) => void
}): React.JSX.Element | null {
  const first = entries[0]
  if (!first) return null
  const others = entries.length - 1
  return (
    <button
      type="button"
      className="backlog-session-chip"
      title={`Open session: ${first.session.record?.title ?? ''} (${STATUS_WORDS[first.session.status]})${others ? `, and ${others} more` : ''}`}
      onClick={(e) => {
        e.stopPropagation()
        onOpenSession(first.session.key)
      }}
    >
      <StatusDot
        status={first.session.status}
        size={8}
        read={!first.session.unread}
        aria-label={first.session.unread ? 'unread' : undefined}
      />
      <span className="backlog-session-chip-word">{STATUS_WORDS[first.session.status]}</span>
      {others > 0 && <span className="backlog-session-chip-more">+{others}</span>}
    </button>
  )
}
/**
 * The ticket's code: its session's pull request when there is one (open it),
 * else the branch it's on (click to copy the name).
 */
export function BranchMark({
  issue,
  entries,
  prFor,
  onCopy
}: {
  issue: JiraIssue
  entries: SessionEntry[]
  prFor: (recordId: string) => PullRequestInfo | null
  onCopy: (text: string, what: string) => void
}): React.JSX.Element | null {
  const record = entries.find((e) => e.session.record?.branch && !e.session.record.investigation)
    ?.session.record
  const pr = record ? prFor(record.id) : null
  // No PR from the session's own branch — but Jira may know of one (its
  // GitHub integration links PRs by key, from whatever branch or repo).
  if ((!pr || pr.state === 'CLOSED') && issue.pullRequests) {
    const state = issue.pullRequests
    return (
      <button
        type="button"
        className={`backlog-icon-link backlog-pr backlog-pr--${state}`}
        aria-label={`Pull request (${state})`}
        title={`${state === 'open' ? 'Open' : 'Merged'} pull request - click to open it`}
        onClick={(e) => {
          e.stopPropagation()
          void loadTicketPullRequests(issue.key).then((r) => {
            const first = r.ok ? r.value[0] : undefined
            if (first) void openExternal(first.url)
            else void openExternal(issue.url)
          })
        }}
      >
        <Icon name={state === 'merged' ? 'GitMerge' : 'GitPullRequest'} size={14} />
      </button>
    )
  }
  if (!record) return null
  if (pr && pr.state !== 'CLOSED') {
    const state = pr.state === 'MERGED' ? 'merged' : pr.isDraft ? 'draft' : 'open'
    return (
      <button
        type="button"
        className={`backlog-icon-link backlog-pr backlog-pr--${state}`}
        aria-label={`Pull request #${pr.number} (${state})`}
        title={`Pull request #${pr.number}, ${state}: ${pr.title}`}
        onClick={(e) => {
          e.stopPropagation()
          void openExternal(pr.url)
        }}
      >
        <Icon name={state === 'merged' ? 'GitMerge' : 'GitPullRequest'} size={14} />
      </button>
    )
  }
  return (
    <button
      type="button"
      className="backlog-icon-link backlog-branch"
      aria-label={`Branch ${record.branch}`}
      title={`Branch ${record.branch}. Click to copy`}
      onClick={(e) => {
        e.stopPropagation()
        onCopy(record.branch, 'the branch name')
      }}
    >
      <Icon name="GitBranch" size={14} />
    </button>
  )
}
export function SlackButton({ issue }: { issue: JiraIssue }): React.JSX.Element | null {
  const url = slackLink(issue)
  if (!url) return null
  return (
    <button
      type="button"
      className="backlog-icon-link"
      aria-label="Open in Slack"
      title="Open the Slack thread"
      onClick={(e) => {
        e.stopPropagation()
        void openExternal(url)
      }}
    >
      <SlackGlyph size={14} />
    </button>
  )
}
/** Every value on a ticket sits in its own contained pill. */
export function Pill({
  children,
  tone,
  className = '',
  title
}: {
  children: React.ReactNode
  tone?: 'accent'
  className?: string
  title?: string
}): React.JSX.Element {
  return (
    <span
      className={['backlog-pill', tone ? `backlog-pill--${tone}` : '', className].join(' ')}
      title={title}
    >
      {children}
    </span>
  )
}
/** A value on a row or card that edits in place: click it for its picker. */
export function Editable({
  label,
  className = '',
  onEdit,
  onFilter,
  children
}: {
  label: string
  className?: string
  onEdit?: (anchor: HTMLElement) => void
  /** ⌥-click: show only the tickets that share this value. */
  onFilter?: () => void
  children: React.ReactNode
}): React.JSX.Element {
  if (!onEdit) return <span className={className}>{children}</span>
  return (
    <button
      type="button"
      className={`backlog-edit ${className}`}
      aria-label={label}
      title={onFilter ? `${label}. ⌥-click to show only these` : label}
      draggable={false}
      onClick={(e) => {
        if (e.altKey && onFilter) {
          e.preventDefault()
          e.stopPropagation()
          onFilter()
          return
        }
        // ⌘/⇧-click still picks the ticket, wherever on the row it lands.
        if (e.metaKey || e.ctrlKey || e.shiftKey) return
        e.stopPropagation()
        onEdit(e.currentTarget)
      }}
    >
      {children}
    </button>
  )
}
export function IssuePills({
  issue,
  showStatus,
  showEpic,
  showCycle,
  compact = false,
  cells = false,
  onEdit,
  onFilter
}: {
  issue: JiraIssue
  showStatus: boolean
  showEpic: boolean
  showCycle: boolean
  compact?: boolean
  /** On a list row: each value sits in its own fixed column, empty when it has no value. */
  cells?: boolean
  onEdit?: (field: EditField, anchor: HTMLElement) => void
  /** ⌥-click a chip: filter to its epic or cycle. */
  onFilter?: (f: { epic?: string; cycle?: CycleFilter }) => void
}): React.JSX.Element {
  const edit = (field: EditField): ((a: HTMLElement) => void) | undefined =>
    onEdit ? (a) => onEdit(field, a) : undefined
  const cell = (name: string, node: React.ReactNode): React.ReactNode =>
    cells ? (
      <span className={`backlog-cell backlog-cell--${name}`} data-cell={name}>
        {node}
      </span>
    ) : (
      node
    )
  return (
    <div className="backlog-pills">
      {showStatus &&
        cell(
          'status',
          <Editable
            label={`Status: ${issue.status}`}
            className="backlog-pill backlog-pill--status"
            onEdit={edit('status')}
          >
            <StatusGlyph name={issue.status} category={issue.statusCategory} size={12} />
            {issue.status}
          </Editable>
        )}
      {!compact &&
        (cells || typeName(issue)) &&
        cell(
          'type',
          typeName(issue) ? <Pill className="backlog-pill--type">{typeName(issue)}</Pill> : null
        )}
      {showEpic &&
        (cells || issue.parent) &&
        cell(
          'epic',
          issue.parent ? (
            <Editable
              label={`Epic: ${issue.parent.summary} (${issue.parent.key})`}
              className="backlog-pill backlog-pill--accent"
              onEdit={edit('epic')}
              onFilter={onFilter ? () => onFilter({ epic: issue.parent!.key }) : undefined}
            >
              <EpicMark />
              <span className="backlog-pill-text">{issue.parent.summary}</span>
            </Editable>
          ) : null
        )}
      {showCycle &&
        (cells || issue.sprint?.state === 'active') &&
        cell(
          'cycle',
          issue.sprint?.state === 'active' ? (
            <Editable
              label={`Cycle: ${issue.sprint.name}`}
              className="backlog-pill"
              onEdit={edit('cycle')}
              onFilter={onFilter ? () => onFilter({ cycle: 'current' }) : undefined}
            >
              <Icon name="RefreshCw" size={12} />
              {issue.sprint.name}
            </Editable>
          ) : null
        )}
      {(cells || issue.estimate) &&
        cell(
          'estimate',
          issue.estimate ? (
            <Editable
              label={`Estimate: ${issue.estimate}`}
              className="backlog-pill"
              onEdit={edit('estimate')}
            >
              {issue.estimate}
            </Editable>
          ) : null
        )}
    </div>
  )
}
/** The ring: fills over a week in the ticket's status, with the days beside it.
 *  `long` spells out what the days count ("2d in In Review"), for the panel. */
export function AgeMark({ issue, long }: { issue: JiraIssue; long?: boolean }): React.JSX.Element {
  const { since, exact } = ageSource(issue)
  const [now] = useState(() => Date.now())
  const age = ticketAge(since, now)
  if (!age) return <span className="backlog-cell backlog-cell--age" data-cell="age" />
  const r = 5
  const c = 2 * Math.PI * r
  return (
    <span
      className={`backlog-cell backlog-cell--age backlog-age backlog-age--${age.tone}`}
      data-cell="age"
      data-age-days={age.days}
      title={
        exact
          ? `${age.days} days ${CATEGORY_PHRASE[issue.statusCategory] ?? 'in this status'}, since ${fullDate(since)}`
          : `${age.days} days since the last update, ${fullDate(since)}`
      }
    >
      <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
        <circle className="backlog-age-track" cx="6" cy="6" r={r} />
        <circle
          className="backlog-age-fill"
          cx="6"
          cy="6"
          r={r}
          strokeDasharray={`${c * age.fill} ${c}`}
          transform="rotate(-90 6 6)"
        />
      </svg>
      <span className="backlog-age-days">
        {age.days}d{long && (exact ? ` in ${issue.status}` : ' since the last update')}
      </span>
    </span>
  )
}
export function IssueRow({
  issue,
  carriesOver = false,
  onQuickEstimate,
  ...p
}: {
  issue: JiraIssue
  /** Planning: still in the current cycle, and Jira moves it here when that's completed. */
  carriesOver?: boolean
  /** Planning: a ticket with no estimate gets a field for one, right on the row. */
  onQuickEstimate?: (value: string) => void
} & RowActions): React.JSX.Element {
  const entries = p.sessionsFor(issue)
  const selected = p.openKey === issue.key
  const picked = p.selected.includes(issue.key)
  // While picking, a click anywhere on the row picks it; the bar does the edits.
  const selecting = p.selected.length > 0
  const edit = (field: EditField): ((anchor: HTMLElement) => void) | undefined =>
    selecting ? undefined : (anchor) => p.onEdit(field, issue, anchor)
  const subtasks = (issue.subtasks ?? [])
    .map((k) => p.byKey(k))
    .filter((i): i is JiraIssue => Boolean(i))
  const subtasksOpen = subtasks.length > 0 && p.expandedSubtasks.includes(issue.key)
  const titleEnd = titleColumnEnd(p.columns, (c) =>
    rowHas(c, issue, entries, subtasks.length, p, Boolean(onQuickEstimate))
  )
  return (
    <>
      <div
        className={[
          'backlog-row cr-list-row',
          entries.length ? 'backlog-row--in-session' : '',
          selected ? 'backlog-row--selected' : '',
          picked ? 'backlog-row--picked' : '',
          selecting ? 'backlog-row--picking' : '',
          p.changed.has(issue.key) ? 'backlog-row--changed' : '',
          p.landed === issue.key ? 'backlog-row--landed' : ''
        ].join(' ')}
        data-issue={issue.key}
        data-nav-item=""
        aria-current={selected || undefined}
        aria-selected={picked || undefined}
        {...ticketHandlers(issue, p)}
      >
        <PickCheck
          on={picked}
          label={`Select ${issue.key}`}
          className="backlog-row-pick"
          onToggle={() => p.onSelect(issue.key, 'toggle')}
        />
        <Editable label={`Priority: ${issue.priority ?? 'none'}`} onEdit={edit('priority')}>
          <PriorityGlyph priority={issue.priority} />
        </Editable>
        <span className="backlog-row-key">{issue.key}</span>
        <Editable label={`Status: ${issue.status}`} onEdit={edit('status')}>
          <StatusGlyph name={issue.status} category={issue.statusCategory} />
        </Editable>
        {carriesOver && (
          <span
            className="backlog-row-carry"
            title="Still in the current cycle. Jira moves it here when that cycle is completed."
          >
            Carries over
          </span>
        )}
        <span
          className="backlog-row-summary"
          title={issue.summary}
          style={{ gridColumn: `${TITLE_COL} / ${titleEnd}` }}
        >
          {issue.summary}
        </span>
        <div className="backlog-row-meta">
          <IssuePills
            issue={issue}
            showStatus={p.showStatus}
            showEpic={p.showEpic}
            showCycle={p.showCycle}
            cells
            onEdit={selecting ? undefined : (field, anchor) => p.onEdit(field, issue, anchor)}
            onFilter={selecting ? undefined : p.onFilter}
          />
          {onQuickEstimate && !issue.estimate && (
            <input
              aria-label={`Estimate for ${issue.key}`}
              className="backlog-row-estimate-input"
              placeholder="Estimate"
              onClick={(e) => e.stopPropagation()}
              onKeyDown={(e) => {
                e.stopPropagation()
                if (e.key === 'Escape') e.currentTarget.blur()
                if (e.key !== 'Enter') return
                const value = e.currentTarget.value.trim()
                if (!value) return
                // On to the next ticket still without one: estimating a cycle is
                // type, Enter, type, Enter, not a click into every ticket.
                const all = [
                  ...document.querySelectorAll<HTMLInputElement>('.backlog-row-estimate-input')
                ]
                const next = all[all.indexOf(e.currentTarget) + 1] ?? null
                onQuickEstimate(value)
                e.currentTarget.value = ''
                requestAnimationFrame(() => next?.focus())
              }}
            />
          )}
          <span className="backlog-cell backlog-cell--subtasks" data-cell="subtasks">
            {subtasks.length > 0 && (
              <button
                type="button"
                className="backlog-subtask-count"
                aria-expanded={subtasksOpen}
                onClick={(e) => {
                  e.stopPropagation()
                  p.onToggleSubtasks(issue.key)
                }}
              >
                <Icon name={subtasksOpen ? 'ChevronDown' : 'ChevronRight'} size={12} />
                {subtasks.length}
                <span className="backlog-subtask-count-word">
                  {' '}
                  sub-task{subtasks.length > 1 ? 's' : ''}
                </span>
              </button>
            )}
          </span>
          <span className="backlog-cell backlog-cell--session" data-cell="session">
            <SessionChip entries={entries} onOpenSession={p.onOpenSession} />
          </span>
          <div className="backlog-row-end">
            <span className="backlog-cell backlog-cell--pr" data-cell="pr">
              <BranchMark issue={issue} entries={entries} prFor={p.prFor} onCopy={p.onCopy} />
            </span>
            <span className="backlog-cell backlog-cell--slack" data-cell="slack">
              <SlackButton issue={issue} />
            </span>
            <AgeMark issue={issue} />
            <span
              className="backlog-cell backlog-cell--updated backlog-row-updated"
              data-cell="updated"
              title={`Last updated ${fullDate(issue.updated)}`}
            >
              {issue.updated && when(issue.updated)}
            </span>
            <span className="backlog-cell backlog-cell--avatar" data-cell="avatar">
              <Editable
                label={`Assignee: ${issue.assignee ?? 'unassigned'}`}
                onEdit={edit('assignee')}
              >
                <Avatar name={issue.assignee} />
              </Editable>
            </span>
            {/* Its own slot, so it never covers anything; shown on hover or focus. */}
            <span className="backlog-row-start">
              {entries.length === 0 && (
                <button
                  type="button"
                  className="backlog-icon-link"
                  aria-label="Start session"
                  title="Start a session on this ticket"
                  onClick={(e) => {
                    e.stopPropagation()
                    p.onStartSession(issue)
                  }}
                >
                  <Icon name="SquareTerminal" size={15} />
                </button>
              )}
            </span>
          </div>
        </div>
      </div>
      {subtasksOpen &&
        subtasks.map((sub) => (
          <div
            key={sub.key}
            className="backlog-subtask-row"
            role="button"
            tabIndex={0}
            onClick={() => p.onOpen(sub.key)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') p.onOpen(sub.key)
            }}
          >
            <StatusGlyph name={sub.status} category={sub.statusCategory} size={12} />
            <span className="backlog-row-key">{sub.key}</span>
            <span className="backlog-subtask-summary" title={sub.summary}>
              {sub.summary}
            </span>
          </div>
        ))}
    </>
  )
}
/** Shown while tickets are picked: change them all at once. */
export function BulkBar({
  issues,
  hasCycle,
  onStatus,
  onPriority,
  onEpic,
  onAssign,
  onCycle,
  onPickCycle,
  onClear
}: {
  issues: JiraIssue[]
  hasCycle: boolean
  onStatus: (anchor: HTMLElement) => void
  onPriority: (anchor: HTMLElement) => void
  onEpic: (anchor: HTMLElement) => void
  onAssign: () => void
  onCycle: () => void
  /** With upcoming cycles too: choose one, rather than toggling current ⇄ backlog. */
  onPickCycle?: (anchor: HTMLElement) => void
  onClear: () => void
}): React.JSX.Element {
  const allMine = issues.every((i) => i.assignedToMe)
  const allCurrent = issues.every((i) => i.sprint?.state === 'active')
  return (
    <SelectionBar
      count={issues.length}
      label="Selected tickets"
      className="backlog-bulk"
      onClear={onClear}
    >
      <SelectionAction shortcut="S" onClick={onStatus}>
        Status
      </SelectionAction>
      <SelectionAction shortcut="P" onClick={onPriority}>
        Priority
      </SelectionAction>
      <SelectionAction shortcut="E" onClick={onEpic}>
        Epic
      </SelectionAction>
      <SelectionAction shortcut="A" onClick={onAssign}>
        {allMine ? 'Unassign me' : 'Assign to me'}
      </SelectionAction>
      {hasCycle && (
        <SelectionAction shortcut="M" onClick={onCycle}>
          {allCurrent ? 'Move to backlog' : 'Move to current cycle'}
        </SelectionAction>
      )}
      {onPickCycle && <SelectionAction onClick={onPickCycle}>Cycle</SelectionAction>}
    </SelectionBar>
  )
}
