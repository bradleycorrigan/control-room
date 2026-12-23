import { computer } from '../lib/platform'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { LiveSession } from '../../../main/store/types'
import { Button, EmptyState, Icon, IconButton, Tooltip, useConfirm } from '../components/primitives'
import Card from '../components/primitives/Card'
import {
  addJiraBlockLink,
  removeJiraBlockLink,
  assignJiraIssue,
  loadAssignablePeople,
  disconnectJira,
  getAppSettings,
  getBacklogPrefs,
  getJiraStatus,
  getSessionPullRequest,
  getSessionTicketLinks,
  linkSessionToTicket,
  loadJiraBoard,
  loadJiraIssue,
  moveJiraIssue,
  openExternal,
  saveBacklogPrefs,
  setJiraEstimate,
  setJiraLabels,
  setJiraParent,
  setJiraPriority,
  setJiraSprint,
  createJiraSprint,
  setJiraSprintGoal,
  completeJiraSprint,
  startJiraSprint,
  deleteJiraSprint,
  setJiraSprintLeftoversTo,
  type BacklogPrefs,
  type BlockDirection,
  type JiraBlockLink,
  type JiraBoardData,
  type JiraColumn,
  type PullRequestInfo,
  type SavedView,
  type JiraIssue,
  type JiraSprint,
  type JiraPerson,
  type JiraResult,
  type JiraStatus
} from '../api'
import { createJiraSubtask } from '../api-backlog'
import { useDismissible } from '../keyboard'
import { useStoredState } from '../state/useStoredState'
import { Avatar, EpicMark, PriorityGlyph, StatusGlyph } from './backlogGlyphs'
import { ColumnsEditor } from './backlog/ColumnsEditor'
import { CreateTicket } from './backlog/CreateTicket'
import { CycleStrip, PlanningBar } from './backlog/CyclePlanning'
import { CompleteCycle } from './backlog/CompleteCycle'
import { CycleRecap } from './backlog/CycleRecap'
import { CycleView } from './backlog/CycleView'
import type { CycleGroupId } from './backlog/cycleWork'
import { useCyclePlaces } from './backlog/useCyclePlaces'
import { statusKind } from './backlogStatus'
import { hoursToDays, parseEstimateHours } from './backlog/cyclePlan'
import { byStuckLongest } from './backlog/ticketAge'
import { ROW_COLS, type RowCol } from './backlog/rowColumns'
import { ESTIMATES } from '../../../main/exec/ticketDraft'
import { Picker, type PickerOption } from './backlog/Picker'
import { TicketDock } from '../components/TicketDock'
import { useTicketDocked } from '../components/useTicketDocked'
import {
  seedFor,
  sessionsForTicket,
  type ComposerSeed,
  type SessionEntry
} from './backlog/ticketSessions'
import './backlog.css'
import {
  CycleFilter,
  EditField,
  GroupBy,
  LIST_RANK,
  Lane,
  LaneValue,
  ME,
  NO_EPIC,
  RowActions,
  STALE_MS,
  SortBy,
  StatusOption,
  TICKET_SHORTCUT_KEYS,
  ToastActionLike,
  UNASSIGNED,
  View,
  Who,
  assignedTo,
  cycleLabel,
  inCycles,
  inFilterChip,
  matches,
  rowHasCode,
  sameSet,
  startDates,
  subLaneId,
  useSettledOrder
} from './backlog/shared'
import { DisplayMenu, FilterMenu, JiraSetup, OverflowMenu, SavedViews } from './backlog/Menus'
import { IssueDrawer, IssueMenu } from './backlog/TicketPanel'
import { BacklogSidebar } from './backlog/CycleSidebar'
import { BulkBar, DragBar, DropGroup, IssueRow, LaneTitle } from './backlog/ListRows'
import { BoardColumn } from './backlog/BoardColumn'

export type { ComposerSeed } from './backlog/ticketSessions'
export type { ToastActionLike } from './backlog/shared'

interface Props {
  /** Screenshots only: the Connect Jira form, even when Jira is connected. */
  previewSetup?: boolean
  sessions: LiveSession[]
  onStartSession: (seed: ComposerSeed) => void
  onOpenSession: (liveKey: string) => void
  pushToast?: (message: string, action?: ToastActionLike) => void
  /** Opened from elsewhere (a session's ticket pill): show this ticket's panel. */
  openTicket?: string | null
  onTicketOpened?: () => void
  /** The app's sidebar setting, shared with Sessions (title-bar button, ⌘B). */
  sidebarHidden?: boolean
  sidebarWidth?: number
  /**
   * Just the ticket panel, over whatever screen is showing (a session's
   * ticket opens this way, so you stay in the session). Same board, edits
   * and panel as the Backlog itself, without the list.
   */
  panelOnly?: boolean
  /** Panel only: the panel was closed. */
  onPanelClose?: () => void
  /** Panel only: carry on with this ticket on the full Backlog. */
  onExpand?: (key: string) => void
  /**
   * Panel only: the tickets of the list behind the panel (Sessions, a
   * project's worktrees or History), in its order, so J/K and the arrows
   * step through them as they do on Tickets.
   */
  stepKeys?: string[] | null
  onStepTo?: (key: string) => void
}

