import { useEffect, useState } from 'react'
import {
  loadTicketPullRequests,
  type TicketPullRequest,
  getSessionPullRequest,
  openExternal,
  type JiraColumn,
  type PullRequestInfo,
  type JiraIssue,
  type JiraSprint,
  type JiraPerson
} from '../../api'
import { DRAG_TYPE } from '../backlogStatus'
import { type RowCol } from './rowColumns'
import { type SessionEntry } from './ticketSessions'

/** What a toast can offer, beyond the dismiss it always has. */
export interface ToastActionLike {
  label: string
  onClick: () => void
}
export type Who = 'all' | 'mine' | 'unassigned'
export type View = 'list' | 'board'
export type GroupBy = 'status' | 'epic' | 'cycle'
/** These projects work in one cycle at a time, plus the backlog. */
/** 'backlog' is tickets in no cycle; `sprint:<id>` is one upcoming cycle. */
export type CycleFilter = 'all' | 'current' | 'backlog' | `sprint:${number}`
/** The open cycles people plan into: the active one first, then upcoming. */
export const cycleLabel = (s: { name: string; state: string }): string =>
  s.state === 'active' ? `Current cycle (${s.name})` : s.name
export type StatusOption = { name: string; category: string }
/**
 * What a group stands for, so a card dropped into it can become part of it:
 * a status (a transition), an epic (the parent), or the cycle (in or out).
 */
export type LaneValue =
  | { kind: 'column'; column: JiraColumn; category: string }
  | { kind: 'epic'; key: string | null }
  | { kind: 'cycle'; sprintId: number | null }
  | null
export interface Lane {
  id: string
  title: string
  /** Quiet detail after the title: an epic's key, the cycle's name. */
  hint?: string
  items: JiraIssue[]
  value: LaneValue
}
/** "5m ago", "3d ago", or "on 23 Jul" once it's two months old. */
export function when(iso: string): string {
  const short = ago(iso)
  if (!short) return ''
  return /\d[mhd]$/.test(short) ? `${short} ago` : `on ${short}`
}
export function ago(iso: string): string {
  const ms = Date.now() - new Date(iso).getTime()
  if (!Number.isFinite(ms)) return ''
  const m = Math.round(ms / 60000)
  if (m < 60) return `${Math.max(m, 1)}m`
  const h = Math.round(m / 60)
  if (h < 24) return `${h}h`
  const d = Math.round(h / 24)
  if (d < 60) return `${d}d`
  // Older than that, the date; with the year once it isn't this year's.
  const date = new Date(iso)
  return date.toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
    ...(date.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {})
  })
}
export function fullDate(iso: string): string {
  const d = new Date(iso)
  return Number.isFinite(d.getTime())
    ? d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
    : ''
}
/** Jira request types often lead with an emoji; the word is enough here. */
export const typeName = (issue: JiraIssue): string =>
  (issue.requestType ?? issue.issueType).replace(/^[^\p{L}\p{N}]+/u, '').trim()
export const isSlack = (url: string): boolean => /\.slack\.com\//.test(url)
export const slackLink = (issue: JiraIssue): string | undefined =>
  issue.links.find((l) => isSlack(l.url))?.url
export const LIST_RANK = (category: string): number =>
  category === 'indeterminate' ? 0 : category === 'new' ? 1 : 2
export const UNASSIGNED = '__unassigned'
/** You, in Filter → Assignee: what the Mine tab picks. */
export const ME = '__me'
/** Whether a ticket is one of these people's ([] is everyone). */
export const assignedTo = (i: JiraIssue, people: string[]): boolean =>
  people.length === 0 ||
  people.some((p) =>
    p === ME ? i.assignedToMe : p === UNASSIGNED ? !i.assignee : i.assignee === p
  )
/** Whether a ticket is in any of these cycles ([] is every open ticket). */
export const inCycles = (i: JiraIssue, cycles: CycleFilter[]): boolean =>
  cycles.length === 0 ||
  cycles.some((c) =>
    c === 'current'
      ? i.sprint?.state === 'active'
      : c === 'backlog'
        ? !i.sprint
        : c === 'all' || i.sprint?.id === Number(c.slice(7))
  )
/** The same people or cycles, in any order. */
export const sameSet = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && [...a].sort().join('|') === [...b].sort().join('|')
export const NO_EPIC = '__none'
/** Focus is in the ticket filter chip in the bar. */
export const inFilterChip = (): boolean =>
  Boolean(document.activeElement?.closest('[data-ticket-filter]'))
