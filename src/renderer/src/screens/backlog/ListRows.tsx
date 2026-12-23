import { keyText } from '../../lib/platform'
import { useEffect, useRef, useState } from 'react'
import { Button, Icon, StatusDot } from '../../components/primitives'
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
import { formatWork, hoursLeft } from './cyclePlan'
import { prChipWords, usePullRequest } from '../../state/usePullRequest'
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
  ticketHandlers
} from './shared'

export function LaneMark({ lane }: { lane: Lane }): React.JSX.Element | null {
  const v = lane.value
  if (v?.kind === 'column') return <StatusGlyph name={v.column.name} category={v.category} />
  if (v?.kind === 'epic') return v.key ? <EpicMark epic={v.key} /> : null
  if (lane.id === 'current') return <Icon name="RefreshCw" size={14} />
  if (lane.id === 'backlog') return <Icon name="Inbox" size={14} />
  return null
}
export function LaneTitle({
  lane,
  collapsed,
  onToggle,
  nested = false,
  showWork = !nested,
  note
}: {
  lane: Lane
  collapsed?: boolean
  onToggle?: () => void
  nested?: boolean
  /** The estimated work left in the group, at the end of its line. */
  showWork?: boolean
  /** Something else to say there instead. */
  note?: string
}): React.JSX.Element {
  const Tag = nested ? 'h3' : 'h2'
  const work = showWork ? formatWork(hoursLeft(lane.items)) : ''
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
      {work && (
        <span className="backlog-group-work" title="Estimated work not done yet">
          {work} left
        </span>
      )}
      {note && <span className="backlog-group-work">{note}</span>}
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
      <LaneTitle
        lane={lane}
        nested={nested}
        collapsed={collapsed}
        onToggle={onToggle}
        showWork={!nested && !extra}
      />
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
 * else the branch it's on (click to copy the name). `words` says the state
 * beside the mark: "Checks passed", "1 check failed", "Merged".
 */
export function BranchMark({
  issue,
  entries,
  prFor,
  onCopy,
  words = false
}: {
  issue: JiraIssue
  entries: SessionEntry[]
  prFor: (recordId: string) => PullRequestInfo | null
  onCopy: (text: string, what: string) => void
  words?: boolean
}): React.JSX.Element | null {
  const record = entries.find((e) => e.session.record?.branch && !e.session.record.investigation)
    ?.session.record
  const pr = record ? prFor(record.id) : null
  // No PR from the session's own branch — but Jira may know of one (its
  // GitHub integration links PRs by key, from whatever branch or repo).
  if ((!pr || pr.state === 'CLOSED') && issue.pullRequests) {
    const state = issue.pullRequests
    return (
      <PrButton
        state={state}
        words={words ? PR_WORDS[state] : null}
        label={`Pull request (${state})`}
        title={`${state === 'open' ? 'Open' : 'Merged'} pull request - click to open it`}
        onOpen={() =>
          void loadTicketPullRequests(issue.key).then((r) => {
            const first = r.ok ? r.value[0] : undefined
            void openExternal(first ? first.url : issue.url)
          })
        }
      />
    )
  }
  if (!record) return null
  if (pr && pr.state !== 'CLOSED')
    return <SessionPrMark recordId={record.id} pr={pr} words={words} />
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
const PR_WORDS = { open: 'PR open', merged: 'Merged', draft: 'Draft PR' } as const
type PrMarkState = keyof typeof PR_WORDS

/** A session's own pull request, with what its checks say (the read Sessions shares). */
function SessionPrMark({
  recordId,
  pr,
  words
}: {
  recordId: string
  pr: PullRequestInfo
  words: boolean
}): React.JSX.Element {
  const state: PrMarkState = pr.state === 'MERGED' ? 'merged' : pr.isDraft ? 'draft' : 'open'
  const snap = usePullRequest(recordId, pr.number, words && state !== 'merged')
  const checks = snap.status?.chips.checkState
  const said = prChipWords(pr.number, snap).split(' · ')[1]
  const text =
    state === 'merged'
      ? PR_WORDS.merged
      : said
        ? said.charAt(0).toUpperCase() + said.slice(1)
        : checks === 'passing'
          ? 'Checks passed'
          : PR_WORDS[state]
  return (
    <PrButton
      state={state}
      failing={checks === 'failing'}
      words={words ? text : null}
      label={`Pull request #${pr.number} (${state})${words ? `: ${text}` : ''}`}
      title={`Pull request #${pr.number}, ${state}: ${pr.title}`}
      onOpen={() => void openExternal(pr.url)}
    />
  )
}
function PrButton({
  state,
  failing = false,
  words,
  label,
  title,
  onOpen
}: {
  state: PrMarkState
  failing?: boolean
  words: string | null
  label: string
  title: string
  onOpen: () => void
}): React.JSX.Element {
  return (
    <button
      type="button"
      className={[
        words ? 'backlog-pr-words' : 'backlog-icon-link',
        `backlog-pr backlog-pr--${failing ? 'failing' : state}`
      ].join(' ')}
      aria-label={label}
      title={title}
      onClick={(e) => {
        e.stopPropagation()
        onOpen()
      }}
    >
      <Icon name={state === 'merged' ? 'GitMerge' : 'GitPullRequest'} size={14} />
      {words && <span className="backlog-pr-word">{words}</span>}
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
      title={onFilter ? `${label}. ${keyText('⌥-click')} to show only these` : label}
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
/** The epic, in its own colour: click to change it, ⌥-click to see only its tickets. */
export function EpicTag({
  issue,
  onEdit,
  onFilter
}: {
  issue: JiraIssue
  onEdit?: (anchor: HTMLElement) => void
  onFilter?: (f: { epic: string }) => void
}): React.JSX.Element | null {
  if (!issue.parent) return null
  const { key, summary } = issue.parent
  return (
    <Editable
      label={`Epic: ${summary} (${key})`}
      className="backlog-pill backlog-pill--epic"
      onEdit={onEdit}
      onFilter={onFilter ? () => onFilter({ epic: key }) : undefined}
    >
      <EpicMark epic={key} />
      <span className="backlog-pill-text">{summary}</span>
    </Editable>
  )
}
export function CycleTag({
  issue,
  onEdit,
  onFilter
}: {
  issue: JiraIssue
  onEdit?: (anchor: HTMLElement) => void
  onFilter?: (f: { cycle: CycleFilter }) => void
}): React.JSX.Element | null {
  if (issue.sprint?.state !== 'active') return null
  return (
    <Editable
      label={`Cycle: ${issue.sprint.name}`}
      className="backlog-pill"
      onEdit={onEdit}
      onFilter={onFilter ? () => onFilter({ cycle: 'current' }) : undefined}
    >
      <span className="backlog-pill-text">{issue.sprint.name}</span>
    </Editable>
  )
}
export function EstimateTag({
  issue,
  onEdit
}: {
  issue: JiraIssue
  onEdit?: (anchor: HTMLElement) => void
}): React.JSX.Element | null {
  if (!issue.estimate) return null
  return (
    <Editable label={`Estimate: ${issue.estimate}`} className="backlog-pill" onEdit={onEdit}>
      {issue.estimate}
    </Editable>
  )
}
/** The status mark as a button: one click finishes the ticket, another puts it back. */
export function StatusCircle({
  issue,
  selecting,
  onFinish
}: {
  issue: JiraIssue
  selecting: boolean
  onFinish: RowActions['onFinish']
}): React.JSX.Element {
  const done = issue.statusCategory === 'done'
  if (selecting) {
    return (
      <span className="backlog-status-circle">
        <StatusGlyph name={issue.status} category={issue.statusCategory} />
      </span>
    )
  }
  return (
    <button
      type="button"
      className="backlog-edit backlog-status-circle"
      aria-label={`Status: ${issue.status}. ${done ? 'Reopen' : 'Finish'} ${issue.key}`}
      title={done ? `${issue.status}. Click to put it back` : `${issue.status}. Click to finish`}
      draggable={false}
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey) return
        e.stopPropagation()
        onFinish(issue, e.currentTarget)
      }}
    >
      <StatusGlyph name={issue.status} category={issue.statusCategory} />
    </button>
  )
}
/** The ring: fills over a week in the ticket's status, with the days beside it. */
export function AgeMark({ issue }: { issue: JiraIssue }): React.JSX.Element {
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
          ? `${age.days} days ${CATEGORY_PHRASE[issue.statusCategory] ?? 'in this status'}, since ${fullDate(since)}. Last updated ${fullDate(issue.updated)}`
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
      <span className="backlog-age-days">{age.days}d</span>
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
    rowHas(c, issue, entries, p, Boolean(onQuickEstimate))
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
        <StatusCircle issue={issue} selecting={selecting} onFinish={p.onFinish} />
        {carriesOver && (
          <span
            className="backlog-row-carry"
            title="Still in the current cycle. Jira moves it here when that cycle is completed."
          >
            Carries over
          </span>
        )}
        <div className="backlog-row-title" style={{ gridColumn: `${TITLE_COL} / ${titleEnd}` }}>
          <span className="backlog-row-main">
            <span className="backlog-row-summary" title={issue.summary}>
              {issue.summary}
            </span>
            <span className="backlog-row-key">{issue.key}</span>
            {/* Over the title's end on hover or focus, so nothing on the row moves. */}
            {!selecting && (
              <span className="backlog-row-actions">
                {entries[0] ? (
                  <Button
                    size="compact"
                    onClick={(e) => {
                      e.stopPropagation()
                      p.onOpenSession(entries[0].session.key)
                    }}
                  >
                    Open session
                  </Button>
                ) : (
                  <Button
                    size="compact"
                    aria-label="Start session"
                    title="Start a session on this ticket"
                    onClick={(e) => {
                      e.stopPropagation()
                      p.onStartSession(issue)
                    }}
                  >
                    Start session
                  </Button>
                )}
                <Button
                  size="compact"
                  className="backlog-row-move"
                  onClick={(e) => {
                    e.stopPropagation()
                    p.onEdit('status', issue, e.currentTarget)
                  }}
                >
                  Move to…
                </Button>
              </span>
            )}
          </span>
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
          <SlackButton issue={issue} />
        </div>
        <div className="backlog-row-meta">
          {p.showStatus && (
            <span className="backlog-cell backlog-cell--status" data-cell="status">
              <Editable
                label={`Status: ${issue.status}`}
                className="backlog-pill"
                onEdit={edit('status')}
              >
                <span className="backlog-pill-text">{issue.status}</span>
              </Editable>
            </span>
          )}
          {p.showEpic && (
            <span className="backlog-cell backlog-cell--epic" data-cell="epic">
              <EpicTag
                issue={issue}
                onEdit={edit('epic')}
                onFilter={selecting ? undefined : p.onFilter}
              />
            </span>
          )}
          {p.showCycle && (
            <span className="backlog-cell backlog-cell--cycle" data-cell="cycle">
              <CycleTag
                issue={issue}
                onEdit={edit('cycle')}
                onFilter={selecting ? undefined : p.onFilter}
              />
            </span>
          )}
          <span className="backlog-cell backlog-cell--estimate" data-cell="estimate">
            <EstimateTag issue={issue} onEdit={edit('estimate')} />
          </span>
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
          <span className="backlog-cell backlog-cell--session" data-cell="session">
            <SessionChip entries={entries} onOpenSession={p.onOpenSession} />
          </span>
          <div className="backlog-row-end">
            <span className="backlog-cell backlog-cell--pr" data-cell="pr">
              <BranchMark issue={issue} entries={entries} prFor={p.prFor} onCopy={p.onCopy} words />
            </span>
            <AgeMark issue={issue} />
            <span className="backlog-cell backlog-cell--avatar" data-cell="avatar">
              <Editable
                label={`Assignee: ${issue.assignee ?? 'unassigned'}`}
                onEdit={edit('assignee')}
              >
                <Avatar name={issue.assignee} />
              </Editable>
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
            <span className="backlog-subtask-summary" title={sub.summary}>
              {sub.summary}
            </span>
            <span className="backlog-row-key">{sub.key}</span>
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
