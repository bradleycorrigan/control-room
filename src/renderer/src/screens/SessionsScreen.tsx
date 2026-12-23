import { keyText } from '../lib/platform'
import { createContext, Fragment, useContext, useEffect, useMemo, useRef, useState } from 'react'
import SessionLabel from '../components/SessionLabel'
import {
  attentionRank,
  wantsYou,
  type LiveSession,
  type Project,
  type SessionStatus
} from '../../../main/store/types'
import { STATUS_WORDS } from '../components/primitives/Badge'
import InlineRename from '../components/InlineRename'
import DeleteSessionsDialog from '../components/DeleteSessionsDialog'
import { useDismissible } from '../keyboard'
import { PickCheck, SelectionAction, SelectionBar } from '../components/selection'
import { useSessionActions } from '../components/useSessionActions'
import { useFold } from '../components/useFold'
import Illustration from '../components/Illustration'
import { MenuItems, type MenuItem } from '../components/MenuItems'
import {
  Button,
  Count,
  Badge,
  Icon,
  Popover,
  StatusDot,
  Tooltip,
  useConfirm
} from '../components/primitives'
import {
  adoptSession,
  listSessions,
  updateProject,
  removeProject,
  getAppSettings,
  listWorktreePullRequests,
  archiveSession,
  unarchiveSession,
  openExternal,
  type WorktreePullRequest
} from '../api'
import { Picker } from './backlog/Picker'
import { useStoredState } from '../state/useStoredState'
import { useTicketKeys } from '../state/useTicketKeys'
import { resolveSessionProjectId } from '../state/useSessions'
import { sessionTitle } from '../lib/session-title'
import './sessions-list.css'
import { PrChips, type PrChipProps } from '../components/PrChip'
import { getAllLinkedPullRequests } from '../api-sessions'
import { prChipWords, usePullRequest } from '../state/usePullRequest'
import type { LinkedPullRequest } from '../../../main/exec/pullRequests'
import type { PrPanelTarget } from '../components/prPanelTarget'
import type { PushToast } from '../state/useToasts'

interface Props {
  sessions: LiveSession[]
  projects: Project[]
  selectedProjectId: string | null
  onAdopted: () => void
  onOpenSession: (liveKey: string, background?: boolean) => void
  /** Opens a session with one of its pull request panels open: a PR chip's click. */
  onOpenSessionPr?: (liveKey: string, target: PrPanelTarget) => void
  /** Clears the project filter (the sidebar's own "All" selection). This
   * screen has no direct access to that state — it lives in App, driven by
   * the ProjectsScreen sidebar — so the empty state's "Clear filter" control
   * calls back up through this. */
  onClearFilter?: () => void
  /** Opens the new-session form. Same modal the sidebar's own button opens —
   * every door into it (the empty state's CTA, a project container's own
   * button) is another way to reach it, not a second flow. A project id
   * preselects that project in the form; omitted keeps today's default. */
  onNewSession?: (projectId?: string) => void
  /** Refreshes the project list after a rename/pin/remove from a project
   * container's overflow menu. Optional so this screen still renders
   * (menu just goes without those three actions) if a caller doesn't wire
   * it — never a broken control, only a smaller one. */
  onProjectsChanged?: () => void
  /** Opens a session's worktree in the configured IDE / focuses its tmux
   * pane in the terminal app — the same actions the session detail header
   * and command palette already perform, reachable here per-row. */
  onOpenInIde?: (session: LiveSession) => void
  /** Shows a short, non-blocking message on failure (e.g. Adopt returning
   * null) — matches ProjectDetail's own pushToast prop. Optional so this
   * screen still renders without it: falls back to window.alert, this
   * file's existing pattern for the delete/stop failures below, so a
   * failure is never silent either way. */
  pushToast?: PushToast
  /** The title bar bell's click target: show only sessions whose status is
   * 'needs_attention', across every project — independent of, and takes
   * priority over, selectedProjectId (the bell means "show me what needs
   * me", not "what needs me in whatever project I had selected"). Optional;
   * omitted/false renders exactly as before. */
  attentionOnly?: boolean
  /** Turns attentionOnly back off — the "visible and escapable" half of the
   * filter, wired to a control this screen renders whenever attentionOnly
   * is on (the header's own clear action, and the empty state's). */
  onClearAttentionFilter?: () => void
  unreadOnly: boolean
  onUnreadOnlyChange: (next: boolean) => void
  /** Statuses to show; empty shows every status. */
  statusFilter: StatusFilterId[]
  onStatusFilterChange: (next: StatusFilterId[]) => void
  /** Opens a Jira ticket in the side panel, from a row's ticket pill. */
  onOpenTicket?: (key: string, list?: string[]) => void
}

function projectForCwd(cwd: string, projects: Project[]): Project | null {
  return projects.find((p) => cwd === p.repoPath || cwd.startsWith(`${p.worktreeRoot}/`)) ?? null
}