/** Bare keys with a meaning on this screen (J/K walk the list, in keyboard.ts). */
export const TICKET_SHORTCUT_KEYS = 'cxspameojk'
/** After this long away, coming back to the window fetches fresh tickets. */
export const STALE_MS = 2 * 60 * 1000
export function matches(issue: JiraIssue, query: string): boolean {
  if (!query) return true
  return [
    issue.key,
    issue.summary,
    issue.assignee ?? '',
    issue.parent?.summary ?? '',
    issue.requestType ?? '',
    issue.status,
    ...issue.labels
  ].some((v) => v.toLowerCase().includes(query))
}
/**
 * Backlog — a lightweight Jira on top of Jira. Every open ticket in your
 * projects as a list or a board, grouped by status, epic or cycle. Drag a
 * ticket into another group and it becomes part of it — a new status, a new
 * epic, into or out of the current cycle — in Jira. Click a ticket to peek at
 * it beside the list; J and K walk the list and the panel follows. Right-click
 * for everything you can do to a ticket. Sessions link to tickets locally
 * (Jira never hears about the link).
 */
/**
 * Ids in the order they first appeared, including ones that have since
 * gone, until `resetKey` changes. Lists that re-sort or drop rows as tickets
 * move (an epic's count reaching 0, a group's last ticket leaving) read this
 * to hold still while you work; they settle when you change the view.
 */
export function useSettledOrder(ids: string[], resetKey: string): string[] {
  const [state, setState] = useState<{ key: string; order: string[] }>({
    key: resetKey,
    order: ids
  })
  const base = state.key === resetKey ? state.order : []
  const missing = ids.filter((id) => !base.includes(id))
  if (state.key !== resetKey || missing.length > 0) {
    const order = [...base, ...missing]
    // Storing what earlier renders saw: React's pattern for state derived
    // from a changing input, set during render rather than in an effect.
    setState({ key: resetKey, order })
    return order
  }
  return base
}
/**
 * When a cycle runs once started: its planned dates, unless the planned end
 * has already passed (a cycle made ahead and started late). Then it starts
 * today and runs as long as it was planned to, or two weeks.
 */
export function startDates(cycle: JiraSprint): { from: Date; to: Date } {
  const now = new Date()
  const plannedFrom = cycle.startDate ? new Date(cycle.startDate) : null
  const plannedTo = cycle.endDate ? new Date(cycle.endDate) : null
  const length =
    plannedFrom && plannedTo
      ? plannedTo.getTime() - plannedFrom.getTime()
      : 14 * 24 * 60 * 60 * 1000
  if (plannedTo && plannedTo > now) return { from: plannedFrom ?? now, to: plannedTo }
  return { from: now, to: new Date(now.getTime() + length) }
}
// ---------------------------------------------------------------------------