export default function BacklogScreen({
  sessions,
  onStartSession,
  onOpenSession,
  pushToast,
  openTicket,
  onTicketOpened,
  sidebarHidden = false,
  sidebarWidth = 260,
  panelOnly = false,
  onPanelClose,
  stepKeys,
  onStepTo,
  onExpand,
  previewSetup = false
}: Props): React.JSX.Element {
  const [status, setStatus] = useState<JiraStatus | null>(null)
  const [board, setBoard] = useState<JiraBoardData | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [links, setLinks] = useState<Record<string, string>>({})
  // Everyone a ticket can be assigned to, for the assignee pickers.
  const [assignable, setAssignable] = useState<JiraPerson[]>([])
  const [who, setWho] = useStoredState<Who>('backlog-who', 'all')
  // Opens the way Settings → Views says; the switch changes it from there.
  const [view, setView] = useState<View>('list')
  useEffect(() => {
    let live = true
    void getAppSettings().then((settings) => {
      if (live && settings.ticketsView) setView(settings.ticketsView)
    })
    return () => {
      live = false
    }
  }, [])
  const dockedFallback = useTicketDocked(false)
  // Group by one thing, or two: the second splits each group into sub-groups.
  const [grouping, setGrouping] = useStoredState<GroupBy[]>('backlog-grouping', ['status'])
  const [sort, setSort] = useStoredState<SortBy>('backlog-sort', 'default')
  const groupBy: GroupBy = grouping[0] ?? 'status'
  const subGroup: GroupBy | null = grouping[1] && grouping[1] !== groupBy ? grouping[1] : null
  const [collapsed, setCollapsed] = useStoredState<string[]>('backlog-collapsed', [])
  // Filters sit on top of the tab you're on (Everyone / Mine / Unassigned or
  // a saved view) and last while you're on the Backlog: leave and come back
  // and they're gone, the way Linear drops unsaved filters. Remembering them
  // hid tickets behind filters nobody could see were on. Hide done is the
  // exception — a standing preference, like Linear's completed-issues option.
  const [hiddenColumns, setHiddenColumns] = useState<string[]>([])
  const [hideDone, setHideDone] = useStoredState<boolean>('backlog-hide-done', false)
  // People picked in Filter → Assignee (empty: everyone). UNASSIGNED stands
  // for tickets with nobody on them.
  const [assignees, setAssignees] = useState<string[]>([])
  // Sidebar → Epics: one epic's tickets (NO_EPIC for those without), or all.
  const [epicFilter, setEpicFilter] = useState<string | null>(null)
  const sidebarOpen = !sidebarHidden
  // Cycles picked in the sidebar or Filter → Cycle; [] is every open ticket.
  // The sidebar picks one; the filter can add more ("current + kestrel").
  const [cycleSet, setCycleSet] = useState<CycleFilter[]>([])
  const setCycle = useCallback((c: CycleFilter) => setCycleSet(c === 'all' ? [] : [c]), [])
  const [query, setQuery] = useState('')
  const [openKey, setOpenKey] = useState<string | null>(null)
  /** The open ticket when it isn't on the board, and why it couldn't load. */
  const [outside, setOutside] = useState<JiraIssue | null>(null)
  const [outsideError, setOutsideError] = useState<{ key: string; error: string } | null>(null)
  const [menu, setMenu] = useState<{ key: string; x: number; y: number } | null>(null)
  const [prefs, setPrefs] = useState<BacklogPrefs>({ columns: null, views: [], capacity: {} })
  // Tickets picked with ⌘-click, ⇧-click or X, for changing several at once.
  const [selected, setSelected] = useState<string[]>([])
  const lastPicked = useRef<string | null>(null)
  const [picker, setPicker] = useState<{
    title: string
    anchor: HTMLElement
    options: PickerOption[]
    onPick: (value: string) => void
    custom?: (text: string) => string | null
  } | null>(null)
  const [creating, setCreating] = useState(false)
  // Open pull requests of sessions that belong to tickets, by session record id.
  const [prs, setPrs] = useState<Record<string, PullRequestInfo | null>>({})
  // Tickets whose sub-tasks are unfolded under them in the list.
  const [expandedSubtasks, setExpandedSubtasks] = useState<string[]>([])
  // "KEY:number" for every open PR already offered as a toast, so it never
  // nags twice — remembered on this Mac, not per session.
  const [offeredPrs, setOfferedPrs] = useStoredState<string[]>('backlog-pr-offered', [])
  const [editingColumns, setEditingColumns] = useState(false)
  // The cycle open in the planning view, or null when it's closed.
  // Planning: the list grouped by cycle, with each cycle's facts and the next
  // one's load under its title. Holds the cycle being planned and the view
  // to go back to.
  const [planning, setPlanning] = useState<{
    nextId: number | null
    restore: {
      grouping: GroupBy[]
      view: View
      cycleSet: CycleFilter[]
      who: Who
      assignees: string[]
    }
  } | null>(null)
  const [planningSince] = useState(() => Date.now())
  // Planning's folds, kept apart from your saved ones so leaving planning any
  // way at all (quitting, switching screen) leaves your view as it was. The
  // current cycle starts folded: its unfinished tickets are listed in the
  // next one, so the cycle being planned comes first.
  const [planFolds, setPlanFolds] = useState<Record<string, boolean>>({})
  // The cycle being completed, in its review dialog.
  const [completing, setCompleting] = useState<number | null>(null)
  // The time, a minute at a time: a cycle that ends while the app is open
  // asks to be completed then, not at the next launch.
  const [minute, setMinute] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setMinute(Date.now()), 60_000)
    return () => clearInterval(t)
  }, [])
  // "Later" on the ended-cycle prompt: hidden until tomorrow, per cycle.
  const [laterFor, setLaterFor] = useStoredState<Record<string, string>>('cycle-ended-later', {})
  // Planning's "N without an estimate": only tickets with no estimate.
  // Planning's "N without an estimate": that one cycle's unestimated tickets
  // (by its group id), the rest of the list out of the way.
  const [noEstimateIn, setNoEstimateIn] = useState<string | null>(null)
  // While a ticket is being dragged nothing on the page may move: a board that
  // loads in behind it waits here until the drag ends. (The drag bar keeps its
  // own state, so starting a drag doesn't re-render every row.)
  const [landed, setLanded] = useState<string | null>(null)
  // How much width the list has, whatever takes it (the window, the sidebar,
  // the ticket panel): a narrow list drops columns so titles keep their room.
  const [rootEl, setRootEl] = useState<HTMLDivElement | null>(null)
  const [room, setRoom] = useState<'tiny' | 'tight' | 'mid' | 'full' | 'wide'>('full')
  useEffect(() => {
    if (!rootEl) return
    const ro = new ResizeObserver(([entry]) => {
      const w = entry.contentRect.width
      setRoom(w < 600 ? 'tiny' : w < 680 ? 'tight' : w < 940 ? 'mid' : w < 1200 ? 'full' : 'wide')
    })
    ro.observe(rootEl)
    return () => ro.disconnect()
  }, [rootEl])
  // Tickets finished with their status circle since the view last changed:
  // they stay on screen as "Done just now", one click from coming back.
  const [justDone, setJustDone] = useState<{
    view: string
    list: { key: string; from: StatusOption }[]
  }>({ view: '', list: [] })
  // The cycle being looked back on, with its tickets as they were.
  const [recap, setRecap] = useState<{
    cycle: JiraSprint
    tickets: JiraIssue[]
    /** Still open in Jira: everything in it is done, but nobody has completed it. */
    open: boolean
  } | null>(null)
  const draggingRef = useRef(false)
  const heldBoard = useRef<JiraBoardData | null>(null)
  const loadedAt = useRef(0)
  const searchRef = useRef<HTMLInputElement>(null)
  const [confirmNode, confirm] = useConfirm()
  // The ticket filter: a chip in the bar, shown once you start typing (or
  // press "/"). The input lives inside the chip.
  const [filtering, setFiltering] = useState(false)
  const queryRef = useRef('')

  const load = useCallback(async (refresh = false) => {
    setLoading(true)
    const result = await loadJiraBoard(refresh)
    setLoading(false)
    if (refresh) setPrs({})
    if (result.ok) {
      loadedAt.current = Date.now()
      if (draggingRef.current) heldBoard.current = result.value
      else setBoard(result.value)
      setError(null)
    } else setError(result.error)
  }, [])

  useEffect(() => {
    void getJiraStatus().then((s) => {
      setStatus(s)
      if (s.configured) void load()
    })
    void getSessionTicketLinks().then(setLinks)
    void getBacklogPrefs().then(setPrefs)
  }, [load])

  // A fresher board loaded behind the one on screen: show it.
  useEffect(() => window.api.on('jira:boardRefreshed', () => void load()), [load])

  // Back at the window after a while: fetch what changed in Jira meanwhile.
  useEffect(() => {
    if (!status?.configured) return
    const onFocus = (): void => {
      if (Date.now() - loadedAt.current > STALE_MS) void load(true)
    }
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [status, load])

  // With the panel open, it follows keyboard focus (J / K, Tab) onto
  // whichever ticket gets it. A document listener rather than each row's
  // onFocus, which missed some moves and left the panel behind.
  useEffect(() => {
    const onFocusIn = (e: Event): void => {
      const el = e.target as HTMLElement | null
      const key = el?.matches?.('[data-issue][data-nav-item]') ? el.dataset.issue : undefined
      if (key) setOpenKey((cur) => (cur && cur !== key ? key : cur))
    }
    document.addEventListener('focusin', onFocusIn)
    document.addEventListener('cr:nav-focus', onFocusIn as EventListener)
    return () => {
      document.removeEventListener('focusin', onFocusIn)
      document.removeEventListener('cr:nav-focus', onFocusIn as EventListener)
    }
  }, [])

  // A drag always ends, however it ends. After a drop the dragged row moves
  // to its new group — a different element — so its own dragend never
  // bubbles up here, and the empty "Drop here" groups stayed on screen.
  //
  // Cleared after the drop has been handled, not before: this listener runs
  // first (capture), and React re-renders in the gap before the group's own
  // drop handler. The drag bar only exists while dragging, so the chip
  // under the pointer vanished and a drop onto it was lost.
  useEffect(() => {
    const start = (e: DragEvent): void => {
      if ((e.target as HTMLElement | null)?.dataset?.issue) draggingRef.current = true
    }
    const end = (e: Event): void => {
      if (!draggingRef.current) return
      // A drop moves the ticket and reloads; a board loaded before it is stale.
      // A cancelled drag shows the held board.
      const held = e.type === 'drop' ? null : heldBoard.current
      if (e.type === 'drop') heldBoard.current = null
      setTimeout(() => {
        draggingRef.current = false
        if (held && heldBoard.current === held) {
          heldBoard.current = null
          setBoard(held)
        }
      }, 0)
    }
    window.addEventListener('dragstart', start, true)
    window.addEventListener('dragend', end, true)
    window.addEventListener('drop', end, true)
    return () => {
      window.removeEventListener('dragstart', start, true)
      window.removeEventListener('dragend', end, true)
      window.removeEventListener('drop', end, true)
    }
  }, [])

  // Type to filter. With nothing focused, a letter or number that isn't a
  // shortcut here starts the filter with that character; "/" starts it empty
  // (the way in for a word that begins with a shortcut letter, like "send").
  // Once the filter shows, the input has focus and takes every key. If you
  // then step back into the list, a non-shortcut key still adds to it,
  // Backspace edits it and Escape clears it.
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.metaKey || e.ctrlKey || e.altKey || panelOnly || !board) return
      const t = e.target as HTMLElement | null
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return
      // Keys typed inside the ticket panel, a menu or a dialog belong to it.
      if (t?.closest('.backlog-drawer, [role="dialog"], [role="listbox"], [role^="menu"]')) return
      if (creating || editingColumns || picker || document.querySelector('.cr-modal')) return
      const q = queryRef.current
      // Set at once, not after the next render, so two quick keys never both
      // read the same old text and lose a letter.
      const update = (next: string): void => {
        queryRef.current = next
        setQuery(next)
      }
      if (e.key === '/') {
        e.preventDefault()
        setFiltering(true)
        searchRef.current?.focus()
        return
      }
      if (e.key === 'Escape' && q && !openKey) {
        e.preventDefault()
        update('')
        setFiltering(false)
        return
      }
      if (e.key === 'Backspace' && q) {
        e.preventDefault()
        update(q.slice(0, -1))
        if (q.length === 1) setFiltering(false)
        return
      }
      if (!/^[a-z0-9]$/i.test(e.key) || TICKET_SHORTCUT_KEYS.includes(e.key.toLowerCase())) return
      e.preventDefault()
      setFiltering(true)
      update(q + e.key)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [panelOnly, board, creating, editingColumns, picker, openKey])

  useEffect(() => {
    queryRef.current = query
  }, [query])

  // Focus lands in the chip the moment it appears, cursor at the end.
  useEffect(() => {
    if (!filtering) return
    const el = searchRef.current
    if (!el) return
    el.focus()
    el.setSelectionRange(el.value.length, el.value.length)
  }, [filtering])

  // A ticket opened from elsewhere: adopt it during render, then tell the
  // parent it's been taken so the same key can open again later.
  const [takenTicket, setTakenTicket] = useState<string | null>(null)
  if (openTicket && openTicket !== takenTicket) {
    setTakenTicket(openTicket)
    setOpenKey(openTicket)
  }
  if (!openTicket && takenTicket) setTakenTicket(null)
  useEffect(() => {
    if (openTicket) onTicketOpened?.()
  }, [openTicket, onTicketOpened])
  // Panel only: closing the panel (its X, Escape) closes the whole thing.
  useEffect(() => {
    if (panelOnly && takenTicket && openKey === null) onPanelClose?.()
  }, [panelOnly, takenTicket, openKey, onPanelClose])

  const apply = useCallback((issue: JiraIssue) => {
    setOutside((o) => (o?.key === issue.key ? { ...issue, subtasks: o.subtasks } : o))
    setBoard((b) =>
      b
        ? {
            ...b,
            issues: b.issues.map((i) =>
              i.key === issue.key
                ? {
                    ...issue,
                    pullRequests: issue.pullRequests ?? i.pullRequests,
                    // A single-issue write (loadIssue) doesn't recompute the
                    // sub-task list the full board search does — keep what's
                    // already on screen rather than wiping it to none.
                    subtasks: issue.subtasks?.length ? issue.subtasks : i.subtasks
                  }
                : i
            )
          }
        : b
    )
  }, [])

  /**
   * Runs a Jira write. The change shows at once (when `optimistic` is given);
   * on failure it says why and reloads, so nothing on screen lies. Success
   * says nothing: the change is already there.
   */
  const write = useCallback(
    async (run: () => Promise<JiraResult<JiraIssue>>, optimistic?: JiraIssue): Promise<boolean> => {
      if (optimistic) apply(optimistic)
      const result = await run()
      if (result.ok) {
        apply(result.value)
        return true
      }
      pushToast?.(`Jira: ${result.error}`)
      void load(true)
      return false
    },
    [apply, load, pushToast]
  )

  /** Adds a sub-task under a ticket and puts it straight on the board. */
  const addSubtask = useCallback(
    async (issue: JiraIssue, summary: string): Promise<boolean> => {
      const result = await createJiraSubtask(issue.project, issue.key, summary)
      if (!result.ok) {
        pushToast?.(`Jira: ${result.error}`)
        return false
      }
      const child = result.value
      setBoard((b) =>
        b
          ? {
              ...b,
              issues: [
                child,
                ...b.issues.map((i) =>
                  i.key === issue.key ? { ...i, subtasks: [...(i.subtasks ?? []), child.key] } : i
                )
              ]
            }
          : b
      )
      return true
    },
    [pushToast]
  )

  /**
   * Links two tickets as blocker and blocked. Jira keeps one link and shows it
   * from both ends, so the ticket at the other end changes here too.
   */
  const addBlock = useCallback(
    async (issue: JiraIssue, other: string, direction: BlockDirection): Promise<boolean> => {
      const result = await addJiraBlockLink(issue.key, other, direction)
      if (!result.ok) {
        pushToast?.(`Jira: ${result.error}`)
        return false
      }
      apply(result.value)
      const added = result.value[direction].find(
        (l) =>
          l.key === other.trim().toUpperCase() &&
          !issue[direction].some((o) => o.linkId === l.linkId)
      )
      if (added) {
        const mirror: BlockDirection = direction === 'blockedBy' ? 'blocking' : 'blockedBy'
        const self: JiraBlockLink = {
          linkId: added.linkId,
          key: issue.key,
          summary: issue.summary,
          status: issue.status,
          statusCategory: issue.statusCategory
        }
        setBoard((b) =>
          b
            ? {
                ...b,
                issues: b.issues.map((i) =>
                  i.key === added.key && !i[mirror].some((l) => l.linkId === added.linkId)
                    ? { ...i, [mirror]: [...i[mirror], self] }
                    : i
                )
              }
            : b
        )
      }
      return true
    },
    [apply, pushToast]
  )

  const removeBlock = useCallback(
    async (issue: JiraIssue, link: JiraBlockLink): Promise<boolean> => {
      const without = (i: JiraIssue): JiraIssue => ({
        ...i,
        blockedBy: i.blockedBy.filter((l) => l.linkId !== link.linkId),
        blocking: i.blocking.filter((l) => l.linkId !== link.linkId)
      })
      const ok = await write(() => removeJiraBlockLink(issue.key, link.linkId), without(issue))
      if (ok) {
        setBoard((b) =>
          b ? { ...b, issues: b.issues.map((i) => (i.key === link.key ? without(i) : i)) } : b
        )
      }
      return ok
    },
    [write]
  )

  const activeSprint = board?.sprints.find((s) => s.state === 'active') ?? null
  const sprints = useMemo(() => board?.sprints ?? [], [board])
  // A remembered upcoming cycle that has since started or closed falls back to everything.
  // A remembered upcoming cycle that has since started or closed drops out.
  const cycles = cycleSet.filter(
    (c) =>
      !c.startsWith('sprint:') ||
      !board ||
      sprints.some((sp) => `sprint:${sp.id}` === c && sp.state !== 'active')
  )
  // One cycle picked: that one; none or several: 'all', for what shows a
  // single cycle (the sidebar's highlight, the cycle pill on each row).
  const cycle: CycleFilter = cycles.length === 1 ? cycles[0] : 'all'
  const myName = board?.issues.find((i) => i.assignedToMe)?.assignee ?? 'You'
  const boardLoaded = Boolean(board)
  useEffect(() => {
    if (!boardLoaded) return
    let live = true
    void loadAssignablePeople().then((r) => {
      if (live && r.ok) setAssignable(r.value)
    })
    return () => {
      live = false
    }
  }, [boardLoaded])

  // Every edit, in one place, so the row menu and the panel do the same thing.
  const actions = useMemo(
    () => ({
      status: (issue: JiraIssue, s: StatusOption) =>
        issue.status === s.name
          ? Promise.resolve(true)
          : write(() => moveJiraIssue(issue.key, s.name), {
              ...issue,
              status: s.name,
              statusCategory: s.category
            }),
      /** Into a cycle by id, or (null) out to the backlog. */
      cycle: (issue: JiraIssue, sprintId: number | null) => {
        if ((issue.sprint?.id ?? null) === sprintId) return Promise.resolve(true)
        const sprint = board?.sprints.find((sp) => sp.id === sprintId) ?? null
        return write(() => setJiraSprint(issue.key, sprint ? sprint.id : null), {
          ...issue,
          sprint: sprint ? { id: sprint.id, name: sprint.name, state: sprint.state } : null
        })
      },
      setAssignee: (issue: JiraIssue, who: 'me' | 'none' | JiraPerson) => {
        const name = who === 'me' ? myName : who === 'none' ? null : who.name
        const toMe = who === 'me' || name === myName
        if (issue.assignee === name && issue.assignedToMe === toMe) return Promise.resolve(true)
        return write(
          () =>
            assignJiraIssue(
              issue.key,
              who === 'me' ? true : who === 'none' ? false : who.accountId
            ),
          { ...issue, assignedToMe: toMe, assignee: name }
        )
      },
      assign: (issue: JiraIssue) =>
        write(() => assignJiraIssue(issue.key, !issue.assignedToMe), {
          ...issue,
          assignedToMe: !issue.assignedToMe,
          assignee: issue.assignedToMe ? null : myName
        }),
      parent: (issue: JiraIssue, key: string | null) => {
        const epic = board?.epics.find((e) => e.key === key)
        return write(() => setJiraParent(issue.key, key), {
          ...issue,
          parent: key ? { key, summary: epic?.summary ?? key } : null
        })
      },
      priority: (issue: JiraIssue, priority: string) =>
        issue.priority === priority
          ? Promise.resolve(true)
          : write(() => setJiraPriority(issue.key, priority), { ...issue, priority }),
      labels: (issue: JiraIssue, labels: string[]) =>
        write(() => setJiraLabels(issue.key, labels), { ...issue, labels }),
      estimate: (issue: JiraIssue, estimate: string | null) =>
        write(() => setJiraEstimate(issue.key, estimate), { ...issue, estimate })
    }),
    [write, myName, board]
  )

  const copy = useCallback(
    (text: string, what: string) => {
      void navigator.clipboard.writeText(text).then(
        () => pushToast?.(`Copied ${what}`),
        () => pushToast?.(`Couldn’t copy ${what}`)
      )
    },
    [pushToast]
  )

  // Sessions a ticket belongs to: ones you linked (kept locally), then any
  // whose title or branch carries the ticket's key.
  const sessionsFor = useCallback(
    (issue: JiraIssue): SessionEntry[] => sessionsForTicket(issue, sessions, links),
    [sessions, links]
  )

  // Columns: yours if you've set them up, else the Jira board's, else one
  // per status. A status in no column is hidden, tickets and all — as on a
  // Jira board.
  const columns = useMemo((): JiraColumn[] => {
    const list =
      prefs.columns ??
      board?.columns ??
      (board?.statuses ?? []).map((st) => ({ name: st.name, statuses: [st.name] }))
    return list.filter((c) => c.statuses.length > 0)
  }, [prefs.columns, board])
  const mappedStatuses = useMemo(() => new Set(columns.flatMap((c) => c.statuses)), [columns])
  const categoryOf = useCallback(
    (status: string) => board?.statuses.find((st) => st.name === status)?.category ?? 'new',
    [board]
  )
  // The statuses one ticket can be in: its project's own, in workflow order.
  const statusesFor = useCallback(
    (issue: JiraIssue): StatusOption[] => {
      const own = board?.projectStatuses[issue.project]
      const all = board?.statuses ?? []
      return own?.length ? all.filter((st) => own.includes(st.name)) : all
    },
    [board]
  )
  /** Where a ticket dropped in this column lands: the first of its statuses the ticket's project has. */
  const statusInColumn = useCallback(
    (issue: JiraIssue, column: JiraColumn): StatusOption | null => {
      if (column.statuses.includes(issue.status)) return null
      const own = board?.projectStatuses[issue.project]
      const name = column.statuses.find((st) => !own?.length || own.includes(st))
      return name ? { name, category: categoryOf(name) } : null
    },
    [board, categoryOf]
  )

  const columnNameOf = useCallback(
    (status: string): string => columns.find((c) => c.statuses.includes(status))?.name ?? '',
    [columns]
  )
  const doneColumns = useMemo(
    () => columns.filter((c) => categoryOf(c.statuses[0]) === 'done').map((c) => c.name),
    [columns, categoryOf]
  )
  /** Columns filtered out: the ones picked, plus the done ones when hiding done. */
  const hidden = useMemo(
    () => (hideDone ? [...new Set([...hiddenColumns, ...doneColumns])] : hiddenColumns),
    [hideDone, hiddenColumns, doneColumns]
  )
  const setHidden = useCallback(
    (names: string[]) => {
      const allDone = doneColumns.length > 0 && doneColumns.every((n) => names.includes(n))
      setHideDone(allDone)
      setHiddenColumns(allDone ? names.filter((n) => !doneColumns.includes(n)) : names)
    },
    [doneColumns, setHideDone]
  )
  // The columns still on screen once the status filter has had its say.
  const shownColumns = useMemo(
    () => columns.filter((c) => !hidden.includes(c.name)),
    [columns, hidden]
  )

  const allTickets = useMemo(
    () => (board?.issues ?? []).filter((i) => !i.isEpic && !i.isSubtask),
    [board]
  )
  const tickets = useMemo(
    () => allTickets.filter((i) => mappedStatuses.has(i.status)),
    [allTickets, mappedStatuses]
  )

  // Ask GitHub about the branches of sessions that have a ticket, a few at a
  // time, once per session (again after a refresh from Jira).
  const branchRecords = useMemo(() => {
    const ids = new Set<string>()
    for (const t of tickets) {
      for (const { session } of sessionsFor(t)) {
        const r = session.record
        if (r && !r.investigation && r.branch) ids.add(r.id)
      }
    }
    return [...ids]
  }, [tickets, sessionsFor])
  useEffect(() => {
    const missing = branchRecords.filter((id) => !(id in prs))
    if (missing.length === 0) return
    let live = true
    void (async () => {
      for (let i = 0; i < missing.length; i += 3) {
        const batch = missing.slice(i, i + 3)
        const found = await Promise.all(batch.map((id) => getSessionPullRequest(id)))
        if (!live) return
        setPrs((cur) => {
          const next = { ...cur }
          batch.forEach((id, k) => (next[id] = found[k]))
          return next
        })
      }
    })()
    return () => {
      live = false
    }
  }, [branchRecords, prs])

  // A session's PR opens for a ticket that isn't in review yet: offer to
  // move it, once per PR (never twice for the same PR on this Mac).
  useEffect(() => {
    for (const issue of tickets) {
      if (issue.statusCategory === 'done') continue
      const review = statusesFor(issue).find((st) => /review/i.test(st.name))
      if (!review || issue.status === review.name) continue
      for (const { session } of sessionsFor(issue)) {
        const recordId = session.record?.id
        const pr = recordId ? (prs[recordId] ?? null) : null
        if (!pr || pr.state !== 'OPEN') continue
        const offerId = `${issue.key}:${pr.number}`
        if (offeredPrs.includes(offerId)) continue
        setOfferedPrs([...offeredPrs, offerId])
        const key = issue.key
        pushToast?.(`PR #${pr.number} is open for ${key}`, {
          label: `Move to ${review.name}`,
          onClick: () => {
            const current = allTickets.find((i) => i.key === key) ?? issue
            const from = { name: current.status, category: current.statusCategory }
            void write(() => moveJiraIssue(key, review.name), {
              ...current,
              status: review.name,
              statusCategory: review.category
            }).then((ok) => {
              if (!ok) return
              pushToast?.(`Moved ${key} to ${review.name}`, {
                label: 'Undo',
                onClick: () => {
                  const latest = allTickets.find((i) => i.key === key) ?? current
                  void write(() => moveJiraIssue(key, from.name), {
                    ...latest,
                    status: from.name,
                    statusCategory: from.category
                  })
                }
              })
            })
          }
        })
        return // one at a time — the next render picks up any more
      }
    }
  }, [
    tickets,
    allTickets,
    sessionsFor,
    prs,
    statusesFor,
    offeredPrs,
    setOfferedPrs,
    write,
    pushToast
  ])

  const hiddenCount = allTickets.length - tickets.length
  const q = query.trim().toLowerCase()
  // Cycle and search narrow everything; the Everyone / Mine / Unassigned
  // counts are taken after them, so each count is what its tab will show.
  // Everything but the epic, so the sidebar can count each epic.
  // Everyone / Mine / Unassigned and Filter → Assignee are one filter: the
  // tab is where it starts, the filter changes it. On Mine, adding someone
  // gives you and them, not the empty overlap of two separate filters.
  const people = useMemo(
    () =>
      assignees.length > 0
        ? assignees
        : who === 'mine'
          ? [ME]
          : who === 'unassigned'
            ? [UNASSIGNED]
            : [],
    [assignees, who]
  )
  // The tab you're on, or none once the filter has moved off it.
  const whoTab: Who | null = assignees.length === 0 ? who : null
  const narrowedAnyone = useMemo(
    () =>
      tickets.filter(
        (i) =>
          matches(i, q) &&
          !hidden.includes(columnNameOf(i.status)) &&
          inCycles(i, cycles) &&
          (!noEstimateIn || !i.estimate)
      ),
    [tickets, cycles, q, hidden, columnNameOf, noEstimateIn]
  )
  const narrowedAnyEpic = useMemo(
    () => narrowedAnyone.filter((i) => assignedTo(i, people)),
    [narrowedAnyone, people]
  )
  const narrowed = useMemo(
    () =>
      epicFilter
        ? narrowedAnyEpic.filter((i) => (i.parent?.key ?? NO_EPIC) === epicFilter)
        : narrowedAnyEpic,
    [narrowedAnyEpic, epicFilter]
  )
  // What you're looking at: change any of it and lists may re-sort and drop
  // emptied groups; until then they hold still as tickets move.
  const settleKey = JSON.stringify([
    who,
    view,
    grouping,
    sort,
    hiddenColumns,
    hideDone,
    assignees,
    epicFilter,
    cycleSet,
    query
  ])
  const doneNow = useMemo(() => {
    if (view !== 'list' || justDone.view !== settleKey) return []
    return justDone.list.flatMap((d) => {
      const issue = allTickets.find((i) => i.key === d.key)
      return issue?.statusCategory === 'done' ? [{ ...d, issue }] : []
    })
  }, [justDone, settleKey, view, allTickets])
  // "Stuck longest": inside every group, the tickets that have sat in their status longest first.
  const settled = useMemo(() => {
    const left = narrowed.filter((i) => !doneNow.some((d) => d.key === i.key))
    return sort === 'stuck' ? left.sort(byStuckLongest) : left
  }, [narrowed, sort, doneNow])
  // While a ticket is open, the list keeps every row where it was, so changing
  // the ticket's status never moves the row you're working from. Rows settle
  // when it closes, or when you change the view.
  const [held, setHeld] = useState<{ view: string; items: JiraIssue[] } | null>(null)
  const holding = view === 'list' && openKey !== null
  if (holding && held?.view !== settleKey && settled.length > 0)
    setHeld({ view: settleKey, items: settled })
  if (!holding && held) setHeld(null)
  /** Each held ticket as it was: what decides its group. */
  const heldAs = useMemo(
    () => new Map((holding && held?.view === settleKey ? held.items : []).map((i) => [i.key, i])),
    [holding, held, settleKey]
  )
  const visible = useMemo(() => {
    if (heldAs.size === 0) return settled
    const live = new Map(allTickets.map((i) => [i.key, i]))
    const gone = new Set(doneNow.map((d) => d.key))
    return [
      ...settled.filter((i) => !heldAs.has(i.key)),
      ...[...heldAs.keys()].flatMap((k) => (gone.has(k) ? [] : (live.get(k) ?? [])))
    ]
  }, [settled, heldAs, allTickets, doneNow])

  // The Cycle view's cycle: the one picked, else the current one, else the next.
  const shownCycle = useMemo(() => {
    const picked = cycle.startsWith('sprint:')
      ? sprints.find((sp) => `sprint:${sp.id}` === cycle)
      : undefined
    return (
      picked ??
      activeSprint ??
      [...sprints].sort((a, b) => (a.startDate ?? '9').localeCompare(b.startDate ?? '9'))[0] ??
      null
    )
  }, [cycle, sprints, activeSprint])
  const shownCycleAll = useMemo(
    () => allTickets.filter((i) => shownCycle && i.sprint?.id === shownCycle.id),
    [allTickets, shownCycle]
  )
  // It keeps finished tickets, whatever "Hide done" says: they are half the story.
  const cycleTickets = useMemo(
    () =>
      view === 'cycle'
        ? shownCycleAll.filter(
            (i) =>
              matches(i, q) &&
              assignedTo(i, people) &&
              (!epicFilter || (i.parent?.key ?? NO_EPIC) === epicFilter)
          )
        : [],
    [view, shownCycleAll, q, people, epicFilter]
  )
  const cyclePlaces = useCyclePlaces({
    issues: cycleTickets,
    open: openKey !== null,
    sessionsFor,
    prFor: (recordId) => prs[recordId] ?? null,
    categoryOf,
    now: minute
  })
  const [cycleClosed, setCycleClosed] = useState<CycleGroupId[]>(['done'])
  const cycleKeys = cyclePlaces.groups
    .filter((g) => !cycleClosed.includes(g.id))
    .flatMap((g) => g.tickets.map((t) => t.issue.key))
    .join(' ')

  /** Splits tickets into groups by status (your columns), epic or cycle. */
  const groupInto = useCallback(
    (items: JiraIssue[], by: GroupBy): Lane[] => {
      const visible = items
      const as = (i: JiraIssue): JiraIssue => heldAs.get(i.key) ?? i
      if (by === 'epic') {
        const map = new Map<string, Lane>()
        for (const epic of board?.epics ?? []) {
          map.set(epic.key, {
            id: epic.key,
            title: epic.summary,
            hint: epic.key,
            items: [],
            value: { kind: 'epic', key: epic.key }
          })
        }
        for (const issue of visible) {
          const parent = as(issue).parent
          const id = parent?.key ?? ''
          const lane = map.get(id) ?? {
            id: id || 'none',
            title: parent ? parent.summary : 'No epic',
            hint: parent?.key,
            items: [],
            value: { kind: 'epic' as const, key: parent?.key ?? null }
          }
          lane.items.push(issue)
          map.set(id, lane)
        }
        if (!map.has('')) {
          map.set('', {
            id: 'none',
            title: 'No epic',
            items: [],
            value: { kind: 'epic', key: null }
          })
        }
        // Epics with tickets first (busiest first), empty ones after as drop
        // targets, "No epic" last.
        return [...map.values()].sort((a, b) =>
          a.value?.kind === 'epic' && a.value.key === null
            ? 1
            : b.value?.kind === 'epic' && b.value.key === null
              ? -1
              : b.items.length - a.items.length
        )
      }
      if (by === 'cycle') {
        return [
          ...sprints.map((sp) => ({
            id: sp.state === 'active' ? 'current' : `sprint-${sp.id}`,
            title: sp.state === 'active' ? 'Current cycle' : sp.name,
            hint: sp.state === 'active' ? sp.name : 'Upcoming',
            items: visible.filter((i) => as(i).sprint?.id === sp.id),
            value: { kind: 'cycle' as const, sprintId: sp.id }
          })),
          {
            id: 'backlog',
            title: 'Backlog',
            items: visible.filter((i) => !sprints.some((sp) => sp.id === as(i).sprint?.id)),
            value: { kind: 'cycle', sprintId: null }
          }
        ]
      }
      // By status, in your columns. A list leads with what's in progress.
      return shownColumns
        .map((c) => ({ c, category: categoryOf(c.statuses[0]) }))
        .sort((a, b) => LIST_RANK(a.category) - LIST_RANK(b.category))
        .map(({ c, category }) => ({
          id: c.name,
          title: c.name,
          items: visible.filter((i) => c.statuses.includes(as(i).status)),
          value: { kind: 'column' as const, column: c, category }
        }))
    },
    [board, sprints, shownColumns, categoryOf, heldAs]
  )
  // Tickets whose status, epic, cycle or assignee changed since the last
  // load (from Jira, or another screen) glow for a moment, so you see what moved.
  const [changed, setChanged] = useState<Set<string>>(() => new Set())
  const lastSeen = useRef<Map<string, string> | null>(null)
  useEffect(() => {
    if (!board) return
    const now = new Map(
      board.issues.map((i) => [
        i.key,
        [i.status, i.parent?.key ?? '', i.sprint?.id ?? '', i.assignee ?? ''].join('|')
      ])
    )
    const before = lastSeen.current
    lastSeen.current = now
    if (!before) return
    const moved = [...now].filter(([k, v]) => before.has(k) && before.get(k) !== v).map(([k]) => k)
    if (!moved.length) return
    const show = setTimeout(() => setChanged(new Set(moved)), 0)
    const hide = setTimeout(() => setChanged(new Set()), 2200)
    return () => {
      clearTimeout(show)
      clearTimeout(hide)
    }
  }, [board])
  const lanes = useMemo(() => groupInto(visible, groupBy), [groupInto, visible, groupBy])
  const keptLaneOrder = useSettledOrder(
    lanes.filter((l) => l.items.length > 0).map((l) => l.id),
    settleKey
  )
  const keptLaneIds = useMemo(() => new Set(keptLaneOrder), [keptLaneOrder])
  // Emptied groups you collapsed: hidden until the view changes. Kept apart
  // from the stored collapsed list, so the group comes back open when it
  // next has tickets.
  const [dismissedFor, setDismissedFor] = useState<{ key: string; ids: string[] }>({
    key: '',
    ids: []
  })
  const dismissed = useMemo(
    () => new Set(dismissedFor.key === settleKey ? dismissedFor.ids : []),
    [dismissedFor, settleKey]
  )
  const dismiss = (id: string): void =>
    setDismissedFor((d) => ({
      key: settleKey,
      ids: d.key === settleKey ? [...d.ids, id] : [id]
    }))
  const keptSubLaneOrder = useSettledOrder(
    subGroup
      ? lanes.flatMap((lane) =>
          groupInto(lane.items, subGroup)
            .filter((l) => l.items.length > 0)
            .map((l) => `${lane.id}/${l.id}`)
        )
      : [],
    settleKey
  )
  const keptSubLaneIds = useMemo(() => new Set(keptSubLaneOrder), [keptSubLaneOrder])
  /** A group's sub-groups, when sub-grouping: the non-empty ones (and any just emptied). */
  const subLanesFor = useCallback(
    (lane: Lane): Lane[] | null =>
      subGroup
        ? groupInto(lane.items, subGroup).filter(
            (l) =>
              l.items.length > 0 ||
              (keptSubLaneIds.has(`${lane.id}/${l.id}`) &&
                !dismissed.has(subLaneId(lane, l)) &&
                !collapsed.includes(subLaneId(lane, l)))
          )
        : null,
    [groupInto, subGroup, keptSubLaneIds, dismissed, collapsed]
  )

  // What the list shows: groups with tickets, and the cycle groups, which
  // always show. A group you just emptied holds its place until the view
  // changes, unless it's collapsed: then it goes, as an empty group would
  // anywhere else. Empty groups are drop targets in the drag bar instead
  // (dragTargets): opening them up in the list moved every row mid-drag.
  const shownLanes = useMemo(
    () =>
      lanes.filter(
        (l) =>
          l.items.length > 0 ||
          groupBy === 'cycle' ||
          (keptLaneIds.has(l.id) && !dismissed.has(l.id) && !collapsed.includes(l.id))
      ),
    [lanes, groupBy, keptLaneIds, dismissed, collapsed]
  )
  const boardLanes = useMemo(
    () =>
      // The board's columns are statuses, so its swimlanes are the grouping —
      // or, grouped by status, the sub-grouping.
      groupBy === 'status'
        ? subGroup
          ? groupInto(visible, subGroup).filter((l) => l.items.length > 0 || subGroup === 'cycle')
          : [{ id: 'all', title: '', items: visible, value: null } as Lane]
        : lanes.filter((l) => l.items.length > 0 || groupBy === 'cycle'),
    [groupBy, subGroup, groupInto, visible, lanes]
  )

  /**
   * While dragging: the groups that aren't on screen because nothing is in
   * them, by what they group on. The drag bar offers them, floating over the
   * list, so the rows under the pointer stay put.
   */
  const dragTargets = useCallback((): { by: GroupBy; lanes: Lane[] }[] => {
    if (view === 'cycle') return []
    const missing = (by: GroupBy, shown: Lane[]): { by: GroupBy; lanes: Lane[] } => {
      const ids = new Set(shown.map((l) => l.id))
      return { by, lanes: groupInto([], by).filter((l) => l.value && !ids.has(l.id)) }
    }
    const out =
      view === 'board'
        ? groupBy !== 'status'
          ? [missing(groupBy, boardLanes)]
          : subGroup
            ? [missing(subGroup, boardLanes)]
            : []
        : [
            missing(groupBy, shownLanes),
            // A sub-group counts as missing if any group on screen lacks it.
            ...(subGroup
              ? [
                  {
                    by: subGroup,
                    lanes: groupInto([], subGroup).filter(
                      (sub) =>
                        sub.value &&
                        shownLanes.some(
                          (lane) => !(subLanesFor(lane) ?? []).some((l) => l.id === sub.id)
                        )
                    )
                  }
                ]
              : [])
          ]
    return out.filter((g) => g.lanes.length > 0)
  }, [view, groupBy, subGroup, groupInto, boardLanes, shownLanes, subLanesFor])

  // Top-to-bottom order on screen, for stepping through tickets in the panel.
  const order = useMemo(() => {
    if (view === 'cycle') return cycleKeys ? cycleKeys.split(' ') : []
    if (view === 'list') {
      const listed = shownLanes
        .filter((l) => !collapsed.includes(l.id))
        .flatMap((l) =>
          (subLanesFor(l) ?? [l])
            .filter((sub) => sub === l || !collapsed.includes(subLaneId(l, sub)))
            .flatMap((sub) => sub.items.map((i) => i.key))
        )
      return [...doneNow.map((d) => d.key), ...listed]
    }
    return boardLanes.flatMap((l) =>
      collapsed.includes(l.id)
        ? []
        : shownColumns.flatMap((c) =>
            l.items.filter((i) => c.statuses.includes(i.status)).map((i) => i.key)
          )
    )
  }, [view, shownLanes, boardLanes, shownColumns, collapsed, subLanesFor, cycleKeys, doneNow])

  const step = useCallback(
    (delta: number) => {
      const next = order[order.indexOf(openKey ?? '') + delta]
      if (!next) return
      setOpenKey(next)
      const el = document.querySelector<HTMLElement>(`[data-issue="${next}"]`)
      el?.focus({ preventScroll: true })
      el?.scrollIntoView({ block: 'nearest' })
    },
    [order, openKey]
  )

  /**
   * A ticket dropped into a group (and, on the board, a status column):
   * whatever differs is changed in Jira — shown at once, put back if Jira
   * refuses.
   */
  const dropInto = useCallback(
    async (key: string, values: LaneValue[], boardColumn?: JiraColumn) => {
      const issue = board?.issues.find((i) => i.key === key)
      if (!issue) return
      // Dropped somewhere on purpose, so it goes there even while a ticket is open.
      setHeld((h) => h && { ...h, items: h.items.filter((i) => i.key !== key) })
      const next = { ...issue }
      const writes: (() => Promise<JiraResult<JiraIssue>>)[] = []
      const laneColumn = values.find((v) => v?.kind === 'column')
      const column = boardColumn ?? (laneColumn?.kind === 'column' ? laneColumn.column : null)
      const toStatus = column ? statusInColumn(issue, column) : null
      if (toStatus) {
        next.status = toStatus.name
        next.statusCategory = toStatus.category
        writes.push(() => moveJiraIssue(key, toStatus.name))
      }
      for (const lane of values) {
        if (lane?.kind === 'epic' && (issue.parent?.key ?? null) !== lane.key) {
          const epic = board?.epics.find((e) => e.key === lane.key)
          next.parent = lane.key ? { key: lane.key, summary: epic?.summary ?? lane.key } : null
          writes.push(() => setJiraParent(key, lane.key))
        }
        if (lane?.kind === 'cycle' && (issue.sprint?.id ?? null) !== lane.sprintId) {
          const sprint = sprints.find((sp) => sp.id === lane.sprintId) ?? null
          next.sprint = sprint ? { id: sprint.id, name: sprint.name, state: sprint.state } : null
          writes.push(() => setJiraSprint(key, lane.sprintId))
        }
      }
      if (column && !toStatus && !column.statuses.includes(issue.status)) {
        pushToast?.(`${issue.project} has no status in “${column.name}”`)
      }
      if (writes.length === 0) return
      apply(next)
      // The row lands in its new group with a short settle (transform only).
      setLanded(key)
      window.setTimeout(() => setLanded((k) => (k === key ? null : k)), 400)
      for (const w of writes) {
        if (!(await write(w))) return
      }
    },
    [board, sprints, apply, write, statusInColumn, pushToast]
  )

  const onBoard = board?.issues.find((i) => i.key === openKey) ?? null
  const openIssue = onBoard ?? (outside && outside.key === openKey ? outside : null)
  // A ticket the Backlog doesn't follow (Done, another project) still opens
  // here: fetched on its own, and kept off the board.
  useEffect(() => {
    if (!board || !openKey || onBoard || outside?.key === openKey) return
    let live = true
    void loadJiraIssue(openKey).then((r) => {
      if (!live) return
      if (r.ok) setOutside(r.value)
      else {
        setOutsideError({ key: openKey, error: r.error })
        // The panel-only view says so in its place; the Backlog has no place.
        if (!panelOnly) pushToast?.(`Jira: ${r.error}`)
      }
    })
    return () => {
      live = false
    }
  }, [board, openKey, onBoard, outside?.key, panelOnly, pushToast])
  const menuIssue = menu ? (board?.issues.find((i) => i.key === menu.key) ?? null) : null

  // ---- Several at once, and the keys that act on them ----

  const byKey = useCallback(
    (k: string): JiraIssue | null => board?.issues.find((i) => i.key === k) ?? null,
    [board]
  )
  /** What a shortcut acts on: the selection when the ticket is part of it, else the ticket. */
  const targetsFor = useCallback(
    (key: string | null): JiraIssue[] => {
      const keys =
        selected.length > 0 && (!key || selected.includes(key)) ? selected : key ? [key] : []
      return keys.map(byKey).filter((i): i is JiraIssue => Boolean(i))
    },
    [selected, byKey]
  )
  const runAll = useCallback(
    async (issues: JiraIssue[], fn: (issue: JiraIssue) => Promise<boolean>): Promise<void> => {
      // All at once: each write puts its change on screen as it starts, so
      // every ticket updates now and Jira catches up behind. A write Jira
      // refuses says so and reloads.
      await Promise.all(issues.map(fn))
    },
    []
  )
  const selectTicket = useCallback(
    (key: string, mode: 'toggle' | 'range') => {
      setSelected((cur) => {
        if (mode === 'range' && lastPicked.current && order.includes(lastPicked.current)) {
          const a = order.indexOf(lastPicked.current)
          const b = order.indexOf(key)
          const span = order.slice(Math.min(a, b), Math.max(a, b) + 1)
          return [...new Set([...cur, ...span])]
        }
        return cur.includes(key) ? cur.filter((k) => k !== key) : [...cur, key]
      })
      lastPicked.current = key
    },
    [order]
  )
  useDismissible(selected.length > 0 && !openKey, 'overlay', () => {
    // In the filter chip, Escape is the chip's: it clears the filter.
    if (inFilterChip()) return false
    setSelected([])
    return true
  })

  const statusPicker = useCallback(
    (anchor: HTMLElement, issues: JiraIssue[]) => {
      const allowed = new Set(issues.flatMap((i) => statusesFor(i).map((st) => st.name)))
      setPicker({
        title: issues.length > 1 ? `Status for ${issues.length} tickets` : 'Change status',
        anchor,
        options: (board?.statuses ?? [])
          .filter((st) => allowed.has(st.name))
          .map((st) => ({
            value: st.name,
            label: st.name,
            icon: <StatusGlyph name={st.name} category={st.category} />,
            checked: issues.every((i) => i.status === st.name)
          })),
        onPick: (name) =>
          void runAll(issues, (i) => {
            const st = statusesFor(i).find((x) => x.name === name)
            return st ? actions.status(i, st) : Promise.resolve(true)
          })
      })
    },
    [board, statusesFor, runAll, actions]
  )
  /**
   * A click on a ticket's status circle: into the first done status its
   * project has, and a second click (or Undo) puts it back where it was. A
   * project with no plain done status gets the picker.
   */
  const finish = useCallback(
    (issue: JiraIssue, anchor: HTMLElement) => {
      const before = justDone.list.find((d) => d.key === issue.key)
      const back = (from: StatusOption): void => {
        setJustDone((j) => ({ ...j, list: j.list.filter((d) => d.key !== issue.key) }))
        void actions.status({ ...issue, status: '' }, from)
      }
      if (issue.statusCategory === 'done') {
        if (before) back(before.from)
        else statusPicker(anchor, [issue])
        return
      }
      const done = statusesFor(issue).find((st) => statusKind(st.name, st.category) === 'done')
      if (!done) {
        statusPicker(anchor, [issue])
        return
      }
      const from = { name: issue.status, category: issue.statusCategory }
      setJustDone((j) => ({
        view: settleKey,
        list: [
          { key: issue.key, from },
          ...(j.view === settleKey ? j.list.filter((d) => d.key !== issue.key) : [])
        ]
      }))
      setLanded(issue.key)
      window.setTimeout(() => setLanded((k) => (k === issue.key ? null : k)), 400)
      void actions.status(issue, done).then((ok) => {
        if (ok)
          pushToast?.(`Finished ${issue.key}`, {
            label: 'Undo',
            onClick: () => back(from)
          })
      })
    },
    [actions, justDone, settleKey, statusPicker, statusesFor, pushToast]
  )
  const priorityPicker = useCallback(
    (anchor: HTMLElement, issues: JiraIssue[]) => {
      setPicker({
        title: issues.length > 1 ? `Priority for ${issues.length} tickets` : 'Change priority',
        anchor,
        options: (board?.priorities ?? []).map((pr) => ({
          value: pr,
          label: pr,
          icon: <PriorityGlyph priority={pr} />,
          checked: issues.every((i) => i.priority === pr)
        })),
        onPick: (pr) => void runAll(issues, (i) => actions.priority(i, pr))
      })
    },
    [board, runAll, actions]
  )
  const assignAll = useCallback(
    (issues: JiraIssue[]) => {
      const toMe = !issues.every((i) => i.assignedToMe)
      void runAll(issues, (i) =>
        i.assignedToMe === toMe ? Promise.resolve(true) : actions.assign(i)
      )
    },
    [runAll, actions]
  )
  const cycleAll = useCallback(
    (issues: JiraIssue[]) => {
      if (!activeSprint) return
      const toCurrent = !issues.every((i) => i.sprint?.state === 'active')
      void runAll(issues, (i) => actions.cycle(i, toCurrent ? activeSprint.id : null))
    },
    [activeSprint, runAll, actions]
  )

  /** Which cycle: any open one, or the backlog. */
  const cyclePicker = useCallback(
    (anchor: HTMLElement, issues: JiraIssue[]) => {
      if (sprints.length === 0) return
      const n = issues.length > 1 ? ` for ${issues.length} tickets` : ''
      setPicker({
        title: `Set cycle${n}`,
        anchor,
        options: [
          ...sprints.map((sp) => ({
            value: String(sp.id),
            label: cycleLabel(sp),
            checked: issues.every((i) => i.sprint?.id === sp.id)
          })),
          { value: '', label: 'Backlog', checked: issues.every((i) => !i.sprint) }
        ],
        onPick: (v) => void runAll(issues, (i) => actions.cycle(i, v ? Number(v) : null))
      })
    },
    [sprints, runAll, actions]
  )

  /** A row's value clicked: its picker, acting on the selection if the ticket is in it. */
  const editField = useCallback(
    (field: EditField, issue: JiraIssue, anchor: HTMLElement) => {
      const issues = targetsFor(issue.key)
      const n = issues.length > 1 ? ` for ${issues.length} tickets` : ''
      if (field === 'status') return statusPicker(anchor, issues)
      if (field === 'priority') return priorityPicker(anchor, issues)
      if (field === 'epic') {
        return setPicker({
          title: `Set epic${n}`,
          anchor,
          options: [
            { value: '', label: 'No epic', checked: issues.every((i) => !i.parent) },
            ...(board?.epics ?? []).map((ep) => ({
              value: ep.key,
              label: ep.summary,
              icon: <EpicMark epic={ep.key} />,
              checked: issues.every((i) => i.parent?.key === ep.key)
            }))
          ],
          onPick: (key) =>
            void runAll(issues, (i) =>
              (i.parent?.key ?? '') === key ? Promise.resolve(true) : actions.parent(i, key || null)
            )
        })
      }
      if (field === 'cycle') return cyclePicker(anchor, issues)
      if (field === 'assignee') {
        return setPicker({
          title: `Assignee${n}`,
          anchor,
          options: [
            { value: 'me', label: 'Assign to me', checked: issues.every((i) => i.assignedToMe) },
            { value: 'none', label: 'Unassign', checked: issues.every((i) => !i.assignee) },
            ...assignable
              .filter((p) => p.name !== myName)
              .map((p) => ({
                value: p.accountId,
                label: p.name,
                icon: <Avatar name={p.name} size={16} />,
                checked: issues.every((i) => i.assignee === p.name)
              }))
          ],
          onPick: (v) =>
            void runAll(issues, (i) =>
              actions.setAssignee(
                i,
                v === 'me' || v === 'none'
                  ? v
                  : (assignable.find((p) => p.accountId === v) ?? 'none')
              )
            )
        })
      }
      if (field === 'estimate') {
        return setPicker({
          title: `Estimate${n}`,
          anchor,
          options: [
            ...ESTIMATES.map((v) => ({
              value: v,
              label: v,
              checked: issues.every((i) => i.estimate === v)
            })),
            { value: '', label: 'No estimate' }
          ],
          custom: (text) => (/^(\d+(\.\d+)?\s*[wdhm]\s*)+$/i.test(text) ? `Set to ${text}` : null),
          onPick: (v) => void runAll(issues, (i) => actions.estimate(i, v || null))
        })
      }
    },
    [
      targetsFor,
      statusPicker,
      priorityPicker,
      cyclePicker,
      board,
      runAll,
      actions,
      assignable,
      myName
    ]
  )

  // ---- Saved views ----

  const trimmedQuery = query.trim()
  // The saved view you're in. Changing a filter keeps you in it, marked as
  // changed (Save or Reset); leaving the Backlog and coming back brings back
  // the view as saved. Picking a tab or a sidebar entry leaves it.
  const [activeViewId, setActiveViewId] = useStoredState<string | null>('backlog-active-view', null)
  const activeView = prefs.views.find((v) => v.id === activeViewId)
  const viewCycles = (v: SavedView): string[] =>
    v.cycles ?? (v.cycle && v.cycle !== 'all' ? [v.cycle] : [])
  const viewChanged =
    Boolean(activeView) &&
    !(
      activeView!.who === who &&
      sameSet(viewCycles(activeView!), cycles) &&
      activeView!.groupBy === groupBy &&
      activeView!.view === view &&
      (activeView!.subGroup ?? 'none') === (subGroup ?? 'none') &&
      sameSet(activeView!.hidden ?? [], hidden) &&
      sameSet(activeView!.assignees ?? [], assignees) &&
      (activeView!.epic ?? null) === epicFilter &&
      activeView!.query === trimmedQuery
    )
  /** How many tickets a saved view shows: the same filters the list applies. */
  const viewCount = (v: SavedView): number => {
    const people = v.assignees?.length
      ? v.assignees
      : v.who === 'mine'
        ? [ME]
        : v.who === 'unassigned'
          ? [UNASSIGNED]
          : []
    const hide = v.hidden ?? []
    const viewQuery = v.query.trim().toLowerCase()
    return tickets.filter(
      (i) =>
        matches(i, viewQuery) &&
        !hide.includes(columnNameOf(i.status)) &&
        inCycles(i, viewCycles(v) as CycleFilter[]) &&
        assignedTo(i, people) &&
        (!v.epic || (i.parent?.key ?? NO_EPIC) === v.epic)
    ).length
  }
  const applyView = useCallback(
    (v: SavedView) => {
      setActiveViewId(v.id)
      setWho(v.who as Who)
      setCycleSet((v.cycles ?? (v.cycle && v.cycle !== 'all' ? [v.cycle] : [])) as CycleFilter[])
      setGrouping(
        [v.groupBy, v.subGroup].filter(
          (g): g is GroupBy => g === 'status' || g === 'epic' || g === 'cycle'
        )
      )
      setView(v.view as View)
      setHidden(v.hidden ?? [])
      setAssignees(v.assignees ?? [])
      setEpicFilter(v.epic ?? null)
      setQuery(v.query)
    },
    [setWho, setGrouping, setView, setHidden, setActiveViewId]
  )
  // Coming back to the Backlog: the view you were in, as saved. Edits made
  // in it last time were for that visit.
  // Done during render, once the saved views have loaded (the same pattern
  // as a ticket opened from elsewhere, above), not in an effect.
  const [viewRestored, setViewRestored] = useState(false)
  if (!viewRestored && prefs.views.length > 0) {
    setViewRestored(true)
    const v = prefs.views.find((x) => x.id === activeViewId)
    if (v) applyView(v)
  }
  /** Picking a tab, or a sidebar entry: starts afresh there, out of any saved view. */
  const chooseWho = useCallback(
    (w: Who) => {
      setWho(w)
      setAssignees([])
      setActiveViewId(null)
    },
    [setWho, setActiveViewId]
  )
  const chooseCycle = useCallback(
    (c: CycleFilter) => {
      setCycle(c)
      setActiveViewId(null)
    },
    [setCycle, setActiveViewId]
  )
  /** Filter → Assignee. Landing back on exactly a tab's people selects that tab. */
  const pickPeople = (next: string[]): void => {
    if (next.length === 0) {
      setWho('all')
      setAssignees([])
    } else if (sameSet(next, [ME])) {
      setWho('mine')
      setAssignees([])
    } else if (sameSet(next, [UNASSIGNED])) {
      setWho('unassigned')
      setAssignees([])
    } else setAssignees(next)
  }
  const currentAsView = (): Omit<SavedView, 'id' | 'name'> => ({
    who,
    cycle,
    cycles,
    groupBy,
    subGroup: subGroup ?? 'none',
    hidden,
    assignees,
    epic: epicFilter,
    view,
    query: trimmedQuery
  })
  /** Save the changes made in the view you're in, over it. */
  const updateView = (): void => {
    if (!activeView) return
    void saveBacklogPrefs({
      views: prefs.views.map((v) => (v.id === activeView.id ? { ...v, ...currentAsView() } : v))
    }).then(setPrefs)
  }
  const saveView = (name: string): void => {
    const v: SavedView = {
      id: crypto.randomUUID(),
      name,
      who,
      cycle,
      cycles,
      groupBy,
      subGroup: subGroup ?? 'none',
      hidden,
      assignees,
      epic: epicFilter,
      view,
      query: trimmedQuery
    }
    void saveBacklogPrefs({ views: [...prefs.views, v] }).then(setPrefs)
    setActiveViewId(v.id)
  }
  const deleteView = (id: string): void => {
    void saveBacklogPrefs({ views: prefs.views.filter((v) => v.id !== id) }).then(setPrefs)
  }

  // S status, P priority, E epic, A assign to me, M current cycle ↔ backlog, X select,
  // O open (or start) its session, C new ticket, ⌥1–9 a saved view. On the
  // focused ticket, or the selection.
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.metaKey || e.ctrlKey || !board) return
      const t = e.target as HTMLElement | null
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return
      if (creating || editingColumns || picker || document.querySelector('.cr-modal')) return
      // Over another screen, the keys belong to the panel only while you're in it.
      if (panelOnly && !t?.closest('.backlog-drawer')) return
      if (e.altKey) {
        const m = e.code.match(/^Digit([1-9])$/)
        const v = m ? prefs.views[Number(m[1]) - 1] : undefined
        if (v) {
          e.preventDefault()
          applyView(v)
        }
        return
      }
      const k = e.key.toLowerCase()
      if (e.shiftKey || !'cxspameo'.includes(k) || k.length !== 1) return
      if (k === 'c') {
        e.preventDefault()
        setCreating(true)
        return
      }
      const focused = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>(
        '[data-issue]'
      )
      const key = focused?.dataset.issue ?? openKey
      if (k === 'x') {
        if (focused?.dataset.issue) {
          e.preventDefault()
          selectTicket(focused.dataset.issue, 'toggle')
        }
        return
      }
      if (k === 'o') {
        const issue = key ? byKey(key) : undefined
        if (!issue) return
        e.preventDefault()
        const entries = sessionsFor(issue)
        if (entries[0]) onOpenSession(entries[0].session.key)
        else onStartSession(seedFor(issue))
        return
      }
      const issues = targetsFor(key)
      if (issues.length === 0) return
      const anchor =
        focused ?? document.querySelector<HTMLElement>(`[data-issue="${issues[0].key}"]`)
      if (!anchor) return
      e.preventDefault()
      if (k === 's') statusPicker(anchor, issues)
      if (k === 'p') priorityPicker(anchor, issues)
      if (k === 'a') assignAll(issues)
      if (k === 'm') cycleAll(issues)
      if (k === 'e') editField('epic', issues[0], anchor)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [
    panelOnly,
    board,
    creating,
    editingColumns,
    picker,
    prefs.views,
    applyView,
    openKey,
    selectTicket,
    targetsFor,
    statusPicker,
    priorityPicker,
    assignAll,
    cycleAll,
    editField,
    byKey,
    sessionsFor,
    onOpenSession,
    onStartSession
  ])

  // Over another screen, render nothing until Jira answers: the Backlog's
  // page container fills the page, and for that moment it squeezed the
  // session beneath to zero height, which wiped its terminal.
  if (!status) return <div className={panelOnly ? 'backlog-panel-only' : 'backlog'} />
  if (!status.configured || previewSetup) {
    return (
      <div className="backlog">
        <JiraSetup
          encryptionUnavailable={status.encryptionUnavailable}
          onConnected={(s) => {
            setStatus(s)
            void load(true)
          }}
        />
      </div>
    )
  }

  // Every filter narrowing the list, as a chip you can see and clear. The tab
  // you're on is shown by the tabs themselves.
  const clearFilters = (): void => {
    setNoEstimateIn(null)
    setCycle('all')
    setHidden([])
    setAssignees([])
    setEpicFilter(null)
  }
  const filterChips: {
    id: string
    label: React.ReactNode
    clearLabel: string
    clear: () => void
  }[] = []
  if (cycles.length > 0) {
    const nameOf = (c: CycleFilter): string =>
      c === 'current'
        ? (activeSprint?.name ?? 'current')
        : c === 'backlog'
          ? 'none (backlog)'
          : (sprints.find((sp) => `sprint:${sp.id}` === c)?.name ?? 'upcoming')
    filterChips.push({
      id: 'cycle',
      label: `Cycle: ${cycles.map(nameOf).join(' + ')}`,
      clearLabel: 'Clear the cycle filter',
      clear: () => setCycle('all')
    })
  }
  if (noEstimateIn) {
    filterChips.push({
      id: 'no-estimate',
      label: `No estimate · ${
        noEstimateIn === 'backlog'
          ? 'Backlog'
          : noEstimateIn === 'current'
            ? (activeSprint?.name ?? 'current cycle')
            : (sprints.find((sp) => `sprint-${sp.id}` === noEstimateIn)?.name ?? 'cycle')
      }`,
      clearLabel: 'Show every ticket again',
      clear: () => setNoEstimateIn(null)
    })
  }
  // The Cycle view shows every status, so those two filters don't count there.
  if (hideDone && view !== 'cycle') {
    filterChips.push({
      id: 'done',
      label: 'Done hidden',
      clearLabel: 'Show done tickets',
      clear: () => setHideDone(false)
    })
  }
  if (hiddenColumns.length > 0 && view !== 'cycle') {
    filterChips.push({
      id: 'status',
      label:
        hiddenColumns.length === 1
          ? `Status: not ${hiddenColumns[0]}`
          : `Status: ${hiddenColumns.length} hidden`,
      clearLabel: 'Show every status',
      clear: () => setHiddenColumns([])
    })
  }
  if (assignees.length > 0) {
    const names = assignees.map((a) => (a === UNASSIGNED ? 'Unassigned' : a === ME ? 'You' : a))
    filterChips.push({
      id: 'assignee',
      label: `Assignee: ${names.length > 2 ? `${names.length} people` : names.join(', ')}`,
      clearLabel: 'Show every assignee',
      clear: () => setAssignees([])
    })
  }
  if (epicFilter) {
    filterChips.push({
      id: 'epic',
      label:
        epicFilter === NO_EPIC ? (
          'No epic'
        ) : (
          <>
            <EpicMark epic={epicFilter} />
            {board?.epics.find((e) => e.key === epicFilter)?.summary ??
              board?.issues.find((i) => i.parent?.key === epicFilter)?.parent?.summary ??
              epicFilter}
          </>
        ),
      clearLabel: 'Show every epic',
      clear: () => setEpicFilter(null)
    })
  }
  // Search results the tab or filters are keeping out of sight — so a search
  // never comes up short without saying where the rest are.
  const outsideMatches = q ? tickets.filter((i) => matches(i, q)).length - visible.length : 0
  const showEverything = (): void => {
    clearFilters()
    setWho('all')
  }

  // What each tab would show: the same filters, that tab's people.
  const narrowedAnyoneInEpic = epicFilter
    ? narrowedAnyone.filter((i) => (i.parent?.key ?? NO_EPIC) === epicFilter)
    : narrowedAnyone
  const counts = {
    all: narrowedAnyoneInEpic.length,
    mine: narrowedAnyoneInEpic.filter((i) => i.assignedToMe).length,
    unassigned: narrowedAnyoneInEpic.filter((i) => !i.assignee).length
  }
  const showStatusCol = groupBy !== 'status' && subGroup !== 'status'
  const showEpicCol = groupBy !== 'epic' && subGroup !== 'epic'
  const showCycleCol = groupBy !== 'cycle' && subGroup !== 'cycle' && cycle !== 'current'
  // The list's columns: they drop away as the list narrows, and a column
  // nobody in view uses is dropped whole.
  const rowColumns = new Set<RowCol>(['age', 'avatar'])
  const tight = room === 'tiny' || room === 'tight' || Boolean(openIssue)
  {
    const peek = tight
    if (showStatusCol && !peek && room !== 'mid') rowColumns.add('status')
    if (showEpicCol && !peek) rowColumns.add('epic')
    if (showCycleCol && !peek && room === 'wide') rowColumns.add('cycle')
    for (const issue of visible) {
      const entries = sessionsFor(issue)
      if (issue.estimate && !peek) rowColumns.add('estimate')
      if (entries.length) rowColumns.add('session')
      if (rowHasCode(issue, entries)) rowColumns.add('pr')
    }
    // Planning puts an estimate field on every row that lacks one.
    if (planning && !peek) rowColumns.add('estimate')
  }
  const rowProps: RowActions = {
    columns: rowColumns,
    landed,
    sessionsFor,
    openKey,
    selected,
    onSelect: selectTicket,
    onEdit: editField,
    onFilter: ({ epic, cycle }) => {
      if (epic) setEpicFilter(epic)
      else if (cycle) setCycle(cycle)
    },
    changed,
    prFor: (recordId: string) => prs[recordId] ?? null,
    onCopy: copy,
    onOpen: (key: string) => {
      lastPicked.current = key
      setOpenKey(key)
    },
    onMenu: (key: string, x: number, y: number) => setMenu({ key, x, y }),
    onStartSession: (issue: JiraIssue) => onStartSession(seedFor(issue)),
    onOpenSession,
    onFinish: finish,
    byKey,
    expandedSubtasks,
    onToggleSubtasks: (key: string) =>
      setExpandedSubtasks((cur) =>
        cur.includes(key) ? cur.filter((k) => k !== key) : [...cur, key]
      ),
    showStatus: showStatusCol,
    showEpic: showEpicCol,
    showCycle: showCycleCol
  }

  const disconnect = async (): Promise<void> => {
    const ok = await confirm({
      title: 'Disconnect Jira?',
      body: `Control Room forgets your Jira token and stops showing tickets. Nothing changes in Jira, and your session links stay on ${computer}.`,
      confirmLabel: 'Disconnect',
      danger: true
    })
    if (!ok) return
    await disconnectJira()
    setStatus(await getJiraStatus())
    setBoard(null)
  }

  const drawer =
    openIssue && board ? (
      <IssueDrawer
        key={openIssue.key}
        issue={openIssue}
        board={board}
        columns={columns}
        people={assignable}
        myName={myName}
        sessions={sessions}
        linkedSessions={sessionsFor(openIssue)}
        position={
          panelOnly
            ? { index: stepKeys?.indexOf(openIssue.key) ?? -1, total: stepKeys?.length ?? 0 }
            : { index: order.indexOf(openIssue.key), total: order.length }
        }
        onStep={
          !panelOnly
            ? step
            : stepKeys && stepKeys.length > 1 && onStepTo
              ? (delta) => {
                  const next = stepKeys[stepKeys.indexOf(openIssue.key) + delta]
                  if (next) onStepTo(next)
                }
              : undefined
        }
        onClose={() => setOpenKey(null)}
        onExpand={panelOnly && onExpand ? () => onExpand(openIssue.key) : undefined}
        write={write}
        actions={actions}
        statuses={statusesFor(openIssue)}
        copy={copy}
        onError={(m) => pushToast?.(m)}
        onLink={async (recordId, key) => setLinks(await linkSessionToTicket(recordId, key))}
        onStartSession={() => onStartSession(seedFor(openIssue))}
        onOpenSession={onOpenSession}
        onOpenKey={(key) => {
          lastPicked.current = key
          setOpenKey(key)
        }}
        onAddSubtask={addSubtask}
        onAddBlock={addBlock}
        onRemoveBlock={removeBlock}
      />
    ) : null

  if (panelOnly) {
    return (
      <div className="backlog-panel-only">
        {confirmNode}
        {picker && <Picker {...picker} onClose={() => setPicker(null)} />}
        {drawer ?? (
          // The board is still loading, or the ticket isn't on it (done, or
          // in a project the Backlog doesn't follow).
          <TicketDock>
            <Card
              level="floating"
              as="aside"
              className={
                dockedFallback ? 'backlog-drawer backlog-drawer--docked' : 'backlog-drawer'
              }
              role="dialog"
              aria-label={openTicket ?? 'Ticket'}
            >
              <div className="backlog-drawer-header">
                <span className="backlog-drawer-key">{openTicket}</span>
                <IconButton
                  icon="X"
                  label="Close"
                  size={28}
                  variant="ghost"
                  onClick={() => onPanelClose?.()}
                />
              </div>
              <p className="backlog-note">
                {outsideError && outsideError.key === openKey
                  ? `${openTicket} couldn't be loaded: ${outsideError.error}`
                  : `Loading ${openTicket ?? 'the ticket'}…`}
              </p>
            </Card>
          </TicketDock>
        )}
      </div>
    )
  }

  // The current cycle past its end date: Jira won't close it by itself.
  // One Jira completes by itself gets half a day to do it before the prompt.
  const endedCycle =
    activeSprint?.endDate &&
    new Date(activeSprint.endDate).getTime() +
      (activeSprint.autoComplete ? 12 * 60 * 60 * 1000 : 0) <
      minute &&
    laterFor[activeSprint.id] !== new Date(minute).toDateString()
      ? activeSprint
      : null
  // The cycle being planned: the one picked, or from the current cycle's
  // Plan action, the first upcoming one.
  const firstUpcoming =
    [...sprints]
      .filter((sp) => sp.state === 'future')
      .sort((x, y) => (x.startDate ?? '9').localeCompare(y.startDate ?? '9'))[0] ?? null
  const planningNext = planning
    ? (sprints.find((sp) => sp.id === planning.nextId) ?? firstUpcoming)
    : null
  // Plans the cycle you picked: the current one too, while it has time left.
  const startPlanning = (sprintId: number): void => {
    const nextId = sprints.some((sp) => sp.id === sprintId) ? sprintId : (firstUpcoming?.id ?? null)
    setPlanning((p) => ({
      nextId,
      restore: p?.restore ?? { grouping, view, cycleSet, who, assignees }
    }))
    // A cycle is the team's: plan it with everyone's tickets in view.
    setWho('all')
    setAssignees([])
    setPlanFolds({ current: true })
    setGrouping(['cycle'])
    setView('list')
    setCycleSet([])
  }
  const stopPlanning = (): void => {
    if (!planning) return
    setGrouping(planning.restore.grouping)
    setView(planning.restore.view)
    setCycleSet(planning.restore.cycleSet)
    setWho(planning.restore.who)
    setAssignees(planning.restore.assignees)
    setNoEstimateIn(null)
    setPlanning(null)
  }
  // Planning's numbers are the whole cycle's, never just what the filters
  // leave on screen: the totals say what's in Jira.
  const topLevel = allTickets.filter((i) => !i.isSubtask)
  const inCycle = (sprintId: number | null): JiraIssue[] =>
    topLevel.filter((i) =>
      sprintId === null
        ? (!i.sprint || !sprints.some((sp) => sp.id === i.sprint!.id)) &&
          i.statusCategory !== 'done'
        : i.sprint?.id === sprintId
    )
  // The current cycle's unfinished tickets: Jira moves them to the next one
  // when the current one is completed, so planning lists them there too.
  const carryingAll =
    planning && activeSprint && planningNext && planningNext.state !== 'active'
      ? inCycle(activeSprint.id).filter((i) => i.statusCategory !== 'done')
      : []
  const carryKeys = new Set(carryingAll.map((i) => i.key))
  /** The lane as planning shows it: the next cycle lists what carries over. */
  const planningLane = (lane: Lane): Lane =>
    planning &&
    groupBy === 'cycle' &&
    lane.value?.kind === 'cycle' &&
    lane.value.sprintId !== null &&
    lane.value.sprintId === planningNext?.id
      ? {
          ...lane,
          items: [...lane.items, ...visible.filter((i) => carryKeys.has(i.key) && !i.isSubtask)]
        }
      : lane
  // The completion dialog's cycle, its tickets, and where they can go.
  const completingCycle = sprints.find((sp) => sp.id === completing) ?? null
  const completingAll = completingCycle ? inCycle(completingCycle.id) : []
  const upcoming = [...sprints]
    .filter((sp) => sp.state === 'future')
    .sort((x, y) => (x.startDate ?? '9').localeCompare(y.startDate ?? '9'))
  const upcomingLoad = Object.fromEntries(
    upcoming.map((t) => [
      t.id,
      hoursToDays(inCycle(t.id).reduce((sum, i) => sum + parseEstimateHours(i.estimate), 0))
    ])
  )
  // An empty upcoming cycle, deleted in Jira after a confirm (Jira refuses
  // nothing here, so the app checks it's empty first, there too).
  const deleteCycle = async (cycle: JiraSprint): Promise<void> => {
    const ok = await confirm({
      title: `Delete ${cycle.name}?`,
      body: 'It has no tickets. It’s removed from the board in Jira.',
      confirmLabel: 'Delete cycle',
      danger: true
    })
    if (!ok) return
    const r = await deleteJiraSprint(cycle.id)
    if (!r.ok) {
      pushToast?.(`Jira: ${r.error}`)
      return
    }
    if (planning?.nextId === cycle.id) setPlanning((p) => (p ? { ...p, nextId: null } : p))
    await load(true)
    pushToast?.(`Deleted ${cycle.name}`)
  }
  // Starts the next cycle when none is running, with its own dates (or two
  // weeks from today if it has none).
  const startCycle = async (cycle: JiraSprint): Promise<void> => {
    const { from, to } = startDates(cycle)
    const ok = await confirm({
      title: `Start ${cycle.name}?`,
      body: `It runs ${from.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })} to ${to.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}, and starts in Jira now.`,
      confirmLabel: `Start ${cycle.name}`
    })
    if (!ok) return
    const r = await startJiraSprint(cycle.id, from.toISOString(), to.toISOString())
    if (!r.ok) {
      pushToast?.(`Jira: ${r.error}`)
      return
    }
    await load(true)
    pushToast?.(`${cycle.name} started`)
  }
  // Completes a cycle after its review; returns an error to show, or null.
  const finishCycle = async (
    cycle: JiraSprint,
    moves: { key: string; to: number | null }[],
    start: Pick<JiraSprint, 'id' | 'name' | 'endDate'> | null
  ): Promise<string | null> => {
    // As they stand now: completing it moves the unfinished ones away.
    const tickets = inCycle(cycle.id)
    const r = await completeJiraSprint(cycle.id, moves)
    if (!r.ok) return r.error
    if (start) {
      // Jira needs dates to start a cycle: its own if it has
      // them, else from today, as long as the one just closed.
      const length =
        cycle.startDate && cycle.endDate
          ? new Date(cycle.endDate).getTime() - new Date(cycle.startDate).getTime()
          : 14 * 24 * 60 * 60 * 1000
      const from = new Date()
      const plannedEnd = start.endDate ? new Date(start.endDate) : null
      // A planned end that has already passed would start a cycle that's over.
      const to = plannedEnd && plannedEnd > from ? plannedEnd : new Date(from.getTime() + length)
      const s2 = await startJiraSprint(start.id, from.toISOString(), to.toISOString())
      if (!s2.ok)
        pushToast?.(`${cycle.name} completed, but ${start.name} didn’t start: ${s2.error}`)
    }
    await load(true)
    setCompleting(null)
    setRecap({ cycle, tickets, open: false })
    if (planning) setPlanning((p) => (p ? { ...p, nextId: start?.id ?? p.nextId } : p))
    pushToast?.(
      `Completed ${cycle.name}${moves.length ? `: ${moves.length} moved` : ''}${start ? `, ${start.name} started` : ''}`
    )
    return null
  }

  // Everything in the current cycle is done, with nobody having completed it.
  const currentAll = activeSprint ? inCycle(activeSprint.id) : []
  const clearCycle =
    activeSprint &&
    !endedCycle &&
    currentAll.length > 0 &&
    currentAll.every((i) => i.statusCategory === 'done') &&
    laterFor[activeSprint.id] !== new Date(minute).toDateString()
      ? activeSprint
      : null
  const daysEarly = clearCycle?.endDate
    ? Math.floor((new Date(clearCycle.endDate).getTime() - minute) / 86_400_000)
    : 0

  // Under each cycle group's title while planning.
  const planningStrip = (lane: Lane): React.ReactNode => {
    if (!planning || groupBy !== 'cycle' || lane.value?.kind !== 'cycle') return null
    const sprintId = lane.value.sprintId
    const cycle = sprints.find((sp) => sp.id === sprintId) ?? null
    const kind =
      sprintId === null
        ? ('backlog' as const)
        : cycle?.id === planningNext?.id
          ? ('next' as const)
          : cycle?.state === 'active'
            ? ('current' as const)
            : ('other' as const)
    const all = inCycle(sprintId)
    return (
      <CycleStrip
        kind={kind}
        cycle={cycle}
        next={planningNext}
        items={all}
        carrying={kind === 'next' ? carryingAll : []}
        hidden={Math.max(
          0,
          all.length + (kind === 'next' ? carryingAll.length : 0) - planningLane(lane).items.length
        )}
        now={planningSince}
        prefs={prefs}
        onSavePrefs={(patch) => void saveBacklogPrefs(patch).then(setPrefs)}
        onNoEstimate={() => setNoEstimateIn(lane.id)}
        onComplete={cycle?.state === 'active' ? () => setCompleting(cycle.id) : undefined}
        onPointLeftovers={
          cycle?.state === 'active' && cycle.autoComplete && planningNext
            ? () =>
                void setJiraSprintLeftoversTo(cycle.id, planningNext.id).then(async (r) => {
                  if (!r.ok) {
                    pushToast?.(`Jira: ${r.error}`)
                    return
                  }
                  await load(true)
                  pushToast?.(
                    `${cycle.name}’s unfinished tickets will move to ${planningNext.name}`
                  )
                })
            : undefined
        }
        onDelete={
          cycle && cycle.state === 'future' && all.length === 0
            ? () => void deleteCycle(cycle)
            : undefined
        }
        onSetGoal={async (id, goal) => {
          const r = await setJiraSprintGoal(id, goal)
          if (!r.ok) {
            pushToast?.(`Jira: ${r.error}`)
            return false
          }
          setBoard((b) =>
            b
              ? {
                  ...b,
                  sprints: b.sprints.map((sp) =>
                    sp.id === id ? { ...sp, goal: r.value.goal } : sp
                  )
                }
              : b
          )
          return true
        }}
      />
    )
  }

  const justDoneGroup = doneNow.length > 0 && (
    <section className="backlog-group" data-done-now aria-label="Done just now">
      <h2 className="backlog-group-title backlog-group-title--done-now">
        <StatusGlyph name="Done" category="done" />
        <span className="backlog-group-label">
          <span className="backlog-group-name">Done just now</span>
          <span className="backlog-group-count">{doneNow.length}</span>
        </span>
      </h2>
      <div className="backlog-rows">
        {doneNow.map((d) => (
          <IssueRow key={d.key} issue={d.issue} {...rowProps} />
        ))}
      </div>
    </section>
  )

  return (
    <div
      className="backlog-layout"
      style={
        {
          '--backlog-sidebar-width': sidebarOpen && board ? `${sidebarWidth}px` : '0px'
        } as React.CSSProperties
      }
    >
      {board && (
        <BacklogSidebar
          board={board}
          settleKey={settleKey}
          who={whoTab}
          onWho={chooseWho}
          counts={counts}
          views={
            <SavedViews
              countFor={viewCount}
              views={prefs.views}
              activeId={activeView?.id ?? null}
              changed={viewChanged}
              onApply={applyView}
              onSave={saveView}
              onUpdate={updateView}
              onDelete={deleteView}
            />
          }
          cycle={cycles.length > 1 ? null : cycle}
          onCycle={chooseCycle}
          activeSprint={activeSprint}
          allTickets={allTickets}
          epicTickets={narrowedAnyEpic}
          epicFilter={epicFilter}
          onEpic={setEpicFilter}
          onDrop={(key, value) => void dropInto(key, [value])}
          onPlanCycle={startPlanning}
        />
      )}
      <div
        ref={setRootEl}
        className={[
          'backlog',
          view === 'board' ? 'backlog--board' : '',
          openIssue ? 'backlog--peek' : '',
          tight ? 'backlog--tight' : '',
          room === 'tiny' ? 'backlog--icons' : '',
          `backlog--room-${room}`,
          ...ROW_COLS.filter((c) => !rowColumns.has(c)).map((c) => `backlog--no-${c}`)
        ].join(' ')}
      >
        {confirmNode}
        <DragBar
          getGroups={dragTargets}
          onDropIssue={(key, value) => void dropInto(key, [value])}
        />
        {creating && board && (
          <CreateTicket
            projects={status.projects}
            board={board}
            defaultInCycle={cycle === 'current' || groupBy === 'cycle'}
            onCreated={(issue, skipped) => {
              setBoard((b) => (b ? { ...b, issues: [issue, ...b.issues] } : b))
              setOpenKey(issue.key)
              pushToast?.(
                skipped.length
                  ? `Created ${issue.key}. Jira wouldn’t set: ${skipped.join(', ')}`
                  : `Created ${issue.key}`
              )
            }}
            onClose={() => setCreating(false)}
          />
        )}
        {editingColumns && board && (
          <ColumnsEditor
            columns={columns}
            statuses={board.statuses}
            jiraColumns={board.columns}
            jiraBoardName={board.columnsFrom}
            onSave={(cols) => void saveBacklogPrefs({ columns: cols }).then(setPrefs)}
            onReset={() => void saveBacklogPrefs({ columns: null }).then(setPrefs)}
            onClose={() => setEditingColumns(false)}
          />
        )}
        {picker && <Picker {...picker} onClose={() => setPicker(null)} />}
        <div className="backlog-header">
          <div className="backlog-heading">
            <h1 className="backlog-title">Tickets</h1>
            {loading && board && (
              <span className="backlog-loading" role="status" aria-label="Refreshing from Jira">
                <Icon name="Loader2" size={14} />
              </span>
            )}
          </div>
          <div className="backlog-filters">
            <div className="backlog-filter-menus">
              <div className="backlog-search-slot">
                {filtering || query ? (
                  <label className="backlog-active-chip backlog-search" data-ticket-filter>
                    <span className="backlog-search-label">Filter:</span>
                    <input
                      ref={searchRef}
                      type="text"
                      aria-label="Filter tickets"
                      size={Math.max(query.length, 3)}
                      spellCheck={false}
                      autoComplete="off"
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      onBlur={() => {
                        if (!query) setFiltering(false)
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Escape') {
                          e.stopPropagation()
                          setQuery('')
                          setFiltering(false)
                          e.currentTarget.blur()
                        }
                        if (e.key === 'Enter' || e.key === 'ArrowDown') {
                          e.preventDefault()
                          document.querySelector<HTMLElement>('[data-nav-item]')?.focus()
                        }
                      }}
                    />
                    <button
                      type="button"
                      aria-label="Clear the filter"
                      onClick={() => {
                        setQuery('')
                        setFiltering(false)
                      }}
                    >
                      <Icon name="X" size={12} />
                    </button>
                  </label>
                ) : (
                  <IconButton
                    icon="Search"
                    label="Filter tickets"
                    tooltip="Filter"
                    keys="/"
                    size={28}
                    onClick={() => setFiltering(true)}
                  />
                )}
              </div>
              <FilterMenu
                cycles={cycles}
                onCycles={(next) => setCycleSet(next)}
                sprintName={activeSprint?.name ?? null}
                activeSprintId={activeSprint?.id ?? null}
                onPlanCycle={startPlanning}
                upcoming={sprints.filter((sp) => sp.state !== 'active')}
                columns={columns.map((c) => ({
                  name: c.name,
                  category: categoryOf(c.statuses[0]),
                  count: tickets.filter((i) => c.statuses.includes(i.status)).length
                }))}
                hidden={hidden}
                onHidden={setHidden}
                people={[
                  ...[
                    ...new Set(
                      tickets.map((i) => i.assignee).filter((a): a is string => Boolean(a))
                    )
                  ]
                    .sort((a, b) => (a === myName ? -1 : b === myName ? 1 : a.localeCompare(b)))
                    .map((name) => ({
                      value: name === myName ? ME : name,
                      label: name,
                      count: tickets.filter((i) => i.assignee === name).length
                    })),
                  {
                    value: UNASSIGNED,
                    label: 'Unassigned',
                    count: tickets.filter((i) => !i.assignee).length
                  }
                ]}
                assignees={people}
                assigneesNarrowed={assignees.length > 0}
                onAssignees={pickPeople}
                epicActive={Boolean(epicFilter)}
                onClearEpic={() => setEpicFilter(null)}
              />
              <DisplayMenu
                grouping={grouping}
                onGrouping={setGrouping}
                sort={sort}
                onSort={setSort}
                onCollapseAll={(all) => setCollapsed(all ? lanes.map((l) => l.id) : [])}
                anyCollapsed={collapsed.length > 0}
                onColumns={() => setEditingColumns(true)}
              />
              <div className="backlog-view-toggle" role="radiogroup" aria-label="View">
                {(
                  [
                    ['list', 'List', 'List'],
                    ['board', 'Board', 'Columns3'],
                    ['cycle', 'Cycle', 'ChartNoAxesGantt']
                  ] as const
                ).map(([value, label, icon]) => (
                  <button
                    key={value}
                    type="button"
                    role="radio"
                    aria-checked={view === value}
                    aria-label={`${label} view`}
                    title={`${label} view`}
                    className={
                      view === value
                        ? 'backlog-view-option backlog-view-option--selected'
                        : 'backlog-view-option'
                    }
                    onClick={() => setView(value)}
                  >
                    {room === 'tiny' ? <Icon name={icon} size={16} /> : label}
                  </button>
                ))}
              </div>
            </div>
          </div>
          <div className="backlog-header-actions">
            <Tooltip label="New ticket" keys="C">
              <Button
                variant="filled"
                size="compact"
                keys="C"
                disabled={!board}
                onClick={() => setCreating(true)}
              >
                <Icon name="Plus" size={14} /> New ticket
              </Button>
            </Tooltip>
            <OverflowMenu
              items={[
                { label: 'Refresh from Jira', icon: 'RefreshCw', run: () => void load(true) },
                {
                  label: 'Open Jira',
                  icon: 'ExternalLink',
                  run: () => void openExternal(`https://${status.site}/jira/your-work`)
                },
                { label: 'Disconnect Jira…', icon: 'Unplug', run: () => void disconnect() }
              ]}
            />
          </div>
        </div>

        {/* The sidebar has these too, so they show only while it's closed. */}
        {!sidebarOpen && (
          <div className="backlog-filter-tabs" role="radiogroup" aria-label="Whose tickets">
            {(
              [
                ['all', 'Everyone'],
                ['mine', 'Mine'],
                ['unassigned', 'Unassigned']
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                role="radio"
                aria-checked={whoTab === value}
                className={
                  whoTab === value ? 'backlog-filter backlog-filter--selected' : 'backlog-filter'
                }
                onClick={() => chooseWho(value)}
              >
                {label}
                <span className="backlog-filter-count">{counts[value]}</span>
              </button>
            ))}
            <SavedViews
              views={prefs.views}
              activeId={activeView?.id ?? null}
              changed={viewChanged}
              onApply={applyView}
              onSave={saveView}
              onUpdate={updateView}
              onDelete={deleteView}
            />
          </div>
        )}

        {endedCycle && (
          <div className="cycle-ended" role="status" data-cycle-ended>
            <Icon name="CalendarClock" size={14} className="cycle-ended-glyph" />
            <span>
              <strong>{endedCycle.name}</strong> ended{' '}
              {new Date(endedCycle.endDate!).toLocaleDateString(undefined, {
                day: 'numeric',
                month: 'short'
              })}
              .{' '}
              {endedCycle.autoComplete
                ? 'Jira was set to complete it automatically, but it’s still open.'
                : 'Jira keeps it open until it’s completed.'}
            </span>
            <Button variant="outlined" size="compact" onClick={() => setCompleting(endedCycle.id)}>
              Complete it…
            </Button>
            <Button
              variant="ghost"
              size="compact"
              onClick={() =>
                setLaterFor({ ...laterFor, [endedCycle.id]: new Date(minute).toDateString() })
              }
            >
              Later
            </Button>
          </div>
        )}
        {clearCycle && (
          <div className="cycle-ended" role="status" data-cycle-clear>
            <Icon name="CircleCheck" size={14} className="cycle-clear-glyph" />
            <span>
              <strong>{clearCycle.name}</strong> is clear
              {daysEarly > 0 ? `, ${daysEarly} day${daysEarly === 1 ? '' : 's'} early` : ''}.
            </span>
            <Button
              variant="outlined"
              size="compact"
              onClick={() => setRecap({ cycle: clearCycle, tickets: currentAll, open: true })}
            >
              See the recap
            </Button>
            <Button
              variant="ghost"
              size="compact"
              onClick={() =>
                setLaterFor({ ...laterFor, [clearCycle.id]: new Date(minute).toDateString() })
              }
            >
              Later
            </Button>
          </div>
        )}
        {recap && (
          <CycleRecap
            cycle={recap.cycle}
            tickets={recap.tickets}
            hasSession={(i) => sessionsFor(i).length > 0}
            categoryOf={categoryOf}
            next={
              recap.open
                ? {
                    label: `Complete ${recap.cycle.name}…`,
                    run: () => {
                      setRecap(null)
                      setCompleting(recap.cycle.id)
                    }
                  }
                : (activeSprint ?? upcoming[0])
                  ? {
                      label: `Plan ${(activeSprint ?? upcoming[0]).name}`,
                      run: () => {
                        setRecap(null)
                        startPlanning((activeSprint ?? upcoming[0]).id)
                      }
                    }
                  : null
            }
            onCopy={copy}
            onClose={() => setRecap(null)}
          />
        )}
        {board && !activeSprint && upcoming[0] && (
          <div className="cycle-ended" role="status" data-no-cycle>
            <Icon name="CirclePlay" size={14} className="cycle-ended-glyph" />
            <span>
              No cycle is running. <strong>{upcoming[0].name}</strong> is next.
            </span>
            <Button variant="outlined" size="compact" onClick={() => void startCycle(upcoming[0])}>
              Start {upcoming[0].name}…
            </Button>
          </div>
        )}
        {completingCycle && (
          <CompleteCycle
            cycle={completingCycle}
            unfinished={completingAll.filter((i) => i.statusCategory !== 'done')}
            done={completingAll.filter((i) => i.statusCategory === 'done').length}
            targets={upcoming}
            nextLoad={upcomingLoad}
            onComplete={(moves, start) => finishCycle(completingCycle, moves, start)}
            onClose={() => setCompleting(null)}
          />
        )}
        {planning && board && (
          <PlanningBar
            next={planningNext}
            current={activeSprint}
            boardId={(activeSprint?.boardId ?? sprints.find((sp) => sp.boardId)?.boardId) || null}
            onCreate={async (input) => {
              const r = await createJiraSprint(input)
              if (!r.ok) {
                pushToast?.(`Jira: ${r.error}`)
                return false
              }
              await load(true)
              setPlanning((p) => (p ? { ...p, nextId: r.value.id } : p))
              return true
            }}
            cycles={sprints}
            onPick={(id) => {
              setPlanning((p) => (p ? { ...p, nextId: id } : p))
              setPlanFolds(
                sprints.find((sp) => sp.id === id)?.state === 'active' ? {} : { current: true }
              )
            }}
            onDone={stopPlanning}
          />
        )}
        {filterChips.length > 0 && (
          <div className="backlog-filter-bar" role="group" aria-label="Active filters">
            {filterChips.map((c) => (
              <span key={c.id} className="backlog-active-chip" data-filter-chip={c.id}>
                {c.label}
                <button type="button" aria-label={c.clearLabel} onClick={c.clear}>
                  <Icon name="X" size={12} />
                </button>
              </span>
            ))}
            {filterChips.length > 1 && (
              <button
                type="button"
                className="backlog-link backlog-link--quiet"
                onClick={clearFilters}
              >
                Clear filters
              </button>
            )}
          </div>
        )}

        {error && (
          <EmptyState
            icon="CloudOff"
            art="offline"
            title="Couldn’t load tickets"
            body={error}
            action={
              <Button variant="outlined" onClick={() => void load(true)}>
                Try again
              </Button>
            }
          />
        )}
        {!error && !board && (
          <EmptyState icon="Loader2" iconSpins title="Loading tickets" body="Fetching from Jira" />
        )}
        {board && view === 'cycle' && !shownCycle && (
          <EmptyState
            icon="CalendarClock"
            title="No cycle yet"
            body="Make one in Jira, and its tickets show here."
          />
        )}
        {board && view === 'cycle' && shownCycle && (
          <CycleView
            cycle={shownCycle}
            places={cyclePlaces}
            collapsed={cycleClosed}
            onToggle={(id) =>
              setCycleClosed((cur) =>
                cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]
              )
            }
            now={minute}
            {...rowProps}
          />
        )}
        {board && view !== 'cycle' && visible.length === 0 && doneNow.length === 0 && (
          <EmptyState
            icon="SearchX"
            art={q ? 'no-results' : 'no-tickets'}
            title={q ? `Nothing matches “${query.trim()}”` : 'No tickets here'}
            body={
              q
                ? 'Search looks at keys, summaries, people, epics and labels.'
                : 'Try another filter, or a different cycle.'
            }
            action={
              q && outsideMatches > 0 ? (
                <Button variant="outlined" onClick={showEverything}>
                  Show {outsideMatches} outside {who === 'all' ? 'these filters' : 'this tab'}
                </Button>
              ) : q ? (
                <Button variant="outlined" onClick={() => setQuery('')}>
                  Clear search
                </Button>
              ) : filterChips.length > 0 ? (
                <Button variant="outlined" onClick={clearFilters}>
                  Clear filters
                </Button>
              ) : undefined
            }
          />
        )}

        {board && view === 'list' && (visible.length > 0 || doneNow.length > 0) && (
          <div className="backlog-list">
            {justDoneGroup}
            {shownLanes
              .filter((l) => !noEstimateIn || l.id === noEstimateIn)
              .map((shownLane) => {
                const lane = planningLane(shownLane)
                const subs = subLanesFor(lane)
                const isCollapsed = planning
                  ? noEstimateIn !== lane.id && (planFolds[lane.id] ?? false)
                  : collapsed.includes(lane.id)
                return (
                  <DropGroup
                    key={lane.id}
                    lane={lane}
                    values={[lane.value]}
                    extra={planningStrip(lane)}
                    collapsed={isCollapsed}
                    onToggle={() =>
                      planning
                        ? setPlanFolds((f) => ({ ...f, [lane.id]: !isCollapsed }))
                        : lane.items.length === 0 && !isCollapsed
                          ? dismiss(lane.id)
                          : setCollapsed(
                              isCollapsed
                                ? collapsed.filter((id) => id !== lane.id)
                                : [...collapsed, lane.id]
                            )
                    }
                    onDropIssue={(key, values) => void dropInto(key, values)}
                  >
                    {!isCollapsed && (
                      <div className="backlog-rows">
                        {subs
                          ? subs.map((sub) => {
                              const subId = subLaneId(lane, sub)
                              const subCollapsed = collapsed.includes(subId)
                              return (
                                <DropGroup
                                  key={sub.id}
                                  lane={sub}
                                  values={[lane.value, sub.value]}
                                  nested
                                  collapsed={subCollapsed}
                                  onToggle={() =>
                                    sub.items.length === 0 && !subCollapsed
                                      ? dismiss(subId)
                                      : setCollapsed(
                                          subCollapsed
                                            ? collapsed.filter((id) => id !== subId)
                                            : [...collapsed, subId]
                                        )
                                  }
                                  onDropIssue={(key, values) => void dropInto(key, values)}
                                >
                                  {!subCollapsed &&
                                    sub.items.map((issue) => (
                                      <IssueRow key={issue.key} issue={issue} {...rowProps} />
                                    ))}
                                  {sub.items.length === 0 && (
                                    <p className="backlog-empty-lane">Nothing left here</p>
                                  )}
                                </DropGroup>
                              )
                            })
                          : lane.items.map((issue) => (
                              <IssueRow
                                key={issue.key}
                                issue={issue}
                                {...rowProps}
                                carriesOver={
                                  lane !== shownLane &&
                                  carryKeys.has(issue.key) &&
                                  issue.sprint?.id === activeSprint?.id
                                }
                                onQuickEstimate={
                                  planning
                                    ? (value) => void actions.estimate(issue, value)
                                    : undefined
                                }
                              />
                            ))}
                        {lane.items.length === 0 && (
                          <p className="backlog-empty-lane">
                            {planning && lane.value?.kind === 'cycle'
                              ? 'Drag tickets here'
                              : 'No tickets'}
                          </p>
                        )}
                      </div>
                    )}
                  </DropGroup>
                )
              })}
          </div>
        )}

        {board && view === 'board' && visible.length > 0 && (
          <div className="backlog-board-lanes">
            {/* With swimlanes, the column headers show once, above them all. */}
            {boardLanes.some((l) => l.title) && (
              <div className="backlog-board backlog-board-heads">
                {columns.map((c) => (
                  <h3 key={c.name} className="backlog-column-title" data-status-head={c.name}>
                    <StatusGlyph name={c.name} category={categoryOf(c.statuses[0])} />
                    <span className="backlog-group-name" title={c.statuses.join(', ')}>
                      {c.name}
                    </span>
                    <span className="backlog-group-count">
                      {visible.filter((i) => c.statuses.includes(i.status)).length}
                    </span>
                  </h3>
                ))}
              </div>
            )}
            {boardLanes.map((lane) => (
              <section key={lane.id} className="backlog-lane" data-lane={lane.id}>
                {lane.title && (
                  <LaneTitle
                    lane={lane}
                    collapsed={collapsed.includes(lane.id)}
                    onToggle={() =>
                      setCollapsed(
                        collapsed.includes(lane.id)
                          ? collapsed.filter((id) => id !== lane.id)
                          : [...collapsed, lane.id]
                      )
                    }
                  />
                )}
                {!collapsed.includes(lane.id) && (
                  <div className="backlog-board">
                    {columns.map((c) => (
                      <BoardColumn
                        filteredOut={hidden.includes(c.name)}
                        key={c.name}
                        column={c}
                        category={categoryOf(c.statuses[0])}
                        items={lane.items.filter((i) => c.statuses.includes(i.status))}
                        onDropIssue={(key) => void dropInto(key, [lane.value], c)}
                        headless={Boolean(lane.title)}
                        {...rowProps}
                      />
                    ))}
                  </div>
                )}
              </section>
            ))}
          </div>
        )}

        {board && view !== 'cycle' && visible.length > 0 && outsideMatches > 0 && (
          <p className="backlog-hidden-note" data-outside-matches>
            {outsideMatches} more {outsideMatches === 1 ? 'ticket matches' : 'tickets match'} “
            {query.trim()}” outside {who === 'all' ? 'these filters' : 'this tab'}.{' '}
            <button type="button" className="backlog-link" onClick={showEverything}>
              Show {outsideMatches === 1 ? 'it' : 'them'}
            </button>
          </p>
        )}

        {board && view !== 'cycle' && hiddenCount > 0 && (
          <p className="backlog-hidden-note">
            {hiddenCount} {hiddenCount === 1 ? 'ticket is' : 'tickets are'} in statuses your columns
            leave out.{' '}
            <button type="button" className="backlog-link" onClick={() => setEditingColumns(true)}>
              Edit columns
            </button>
          </p>
        )}

        {selected.length > 0 && board && (
          <BulkBar
            issues={targetsFor(null)}
            hasCycle={Boolean(activeSprint)}
            onPickCycle={sprints.length > 1 ? (el) => cyclePicker(el, targetsFor(null)) : undefined}
            onStatus={(el) => statusPicker(el, targetsFor(null))}
            onPriority={(el) => priorityPicker(el, targetsFor(null))}
            onEpic={(el) => {
              const [first] = targetsFor(null)
              if (first) editField('epic', first, el)
            }}
            onAssign={() => assignAll(targetsFor(null))}
            onCycle={() => cycleAll(targetsFor(null))}
            onClear={() => setSelected([])}
          />
        )}

        {menu && menuIssue && board && (
          <IssueMenu
            issue={menuIssue}
            x={menu.x}
            y={menu.y}
            statuses={statusesFor(menuIssue)}
            activeSprint={activeSprint}
            upcoming={sprints.filter((sp) => sp.state !== 'active')}
            sessions={sessionsFor(menuIssue)}
            onClose={() => setMenu(null)}
            onOpen={() => setOpenKey(menuIssue.key)}
            onStartSession={() => onStartSession(seedFor(menuIssue))}
            onOpenSession={onOpenSession}
            actions={actions}
            copy={copy}
          />
        )}

        {drawer}
      </div>
    </div>
  )
}