// A bare clock icon and "3d 23h" said nothing about which span it meant —
// running time, idle time, age? It was age, measured from the record's
// createdAt, which for an idle session is the least interesting number
// available. The label below says what it is, and the value prefers the last
// thing that actually happened over when the session was first made.
function formatElapsed(ts: number): string {
  const totalSeconds = Math.max(0, Math.round((Date.now() - ts) / 1000))
  const days = Math.floor(totalSeconds / 86400)
  const hours = Math.floor((totalSeconds % 86400) / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const seconds = totalSeconds % 60
  // One unit: "18h", not "18h 33m" — minutes only matter under an hour.
  if (days > 0) return `${days}d`
  if (hours > 0) return `${hours}h`
  if (minutes > 0) return `${minutes}m`
  return `${seconds}s`
}

/** "active 5m ago", from the last thing it actually did; "started …" if we can't tell. */
function activityLabel(session: LiveSession): string | null {
  if (session.status === 'working') return 'active now'
  if (session.activityAt !== null) return `active ${formatElapsed(session.activityAt)} ago`
  if (session.record?.createdAt) return `started ${formatElapsed(session.record.createdAt)} ago`
  return null
}

// The statuses that mean the session is waiting on you: "needs an answer"
// (blocked on a question) and "your turn" (finished, at its prompt).
const WAITING_STATUSES: SessionStatus[] = ['needs_attention', 'ready', 'idle']
// Past this, the wait turns the attention colour: long enough that it has
// probably been forgotten, not just not got to yet.
const LONG_WAIT_MS = 30 * 60 * 1000

/** When it started waiting on you, or null if it isn't waiting or we can't tell. */
function waitingSince(session: LiveSession): number | null {
  if (!WAITING_STATUSES.includes(session.status)) return null
  // activityAt is when it last finished a turn or asked something, which is
  // the moment it started waiting. Never updatedAt: that is every poll.
  return session.activityAt ?? session.lastEvent?.at ?? null
}

function isLongWait(since: number): boolean {
  return Date.now() - since > LONG_WAIT_MS
}

/** For the last-active sort: activity if known, else when it was created. */
function activityTime(session: LiveSession): number {
  // Working is as recent as it gets; activityAt holds when the turn began.
  if (session.status === 'working') return Number.MAX_SAFE_INTEGER
  return session.activityAt ?? session.record?.createdAt ?? 0
}

// How the list is ordered. "Needs you" was the only order there was: blocked
// first, then finished. "Unread" and "Last active" exist because the thing
// you were looking for could sit five projects down.
type SortMode = 'attention' | 'unread' | 'recent'

const SORT_OPTIONS: { value: SortMode; label: string }[] = [
  { value: 'attention', label: 'Needs you' },
  { value: 'unread', label: 'Unread' },
  { value: 'recent', label: 'Last active' }
]

function compareSessions(mode: SortMode): (a: LiveSession, b: LiveSession) => number {
  return (a, b) => {
    // Pinned sorts first, ahead of the sort mode itself — pinning is a
    // promise this stays at the top, in every mode, not just a tiebreak
    // inside whatever the mode already put next to each other.
    const aPinned = Boolean(a.record?.pinned)
    const bPinned = Boolean(b.record?.pinned)
    if (aPinned !== bPinned) return aPinned ? -1 : 1
    if (mode === 'unread' && a.unread !== b.unread) return a.unread ? -1 : 1
    if (mode !== 'recent') {
      const rank = attentionRank(a.status) - attentionRank(b.status)
      if (rank !== 0) return rank
    }
    return activityTime(b) - activityTime(a)
  }
}

function sortSessions(list: LiveSession[], mode: SortMode): LiveSession[] {
  return [...list].sort(compareSessions(mode))
}

// Status filter. "your turn" is two statuses underneath (see Badge.tsx) and
// "stopped" covers a deleted worktree too, so a filter is a set of statuses
// under the one word people see.
export type StatusFilterId =
  'needs_attention' | 'your_turn' | 'working' | 'done' | 'errored' | 'stopped' | 'external'

const STATUS_FILTERS: { id: StatusFilterId; statuses: SessionStatus[]; tone: string }[] = [
  { id: 'needs_attention', statuses: ['needs_attention'], tone: 'var(--status-attention)' },
  { id: 'your_turn', statuses: ['ready', 'idle'], tone: 'var(--status-done)' },
  { id: 'working', statuses: ['working'], tone: 'var(--status-working)' },
  { id: 'done', statuses: ['done'], tone: 'var(--status-done)' },
  { id: 'errored', statuses: ['errored'], tone: 'var(--status-error)' },
  { id: 'stopped', statuses: ['stopped', 'missing'], tone: 'var(--text-muted)' },
  { id: 'external', statuses: ['external'], tone: 'var(--text-muted)' }
]

function sentenceCase(word: string): string {
  return word.charAt(0).toUpperCase() + word.slice(1)
}

function matchesStatus(session: LiveSession, filter: StatusFilterId[]): boolean {
  if (filter.length === 0) return true
  return STATUS_FILTERS.some((f) => filter.includes(f.id) && f.statuses.includes(session.status))
}

// What "Hide finished" hides: sessions whose work is over. `done` (the agent
// finished its turn) counts: it's still running, but it has nothing more to
// do until you give it something. Stopped, missing and errored ones have
// nothing running at all.
const FINISHED: SessionStatus[] = ['done', 'stopped', 'missing', 'errored']

// A session's pull requests (its branch's, then any the agent opened
// elsewhere), read by rows and cards without threading them through every
// group component.
type SessionPr = PrChipProps['pr']
const SessionPrs = createContext<(s: LiveSession) => SessionPr[]>(() => [])
// Opens a session's PR panel from its chip. Unset, a chip opens GitHub.
const SessionPrOpen = createContext<((s: LiveSession, pr: SessionPr) => void) | undefined>(
  undefined
)

// The Jira ticket a session is for, and how to open it, read by rows and
// cards the same way.
const SessionTickets = createContext<{
  ticketOf: (s: LiveSession) => string | null
  /** Opens one, with every ticket in the list's order so J/K steps through them. */
  open?: (key: string, list: string[]) => void
  list: string[]
}>({ ticketOf: () => null, list: [] })

/** The ticket key, as in the session header: a button that opens the ticket. */
function TicketPill({
  session,
  ticketKey,
  onOpenTicket
}: {
  session: LiveSession
  /** Where there's no list to ask (Home, a project's page): the key and how to open it. */
  ticketKey?: string | null
  onOpenTicket?: (key: string) => void
}): React.JSX.Element | null {
  const ctx = useContext(SessionTickets)
  const key = ctx.ticketOf(session) ?? ticketKey ?? null
  const list = ctx.list
  const open = ctx.open ?? (onOpenTicket ? (k: string) => onOpenTicket(k) : undefined)
  if (!key || !open) return null
  return (
    <button
      type="button"
      className="sessions-ticket-pill cr-tag"
      title={`Open ${key} in Tickets`}
      onClick={(e) => {
        e.stopPropagation()
        open(key, list)
      }}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <Icon name="Ticket" size={12} />
      {key}
    </button>
  )
}

/** The switches that narrow the list, behind one Filter button as on Tickets. */
function SessionsFilterMenu({
  options
}: {
  options: {
    id: string
    label: string
    hint?: string
    on: boolean
    set: (on: boolean) => void
    count: number
  }[]
}): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const anchor = useRef<HTMLDivElement>(null)
  const active = options.filter((o) => o.on).length
  return (
    <div ref={anchor}>
      <button
        type="button"
        className={`backlog-menu-button${active ? ' backlog-menu-button--active' : ''}`}
        data-sessions-filter-button
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Filter${active ? `: ${active} active` : ''}`}
        onClick={() => setOpen((v) => !v)}
      >
        <Icon name="ListFilter" size={14} />
        Filter
        {active > 0 && <span className="backlog-menu-badge">{active}</span>}
      </button>
      <Popover
        open={open}
        onClose={() => setOpen(false)}
        anchorRef={anchor}
        placement="bottom-start"
        className="backlog-menu sessions-filter-menu"
        aria-label="Filter"
      >
        {options.map((o, i) => (
          <Fragment key={o.id}>
            {/* Hide finished hides; the rest narrow to. */}
            {i > 0 && o.id === 'finished' && (
              <div className="backlog-menu-separator" role="separator" />
            )}
            <button
              type="button"
              role="menuitemcheckbox"
              aria-checked={o.on}
              data-filter-option={o.id}
              className="cr-popover-item backlog-menu-item"
              title={o.hint}
              onClick={() => o.set(!o.on)}
            >
              <span className="backlog-menu-item-label">
                <span className={`backlog-check-box${o.on ? ' backlog-check-box--on' : ''}`}>
                  {o.on && <Icon name="Check" size={11} />}
                </span>
                {o.label}
              </span>
              <span className="backlog-group-count">{o.count}</span>
            </button>
          </Fragment>
        ))}
      </Popover>
    </div>
  )
}

/**
 * The pull request on each session's branch, and the Jira ticket each
 * session is for, so the list can filter and search by them. PRs come from
 * one `gh pr list` per project (cached in main), refreshed every two minutes.
 */
function useSessionLinks(
  sessions: LiveSession[],
  projects: Project[]
): {
  openPr: (s: LiveSession) => boolean
  prOf: (s: LiveSession) => WorktreePullRequest | null
  prsOf: (s: LiveSession) => SessionPr[]
  prTarget: (s: LiveSession, pr: SessionPr) => PrPanelTarget | null
  ticketOf: (s: LiveSession) => string | null
} {
  const [prBranches, setPrBranches] = useState<Map<string, Record<string, WorktreePullRequest>>>(
    new Map()
  )
  const [linked, setLinked] = useState<Record<string, LinkedPullRequest[]>>({})
  const ticketKey = useTicketKeys()
  const projectIds = useMemo(
    () =>
      [...new Set(sessions.map((s) => s.record?.projectId).filter((id): id is string => !!id))]
        .filter((id) => projects.some((p) => p.id === id))
        .sort()
        .join(','),
    [sessions, projects]
  )

  useEffect(() => {
    let live = true
    const load = (): void => {
      const ids = projectIds ? projectIds.split(',') : []
      void Promise.all(
        ids.map(async (id) => {
          const prs = await listWorktreePullRequests(id).catch(() => ({}))
          return [id, prs] as const
        })
      ).then((entries) => {
        if (live) setPrBranches(new Map(entries))
      })
      void getAllLinkedPullRequests()
        .catch(() => ({}))
        .then((all) => {
          if (live) setLinked(all)
        })
    }
    load()
    const id = setInterval(load, 120_000)
    return () => {
      live = false
      clearInterval(id)
    }
  }, [projectIds])

  const prOf = (s: LiveSession): WorktreePullRequest | null => {
    const r = s.record
    return (r?.branch && prBranches.get(r.projectId)?.[r.branch]) || null
  }
  const openPr = (s: LiveSession): boolean => prOf(s)?.state === 'OPEN'
  const prsOf = (s: LiveSession): SessionPr[] => {
    const own = prOf(s)
    const others = (s.record ? (linked[s.record.id] ?? []) : []).filter((p) => p.url !== own?.url)
    return own ? [own, ...others] : others
  }
  const ticketOf = (s: LiveSession): string | null => ticketKey(s.record)
  // The branch's own PR gets the full panel; one the agent opened elsewhere
  // gets that PR's panel.
  const prTarget = (s: LiveSession, pr: SessionPr): PrPanelTarget | null => {
    if (!s.record) return null
    if (pr.url === prOf(s)?.url) return { kind: 'branch' }
    const other = (linked[s.record.id] ?? []).find((p) => p.url === pr.url)
    return other ? { kind: 'linked', pr: other } : null
  }

  return { openPr, prOf, prsOf, prTarget, ticketOf }
}

interface ProjectGroup {
  project: Project
  sessions: LiveSession[]
  hasAttention: boolean
}

// Plan 5 — "a container per project, rows inside it": every session lands
// under the project it belongs to (its record's own projectId, or a match
// on cwd for a discovered-but-unregistered one); anything left over — no
// record and no cwd match — goes in a single trailing "Other sessions"
// container instead of being scattered. Projects holding a needs-you
// session sort first; "Other sessions" always renders last regardless.
function buildProjectGroups(
  sessions: LiveSession[],
  projects: Project[],
  mode: SortMode
): { groups: ProjectGroup[]; other: LiveSession[] } {
  const byProjectId = new Map<string, LiveSession[]>()
  const other: LiveSession[] = []
  for (const session of sessions) {
    const projectId = resolveSessionProjectId(session, projects)
    const project = projectId ? projects.find((p) => p.id === projectId) : undefined
    if (project) {
      const list = byProjectId.get(project.id) ?? []
      list.push(session)
      byProjectId.set(project.id, list)
    } else {
      other.push(session)
    }
  }
  const groups: ProjectGroup[] = []
  for (const project of projects) {
    const list = byProjectId.get(project.id)
    if (!list || list.length === 0) continue
    const sorted = sortSessions(list, mode)
    groups.push({
      project,
      sessions: sorted,
      hasAttention: sorted.some((s) => wantsYou(s.status))
    })
  }
  // Attention first (a session waiting on the user is the thing the app
  // exists to surface), then pinned (a preference about where you like to
  // look), then whatever order they arrived in. Array.prototype.sort is
  // stable — projects that agree on both keep the relative order they
  // arrived in (the `projects` prop's order).
  // Under the other sorts, a project goes where its top session would: the
  // project holding the newest unread, or the most recent activity, first.
  const compare = compareSessions(mode)
  groups.sort((a, b) => {
    if (mode !== 'attention') {
      const byTop = compare(a.sessions[0], b.sessions[0])
      if (byTop !== 0) return byTop
    }
    if (a.hasAttention !== b.hasAttention) return Number(b.hasAttention) - Number(a.hasAttention)
    const aPinned = Boolean(a.project.pinned)
    const bPinned = Boolean(b.project.pinned)
    if (aPinned !== bPinned) return aPinned ? -1 : 1
    return 0
  })
  return { groups, other: sortSessions(other, mode) }
}

type OverflowAction = MenuItem

// Shared by the project container header and each session row — plan 5's
// "hover-revealed overflow menu". Renders nothing (not even the button)
// when there's nothing it can do: a control that can't act on anything
// isn't a control, it's clutter.
export function OverflowMenu({
  actions,
  label,
  className
}: {
  actions: OverflowAction[]
  label: string
  className?: string
}): React.JSX.Element | null {
  const [open, setOpen] = useState(false)
  // Popover owns outside-click and Escape; this ref is only the anchor.
  const ref = useRef<HTMLDivElement>(null)

  if (actions.length === 0) return null

  return (
    <div
      className={className ? `overflow-menu ${className}` : 'overflow-menu'}
      ref={ref}
      onClick={(e) => e.stopPropagation()}
    >
      <Tooltip label={label}>
        <button
          type="button"
          className="overflow-menu-button"
          aria-haspopup="menu"
          aria-expanded={open}
          aria-label={label}
          onClick={() => setOpen((v) => !v)}
        >
          <Icon name="MoreHorizontal" size={16} />
        </button>
      </Tooltip>
      <Popover
        open={open}
        onClose={() => setOpen(false)}
        anchorRef={ref}
        placement="bottom-end"
        className="overflow-menu-list"
        aria-label={label}
      >
        <MenuItems
          items={actions}
          onPicked={() => setOpen(false)}
          itemClassName="overflow-menu-item"
        />
      </Popover>
    </div>
  )
}

/**
 * Sessions picked for a bulk action, by record id. Only sessions Control
 * Room has a record for can be picked: they're the ones a delete can act on.
 */
const SessionSelection = createContext<{
  selected: Set<string>
  /** `range`: everything on screen between the last one picked and this. */
  toggle: (recordId: string, range?: boolean) => void
} | null>(null)

/**
 * Picking a session for a bulk action, the same way wherever it's shown (a
 * list row or a grid card): its check, and what a click does. ⇧-click picks
 * the run up to it; once anything is picked a plain click picks too, as on
 * the Backlog; ⌘-click still opens it in a background tab.
 */
// Adopt, in words that say what it does and why you'd want to.
const ADOPT_LABEL = 'Add to Control Room'
const ADOPT_HINT =
  'Control Room didn’t start this session, so it can’t show its ticket, PR or full menu. Add it to track it like the rest.'

// The second line: the branch, or for a session Control Room didn't start,
// where it came from. Its name alone repeated the title and explained nothing.
function branchLine(session: LiveSession): string | null {
  if (!session.record) return session.backgroundAgentId ? null : 'Started outside Control Room'
  return session.record.investigation ? 'no worktree' : session.record.branch
}

function usePick(
  session: LiveSession,
  title: string,
  checkClassName: string
): {
  recordId: string | null
  picked: boolean
  picking: boolean
  check: React.ReactNode
  onClick: (e: React.MouseEvent, open: (background?: boolean) => void) => void
} {
  // Outside the Sessions list (Home, a project's page) there is nothing to
  // pick into, so no check: a click just opens.
  const selection = useContext(SessionSelection)
  const recordId = session.record?.id ?? null
  if (!selection)
    return {
      recordId,
      picked: false,
      picking: false,
      check: null,
      onClick: (e, open) => open(e.metaKey || e.ctrlKey)
    }
  const picked = recordId !== null && selection.selected.has(recordId)
  const picking = selection.selected.size > 0
  return {
    recordId,
    picked,
    picking,
    check: recordId ? (
      <PickCheck
        on={picked}
        label={`Select ${title}`}
        className={checkClassName}
        onToggle={() => selection.toggle(recordId)}
      />
    ) : null,
    onClick: (e, open) => {
      if (recordId && e.shiftKey) selection.toggle(recordId, true)
      else if (picking && recordId && !e.metaKey && !e.ctrlKey) selection.toggle(recordId)
      else open(e.metaKey || e.ctrlKey)
    }
  }
}

interface SessionListRowProps {
  session: LiveSession
  /** `background`: ⌘- or middle-click — open it in a tab without switching. */
  onOpen: (background?: boolean) => void
  onAdopt?: () => void
  onOpenInIde?: () => void
  onRenamed?: () => void
  pushToast?: PushToast
}

/**
 * The state a proposal would be about, in a few words, from the shared PR read:
 * "PR #641 · approved", "PR #642 · 1 check failed".
 */
function PrStateWords({ sessionId, pr }: { sessionId: string; pr: SessionPr }): React.JSX.Element {
  const snap = usePullRequest(sessionId, pr.number, true)
  return (
    <span className="sessions-row-state" data-session-pr-state={pr.number}>
      PR {prChipWords(pr.number, snap)}
    </span>
  )
}

// Plan 7 B4 — session row: two-line layout with fixed-width columns, one flex
// title column, 2px status rail on the left showing the session's STATUS color.
function SessionListRow({
  session,
  onOpen,
  onAdopt,
  onRenamed,
  pushToast
}: SessionListRowProps): React.JSX.Element {
  const title = sessionTitle(session)
  const prs = useContext(SessionPrs)(session)
  const openPr = useContext(SessionPrOpen)
  const {
    recordId,
    picked,
    picking,
    check,
    onClick: pickClick
  } = usePick(session, title, 'sessions-row-pick')
  const branch = branchLine(session)
  // Never `updatedAt`: it is stamped with `now` on every poll.
  const activity = activityLabel(session)
  // Waiting on you: say for how long, in the badge's own words, in place of
  // "active 12m ago". The same number, but the one that matters here.
  const since = waitingSince(session)
  const longWait = since !== null && isLongWait(since)
  const [renaming, setRenaming] = useState(false)
  const [renameError, setRenameError] = useState<string | null>(null)
  // Job 2 — sub-agents nested under this session. Collapsed by default: the
  // count on the row is the thing that must not be missed, the list itself
  // is opt-in detail.
  const [subagentsExpanded, setSubagentsExpanded] = useState(false)
  const activeSubagentCount = session.subagents.filter((s) => s.active).length

  const startRename = (): void => {
    setRenameError(null)
    setRenaming(true)
  }

  // Renames in place: this row turns its own title into a field, which beats
  // a dialog when there is a title right there to borrow.
  const [sessionActionNode, sessionActions] = useSessionActions({
    pushToast,
    onChanged: () => onRenamed?.(),
    onRename: startRename
  })

  // The one shared menu: the same actions, in the same order, as Home's cards
  // and the session screen, for every kind of session. Adopt sits in front of
  // it here, for a session with no record in a project's folder.
  const actions: OverflowAction[] = [
    ...(onAdopt ? [{ label: ADOPT_LABEL, onClick: onAdopt }] : []),
    ...sessionActions(session)
  ]

  return (
    <>
      <div
        className={[
          'sessions-row sessions-row-clickable',
          session.unread ? 'sessions-row-unread' : '',
          picked ? 'sessions-row--picked' : '',
          picking ? 'sessions-row--picking' : ''
        ]
          .filter(Boolean)
          .join(' ')}
        role="button"
        tabIndex={0}
        data-session-item
        data-record-id={recordId ?? undefined}
        onClick={(e) => pickClick(e, onOpen)}
        onAuxClick={(e) => {
          if (e.button === 1) onOpen(true)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault()
            onOpen()
          }
        }}
      >
        {check}
        {/* Line 1: the title. The status chip used to sit before it in a
            column sized for "external session", so a short chip like "done"
            left a wide hole; it now leads the second line instead. */}
        <div className="sessions-row-line1">
          {/* The one status dot: filled when unread (StatusDot's read prop). */}
          <StatusDot
            status={session.status}
            size={8}
            read={!session.unread}
            aria-label={session.unread ? 'unread' : undefined}
          />
          {renaming ? (
            <InlineRename
              recordId={session.record?.id ?? ''}
              title={title}
              className="sessions-row-rename-form"
              onRenamed={() => {
                setRenaming(false)
                onRenamed?.()
              }}
              onCancel={() => {
                setRenaming(false)
                setRenameError(null)
              }}
              onError={setRenameError}
            />
          ) : (
            <>
              <SessionLabel sessionKey={session.key} part="swatch" />
              <span
                className={
                  session.status === 'working'
                    ? 'sessions-row-title cr-working-title'
                    : 'sessions-row-title'
                }
                title={branch ? `${title}\n${branch}` : title}
              >
                {title}
              </span>
              <SessionLabel sessionKey={session.key} part="group" />
            </>
          )}
          {!renaming && session.record?.pinned && (
            <span className="sessions-row-pinned" aria-label="Pinned">
              <Icon name="Pin" size={12} />
            </span>
          )}

          {/* The details, on the right and quiet: ticket, PRs, sub-agents,
              how long, the menu. */}
          <div className="sessions-row-meta">
            <TicketPill session={session} />
            <PrChips prs={prs} onOpen={openPr ? (pr) => openPr(session, pr) : undefined} />
            {activeSubagentCount > 0 && (
              <button
                type="button"
                className="sessions-row-subagents-toggle"
                aria-expanded={subagentsExpanded}
                onClick={(e) => {
                  e.stopPropagation()
                  setSubagentsExpanded((v) => !v)
                }}
              >
                <Icon name="Bot" size={14} />
                <span>
                  {activeSubagentCount} agent{activeSubagentCount === 1 ? '' : 's'} working
                </span>
                <Icon name={subagentsExpanded ? 'ChevronDown' : 'ChevronRight'} size={14} />
              </button>
            )}
            {since !== null ? (
              <span
                className={
                  longWait
                    ? 'sessions-row-time-cell sessions-row-waiting sessions-row-waiting--long'
                    : 'sessions-row-time-cell sessions-row-waiting'
                }
              >
                <span className="sessions-row-elapsed">waiting {formatElapsed(since)}</span>
              </span>
            ) : (
              activity && (
                <span className="sessions-row-time-cell">
                  <span className="sessions-row-elapsed">{activity}</span>
                </span>
              )
            )}
            <OverflowMenu
              actions={actions}
              label={`${title} actions`}
              className="sessions-row-overflow"
            />
          </div>
        </div>

        {/* Line 2: the status in a word, then the branch (or where the
            session came from). */}
        <div className="sessions-row-line2">
          <div className="sessions-row-badge">
            <Badge status={session.status} variant="bare" read={!session.unread} dot={false} />
          </div>
          {session.status === 'needs_attention' ? (
            <span className="sessions-row-state" data-session-state="asking">
              asking
            </span>
          ) : (
            session.record &&
            prs.find((p) => p.state === 'OPEN') && (
              <PrStateWords
                sessionId={session.record.id}
                pr={prs.find((p) => p.state === 'OPEN') as SessionPr}
              />
            )
          )}
          {branch && (
            <span className="sessions-row-branch" title={branch}>
              {/* Only a real branch gets the icon: a session started
                  elsewhere says so in the same place. */}
              {session.record && <Icon name="GitBranch" size={12} />}
              <span className="sessions-row-branch-name">{branch}</span>
            </span>
          )}
        </div>
      </div>

      {subagentsExpanded && activeSubagentCount > 0 && (
        <ul className="sessions-row-subagents-list" onClick={(e) => e.stopPropagation()}>
          {session.subagents.map((sub) => (
            <li key={sub.agentId} className="sessions-row-subagent">
              <Badge status={sub.active ? 'working' : 'done'} variant="bare" />
              <span className="sessions-row-subagent-desc">
                {sub.description ?? sub.agentType ?? 'Sub-agent'}
              </span>
              {sub.agentType && <span className="sessions-row-subagent-type">{sub.agentType}</span>}
            </li>
          ))}
        </ul>
      )}

      {renameError && <p className="sessions-row-inline-error">{renameError}</p>}

      {sessionActionNode}
    </>
  )
}

/**
 * Whether one project's rows are folded away, remembered between runs.
 *
 * localStorage rather than the app's own state file: it is a per-window view
 * preference, not something a session or a project owns, and losing it costs
 * one click.
 */
function useCollapsedProject(projectId: string): [boolean, (next: boolean) => void] {
  const key = `sessions-collapsed:${projectId}`
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return localStorage.getItem(key) === '1'
    } catch {
      return false
    }
  })
  const set = (next: boolean): void => {
    setCollapsed(next)
    try {
      localStorage.setItem(key, next ? '1' : '0')
    } catch {
      // Private window or blocked site data — it just won't be remembered.
    }
  }
  return [collapsed, set]
}

interface ProjectContainerProps {
  group: ProjectGroup
  /** Rows or cards: the same section, header and collapse in both views. */
  view: 'list' | 'grid'
  /** A filter is on: show the matches even in a project you collapsed. */
  forceOpen: boolean
  onOpenSession: (liveKey: string, background?: boolean) => void
  /** Offers Adopt on every record-less row here — every session in this
   * container matched this project's cwd or record, so this project is
   * always the right adopt target (fixes Adopt never rendering in List
   * view: this container used to not pass onAdopt at all). */
  onAdopt: (session: LiveSession, projectId: string) => void
  /** Refreshes the live sessions list after a row's delete/rename —
   * onProjectsChanged alone leaves a stale title, or a deleted row still
   * showing, until the next ~2s poll. */
  onRowChanged: () => void
  onNewSession?: (projectId?: string) => void
  onProjectsChanged?: () => void
  onOpenInIde?: (session: LiveSession) => void
  pushToast?: PushToast
}

function ProjectContainer({
  group,
  view,
  forceOpen,
  onOpenSession,
  onAdopt,
  onRowChanged,
  onNewSession,
  onProjectsChanged,
  onOpenInIde,
  pushToast
}: ProjectContainerProps): React.JSX.Element {
  const { project, sessions, hasAttention } = group
  const [storedCollapsed, setCollapsed] = useCollapsedProject(project.id)
  // With a filter on, every project opens so no match is hidden, but the
  // arrow still works: folding one while filtering is just for now, and
  // leaves the remembered state alone. Turning filters on or off resets it.
  const [filterFold, setFilterFold] = useState({ forceOpen, folded: false })
  if (filterFold.forceOpen !== forceOpen) setFilterFold({ forceOpen, folded: false })
  const collapsed = forceOpen ? filterFold.folded : storedCollapsed
  const toggleCollapsed = (): void => {
    if (forceOpen) setFilterFold({ forceOpen, folded: !collapsed })
    else setCollapsed(!collapsed)
  }
  const [confirmNode, confirm] = useConfirm()
  const [renaming, setRenaming] = useState(false)
  const [renameValue, setRenameValue] = useState('')
  const [renameBusy, setRenameBusy] = useState(false)
  const [renameError, setRenameError] = useState<string | null>(null)

  const startRename = (): void => {
    setRenameValue(project.name)
    setRenameError(null)
    setRenaming(true)
  }

  const cancelRename = (): void => {
    setRenaming(false)
    setRenameError(null)
  }

  const submitRename = async (): Promise<void> => {
    const trimmed = renameValue.trim()
    if (!trimmed) {
      setRenameError('name cannot be empty')
      return
    }
    if (trimmed === project.name) {
      setRenaming(false)
      return
    }
    setRenameBusy(true)
    setRenameError(null)
    try {
      const result = await updateProject(project.id, { name: trimmed })
      if (!result) {
        setRenameError('failed to rename project')
        return
      }
      setRenaming(false)
      onProjectsChanged?.()
    } catch {
      setRenameError('failed to rename project')
    } finally {
      setRenameBusy(false)
    }
  }

  const handlePin = (): void => {
    void updateProject(project.id, { pinned: !project.pinned }).then(() => {
      pushToast?.(project.pinned ? `${project.name} unpinned` : `${project.name} pinned`)
      onProjectsChanged?.()
    })
  }

  const handleRemove = async (): Promise<void> => {
    const confirmed = await confirm({
      title: `Remove ${project.name}?`,
      body: 'This only removes it from Control Room. The repo on disk is never touched.',
      confirmLabel: 'Remove project',
      danger: true
    })
    if (!confirmed) return
    void removeProject(project.id).then(() => onProjectsChanged?.())
  }

  const headerActions: OverflowAction[] = onProjectsChanged
    ? [
        { label: project.pinned ? 'Unpin' : 'Pin to the top', onClick: handlePin },
        { label: 'Rename', onClick: startRename },
        { label: 'Remove', onClick: () => void handleRemove(), danger: true }
      ]
    : []

  return (
    <section className="sessions-project">
      {confirmNode}
      <div className="sessions-project-header">
        {/* Folding a project away is the only way to get a long list under
            control when one project has twenty sessions and you care about
            another. Remembered per project, so it stays folded across polls
            and restarts. */}
        <button
          type="button"
          className="sessions-project-collapse"
          aria-expanded={!collapsed}
          aria-label={collapsed ? `Expand ${project.name}` : `Collapse ${project.name}`}
          onClick={toggleCollapsed}
        >
          <Icon
            name="ChevronRight"
            size={14}
            className={`sessions-project-chevron${collapsed ? '' : ' sessions-project-chevron--open'}`}
          />
        </button>
        <span className="sessions-project-glyph" aria-hidden="true">
          <Icon name={project.id === 'general' ? 'Terminal' : 'Folder'} size={14} />
        </span>
        {renaming ? (
          <form
            className="sessions-project-rename-form"
            onSubmit={(e) => {
              e.preventDefault()
              void submitRename()
            }}
          >
            <input
              autoFocus
              value={renameValue}
              onChange={(e) => setRenameValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') cancelRename()
              }}
              disabled={renameBusy}
            />
            <button type="submit" disabled={renameBusy}>
              {renameBusy ? 'Saving…' : 'Save'}
            </button>
            <button type="button" onClick={cancelRename} disabled={renameBusy}>
              Cancel
            </button>
          </form>
        ) : (
          <span className="sessions-project-name" title={project.name}>
            {project.name}
          </span>
        )}
        {project.pinned && (
          <Tooltip label="Pinned">
            <span className="sessions-project-pin-indicator" role="img" aria-label="Pinned">
              <Icon name="Pin" size={12} />
            </span>
          </Tooltip>
        )}
        {hasAttention && (
          <Tooltip label="Needs attention">
            <span
              className="sessions-project-attention-dot"
              role="img"
              aria-label="Needs attention"
            />
          </Tooltip>
        )}
        <span className="sessions-project-count">
          {sessions.length} session{sessions.length === 1 ? '' : 's'}
        </span>
        <div className="sessions-project-header-actions">
          {onNewSession && (
            <Button variant="ghost" size="compact" onClick={() => onNewSession(project.id)}>
              + New session
            </Button>
          )}
          <OverflowMenu actions={headerActions} label={`${project.name} actions`} />
        </div>
      </div>
      {renameError && <p className="sessions-project-inline-error">{renameError}</p>}
      {/* Not the `hidden` attribute: it is only `display: none` from the user
          agent stylesheet, and this element sets `display: flex`, so the rows
          stayed exactly where they were. */}
      {!collapsed && (
        <SessionGroupBody
          sessions={sessions}
          view={view}
          adoptTo={() => project.id}
          onOpenSession={onOpenSession}
          onAdopt={onAdopt}
          onRowChanged={onRowChanged}
          onOpenInIde={onOpenInIde}
          pushToast={pushToast}
        />
      )}
    </section>
  )
}

/**
 * A group's sessions as rows (list) or cards (grid). One body for every
 * group in both views, so the project sections above it are the same
 * component whichever view is on.
 */
function SessionGroupBody({
  sessions,
  view,
  adoptTo,
  onOpenSession,
  onAdopt,
  onRowChanged,
  onOpenInIde,
  pushToast
}: {
  sessions: LiveSession[]
  view: 'list' | 'grid'
  /** The project a session without a record would be adopted into, if any. */
  adoptTo: (session: LiveSession) => string | null
  onOpenSession: (liveKey: string, background?: boolean) => void
  onAdopt: (session: LiveSession, projectId: string) => void
  onRowChanged: () => void
  onOpenInIde?: (session: LiveSession) => void
  pushToast?: PushToast
}): React.JSX.Element {
  const prsOf = useContext(SessionPrs)
  const adoptFor = (session: LiveSession): (() => void) | undefined => {
    if (session.record) return undefined
    const projectId = adoptTo(session)
    return projectId ? () => onAdopt(session, projectId) : undefined
  }
  if (view === 'grid') {
    return (
      <div className="sessions-card-grid">
        {sessions.map((session) => (
          <SessionCard
            key={session.key}
            session={session}
            projectName={null}
            prs={prsOf(session)}
            onOpen={(background) => onOpenSession(session.key, background)}
            onAdopt={adoptFor(session)}
            onChanged={onRowChanged}
            pushToast={pushToast}
          />
        ))}
      </div>
    )
  }
  return (
    <div className="sessions-project-rows">
      {sessions.map((session) => (
        <SessionListRow
          key={session.key}
          session={session}
          onOpen={(background) => onOpenSession(session.key, background)}
          onAdopt={adoptFor(session)}
          onOpenInIde={onOpenInIde ? () => onOpenInIde(session) : undefined}
          onRenamed={onRowChanged}
          pushToast={pushToast}
        />
      ))}
    </div>
  )
}

export interface SessionCardProps {
  session: LiveSession
  projectName?: string | null
  /** After an action from its menu changed something, so the list refreshes. */
  onChanged?: () => void
  /** `background`: ⌘- or middle-click — open it in a tab without switching. */
  onOpen: (background?: boolean) => void
  onAdopt?: () => void
  prs?: SessionPr[]
  /** Its ticket, where the surface knows it and there's no list to ask. */
  ticketKey?: string | null
  onOpenTicket?: (key: string) => void
  pushToast?: PushToast
}

/**
 * One session as a card: the one card for a session wherever you meet it, on
 * Home, a project's page and the Sessions grid. Its status and how long it has
 * waited, its title, its branch, ticket, pull requests
 * and project; the session menu, with Mark as done to hand on hover.
 */
export function SessionCard({
  session,
  projectName,
  onOpen,
  onAdopt,
  prs,
  onChanged,
  ticketKey,
  onOpenTicket,
  pushToast
}: SessionCardProps): React.JSX.Element {
  const title = sessionTitle(session)
  const branch = branchLine(session)
  const { recordId, picked, picking, check, onClick } = usePick(session, title, 'session-card-pick')
  const openPr = useContext(SessionPrOpen)
  // The same menu as a list row, and its most-used action on its own: on
  // hover, in place of the time, so the card needn't be opened to do it.
  const [renaming, setRenaming] = useState(false)
  const [sessionActionNode, sessionActions] = useSessionActions({
    pushToast,
    onChanged: () => onChanged?.(),
    onRename: () => setRenaming(true)
  })
  const actions: OverflowAction[] = sessionActions(session)
  const quick = actions.find((a) => a.label === 'Mark as done' && !a.disabled)
  return (
    <>
      <div
        className={[
          'session-card',
          session.unread ? 'session-card-unread' : '',
          picked ? 'session-card--picked' : '',
          picking ? 'session-card--picking' : ''
        ]
          .filter(Boolean)
          .join(' ')}
        role="button"
        tabIndex={0}
        data-session-item
        data-session-key={session.key}
        data-record-id={recordId ?? undefined}
        onClick={(e) => onClick(e, onOpen)}
        onAuxClick={(e) => {
          if (e.button === 1) onOpen(true)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault()
            onOpen()
          }
        }}
      >
        <div className="session-card-top">
          <span className="session-card-lead">
            {check}
            <Badge status={session.status} read={!session.unread} dot={false} />
          </span>
          {activityLabel(session) && (
            <span className="session-card-time">{activityLabel(session)}</span>
          )}
          {actions.length > 0 && (
            <span className="session-card-actions" onClick={(e) => e.stopPropagation()}>
              {quick && (
                <Tooltip label="Mark as done">
                  <button
                    type="button"
                    className="overflow-menu-button"
                    aria-label={`Mark ${title} as done`}
                    onClick={quick.onClick}
                  >
                    <Icon name="CircleCheck" size={16} />
                  </button>
                </Tooltip>
              )}
              <OverflowMenu actions={actions} label={`${title} actions`} />
            </span>
          )}
        </div>
        <div className="session-card-title" title={title}>
          <StatusDot
            status={session.status}
            size={8}
            read={!session.unread}
            aria-label={session.unread ? 'unread' : undefined}
            className="session-card-dot"
          />
          <SessionLabel sessionKey={session.key} part="swatch" />
          {renaming && session.record ? (
            <span
              className="session-card-title-edit"
              onClick={(e) => e.stopPropagation()}
              onKeyDown={(e) => e.stopPropagation()}
            >
              <InlineRename
                compact
                className="inline-rename-field"
                recordId={session.record.id}
                title={title}
                onRenamed={() => {
                  setRenaming(false)
                  onChanged?.()
                }}
                onCancel={() => setRenaming(false)}
                onError={(message) => message && pushToast?.(message, { tone: 'error' })}
              />
            </span>
          ) : (
            <span
              onDoubleClick={
                session.record
                  ? (e) => {
                      e.stopPropagation()
                      setRenaming(true)
                    }
                  : undefined
              }
            >
              {title}
            </span>
          )}
          <SessionLabel sessionKey={session.key} part="group" />
          {session.record?.pinned && (
            <span className="sessions-row-pinned" aria-label="Pinned">
              <Icon name="Pin" size={12} />
            </span>
          )}
        </div>
        {/* Always rendered: the row is reserved, so cards without a branch
            keep the same rows as their neighbours. */}
        <div className="session-card-branch" title={branch || undefined}>
          {branch}
        </div>
        <div className="session-card-bottom">
          <TicketPill session={session} ticketKey={ticketKey} onOpenTicket={onOpenTicket} />
          {/* Everything else sits on the right, ticket or no ticket, so a PR
            never takes the ticket's place on the left. */}
          <div className="session-card-bottom-end">
            <PrChips prs={prs ?? []} onOpen={openPr ? (pr) => openPr(session, pr) : undefined} />
            {projectName && <span className="cr-project-pill cr-tag">{projectName}</span>}
            {onAdopt && (
              <button
                type="button"
                className="session-card-adopt"
                title={ADOPT_HINT}
                onClick={(e) => {
                  e.stopPropagation()
                  onAdopt()
                }}
              >
                {ADOPT_LABEL}
              </button>
            )}
          </div>
        </div>
      </div>
      {/* Outside the card: a click inside a dialog it opens (Rename, Delete)
          would otherwise reach the card and open the session. */}
      {sessionActionNode}
    </>
  )
}

/**
 * The status tabs: All, then each status something has. On one line; the
 * ones that don't fit fold behind "+N more", and a selected one never folds.
 * A click switches to that status alone, as the Tickets views do; clicking
 * the only one again goes back to All. ⌘- or ⇧-click adds or drops one.
 */
function StatusTabs({
  statusFilter,
  setStatusFilter,
  allCount,
  statusCounts
}: {
  statusFilter: StatusFilterId[]
  setStatusFilter: (next: StatusFilterId[]) => void
  allCount: number
  statusCounts: Map<StatusFilterId, number>
}): React.JSX.Element {
  // Only statuses something actually has, plus any selected one, so it can
  // always be switched off again.
  const shown = STATUS_FILTERS.filter(
    (f) => (statusCounts.get(f.id) ?? 0) > 0 || statusFilter.includes(f.id)
  )
  // All counts toward the width and never folds.
  const { containerRef, measureRef, folded } = useFold(
    ['all', ...shown.map((f) => f.id)],
    new Set<string>(['all', ...statusFilter])
  )
  const [moreOpen, setMoreOpen] = useState(false)
  const moreRef = useRef<HTMLButtonElement>(null)

  const pick = (id: StatusFilterId, e: React.MouseEvent): void => {
    const on = statusFilter.includes(id)
    if (e.metaKey || e.ctrlKey || e.shiftKey) {
      setStatusFilter(on ? statusFilter.filter((x) => x !== id) : [...statusFilter, id])
    } else {
      setStatusFilter(on && statusFilter.length === 1 ? [] : [id])
    }
  }

  const label = (f: (typeof STATUS_FILTERS)[number]): React.ReactNode => (
    <>
      <StatusDot status={f.statuses[0]} size={8} />
      {sentenceCase(STATUS_WORDS[f.statuses[0]])}
      <Count
        className={`sessions-filter-count${f.id === 'needs_attention' ? ' sessions-filter-count--needs' : ''}`}
        value={statusCounts.get(f.id) ?? 0}
      />
    </>
  )
  const tabClass = (on: boolean): string =>
    on ? 'sessions-filter-tab sessions-filter-tab--selected' : 'sessions-filter-tab'
  const foldedTabs = shown.filter((f) => folded.includes(f.id))

  return (
    <div
      ref={containerRef}
      className="sessions-filter-tabs"
      role="group"
      aria-label={keyText('Filter by status: click one, or ⌘-click to add more')}
    >
      <button
        type="button"
        aria-pressed={statusFilter.length === 0}
        className={tabClass(statusFilter.length === 0)}
        title="Show every status"
        onClick={() => setStatusFilter([])}
      >
        All
        <Count className="sessions-filter-count" value={allCount} />
      </button>
      {shown
        .filter((f) => !folded.includes(f.id))
        .map((f) => {
          const on = statusFilter.includes(f.id)
          return (
            <button
              key={f.id}
              type="button"
              aria-pressed={on}
              data-status-filter={f.id}
              className={tabClass(on)}
              title={keyText(on ? '⌘-click to drop this one' : 'Show only these · ⌘-click to add')}
              onClick={(e) => pick(f.id, e)}
            >
              {label(f)}
            </button>
          )
        })}
      {foldedTabs.length > 0 && (
        <>
          <button
            ref={moreRef}
            type="button"
            className="sessions-filter-tab"
            aria-haspopup="menu"
            aria-expanded={moreOpen}
            data-status-more
            title={foldedTabs.map((f) => sentenceCase(STATUS_WORDS[f.statuses[0]])).join(', ')}
            onClick={() => setMoreOpen((v) => !v)}
          >
            +{foldedTabs.length} more
            <Icon name="ChevronDown" size={14} />
          </button>
          <Popover
            open={moreOpen}
            onClose={() => setMoreOpen(false)}
            anchorRef={moreRef}
            aria-label="More statuses"
          >
            {foldedTabs.map((f) => (
              <button
                key={f.id}
                type="button"
                className="cr-popover-item sessions-filter-more-item"
                data-status-filter={f.id}
                onClick={(e) => {
                  pick(f.id, e)
                  setMoreOpen(false)
                }}
              >
                {label(f)}
              </button>
            ))}
          </Popover>
        </>
      )}
      {/* Every tab, unseen, so the fold knows each one's width. */}
      <div ref={measureRef} className="sessions-filter-measure" aria-hidden="true">
        <span data-fold-id="all" className={tabClass(statusFilter.length === 0)}>
          All
          <Count className="sessions-filter-count" value={allCount} />
        </span>
        {shown.map((f) => (
          <span key={f.id} data-fold-id={f.id} className={tabClass(statusFilter.includes(f.id))}>
            {label(f)}
          </span>
        ))}
        <span data-fold-id="more" className="sessions-filter-tab">
          +{shown.length} more
          <Icon name="ChevronDown" size={14} />
        </span>
      </div>
    </div>
  )
}

// Designed empty state (not just worded) for when there is nothing to show.
// Two variants: a genuinely empty session list (no filter active) gets the
// full "what a session is" explainer and a primary CTA; a project filter
// that happens to match nothing gets a specific message and a way to clear
// it, never the generic copy — a filtered-to-zero list is not the same
// problem as an actually empty app.
interface SessionsEmptyStateProps {
  filtered: boolean
  /** Distinct from a project filter matching nothing — this is a GOOD
   * outcome (nothing needs the user right now), so it reads like one rather
   * than like an empty/broken screen. Takes priority over `filtered`. */
  attentionOnly?: boolean
  projectName: string | null
  onNewSession?: () => void
  onClearFilter?: () => void
  onClearAttentionFilter?: () => void
}

function SessionsEmptyState({
  filtered,
  attentionOnly,
  projectName,
  onNewSession,
  onClearFilter,
  onClearAttentionFilter
}: SessionsEmptyStateProps): React.JSX.Element {
  return (
    <div className="sessions-empty-wrap">
      <div className="sessions-empty-box">
        {attentionOnly ? (
          <>
            <Illustration name="all-clear" />
            <h2 className="sessions-empty-title">Nothing is waiting on you</h2>
            <p className="sessions-empty-caption">
              Every session is either working on its own or already done. This list updates as that
              changes.
            </p>
            <Button variant="outlined" onClick={onClearAttentionFilter}>
              Show all sessions
            </Button>
          </>
        ) : filtered ? (
          <>
            <Illustration name="no-match" />
            <h2 className="sessions-empty-title">No sessions match this filter</h2>
            <p className="sessions-empty-caption">
              {projectName
                ? `${projectName} has no sessions right now. Clear the filter to see sessions from every project.`
                : 'Clear the filter to see sessions from every project.'}
            </p>
            <Button variant="outlined" onClick={onClearFilter}>
              Clear filter
            </Button>
          </>
        ) : (
          <>
            <Illustration name="first-session" />
            <h2 className="sessions-empty-title">No sessions yet</h2>
            <p className="sessions-empty-caption">
              A session is a worktree, a branch, and a Claude Code agent running in a tmux window.
              Start one to see it here.
            </p>
            <Button variant="filled" size="primary" onClick={onNewSession}>
              New session
            </Button>
          </>
        )}
      </div>
    </div>
  )
}

export default function SessionsScreen({
  sessions,
  projects,
  selectedProjectId,
  onAdopted,
  onOpenSessionPr,
  onOpenSession,
  onClearFilter,
  onNewSession,
  onProjectsChanged,
  onOpenInIde,
  pushToast,
  attentionOnly = false,
  onClearAttentionFilter,
  unreadOnly,
  onUnreadOnlyChange,
  statusFilter,
  onStatusFilterChange,
  onOpenTicket
}: Props): React.JSX.Element {
  // Plan 5 — List is the default: it's the one that uses a wide window
  // properly. Grid stays available (untouched card grid) via the toggle.
  const [view, setView] = useState<'grid' | 'list'>('list')
  // Opens the way Settings → Views says; the switch changes it from there.
  useEffect(() => {
    let live = true
    void getAppSettings().then((settings) => {
      if (live && settings.sessionsView) setView(settings.sessionsView)
    })
    return () => {
      live = false
    }
  }, [])

  // The project filter lives in App (the ProjectsScreen sidebar owns
  // selection) — this screen only reads it, so there is exactly one place
  // selection state can live and nothing here can drift out of sync with
  // the sidebar (this used to also keep its own local copy in an internal
  // rail, which could show a different project selected than the sidebar —
  // removed, see sessions-list.css). attentionOnly overrides it rather than
  // combining with it — the bell means "show me what needs me", not "what
  // needs me in whatever project happened to be selected".
  const effectiveProjectId = attentionOnly ? null : selectedProjectId

  // "active 5m ago" is worked out at render. The list used to redraw every
  // 2s whether anything changed or not, which kept these fresh by accident;
  // now it only redraws on real changes, so a slow clock keeps them honest.
  const [, setClock] = useState(0)
  useEffect(() => {
    const id = setInterval(() => setClock((n) => n + 1), 30_000)
    return () => clearInterval(id)
  }, [])

  const [sortMode, setSortMode] = useStoredState<SortMode>('sessions-sort', 'attention')
  // Owned by App, so the bell can switch Unread on from anywhere.
  const setUnreadOnly = onUnreadOnlyChange
  const setStatusFilter = onStatusFilterChange
  const [query, setQuery] = useState('')
  const searchRef = useRef<HTMLInputElement>(null)
  const [hideFinished, setHideFinished] = useStoredState('sessions-hide-finished', false)
  const [prOnly, setPrOnly] = useStoredState('sessions-pr-only', false)
  const [ticketOnly, setTicketOnly] = useStoredState('sessions-ticket-only', false)
  const { openPr, prsOf, prTarget, ticketOf } = useSessionLinks(sessions, projects)
  const openPrPanel = onOpenSessionPr
    ? (s: LiveSession, pr: SessionPr): void => {
        const target = prTarget(s, pr)
        if (target) onOpenSessionPr(s.key, target)
        else void openExternal(pr.url)
      }
    : undefined
  const filtersOn =
    unreadOnly ||
    statusFilter.length > 0 ||
    query.trim() !== '' ||
    hideFinished ||
    prOnly ||
    ticketOnly
  const [sortOpen, setSortOpen] = useState(false)

  // "/" jumps to search, as on Tickets. Only while this list is on screen: it
  // stays mounted, hidden, under an open session.
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const t = e.target as HTMLElement | null
      const typing = t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))
      const input = searchRef.current
      if (e.key !== '/' || e.metaKey || e.ctrlKey || typing || !input) return
      if (input.offsetParent === null) return
      e.preventDefault()
      input.focus()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  const sortAnchor = useRef<HTMLDivElement>(null)

  // Everything in scope (project, or the bell) before this screen's own filters.
  const scopedSessions = useMemo(() => {
    if (attentionOnly) return sessions.filter((s) => wantsYou(s.status))
    if (!effectiveProjectId) return sessions
    return sessions.filter((s) => resolveSessionProjectId(s, projects) === effectiveProjectId)
  }, [sessions, effectiveProjectId, projects, attentionOnly])

  // Every word has to appear in the title, branch, project, ticket key or the
  // number of any PR the session has ("#123" or "123"): its branch's PR and
  // any the agent opened elsewhere.
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const matchesQuery = (s: LiveSession): boolean => {
    if (words.length === 0) return true
    const projectId = resolveSessionProjectId(s, projects)
    const hay = [
      sessionTitle(s),
      s.record?.branch,
      projects.find((p) => p.id === projectId)?.name,
      ticketOf(s),
      ...prsOf(s).map((pr) => `#${pr.number}`)
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase()
    return words.every((w) => hay.includes(w))
  }

  // Every filter but the one named, so each count can answer "what would I
  // get if I clicked this": it honours the other filters but not its own.
  type FilterName = 'status' | 'unread' | 'pr' | 'ticket' | 'finished'
  const passes = (s: LiveSession, except?: FilterName): boolean =>
    matchesQuery(s) &&
    (except === 'status' || matchesStatus(s, statusFilter)) &&
    (except === 'unread' || !unreadOnly || s.unread) &&
    (except === 'pr' || !prOnly || openPr(s)) &&
    (except === 'ticket' || !ticketOnly || ticketOf(s) !== null) &&
    (except === 'finished' || !hideFinished || !FINISHED.includes(s.status))

  const visibleSessions = scopedSessions.filter((s) => passes(s))

  const countWith = (except: FilterName, test: (s: LiveSession) => boolean): number =>
    scopedSessions.filter((s) => passes(s, except) && test(s)).length
  const unreadCount = countWith('unread', (s) => s.unread)
  const prCount = countWith('pr', openPr)
  const ticketCount = countWith('ticket', (s) => ticketOf(s) !== null)
  const finishedCount = countWith('finished', (s) => FINISHED.includes(s.status))
  const allCount = countWith('status', () => true)
  const statusCounts = new Map<StatusFilterId, number>()
  for (const f of STATUS_FILTERS) {
    statusCounts.set(
      f.id,
      countWith('status', (s) => f.statuses.includes(s.status))
    )
  }

  const { groups: projectGroups, other: otherSessions } = useMemo(
    () => buildProjectGroups(visibleSessions, projects, sortMode),
    [visibleSessions, projects, sortMode]
  )

  const handleAdopt = async (session: LiveSession, projectId: string): Promise<void> => {
    const record = await adoptSession(session.key, projectId)
    if (record) {
      onAdopted()
      return
    }
    // sessions:adopt returns null for three reasons — project gone,
    // already adopted, or no longer live — without saying which, and it
    // reruns a full discovery pass keyed on this liveKey rather than
    // trusting the poll this screen holds. Never fail silently: say it
    // failed, and name the exact reason wherever the evidence lets us
    // tell them apart.
    let message = 'Couldn’t adopt this session.'
    if (!projects.some((p) => p.id === projectId)) {
      message = 'Couldn’t adopt: that project no longer exists.'
    } else {
      const fresh = await listSessions().catch(() => null)
      const match = fresh?.find((s) => s.key === session.key)
      if (match?.record) {
        message = 'This session has already been adopted.'
      } else if (!match) {
        message = 'Couldn’t adopt: this session is no longer running.'
      }
    }
    if (pushToast) pushToast(message)
    else window.alert(message)
  }

  // A session's own delete/rename changes the sessions list (a title, or
  // the row itself) — wiring this only to onProjectsChanged left it stale
  // until the next ~2s poll. onAdopted is this screen's only sessions-
  // refresh hook (App.tsx wires it to refreshSessions); reuse it here too.
  const handleSessionRowChanged = (): void => {
    onProjectsChanged?.()
    onAdopted()
  }

  // Bulk delete: sessions picked by their row's checkbox.
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [deletingPicked, setDeletingPicked] = useState(false)
  const [statusAnchor, setStatusAnchor] = useState<HTMLElement | null>(null)
  const lastPicked = useRef<string | null>(null)
  const pickedSessions = sessions.filter((s) => s.record && picked.has(s.record.id))
  const pickedRecords = pickedSessions.map((s) => s.record!)
  const selection = useMemo(
    () => ({
      selected: picked,
      toggle: (id: string, range = false) => {
        // The rows in the order they're on screen, for a ⇧-click run.
        const onScreen = [...document.querySelectorAll<HTMLElement>('[data-record-id]')].map(
          (el) => el.dataset.recordId!
        )
        const from = lastPicked.current ? onScreen.indexOf(lastPicked.current) : -1
        const to = onScreen.indexOf(id)
        setPicked((cur) => {
          const next = new Set(cur)
          if (range && from >= 0 && to >= 0) {
            for (const k of onScreen.slice(Math.min(from, to), Math.max(from, to) + 1)) next.add(k)
          } else if (next.has(id)) next.delete(id)
          else next.add(id)
          return next
        })
        lastPicked.current = id
      }
    }),
    [picked]
  )
  useDismissible(picked.size > 0 && !deletingPicked && !statusAnchor, 'overlay', () => {
    setPicked(new Set())
  })
  const openPicked = (): void => {
    for (const s of pickedSessions) onOpenSession(s.key, true)
    setPicked(new Set())
  }
  // Bulk status: Active or Done, the two a person sets by hand. Done is
  // "Mark as done": nothing is stopped, it just leaves the Active board.
  const allDone = pickedRecords.length > 0 && pickedRecords.every((r) => r.archivedAt)
  const noneDone = pickedRecords.every((r) => !r.archivedAt)
  const setPickedStatus = async (to: 'active' | 'done'): Promise<void> => {
    const targets = pickedRecords.filter((r) => (to === 'done' ? !r.archivedAt : r.archivedAt))
    const results = await Promise.all(
      targets.map((r) => (to === 'done' ? archiveSession(r.id) : unarchiveSession(r.id)))
    )
    const failed = targets.filter((_, i) => !results[i].ok)
    const done = targets.length - failed.length
    const word = to === 'done' ? 'marked done' : 'moved back to Active'
    if (failed.length === 0) {
      pushToast?.(
        targets.length === 0
          ? `Already ${to === 'done' ? 'done' : 'active'}.`
          : `${done} session${done === 1 ? '' : 's'} ${word}.${to === 'done' ? ' Nothing was stopped.' : ''}`
      )
      setPicked(new Set())
    } else {
      pushToast?.(
        `${done} ${word}. ${failed.length} couldn't be: ${results.find((r) => !r.ok)?.error ?? 'unknown error'}`
      )
      // Keep the ones that failed picked, to try again.
      setPicked(new Set(failed.map((r) => r.id)))
    }
    handleSessionRowChanged()
  }
  // X picks the focused row; with anything picked, ⌫ deletes, O opens them
  // all in tabs and D marks them done (or back to Active, if all are done). Never while typing in a field.
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.metaKey || e.ctrlKey || e.altKey || deletingPicked || statusAnchor) return
      const target = e.target as HTMLElement | null
      if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return
      if (target?.isContentEditable) return
      const key = e.key.toLowerCase()
      if (key === 'x') {
        const row = target?.closest<HTMLElement>('[data-record-id]')
        if (!row) return
        e.preventDefault()
        selection.toggle(row.dataset.recordId!, e.shiftKey)
      } else if (picked.size > 0 && (e.key === 'Backspace' || e.key === 'Delete')) {
        e.preventDefault()
        setDeletingPicked(true)
      } else if (picked.size > 0 && key === 'd') {
        e.preventDefault()
        void setPickedStatus(allDone ? 'active' : 'done')
      } else if (picked.size > 0 && key === 'o') {
        e.preventDefault()
        openPicked()
      } else if (picked.size > 0 && key === 's') {
        // As on the Backlog: the picker opens at the focused row or card, else
        // at the first one picked.
        const anchor =
          target?.closest<HTMLElement>('[data-record-id]') ??
          document.querySelector<HTMLElement>(`[data-record-id="${[...picked][0]}"]`)
        if (!anchor) return
        e.preventDefault()
        setStatusAnchor(anchor)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const hasAnySessions = visibleSessions.length > 0
  const filteredToNothing = !hasAnySessions && scopedSessions.length > 0 && filtersOn
  const clearFilters = (): void => {
    setUnreadOnly(false)
    setStatusFilter([])
    setQuery('')
    setHideFinished(false)
    setPrOnly(false)
    setTicketOnly(false)
  }
  const filterProjectName = effectiveProjectId
    ? (projects.find((p) => p.id === effectiveProjectId)?.name ?? null)
    : null

  return (
    <SessionPrs.Provider value={prsOf}>
      <SessionPrOpen.Provider value={openPrPanel}>
        <SessionTickets.Provider
          value={{
            ticketOf,
            open: onOpenTicket,
            // In the order the screen shows them: project by project.
            list: [
              ...new Set(
                [...projectGroups.flatMap((g) => g.sessions), ...otherSessions]
                  .map(ticketOf)
                  .filter((k): k is string => k !== null)
              )
            ]
          }}
        >
          <SessionSelection.Provider value={selection}>
            <div className="sessions-view">
              {pickedRecords.length > 0 && (
                <SelectionBar
                  count={pickedRecords.length}
                  label="Selected sessions"
                  onClear={() => setPicked(new Set())}
                >
                  <SelectionAction shortcut="O" onClick={openPicked}>
                    Open in tabs
                  </SelectionAction>
                  {allDone ? (
                    <SelectionAction shortcut="D" onClick={() => void setPickedStatus('active')}>
                      Move back to Active
                    </SelectionAction>
                  ) : (
                    <SelectionAction shortcut="D" onClick={() => void setPickedStatus('done')}>
                      Mark as done
                    </SelectionAction>
                  )}
                  <SelectionAction shortcut="S" onClick={setStatusAnchor}>
                    Status
                  </SelectionAction>
                  <SelectionAction shortcut="⌫" onClick={() => setDeletingPicked(true)}>
                    Delete
                  </SelectionAction>
                </SelectionBar>
              )}
              {statusAnchor && pickedRecords.length > 0 && (
                <Picker
                  anchor={statusAnchor}
                  title="Set status"
                  options={[
                    { value: 'active', label: 'Active', checked: noneDone },
                    { value: 'done', label: 'Done', checked: allDone }
                  ]}
                  onPick={(v) => {
                    setStatusAnchor(null)
                    void setPickedStatus(v === 'done' ? 'done' : 'active')
                  }}
                  onClose={() => setStatusAnchor(null)}
                />
              )}
              {deletingPicked && pickedRecords.length > 0 && (
                <DeleteSessionsDialog
                  records={pickedRecords}
                  onCancel={() => setDeletingPicked(false)}
                  onDone={(failed) => {
                    setDeletingPicked(false)
                    setPicked(new Set(failed.map((f) => f.record.id)))
                    handleSessionRowChanged()
                    const done = pickedRecords.length - failed.length
                    if (failed.length === 0) {
                      pushToast?.(`Deleted ${done} session${done === 1 ? '' : 's'}`)
                    } else {
                      pushToast?.(
                        `Deleted ${done}. Couldn't delete ${failed
                          .map((f) => `${f.record.title} (${f.error})`)
                          .join(', ')}`
                      )
                    }
                  }}
                />
              )}
              <div className="sessions-main">
                <div className="sessions-main-header">
                  <div className="sessions-main-heading">
                    <h1 className="sessions-main-title">Sessions</h1>
                    {attentionOnly ? (
                      <p className="sessions-main-caption">
                        {visibleSessions.length === 0
                          ? 'Nothing is waiting on you'
                          : `${visibleSessions.length} session${visibleSessions.length === 1 ? '' : 's'} need${visibleSessions.length === 1 ? 's' : ''} you`}
                        {' - '}
                        <button
                          type="button"
                          className="sessions-main-caption-clear"
                          onClick={onClearAttentionFilter}
                        >
                          show all sessions
                        </button>
                      </p>
                    ) : (
                      // Only when filters hide some: the plain count is
                      // already on the All tab and in the sidebar.
                      filtersOn && (
                        <p className="sessions-main-caption">
                          {visibleSessions.length} of {scopedSessions.length} session
                          {scopedSessions.length === 1 ? '' : 's'}
                        </p>
                      )
                    )}
                  </div>
                  <div className="sessions-main-controls">
                    {scopedSessions.length > 0 && (
                      <div className="sessions-sort" ref={sortAnchor}>
                        <Button
                          type="button"
                          variant="ghost"
                          className="sessions-sort-button"
                          aria-haspopup="menu"
                          aria-expanded={sortOpen}
                          onClick={() => setSortOpen((v) => !v)}
                        >
                          <Icon name="ArrowUpDown" size={14} />
                          {SORT_OPTIONS.find((o) => o.value === sortMode)?.label}
                          <Icon name="ChevronDown" size={14} />
                        </Button>
                        <Popover
                          open={sortOpen}
                          onClose={() => setSortOpen(false)}
                          anchorRef={sortAnchor}
                          placement="bottom-end"
                          className="sessions-sort-menu"
                          aria-label="Sort sessions"
                        >
                          {SORT_OPTIONS.map((o) => (
                            <button
                              key={o.value}
                              type="button"
                              role="menuitemradio"
                              aria-checked={sortMode === o.value}
                              className="cr-popover-item sessions-sort-item"
                              onClick={() => {
                                setSortMode(o.value)
                                setSortOpen(false)
                              }}
                            >
                              <span>Sort by {o.label.toLowerCase()}</span>
                              {sortMode === o.value && <Icon name="Check" size={14} />}
                            </button>
                          ))}
                        </Popover>
                      </div>
                    )}
                    <div className="sessions-view-toggle" role="radiogroup" aria-label="View">
                      {(
                        [
                          { value: 'list', icon: 'List', label: 'List view' },
                          { value: 'grid', icon: 'LayoutGrid', label: 'Grid view' }
                        ] as const
                      ).map((o) => (
                        <Tooltip key={o.value} label={o.label}>
                          <button
                            type="button"
                            role="radio"
                            aria-checked={view === o.value}
                            aria-label={o.label}
                            className={
                              view === o.value
                                ? 'sessions-view-option sessions-view-option--selected'
                                : 'sessions-view-option'
                            }
                            onClick={() => setView(o.value)}
                          >
                            <Icon name={o.icon} size={16} />
                          </button>
                        </Tooltip>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Two quiet rows. Statuses: pick any number, or All. Under them,
            search and the switches that narrow whatever statuses are on. */}
                {scopedSessions.length > 0 && (
                  <div className="sessions-filters">
                    <StatusTabs
                      statusFilter={statusFilter}
                      setStatusFilter={setStatusFilter}
                      allCount={allCount}
                      statusCounts={statusCounts}
                    />
                    <div className="sessions-filter-row">
                      <label className="sessions-search">
                        <Icon name="Search" size={14} />
                        <input
                          ref={searchRef}
                          type="search"
                          aria-label="Search sessions"
                          placeholder="Search sessions"
                          title="Matches title, branch, project, ticket or PR number"
                          value={query}
                          onChange={(e) => setQuery(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Escape') {
                              e.stopPropagation()
                              setQuery('')
                              e.currentTarget.blur()
                            }
                          }}
                        />
                        {!query && <kbd>/</kbd>}
                      </label>
                      <SessionsFilterMenu
                        options={[
                          {
                            id: 'unread',
                            label: 'Unread only',
                            on: unreadOnly,
                            set: setUnreadOnly,
                            count: unreadCount
                          },
                          {
                            id: 'pr',
                            label: 'Has an open PR',
                            on: prOnly,
                            set: setPrOnly,
                            count: prCount
                          },
                          {
                            id: 'ticket',
                            label: 'Has a ticket',
                            on: ticketOnly,
                            set: setTicketOnly,
                            count: ticketCount
                          },
                          {
                            id: 'finished',
                            label: 'Hide finished',
                            hint: 'Done, stopped, missing and errored',
                            on: hideFinished,
                            set: setHideFinished,
                            count: finishedCount
                          }
                        ]}
                      />
                      {filtersOn && (
                        <button
                          type="button"
                          className="sessions-filter-clear"
                          onClick={clearFilters}
                        >
                          Clear filters
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {filteredToNothing && (
                  <div className="sessions-empty-wrap">
                    <div className="sessions-empty-box">
                      <h2 className="sessions-empty-title">No sessions match these filters</h2>
                      <Button variant="outlined" onClick={clearFilters}>
                        Clear filters
                      </Button>
                    </div>
                  </div>
                )}

                {!hasAnySessions && !filteredToNothing && (
                  <SessionsEmptyState
                    filtered={effectiveProjectId !== null}
                    attentionOnly={attentionOnly}
                    projectName={filterProjectName}
                    onNewSession={onNewSession ? () => onNewSession() : undefined}
                    onClearFilter={onClearFilter}
                    onClearAttentionFilter={onClearAttentionFilter}
                  />
                )}

                {hasAnySessions && (
                  <div className="sessions-groups-list">
                    {projectGroups.map((group) => (
                      <ProjectContainer
                        key={group.project.id}
                        group={group}
                        view={view}
                        forceOpen={filtersOn}
                        onOpenSession={onOpenSession}
                        onAdopt={handleAdopt}
                        onRowChanged={handleSessionRowChanged}
                        onNewSession={onNewSession}
                        onProjectsChanged={onProjectsChanged}
                        pushToast={pushToast}
                        onOpenInIde={onOpenInIde}
                      />
                    ))}

                    {otherSessions.length > 0 && (
                      <section className="sessions-project sessions-project-other">
                        <div className="sessions-project-header">
                          <span className="sessions-project-name">Other sessions</span>
                          <span className="sessions-project-count">
                            {otherSessions.length} session{otherSessions.length === 1 ? '' : 's'}
                          </span>
                        </div>
                        <SessionGroupBody
                          sessions={otherSessions}
                          view={view}
                          adoptTo={(session) => projectForCwd(session.cwd, projects)?.id ?? null}
                          onOpenSession={onOpenSession}
                          onAdopt={handleAdopt}
                          onRowChanged={handleSessionRowChanged}
                          onOpenInIde={onOpenInIde}
                          pushToast={pushToast}
                        />
                      </section>
                    )}
                  </div>
                )}
              </div>
            </div>
          </SessionSelection.Provider>
        </SessionTickets.Provider>
      </SessionPrOpen.Provider>
    </SessionPrs.Provider>
  )
}