export type Actions = {
  status: (issue: JiraIssue, s: StatusOption) => Promise<boolean>
  cycle: (issue: JiraIssue, sprintId: number | null) => Promise<boolean>
  assign: (issue: JiraIssue) => Promise<boolean>
  setAssignee: (issue: JiraIssue, who: 'me' | 'none' | JiraPerson) => Promise<boolean>
  parent: (issue: JiraIssue, key: string | null) => Promise<boolean>
  priority: (issue: JiraIssue, priority: string) => Promise<boolean>
  labels: (issue: JiraIssue, labels: string[]) => Promise<boolean>
  estimate: (issue: JiraIssue, estimate: string | null) => Promise<boolean>
}
export interface RowActions {
  sessionsFor: (issue: JiraIssue) => SessionEntry[]
  openKey: string | null
  selected: string[]
  onSelect: (key: string, mode: 'toggle' | 'range') => void
  onEdit: (field: EditField, issue: JiraIssue, anchor: HTMLElement) => void
  onFilter: (f: { epic?: string; cycle?: CycleFilter }) => void
  /** Tickets that changed since the last load, for a brief highlight. */
  changed: Set<string>
  prFor: (recordId: string) => PullRequestInfo | null
  onCopy: (text: string, what: string) => void
  onOpen: (key: string) => void
  onMenu: (key: string, x: number, y: number) => void
  onStartSession: (issue: JiraIssue) => void
  onOpenSession: (liveKey: string) => void
  byKey: (key: string) => JiraIssue | null
  /** Ticket keys whose sub-tasks are unfolded in the list. */
  expandedSubtasks: string[]
  onToggleSubtasks: (key: string) => void
  /** Grouped by something else, so the row names its status / epic / cycle itself. */
  showStatus: boolean
  showEpic: boolean
  showCycle: boolean
  /** The columns a list row shows in this view: the title runs on across the empty ones. */
  columns: ReadonlySet<RowCol>
  /** The ticket just dropped into a group: it settles into place. */
  landed: string | null
}
/** Handlers every ticket (row or card) shares: open, peek, drag, menu. */
export function ticketHandlers(
  issue: JiraIssue,
  {
    onOpen,
    onMenu,
    onSelect,
    selected
  }: Pick<RowActions, 'onOpen' | 'onMenu' | 'onSelect' | 'selected'>
): React.HTMLAttributes<HTMLDivElement> & { draggable: true } {
  return {
    role: 'button',
    tabIndex: 0,
    draggable: true,
    onDragStart: (e) => {
      e.dataTransfer.setData(DRAG_TYPE, issue.key)
      e.dataTransfer.effectAllowed = 'move'
      // A tidy chip under the pointer instead of the browser's see-through
      // copy of the whole row. It has to be in the page when the drag image
      // is taken, and goes again straight after.
      const ghost = document.createElement('div')
      ghost.className = 'backlog-drag-ghost'
      const key = document.createElement('span')
      key.className = 'backlog-drag-ghost-key'
      key.textContent = issue.key
      const title = document.createElement('span')
      title.textContent = issue.summary
      ghost.append(key, title)
      document.body.appendChild(ghost)
      e.dataTransfer.setDragImage(ghost, 14, 14)
      setTimeout(() => ghost.remove(), 0)
    },
    // Picking works as it does on Sessions (and in Linear): the check, X,
    // or ⇧-click for the run up to it. Once anything is picked, a plain
    // click picks too. ⌘-click always opens, as it does on Sessions.
    onClick: (e) => {
      if (e.shiftKey) onSelect(issue.key, 'range')
      else if (selected.length > 0 && !e.metaKey && !e.ctrlKey) onSelect(issue.key, 'toggle')
      else onOpen(issue.key)
    },
    onKeyDown: (e) => {
      if (e.target !== e.currentTarget) return
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault()
        onOpen(issue.key)
      }
      if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) {
        e.preventDefault()
        const r = e.currentTarget.getBoundingClientRect()
        onMenu(issue.key, r.left + 48, r.bottom)
      }
    },
    onContextMenu: (e) => {
      e.preventDefault()
      onMenu(issue.key, e.clientX, e.clientY)
    }
  }
}
/**
 * A sub-group's key in the collapsed list. Scoped to its parent, so folding
 * Backlog in one epic leaves Backlog open in the others.
 */
export function subLaneId(parent: Lane, sub: Lane): string {
  return `${parent.id}/${sub.id}`
}
export type EditField = 'status' | 'priority' | 'epic' | 'cycle' | 'estimate' | 'assignee'
export const CATEGORY_PHRASE: Record<string, string> = {
  new: 'to do',
  indeterminate: 'in progress',
  done: 'done'
}
/** Whether a row has something to show in one of its columns. */
export function rowHas(
  col: RowCol,
  issue: JiraIssue,
  entries: SessionEntry[],
  subtasks: number,
  p: Pick<RowActions, 'showStatus' | 'showEpic' | 'showCycle'>,
  quickEstimate: boolean
): boolean {
  switch (col) {
    case 'status':
      return p.showStatus
    case 'type':
      return Boolean(typeName(issue))
    case 'epic':
      return p.showEpic && Boolean(issue.parent)
    case 'cycle':
      return p.showCycle && issue.sprint?.state === 'active'
    case 'estimate':
      return Boolean(issue.estimate) || quickEstimate
    case 'subtasks':
      return subtasks > 0
    case 'session':
      return entries.length > 0
    case 'pr':
      return rowHasCode(issue, entries)
    case 'slack':
      return Boolean(slackLink(issue))
    default:
      // Age, last update and the avatar always show something.
      return true
  }
}
/** A session's branch or a linked pull request: what the code column draws. */
export function rowHasCode(issue: JiraIssue, entries: SessionEntry[]): boolean {
  const record = entries.find((e) => e.session.record?.branch && !e.session.record.investigation)
    ?.session.record
  return Boolean(record) || Boolean(issue.pullRequests)
}
/** The days left in a cycle, in words; null with no end date. */
export function daysLeftText(
  endDate: string | undefined,
  now: number
): { text: string; soon: boolean } | null {
  const end = endDate ? Date.parse(endDate) : NaN
  if (!Number.isFinite(end)) return null
  const days = Math.ceil((end - now) / 86_400_000)
  return {
    text:
      days > 1
        ? `${days} days left`
        : days === 1
          ? '1 day left'
          : days === 0
            ? 'Ends today'
            : 'Ended',
    soon: days <= 2
  }
}
export const GROUP_LABELS: Record<GroupBy, string> = {
  status: 'Status',
  epic: 'Epic',
  cycle: 'Cycle'
}
/**
 * How the list is laid out: group by one thing or two (the second splits
 * each group; numbers show the order), fold every group, set up columns.
 */
export type SortBy = 'default' | 'stuck'
export const SORT_OPTIONS: [SortBy, string][] = [
  ['default', 'Recently updated'],
  ['stuck', 'Stuck longest']
]
/** One row of the ticket's pull requests, from a linked session or Jira. */
export interface TicketPrRow {
  url: string
  number: string
  title: string
  state: string
}
/**
 * The ticket's pull requests: an open (or else merged) one from a linked
 * session's branch, then whatever Jira's development panel knows of.
 */
export function useTicketPullRequests(
  issue: JiraIssue,
  entries: SessionEntry[]
): {
  rows: TicketPrRow[]
  own: PullRequestInfo | null
  /** The session whose branch the `own` pull request is from. */
  ownRecordId: string | null
  jiraError: string | null
} {
  const [fromJira, setFromJira] = useState<TicketPullRequest[] | null>(null)
  const [jiraError, setJiraError] = useState<string | null>(null)
  // Keyed by the sessions it came from, so unlinking one drops its PR.
  const [ownFor, setOwnFor] = useState<{
    ids: string
    pr: PullRequestInfo
    recordId: string
  } | null>(null)
  const hasJiraPrs = Boolean(issue.pullRequests)
  useEffect(() => {
    if (!hasJiraPrs) return
    let live = true
    void loadTicketPullRequests(issue.key).then((r) => {
      if (!live) return
      setFromJira(r.ok ? r.value : [])
      setJiraError(r.ok ? null : r.error)
    })
    return () => {
      live = false
    }
  }, [issue.key, hasJiraPrs])
  const idsKey = entries
    .map((e) => e.session.record?.id)
    .filter((id): id is string => Boolean(id))
    .join(',')
  useEffect(() => {
    let live = true
    void (async () => {
      // An open one wins; failing that, the first merged one still belongs here.
      let merged: { pr: PullRequestInfo; recordId: string } | null = null
      for (const id of idsKey ? idsKey.split(',') : []) {
        const found = await getSessionPullRequest(id)
        if (!live) return
        if (found?.state === 'OPEN') {
          setOwnFor({ ids: idsKey, pr: found, recordId: id })
          return
        }
        if (found?.state === 'MERGED') merged ??= { pr: found, recordId: id }
      }
      if (merged) setOwnFor({ ids: idsKey, ...merged })
    })()
    return () => {
      live = false
    }
  }, [idsKey])
  const own = ownFor && ownFor.ids === idsKey ? ownFor.pr : null
  const ownRecordId = own ? ownFor!.recordId : null

  const rows: TicketPrRow[] = []
  if (own) {
    rows.push({
      url: own.url,
      number: `#${own.number}`,
      title: own.title,
      state: own.state === 'MERGED' ? 'merged' : own.isDraft ? 'draft' : 'open'
    })
  }
  for (const pr of fromJira ?? []) {
    if (pr.url === own?.url) continue
    const n = /\/pull\/(\d+)/.exec(pr.url)?.[1]
    rows.push({
      url: pr.url,
      number: n ? `#${n}` : '',
      title: pr.name,
      state: pr.status === 'MERGED' ? 'merged' : pr.status === 'OPEN' ? 'open' : 'closed'
    })
  }
  return { rows, own, ownRecordId, jiraError }
}
export const OPEN_IN_JIRA_TIP = 'Open in Jira (⌘-click to copy the link)'
/** Opens a ticket in Jira; ⌘-click copies its link instead, with the usual toast. */
export function openInJira(
  e: React.MouseEvent,
  url: string,
  copy: (text: string, what: string) => void
): void {
  if (e.metaKey) copy(url, 'the link')
  else void openExternal(url)
}
export const ISSUE_KEY = /^[A-Za-z][A-Za-z0-9_]*-\d+$/
