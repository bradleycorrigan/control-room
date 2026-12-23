import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useAppWindowEvents } from './state/useAppWindowEvents'
import { retryUnsent, useUnsent } from './state/unsent'
import type { PrPanelTarget } from './components/prPanelTarget'
import type { LiveSession } from '../../main/store/types'
import ViewRouter from './ViewRouter'
import ProjectRail from './screens/ProjectRail'
import { type StatusFilterId } from './screens/SessionsScreen'
import HomeScreen from './screens/HomeScreen'
import { Modal, Badge, Button } from './components/primitives'
import ToastStack from './components/ToastStack'
import { showUpdates } from './lib/showUpdates'
import { openExternal } from './api'
import { useInbox } from './state/useInbox'
import { ChiefContext, useChief, type ChiefUi } from './state/useChief'
import { QueueContext, useQueueState } from './state/useQueue'
import ChiefPanel from './screens/ChiefPanel'
import { ChiefDockContext } from './components/chiefDockContext'
import SessionSheet from './screens/SessionSheet'
import AppShell, { type AppView, type MainView } from './components/AppShell'
import CommandPalette from './components/CommandPalette'
import KeyboardHelp from './components/KeyboardHelp'
import { useSessions } from './state/useSessions'
import { useProjects } from './state/useProjects'
import { useToasts } from './state/useToasts'
import { onWorktreesTidied, undoWorktreeTidy } from './api-projects'
import {
  onNavigate,
  openSessionInIde,
  getAppSettings,
  installHooks,
  openDataFolder,
  setAppSettings,
  onCloseTabShortcut,
  closeWindow,
  acknowledgeSession
} from './api'
import ScreenBoundary from './components/ScreenBoundary'
import BacklogScreen, { type ComposerSeed } from './screens/BacklogScreen'
import { useReviewQueue } from './state/useReviewQueue'
import ArtifactsRail from './screens/ArtifactsRail'
import { SidebarSlotContext } from './components/sidebarSlotContext'
import { TicketDockContext } from './components/ticketDockContext'
import { ArtifactLibraryProvider } from './state/ArtifactLibraryProvider'
import { useStoredState } from './state/useStoredState'
import { useTabLayout } from './state/useTabLayout'
import { useTabsPlace } from './state/useTabsPlace'
import { TabLayoutContext } from './state/TabLayoutContext'
import { hiddenTabs, neighbourTab, nextGroupColour, type GroupChoice } from './lib/tabLayout'
import { registerShotScreens } from './dev/shotScreens'
// Test and gallery code loads only when a check or the gallery asks for it,
// so the app people use doesn't carry it.
import { useThemeProvider } from './theme/ThemeProvider'
import { useChatAppearance } from './state/useChatAppearance'
import { useKeyboardMap, press } from './keyboard'
import { SetupDialog } from './components/SetupDialog'

// Sidebar geometry. The floor is the narrowest the longest project name stays
// readable at; the ceiling stops the rail eating a window it is only a filter
// for.
const SIDEBAR_MIN = 180
const SIDEBAR_MAX = 420
const SIDEBAR_DEFAULT = 260
// The Chief tab's sidebar holds cards, not a list of names, so it starts wider
// and keeps its own dragged width.
const CHIEF_SIDEBAR_MIN = 280
const CHIEF_SIDEBAR_MAX = 520
const CHIEF_SIDEBAR_DEFAULT = 320

// The ticket column on the right. Below TICKET_DOCK_MIN_WINDOW the window is
// too narrow to share, so the panel floats over the page instead.
const TICKET_MIN = 340
const TICKET_DEFAULT = 420
const TICKET_DOCK_MIN_WINDOW = 1000
// Frame showing between the main panel and the ticket sidebar, so the panel's
// rounded corners show against it. Matches --space-8 in styles.css.
const TICKET_GAP = 8

// The chief's column on Home, on the right of the frame like the ticket column.
const CHIEF_DOCK_MIN = 300
const CHIEF_DOCK_COLLAPSED = 44

function App(): React.JSX.Element {
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null)
  const [openProjectId, setOpenProjectId] = useState<string | null>(null)
  // A PR chip clicked on a list: open its session with that PR's panel up.
  const [prPanelRequest, setPrPanelRequest] = useState<{
    key: string
    target: PrPanelTarget
  } | null>(null)
  const [view, setView] = useState<AppView>('home')
  // The Inbox is a tray over whatever screen is showing, not a screen of its own.
  // The chief: a panel over any screen (⌘J), or full screen.
  const [chiefMode, setChiefMode] = useState<'closed' | 'panel' | 'max'>('closed')
  const [openSessionKey, setOpenSessionKey] = useState<string | null>(null)
  const [lastOpenedSessionKey, setLastOpenedSessionKey] = useState<string | null>(null)
  const [showNewSessionForm, setShowNewSessionForm] = useState(false)
  // Set by the title bar's needs-you count. Deliberately not combined with the
  // project filter: "what needs me" is a question about everything, not about
  // one project, so it replaces the rail's selection rather than narrowing it.
  // The Sessions list's own filters live here rather than in the list, so
  // the bell can switch Unread on from anywhere.
  const [unreadOnly, setUnreadOnly] = useStoredState('sessions-unread-only', false)
  // Any number of statuses at once; none means every status.
  const [statusFilter, setStatusFilter] = useStoredState<StatusFilterId[]>(
    'sessions-status-filters',
    []
  )
  // Sidebar visibility and width persist per viewer. localStorage can throw or
  // come back empty (private window, cleared site data), so every read is
  // guarded and falls back to the default rather than leaving the rail broken.
  const [sidebarHidden, setSidebarHidden] = useState(() => {
    try {
      return localStorage.getItem('cr:sidebar-hidden') === '1'
    } catch {
      return false
    }
  })
  const [sidebarWidth, setSidebarWidth] = useState(() => {
    try {
      const saved = Number(localStorage.getItem('cr:sidebar-width'))
      return Number.isFinite(saved) && saved >= SIDEBAR_MIN && saved <= SIDEBAR_MAX
        ? saved
        : SIDEBAR_DEFAULT
    } catch {
      return SIDEBAR_DEFAULT
    }
  })

  const [chiefSidebarWidth, setChiefSidebarWidth] = useState(() => {
    try {
      const saved = Number(localStorage.getItem('cr:sidebar-width:chief'))
      return Number.isFinite(saved) && saved >= CHIEF_SIDEBAR_MIN && saved <= CHIEF_SIDEBAR_MAX
        ? saved
        : CHIEF_SIDEBAR_DEFAULT
    } catch {
      return CHIEF_SIDEBAR_DEFAULT
    }
  })
  const onChief = view === 'chief'
  const shownSidebarWidth = onChief ? chiefSidebarWidth : sidebarWidth

  // Tickets and Settings draw their own sidebar into the shared column (see
  // SidebarSlot). `sidebarClaims` counts the screens that have content for it.
  const [sidebarSlot, setSidebarSlot] = useState<HTMLElement | null>(null)
  const [sidebarClaims, setSidebarClaims] = useState(0)
  const claimSidebar = useCallback((claimed: boolean) => {
    setSidebarClaims((n) => Math.max(0, n + (claimed ? 1 : -1)))
  }, [])
  const sidebarSlotValue = useMemo(
    () => ({ slot: sidebarSlot, claim: claimSidebar }),
    [sidebarSlot, claimSidebar]
  )
  const hostedSidebar =
    (view === 'backlog' || view === 'settings' || view === 'projects' || view === 'chief') &&
    sidebarClaims > 0

  // The ticket column: a ticket opened on Tickets, or peeked at over another
  // screen, docks here and the main panel shrinks to make room.
  const [ticketSlot, setTicketSlot] = useState<HTMLElement | null>(null)
  const [ticketClaims, setTicketClaims] = useState(0)
  const claimTicket = useCallback((claimed: boolean) => {
    setTicketClaims((n) => Math.max(0, n + (claimed ? 1 : -1)))
  }, [])
  const [windowWidth, setWindowWidth] = useState(() => window.innerWidth)
  useEffect(() => {
    const onResize = (): void => setWindowWidth(window.innerWidth)
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])
  const [ticketWidthPref, setTicketWidthPref] = useState(() => {
    try {
      const saved = Number(localStorage.getItem('cr:ticket-width'))
      return Number.isFinite(saved) && saved >= TICKET_MIN ? saved : TICKET_DEFAULT
    } catch {
      return TICKET_DEFAULT
    }
  })
  // Remember the width as it changes (a drag, or the reset), per user.
  const ticketWidthSeen = useRef(ticketWidthPref)
  useEffect(() => {
    if (ticketWidthSeen.current === ticketWidthPref) return
    ticketWidthSeen.current = ticketWidthPref
    try {
      localStorage.setItem('cr:ticket-width', String(ticketWidthPref))
    } catch {
      /* a remembered width is a convenience, never a requirement */
    }
  }, [ticketWidthPref])
  const ticketMax = Math.max(TICKET_MIN, Math.floor(windowWidth / 2))
  const ticketWidth = Math.min(ticketMax, Math.max(TICKET_MIN, ticketWidthPref))
  const ticketDocked = ticketClaims > 0

  // The chief column: Home draws the docked chief into it. Its width and
  // whether it is folded are settings, so they survive a restart.
  const [chiefDockSlot, setChiefDockSlot] = useState<HTMLElement | null>(null)
  const [chiefDockClaims, setChiefDockClaims] = useState(0)
  const claimChiefDock = useCallback((claimed: boolean) => {
    setChiefDockClaims((n) => Math.max(0, n + (claimed ? 1 : -1)))
  }, [])
  const [chiefDockPref, setChiefDockPref] = useState<number | null>(null)
  const [chiefDockCollapsed, setChiefDockCollapsedState] = useState(false)
  useEffect(() => {
    void getAppSettings().then((s) => {
      setChiefDockPref(s.chiefDockWidth ?? null)
      setChiefDockCollapsedState(s.chiefDockCollapsed === true)
    })
  }, [])
  const setChiefDockCollapsed = useCallback((collapsed: boolean) => {
    setChiefDockCollapsedState(collapsed)
    void setAppSettings({ chiefDockCollapsed: collapsed })
  }, [])
  const chiefDockMax = Math.max(CHIEF_DOCK_MIN, Math.floor(windowWidth * 0.6))
  const chiefDockDefault = Math.min(480, Math.max(340, Math.round(windowWidth / 3)))
  const chiefDockWidth = Math.min(
    chiefDockMax,
    Math.max(CHIEF_DOCK_MIN, chiefDockPref ?? chiefDockDefault)
  )
  const chiefDockDocked = chiefDockClaims > 0
  const chiefDockBasis = !chiefDockDocked
    ? 0
    : (chiefDockCollapsed ? CHIEF_DOCK_COLLAPSED : chiefDockWidth) + TICKET_GAP
  const startChiefDockResize = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      event.preventDefault()
      const handle = event.currentTarget
      handle.setPointerCapture(event.pointerId)
      const startX = event.clientX
      const startWidth = chiefDockWidth
      document.documentElement.dataset.sidebarResizing = '1'
      let latest = startWidth
      // The handle is on the column's inner (left) edge: dragging left widens it.
      const onMove = (move: PointerEvent): void => {
        latest = Math.min(
          chiefDockMax,
          Math.max(CHIEF_DOCK_MIN, startWidth + startX - move.clientX)
        )
        setChiefDockPref(latest)
      }
      const onUp = (up: PointerEvent): void => {
        onMove(up)
        delete document.documentElement.dataset.sidebarResizing
        void setAppSettings({ chiefDockWidth: latest })
        window.removeEventListener('pointermove', onMove)
        window.removeEventListener('pointerup', onUp)
        if (handle.isConnected && handle.hasPointerCapture(event.pointerId))
          handle.releasePointerCapture(event.pointerId)
      }
      window.addEventListener('pointermove', onMove)
      window.addEventListener('pointerup', onUp)
    },
    [chiefDockWidth, chiefDockMax]
  )
  const chiefDockValue = useMemo(
    () => ({
      slot: chiefDockSlot,
      claim: claimChiefDock,
      collapsed: chiefDockCollapsed,
      setCollapsed: setChiefDockCollapsed,
      width: chiefDockDocked ? chiefDockBasis : 0
    }),
    [
      chiefDockSlot,
      claimChiefDock,
      chiefDockCollapsed,
      setChiefDockCollapsed,
      chiefDockDocked,
      chiefDockBasis
    ]
  )
  const ticketDockValue = useMemo(
    () => ({
      slot: ticketSlot,
      enabled: windowWidth >= TICKET_DOCK_MIN_WINDOW,
      claim: claimTicket
    }),
    [ticketSlot, windowWidth, claimTicket]
  )
  const startTicketResize = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      event.preventDefault()
      const handle = event.currentTarget
      handle.setPointerCapture(event.pointerId)
      const startX = event.clientX
      const startWidth = ticketWidth
      const max = Math.max(TICKET_MIN, Math.floor(window.innerWidth / 2))
      document.documentElement.dataset.sidebarResizing = '1'
      let latest = startWidth
      // The handle is on the column's left edge: dragging left makes it wider.
      const onMove = (move: PointerEvent): void => {
        latest = Math.min(max, Math.max(TICKET_MIN, startWidth + startX - move.clientX))
        setTicketWidthPref(latest)
      }
      const onUp = (up: PointerEvent): void => {
        // The release carries the final position; a last move can be coalesced
        // into it and never arrive on its own.
        onMove(up)
        delete document.documentElement.dataset.sidebarResizing
        try {
          localStorage.setItem('cr:ticket-width', String(latest))
        } catch {
          /* a remembered width is a convenience, never a requirement */
        }
        window.removeEventListener('pointermove', onMove)
        window.removeEventListener('pointerup', onUp)
        if (handle.isConnected && handle.hasPointerCapture(event.pointerId))
          handle.releasePointerCapture(event.pointerId)
      }
      // On the window, not the handle: the first move redraws the column, and
      // when that replaced the handle its listeners went with it, so a drag
      // stopped after its first step.
      window.addEventListener('pointermove', onMove)
      window.addEventListener('pointerup', onUp)
    },
    [ticketWidth]
  )

  // Settings lists its sections in the sidebar, so opening Settings opens
  // it. Leaving puts back how you had it, unless you changed it while there.
  const [reopenedForSettings, setReopenedForSettings] = useState(false)
  const [lastView, setLastView] = useState(view)
  if (view !== lastView) {
    setLastView(view)
    if (view === 'settings' && sidebarHidden) {
      setReopenedForSettings(true)
      setSidebarHidden(false)
    } else if (lastView === 'settings' && reopenedForSettings) {
      setReopenedForSettings(false)
      setSidebarHidden(true)
    }
  }

  const toggleSidebar = useCallback(() => {
    setReopenedForSettings(false)
    setSidebarHidden((hidden) => {
      const next = !hidden
      try {
        localStorage.setItem('cr:sidebar-hidden', next ? '1' : '0')
      } catch {
        /* a remembered preference is a convenience, never a requirement */
      }
      return next
    })
  }, [])

  // Drag the divider. Pointer capture rather than window listeners so the drag
  // survives the cursor leaving the 4px handle, which it does immediately.
  const startSidebarResize = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      event.preventDefault()
      const handle = event.currentTarget
      handle.setPointerCapture(event.pointerId)
      const startX = event.clientX
      const { min, max, fallback, setWidth, key } = onChief
        ? {
            min: CHIEF_SIDEBAR_MIN,
            max: CHIEF_SIDEBAR_MAX,
            fallback: CHIEF_SIDEBAR_DEFAULT,
            setWidth: setChiefSidebarWidth,
            key: 'cr:sidebar-width:chief'
          }
        : {
            min: SIDEBAR_MIN,
            max: SIDEBAR_MAX,
            fallback: SIDEBAR_DEFAULT,
            setWidth: setSidebarWidth,
            key: 'cr:sidebar-width'
          }
      const startWidth = handle.parentElement?.getBoundingClientRect().width ?? fallback
      // The sidebar slides when it hides; while you drag it, it follows the pointer.
      document.documentElement.dataset.sidebarResizing = '1'

      const onMove = (move: PointerEvent): void => {
        const next = Math.min(max, Math.max(min, startWidth + move.clientX - startX))
        setWidth(next)
      }
      const onUp = (): void => {
        delete document.documentElement.dataset.sidebarResizing
        handle.releasePointerCapture(event.pointerId)
        handle.removeEventListener('pointermove', onMove)
        handle.removeEventListener('pointerup', onUp)
        setWidth((width) => {
          try {
            localStorage.setItem(key, String(width))
          } catch {
            /* see above */
          }
          return width
        })
      }
      handle.addEventListener('pointermove', onMove)
      handle.addEventListener('pointerup', onUp)
    },
    [onChief]
  )
  // Which project a "+ New session" button was pressed from — set when a
  // project container in the sessions list opens the form, so it lands
  // preselected on that project rather than always defaulting to the first
  // one. null means "no preference" (the global button / palette entry).
  const [newSessionProjectId, setNewSessionProjectId] = useState<string | null>(null)
  const [newSessionNewBranch, setNewSessionNewBranch] = useState(false)
  // Backlog → Start session: the Jira issue the composer opens pre-filled
  // with, and which repo each Jira project's issues were last started in.
  const [composerSeed, setComposerSeed] = useState<ComposerSeed | null>(null)
  // ⌘K → a branch: which project and branch the composer should open on.
  // Passed as `initialRunBranch`, which forces "On a branch" (checkout) mode
  // for this sheet only, without touching the persisted worktree-choice
  // preference — a branch you picked by name is a request to run on it, not
  // a vote for what every future session should default to.
  const [paletteBranchSeed, setPaletteBranchSeed] = useState<{
    projectId: string
    branch: string
  } | null>(null)
  const [repoForJiraProject, setRepoForJiraProject] = useStoredState<Record<string, string>>(
    'backlog-repo-for-project',
    {}
  )
  // Dev shot harness only: which Project Detail tab to land on.
  const [shotProjectTab, setShotProjectTab] = useState<string | undefined>(undefined)
  const [shotHistoryTab, setShotHistoryTab] = useState<'recent' | 'cli' | undefined>(undefined)
  const [gridView, setGridView] = useState(false)
  // Screenshots only (the jira-setup shot): Tickets shows its Connect Jira form.
  const [jiraSetupPreview, setJiraSetupPreview] = useState(false)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [keyboardHelpOpen, setKeyboardHelpOpen] = useState(false)
  // First launch opens setup; after that, only the ⋯ menu or the palette does.
  const [setupOpen, setSetupOpen] = useState(false)
  useEffect(() => {
    void getAppSettings().then((s) => {
      if (s.setupCompletedAt === null) setSetupOpen(true)
    })
  }, [])
  const { projects, refresh: refreshProjects } = useProjects()
  const { sessions, refresh: refreshSessions } = useSessions()
  const inbox = useInbox()
  const reviewQueue = useReviewQueue(projects, sessions)
  const seeChangesRef = useRef<(id: string) => void>(() => undefined)
  const chiefFeed = useChief(inbox, sessions, reviewQueue, (id) => seeChangesRef.current(id))
  // One queue for the app: the Chief page lists it, the title bar counts it.
  const queueState = useQueueState(chiefFeed, sessions, reviewQueue)
  const toastController = useToasts()
  const { push: pushToast } = toastController
  const theme = useThemeProvider()
  useChatAppearance()

  // Auto-tidy removed merged worktrees in the background: say so, and keep
  // Undo for as long as main keeps the list (24 hours; the toast itself is brief).
  useEffect(
    () =>
      onWorktreesTidied(({ projectId, projectName, count }) => {
        pushToast(`Tidied ${count} merged worktree${count === 1 ? '' : 's'} in ${projectName}`, {
          tone: 'success',
          // Nobody is watching when the poller tidies; it waits to be seen.
          sticky: true,
          action: {
            label: 'Undo',
            onClick: () => {
              void undoWorktreeTidy(projectId).then((r) => {
                pushToast(
                  r.failed > 0
                    ? `Restored ${r.restored}, ${r.failed} could not be restored`
                    : `Restored ${r.restored} worktree${r.restored === 1 ? '' : 's'}`
                )
                refreshSessions()
              })
            }
          }
        })
      }),
    [pushToast, refreshSessions]
  )

  // Shell responsiveness (plan 3, 1.5): a ResizeObserver on the shell itself,
  // not viewport media queries — the app is a window, not a page. Three
  // buckets drive both the top bar's own layout (AppShell) and the sidebar /
  // page-container widths (via the data-shell-size attribute in CSS).
  const appRootRef = useRef<HTMLDivElement>(null)
  const [shellSize, setShellSize] = useState<'wide' | 'medium' | 'narrow'>('wide')
  useEffect(() => {
    const el = appRootRef.current
    if (!el) return undefined
    const bucketFor = (width: number): 'wide' | 'medium' | 'narrow' =>
      width >= 1200 ? 'wide' : width >= 840 ? 'medium' : 'narrow'
    const observer = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width
      if (typeof width === 'number') setShellSize(bucketFor(width))
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  // ---------------------------------------------------------------------
  // Where you are, and where you have been.
  //
  // Back used to mean "close the session", which is not the same thing: open
  // a session from a project page and closing it dropped you on the Sessions
  // list, a screen you had not come from. Every place worth returning to is a
  // combination of these three, so that is what gets remembered.
  const location = useMemo(
    () => ({ view, openProjectId, openSessionKey }),
    [view, openProjectId, openSessionKey]
  )
  const historyRef = useRef<(typeof location)[]>([location])
  const indexRef = useRef(0)
  // Set while back/forward is applying a past location, so the effect below
  // does not record the move as a new one and trap you in the history.
  const travellingRef = useRef(false)

  useEffect(() => {
    if (travellingRef.current) {
      travellingRef.current = false
      return
    }
    const current = historyRef.current[indexRef.current]
    if (
      current &&
      current.view === location.view &&
      current.openProjectId === location.openProjectId &&
      current.openSessionKey === location.openSessionKey
    ) {
      return
    }
    // Anything ahead of here is a branch you did not take.
    historyRef.current = [...historyRef.current.slice(0, indexRef.current + 1), location].slice(-50)
    indexRef.current = historyRef.current.length - 1
  }, [location])

  const travelTo = useCallback((step: number) => {
    const next = indexRef.current + step
    const target = historyRef.current[next]
    if (!target) return
    travellingRef.current = true
    indexRef.current = next
    setView(target.view)
    setOpenProjectId(target.openProjectId)
    setOpenSessionKey(target.openSessionKey)
  }, [])

  // Clicking a notification lands here — open that session's detail directly.
  useEffect(() => {
    return onNavigate(({ liveKey }) => {
      setView('sessions')
      setOpenSessionKey(liveKey)
      setLastOpenedSessionKey(liveKey)
    })
  }, [])

  const openSession = sessions.find((s) => s.key === openSessionKey) ?? null
  // Tell the Inbox which session you are looking at, so its turns make no row.
  useEffect(() => {
    const send = (): void => {
      const looking = view === 'sessions' && openSessionKey && document.hasFocus()
      void window.api.invoke('inbox:viewing', looking ? openSessionKey : null)
    }
    send()
    window.addEventListener('focus', send)
    window.addEventListener('blur', send)
    return () => {
      window.removeEventListener('focus', send)
      window.removeEventListener('blur', send)
    }
  }, [view, openSessionKey])
  // The session that "Open in IDE" acts on when reached via
  // the palette or a keyboard shortcut rather than a button inside the
  // detail screen itself: the one currently open, or failing that the most
  // recently opened one. No session ever selected → these no-op with a toast.
  const currentSession = openSession ?? sessions.find((s) => s.key === lastOpenedSessionKey) ?? null

  // A session with no terminal Control Room can show — running in some other
  // terminal, or a background agent — used to open as a tab holding nothing
  // but "Running outside tmux". It gets a card instead, and no tab.
  const [externalCardKey, setExternalCardKey] = useState<string | null>(null)
  const sessionsRef = useRef(sessions)
  useEffect(() => {
    sessionsRef.current = sessions
  }, [sessions])

  const openSessionByKey = useCallback((liveKey: string) => {
    const target = sessionsRef.current.find((s) => s.key === liveKey)
    if (
      target?.alive &&
      !target.tmux &&
      (target.status === 'external' || target.backgroundAgentId)
    ) {
      setExternalCardKey(liveKey)
      void acknowledgeSession(liveKey)
      return
    }
    // Always switch: the session detail only renders under the Sessions view,
    // so leaving the view alone opened the session invisibly — clicking a card
    // on a project page did nothing at all. Returning to where you came from
    // is the history stack's job, not this function's.
    setView('sessions')
    setOpenSessionKey(liveKey)
    setLastOpenedSessionKey(liveKey)
  }, [])

  // What the chief panel needs from the app: where it is, and how to open things.
  const sessionForFeed = useCallback(
    (item: { sessionKey: string | null; sessionId: string | null }) =>
      sessionsRef.current.find(
        (s) =>
          (item.sessionKey !== null && s.key === item.sessionKey) ||
          (item.sessionId !== null && s.record?.id === item.sessionId)
      ) ?? null,
    []
  )
  // "See changes": Projects, that project, that branch, in one step.
  const [branchRequest, setBranchRequest] = useState<{
    projectId: string
    sessionId: string
    n: number
  } | null>(null)
  const openBranch = useCallback((recordId: string): boolean => {
    const projectId = sessionsRef.current.find((s) => s.record?.id === recordId)?.record?.projectId
    if (!projectId) return false
    setBranchRequest((cur) => ({ projectId, sessionId: recordId, n: (cur?.n ?? 0) + 1 }))
    setOpenProjectId(projectId)
    setOpenSessionKey(null)
    setView('projects')
    return true
  }, [])
  // The review sheet: what a session said and its changes, over the Chief tab or
  // the chief docked on Home. Anywhere else "See changes" still opens Projects.
  const [reviewSheetId, setReviewSheetId] = useState<string | null>(null)
  // It belongs to the page you opened it on: going anywhere else closes it.
  const here = `${view}|${openProjectId ?? ''}|${openSessionKey ?? ''}`
  const [sheetPage, setSheetPage] = useState(here)
  if (sheetPage !== here) {
    setSheetPage(here)
    setReviewSheetId(null)
  }
  // A message Claude never got says so wherever you are.
  const unsent = useUnsent()
  const toldUnsent = useRef(new Set<string>())
  useEffect(() => {
    for (const m of unsent) {
      const told = `${m.id}:${m.at}`
      if (m.state !== 'failed' || toldUnsent.current.has(told)) continue
      toldUnsent.current.add(told)
      // An old one waits in its session, not in your face at every launch.
      if (Date.now() - m.at > 3_600_000) continue
      const title = sessionsRef.current.find((s) => s.record?.id === m.sessionId)?.record?.title
      pushToast(`Couldn’t send your message${title ? ` to ${title}` : ''}: ${m.reason}`, {
        tone: 'error',
        action: { label: 'Try again', onClick: () => void retryUnsent(m.id) },
        secondary: {
          label: 'Open',
          onClick: () => openSessionByKey(`record:${m.sessionId}`)
        }
      })
    }
  }, [unsent, pushToast, openSessionByKey])
  const chiefShowing =
    view === 'chief' || (view === 'home' && chiefDockDocked && !chiefDockCollapsed)
  const chiefShowingRef = useRef(chiefShowing)
  useEffect(() => {
    chiefShowingRef.current = chiefShowing
  })
  const openReviewSheet = useCallback((id: string, force?: boolean): boolean => {
    if (!force && !chiefShowingRef.current) return false
    if (!sessionsRef.current.some((s) => s.record?.id === id)) return false
    setReviewSheetId(id)
    return true
  }, [])
  useEffect(() => {
    seeChangesRef.current = (id) => {
      if (openReviewSheet(id)) return
      if (!openBranch(id)) setView('chief')
    }
  })
  // The Inbox is now the chief's Updates: ticket moves and pull request news,
  // which need nothing from you (questions, failures and finished turns are in
  // the queue). Every old way into the Inbox opens the Chief page at Updates.
  const updates = useMemo(
    () => inbox.view.items.filter((i) => !i.cleared && (i.kind === 'ticket' || i.kind === 'pr')),
    [inbox.view.items]
  )
  const setInboxOpen = useCallback(
    (open: boolean | ((o: boolean) => boolean)) => {
      if (open === false) return
      setChiefMode('closed')
      setView('chief')
      // Once the Chief page's sidebar is on screen.
      setTimeout(showUpdates, 150)
    },
    [setChiefMode, setView]
  )
  const chiefUi: ChiefUi = {
    chief: chiefFeed,
    mode: chiefMode,
    setMode: setChiefMode,
    sessionFor: sessionForFeed,
    sessions,
    openSessionKey: (liveKey) => {
      setChiefMode('closed')
      openSessionByKey(liveKey)
    },
    openPr: (liveKey, target) => {
      setChiefMode('closed')
      setPrPanelRequest({ key: liveKey, target })
      openSessionByKey(liveKey)
    },
    openSession: (item) => {
      chiefFeed.markHandled([item.id])
      setChiefMode('closed')
      const live = sessionForFeed(item)
      if (live) openSessionByKey(live.key)
      else if (item.sessionId) openSessionByKey(`record:${item.sessionId}`)
    },
    openReview: (item) => {
      if (item?.sessionId && openReviewSheet(item.sessionId)) return
      setChiefMode('closed')
      // A feed item names its session: open that branch. Without one, the list.
      if (item?.sessionId && openBranch(item.sessionId)) return
      setView('chief')
    },
    updates,
    inboxUnread: updates.filter((u) => !u.read).length,
    openInbox: () => setInboxOpen(true),
    openUpdate: () => undefined,
    clearUpdates: (ids) => inbox.clear(ids)
  }

  // Events other parts of the app send to the window: open Settings, open a
  // session, see changes; and the stray file drop.
  useAppWindowEvents({
    setView,
    setChiefMode,
    openSessionByKey,
    refreshSessions,
    openBranch,
    openReviewSheet
  })

  // ---------------------------------------------------------------------
  // Session tabs. Every session you open becomes a tab, however you got
  // there — a card, a notification, back/forward — so this watches
  // openSessionKey rather than each way in. Remembered across restarts.
  const [openTabs, setOpenTabs] = useStoredState<string[]>('session-tabs', [])
  // Pins, colours and groups; also keeps openTabs in the order the strip shows.
  const tabLayout = useTabLayout(openTabs, setOpenTabs)
  const tabsPlace = useTabsPlace()
  const replaceTabLayout = tabLayout.replace
  // The session you were on before this one, so a new tab lands beside it
  // rather than at the far end — as a browser does.
  const previousSessionKey = useRef<string | null>(null)
  useEffect(() => {
    const previous = previousSessionKey.current
    previousSessionKey.current = openSessionKey
    if (openSessionKey && !openTabs.includes(openSessionKey)) {
      const at = previous ? openTabs.indexOf(previous) : -1
      const next = [...openTabs]
      next.splice(at >= 0 ? at + 1 : next.length, 0, openSessionKey)
      setOpenTabs(next)
    }
    // Only a newly opened session should add a tab — not a tab being closed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openSessionKey])

  // Tabs whose session is gone (deleted, or its window ended) drop out. Not
  // before the first poll lands, or a restart would throw every tab away.
  const tabSessions = useMemo(
    () =>
      openTabs
        .map((key) => sessions.find((s) => s.key === key))
        .filter((s): s is LiveSession => Boolean(s)),
    [openTabs, sessions]
  )
  // Tabs in a collapsed group are off the strip, so the keyboard skips them;
  // the one on screen stays in the order, so ⌘⇧[ and ] move on from it.
  const visibleTabSessions = useMemo(() => {
    const hidden = hiddenTabs(openTabs, tabLayout.layout)
    return tabSessions.filter((s) => !hidden.has(s.key) || s.key === openSessionKey)
  }, [tabSessions, openTabs, tabLayout.layout, openSessionKey])
  // Opening a session whose tab is folded away (from the list, the sidebar or
  // ⌘K) opens its group, so you can see where you are. Folding it again from
  // inside stays folded: this only runs when the session on screen changes.
  useEffect(() => {
    if (!openSessionKey) return
    const groupId = tabLayout.layout.groupOf[openSessionKey]
    const group = tabLayout.layout.groups.find((g) => g.id === groupId)
    if (group?.collapsed) tabLayout.updateGroup(group.id, { collapsed: false })
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when you move to another session
  }, [openSessionKey])

  // Tabs you've closed, newest last, for Reopen closed tab (tab menu, ⌘K).
  const [closedTabs, setClosedTabs] = useState<string[]>([])
  const rememberClosed = useCallback(
    (keys: string[]) =>
      setClosedTabs((prev) => [...prev.filter((k) => !keys.includes(k)), ...keys].slice(-20)),
    []
  )

  // A session made from the composer with a tab group chosen: its tab opens
  // inside that group, at the group's end, the same as moving it there after.
  // A group named in the composer is made here, with the tab as its first.
  // The tab and its place are set together; the layout would otherwise drop
  // the place of a key that isn't an open tab yet.
  const openSessionInGroup = useCallback(
    (liveKey: string, choice?: GroupChoice) => {
      let { layout } = tabLayout
      let groupId = choice && 'id' in choice ? choice.id : undefined
      if (choice && 'name' in choice && !openTabs.includes(liveKey)) {
        groupId = `g-${Date.now().toString(36)}`
        layout = {
          ...layout,
          groups: [
            ...layout.groups,
            { id: groupId, name: choice.name, colour: nextGroupColour(layout), collapsed: false }
          ]
        }
      }
      if (groupId && layout.groups.some((g) => g.id === groupId) && !openTabs.includes(liveKey)) {
        const members = openTabs.filter((k) => layout.groupOf[k] === groupId)
        const last = members[members.length - 1]
        const next = [...openTabs]
        next.splice(last ? next.indexOf(last) + 1 : next.length, 0, liveKey)
        setOpenTabs(next)
        replaceTabLayout({ ...layout, groupOf: { ...layout.groupOf, [liveKey]: groupId } })
      }
      openSessionByKey(liveKey)
    },
    [tabLayout, openTabs, setOpenTabs, replaceTabLayout, openSessionByKey]
  )

  // A tab you can be moved to: its session is live and it isn't folded away.
  const canOpenTab = useCallback(
    (key: string) =>
      sessions.some((s) => s.key === key) && !hiddenTabs(openTabs, tabLayout.layout).has(key),
    [sessions, openTabs, tabLayout.layout]
  )

  const closeTabs = useCallback(
    (keys: string[]) => {
      rememberClosed(keys)
      setOpenTabs(openTabs.filter((k) => !keys.includes(k)))
      if (!openSessionKey || !keys.includes(openSessionKey)) return
      // Like a browser: the tab to the right takes its place, else the left.
      const next = neighbourTab(openTabs, keys, canOpenTab)
      setOpenSessionKey(next)
      if (next) setLastOpenedSessionKey(next)
    },
    [openTabs, openSessionKey, canOpenTab, setOpenTabs, rememberClosed]
  )

  // A session that leaves from inside its tab (archived, its worktree
  // removed, deleted, ended) moves you to the tab beside it, as closing it
  // would, rather than dropping you on the list. The order is remembered
  // from while it was still there, since by now its tab may be gone.
  const tabOrderWhileOpen = useRef<string[]>([])
  useEffect(() => {
    if (!openSessionKey) return
    if (sessions.some((s) => s.key === openSessionKey)) {
      tabOrderWhileOpen.current = openTabs
      return
    }
    // Not seen yet (a restart before the first poll, a session just made):
    // nothing has left.
    if (!tabOrderWhileOpen.current.includes(openSessionKey)) return
    const next = neighbourTab(tabOrderWhileOpen.current, [openSessionKey], canOpenTab)
    tabOrderWhileOpen.current = []
    setOpenSessionKey(next)
    if (next) setLastOpenedSessionKey(next)
  }, [sessions, openSessionKey, openTabs, canOpenTab])
  const closeTab = useCallback((key: string) => closeTabs([key]), [closeTabs])
  const closeTabGroup = useCallback(
    (groupId: string) => closeTabs(openTabs.filter((k) => tabLayout.layout.groupOf[k] === groupId)),
    [closeTabs, openTabs, tabLayout.layout]
  )

  const reorderTabs = useCallback(
    (from: number, to: number) => {
      // Indexes are positions among the visible tabs; map back to the list.
      const fromKey = tabSessions[from]?.key
      const toKey = tabSessions[to]?.key
      if (!fromKey || !toKey) return
      const next = openTabs.filter((k) => k !== fromKey)
      next.splice(next.indexOf(toKey) + (from < to ? 1 : 0), 0, fromKey)
      setOpenTabs(next)
      // Dropped among a group's tabs, it joins that group; dropped outside
      // one, it leaves. Pinned tabs stay pinned and out of groups.
      const { pinned, groupOf } = tabLayout.layout
      if (!pinned.includes(fromKey) && groupOf[fromKey] !== groupOf[toKey]) {
        tabLayout.moveToGroup([fromKey], pinned.includes(toKey) ? null : (groupOf[toKey] ?? null))
      }
    },
    [openTabs, tabSessions, setOpenTabs, tabLayout]
  )

  // The pinned list tab is part of the cycle, as a pinned tab is in a browser.
  const stepTab = useCallback(
    (delta: number) => {
      if (view !== 'sessions' || visibleTabSessions.length === 0) return
      const order: (string | null)[] = [null, ...visibleTabSessions.map((s) => s.key)]
      const index = Math.max(0, order.indexOf(openSessionKey))
      const next = order[(index + delta + order.length) % order.length]
      if (next) openSessionByKey(next)
      else setOpenSessionKey(null)
    },
    [view, openSessionKey, visibleTabSessions, openSessionByKey]
  )

  // The pinned list tab. ⌘0, the house, and Sessions when you're already in
  // Sessions all land here.
  // A ticket to open on Backlog, from a session's header pill.
  const [openTicket, setOpenTicket] = useState<string | null>(null)
  // A ticket opened from a session: its panel, over the session.
  const [peekTicket, setPeekTicket] = useState<string | null>(null)
  // The tickets of the list a ticket was opened from, in its order, so J/K
  // steps through them as on Tickets. Null when it came from somewhere with
  // only the one (a session's header).
  const [peekList, setPeekList] = useState<string[] | null>(null)
  const openPeek = useCallback((key: string, list?: string[]) => {
    setPeekTicket(key)
    setPeekList(list && list.length > 1 && list.includes(key) ? list : null)
  }, [])
  // The chief's ticket chips open the same panel.
  const chiefUiWithTickets: ChiefUi = {
    ...chiefUi,
    openTicket: (key) => {
      setChiefMode('closed')
      openPeek(key)
    },
    openUpdate: (item) => {
      inbox.read([item.id])
      if (item.kind === 'ticket' && item.ticketKey) {
        setChiefMode('closed')
        openPeek(item.ticketKey)
      } else if (item.url) void openExternal(item.url)
      else if (item.sessionKey) openSessionByKey(item.sessionKey)
    }
  }
  // J/K: the ticket panel over a list steps through that list's tickets.
  const stepPeek = (delta: number): boolean => {
    if (!peekTicket || !peekList || view === 'backlog') return false
    const next = peekList[peekList.indexOf(peekTicket) + delta]
    if (next) setPeekTicket(next)
    return true
  }
  // Test runs only: makes the current screen throw, to check ScreenBoundary.
  const [crashTest, setCrashTest] = useState(false)
  const clearOpenTicket = useCallback(() => setOpenTicket(null), [])

  const goToSessionsList = useCallback(() => {
    setView('sessions')
    setOpenSessionKey(null)
  }, [])

  // ⌘- or middle-click on any session: a tab without leaving where you are,
  // placed right after the one you're on, as a browser does.
  const openInBackground = useCallback(
    (liveKey: string) => {
      const session = sessions.find((s) => s.key === liveKey)
      if (!openTabs.includes(liveKey)) {
        const at = openSessionKey ? openTabs.indexOf(openSessionKey) + 1 : openTabs.length
        const next = [...openTabs]
        next.splice(at > 0 ? at : next.length, 0, liveKey)
        setOpenTabs(next)
      }
      const title = session?.record?.title ?? session?.agentName ?? 'Session'
      pushToast(`Opened “${title}” in a tab`)
    },
    [sessions, openTabs, openSessionKey, setOpenTabs, pushToast]
  )

  const openSessionFrom = useCallback(
    (liveKey: string, background?: boolean) =>
      background ? openInBackground(liveKey) : openSessionByKey(liveKey),
    [openInBackground, openSessionByKey]
  )

  const closeOtherTabs = useCallback(
    (key: string) => {
      // Pinned tabs stay, as in a browser.
      const kept = openTabs.filter((k) => k === key || tabLayout.layout.pinned.includes(k))
      rememberClosed(openTabs.filter((k) => !kept.includes(k)))
      setOpenTabs(kept)
      if (openSessionKey !== key) openSessionByKey(key)
    },
    [openTabs, openSessionKey, openSessionByKey, setOpenTabs, rememberClosed, tabLayout.layout]
  )

  const closeTabsToRight = useCallback(
    (key: string) => {
      const index = openTabs.indexOf(key)
      const kept = openTabs.filter((k, i) => i <= index || tabLayout.layout.pinned.includes(k))
      rememberClosed(openTabs.filter((k) => !kept.includes(k)))
      setOpenTabs(kept)
      if (openSessionKey && !kept.includes(openSessionKey)) openSessionByKey(key)
    },
    [openTabs, openSessionKey, openSessionByKey, setOpenTabs, rememberClosed, tabLayout.layout]
  )

  // The most recently closed tab whose session still exists.
  const reopenableKey = [...closedTabs].reverse().find((k) => sessions.some((s) => s.key === k))
  const reopenClosedTab = useCallback(() => {
    if (!reopenableKey) return
    setClosedTabs((prev) => prev.filter((k) => k !== reopenableKey))
    openSessionByKey(reopenableKey)
  }, [reopenableKey, openSessionByKey])

  // ⌘W: close the tab you're on, or the window when you're not on one.
  const closeTabOrWindow = useCallback(() => {
    if (openSessionKey && view === 'sessions') closeTab(openSessionKey)
    else void closeWindow()
  }, [openSessionKey, view, closeTab])
  useEffect(() => onCloseTabShortcut(closeTabOrWindow), [closeTabOrWindow])

  // ⌘⇧T: reopen the last closed session tab, like a browser — everywhere,
  // including while a text field or the terminal has focus. This is ⌘⇧T's
  // only meaning now — "Focus terminal" moved to ⌘⇧E in keyboard.ts so the
  // two shortcuts never collide. When there's no closed tab, ⌘⇧T does
  // nothing. It listens on the capture phase and stops the event there,
  // ahead of xterm's own keydown handling on the pane's textarea (a bubble-
  // phase listener on the terminal itself would run too late to stop it).
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      if (!reopenableKey) return
      if (press(e).mod && e.shiftKey && e.key.toLowerCase() === 't') {
        e.preventDefault()
        e.stopPropagation()
        reopenClosedTab()
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [reopenableKey, reopenClosedTab])

  // Checks only: opens the New session sheet pre-filled, as a ticket's Start a session does.
  useEffect(() => {
    if (!window.api.isShotMode) return
    const onSeed = (e: Event): void => {
      setComposerSeed((e as CustomEvent<ComposerSeed>).detail)
      setShowNewSessionForm(true)
    }
    window.addEventListener('cr:dev-compose-seed', onSeed)
    return () => window.removeEventListener('cr:dev-compose-seed', onSeed)
  }, [])

  // Dev-only: `npm run shot -- <screen> <theme>` drives this to reach a
  // screen without clicking through the app by hand. Outside a shot run this
  // returns at once: the dev:* handlers only exist in that run, so calling
  // them from the installed app just logs a rejected promise.
  useEffect(() => {
    if (!window.api.isShotMode) return
    registerShotScreens({
      setShowNewSessionForm,
      setNewSessionProjectId,
      setNewSessionNewBranch,
      setPaletteOpen,
      setKeyboardHelpOpen,
      setGridView,
      setOpenSessionKey,
      setOpenProjectId,
      setSelectedProjectId,
      setShotProjectTab,
      setShotHistoryTab,
      refreshSessions,
      refreshProjects,
      setView,
      projects,
      setCrashTest,
      sessions,
      setPrPanelRequest,
      openSessionByKey,
      pushToast,
      setJiraSetupPreview,
      setInboxOpen,
      setChiefMode,
      setOpenTabs,
      setPeekTicket,
      replaceTabLayout,
      setSetupOpen,
      theme
    })
  }, [
    sessions,
    theme,
    projects,
    pushToast,
    refreshSessions,
    refreshProjects,
    setOpenTabs,
    openSessionByKey,
    replaceTabLayout,
    setInboxOpen
  ])

  // Accepts an optional target session — the sessions list's own per-row
  // overflow menu acts on the row it's attached to, not whichever session
  // happens to be "current" (open or last-opened); every other call site
  // (palette, keyboard shortcut) omits it and keeps acting on currentSession.
  const handleOpenInIde = useCallback(
    async (target?: LiveSession) => {
      const session = target ?? currentSession
      if (!session?.record) {
        pushToast('No session selected to open.')
        return
      }
      const result = await openSessionInIde(session.record.id)
      if (!result.ok) pushToast(result.error ?? 'Couldn’t open it in your editor.')
    },
    [currentSession, pushToast]
  )

  const handleInstallHooks = useCallback(async () => {
    const result = await installHooks()
    pushToast(result.ok ? 'Hooks installed.' : (result.error ?? 'Failed to install hooks.'))
  }, [pushToast])

  const handleOpenDataFolder = useCallback(async () => {
    const error = await openDataFolder()
    if (error) pushToast(error)
  }, [pushToast])

  // The first click on Sessions returns you to the session you were in; a
  // second, while you're in it, goes up to the list — the same for a
  // project page under Projects. A click on where you already are should
  // still do something, and "up a level" is the only thing it can mean.
  const handleSelectView = useCallback(
    (next: MainView) => {
      if (next === view) {
        if (next === 'sessions') setOpenSessionKey(null)
        if (next === 'projects') setOpenProjectId(null)
        return
      }
      setView(next)
    },
    [view]
  )

  const handleSelectProject = useCallback((projectId: string) => {
    setSelectedProjectId(projectId)
    setView('projects')
  }, [])

  // The Sessions view's own left rail (ProjectRail, not the Projects tab
  // above) — selecting a project there means "show that project's sessions,"
  // everywhere else in the app. Setting the filter alone used to leave a
  // stale SessionDetail or GridView on screen (openSessionKey/gridView both
  // sit ahead of the plain filtered list in the view switch below), so the
  // click looked like it did nothing. Clearing both here — for "All", a
  // named project, or the project you're already filtered to — always drops
  // back onto the filtered SessionsScreen.
  // The bell: every unread session, whatever filter or project you had on.
  const handleShowUnread = useCallback(() => {
    setUnreadOnly(true)
    setStatusFilter([])
    setSelectedProjectId(null)
    setOpenSessionKey(null)
    setGridView(false)
    setView('sessions')
  }, [setUnreadOnly, setStatusFilter])

  // The sidebar's "N sessions need you": the list, filtered to them.
  const handleShowNeedsYou = useCallback(() => {
    setUnreadOnly(false)
    setStatusFilter(['needs_attention', 'done'])
    setSelectedProjectId(null)
    setOpenSessionKey(null)
    setGridView(false)
    setView('sessions')
  }, [setUnreadOnly, setStatusFilter])

  const handleSelectRailProject = useCallback((projectId: string | null) => {
    // Picking a project is an explicit "show me this instead", so it clears the
    // attention filter rather than silently intersecting with it.
    setSelectedProjectId(projectId)
    setOpenSessionKey(null)
    setGridView(false)
  }, [])

  // J / K: move keyboard focus through the sessions on screen, in the order
  // you see them — list rows, grid cards, Home's cards — and Enter opens the
  // focused one (every session item already opens on Enter). This used to
  // move an invisible index into the unsorted session array, so the "next"
  // session was whichever came next in memory, and nothing showed which.
  const moveSessionFocus = useCallback(
    (delta: number) => {
      if (paletteOpen || keyboardHelpOpen || setupOpen || showNewSessionForm) return
      // With the Inbox tray open, J and K walk its rows and nothing behind it.
      const scope = document
      const items = [
        ...scope.querySelectorAll<HTMLElement>('[data-session-item], [data-nav-item]')
      ].filter((el) => el.offsetParent !== null && !el.closest('[aria-hidden="true"]'))
      if (items.length === 0) return
      const current = items.indexOf(document.activeElement as HTMLElement)
      const next =
        current === -1
          ? delta > 0
            ? 0
            : items.length - 1
          : Math.min(Math.max(current + delta, 0), items.length - 1)
      items[next].focus()
      items[next].scrollIntoView({ block: 'nearest' })
      // Say so directly too: focus events wait while the window is in the
      // background, and a list's open panel follows this (Backlog's peek).
      items[next].dispatchEvent(new CustomEvent('cr:nav-focus', { bubbles: true }))
    },
    [paletteOpen, keyboardHelpOpen, setupOpen, showNewSessionForm]
  )

  useKeyboardMap({
    'close-tab': closeTabOrWindow,
    palette: () => setPaletteOpen(true),
    projects: () => setView('projects'),
    sessions: () => setView('sessions'),
    inbox: () => setInboxOpen(true),
    chief: () => setChiefMode((m) => (m === 'closed' ? 'panel' : 'closed')),
    'new-session': () => setShowNewSessionForm(true),
    'open-ide': handleOpenInIde,
    grid: () => {
      setView('sessions')
      setOpenSessionKey(null)
      setGridView((v) => !v)
    },
    back: () => travelTo(-1),
    forward: () => travelTo(1),
    'next-tab': () => stepTab(1),
    'prev-tab': () => stepTab(-1),
    // ⌘9 is the last tab however many there are, as in a browser.
    'jump-tab': (index) => {
      const target =
        index === 8 ? visibleTabSessions[visibleTabSessions.length - 1] : visibleTabSessions[index]
      if (target) openSessionByKey(target.key)
    },
    // The composer; the session it starts opens as a tab of its own, next to
    // the one you were on (see the tab effect).
    'new-tab': () => setShowNewSessionForm(true),
    'home-tab': goToSessionsList,
    'toggle-sidebar': () => {
      // No rail on this view, so nothing to toggle — flipping the flag here
      // would just surprise the user the next time they opened Sessions.
      if (view !== 'sessions' && view !== 'backlog' && view !== 'artifacts' && view !== 'chief')
        return
      toggleSidebar()
    },
    help: () => setKeyboardHelpOpen((v) => !v),
    settings: () => setView('settings'),
    'move-down': () => {
      if (view === 'chief') return
      if (!stepPeek(1)) moveSessionFocus(1)
    },
    'move-up': () => {
      if (view === 'chief') return
      if (!stepPeek(-1)) moveSessionFocus(-1)
    }
  })

  // The chief's provider wraps the tree without re-indenting it, so the diff
  // stays small and the layout code below keeps its blame.
  // prettier-ignore
  return (
    <ChiefContext.Provider value={chiefUiWithTickets}>
    <QueueContext.Provider value={queueState}>
    <TabLayoutContext.Provider value={tabLayout.layout}>
      <div
        className="app-root"
        data-shell-size={shellSize}
        ref={appRootRef}
        style={
          {
            '--ticket-dock-width': ticketDocked ? `${ticketWidth + TICKET_GAP}px` : '0px'
          } as React.CSSProperties
        }
      >
        <AppShell
          view={view}
          onSelectView={handleSelectView}
          sessions={sessions}
          inboxUnread={chiefUi.inboxUnread}
          size={shellSize}
          onOpenPalette={() => setPaletteOpen(true)}
          onOpenSettings={() => setView('settings')}
          onOpenDataFolder={handleOpenDataFolder}
          onNewSession={() => setShowNewSessionForm(true)}
          inboxOpen={false}
          onToggleInbox={() => setInboxOpen(true)}
          chiefWaiting={queueState.queue.needs.length}
          chiefOpen={chiefMode !== 'closed'}
          onToggleChief={() => setChiefMode((m) => (m === 'closed' ? 'panel' : 'closed'))}
          chiefDockAvailable={view === 'home' && chiefDockDocked}
          chiefDockHidden={chiefDockCollapsed}
          onToggleChiefDock={() => setChiefDockCollapsed(!chiefDockCollapsed)}
          onToggleSidebar={toggleSidebar}
          sidebarHidden={sidebarHidden}
          sidebarAvailable={view === 'sessions' || view === 'artifacts' || hostedSidebar}
          onViewSessions={() => {
            setView('sessions')
            setOpenProjectId(null)
            setSelectedProjectId(null)
          }}
          onToggleGridView={() => {
            setView('sessions')
            setOpenSessionKey(null)
            setGridView((v) => !v)
          }}
          gridViewActive={gridView}
          onOpenKeyboardHelp={() => setKeyboardHelpOpen(true)}
        />

        <ArtifactLibraryProvider active={view === 'artifacts'}>
          <ChiefDockContext.Provider value={chiefDockValue}>
          <SidebarSlotContext.Provider value={sidebarSlotValue}>
            <TicketDockContext.Provider value={ticketDockValue}>
              <div className="app-layout">
                {/* The sidebar sits on the window frame, not on a card over it.
                Hiding it slides it shut and the main panel grows into the
                space; it stays mounted so it can slide back. */}
                {(view === 'artifacts' || view === 'sessions' || hostedSidebar) && (
                  <div
                    className={
                      sidebarHidden ? 'sidebar-column sidebar-column--hidden' : 'sidebar-column'
                    }
                    style={{ flexBasis: sidebarHidden ? 0 : `${shownSidebarWidth}px` }}
                    inert={sidebarHidden || undefined}
                    aria-hidden={sidebarHidden || undefined}
                    data-sidebar
                  >
                    <div className="sidebar-column-inner" style={{ width: `${shownSidebarWidth}px` }}>
                      {view === 'backlog' ||
                      view === 'settings' ||
                      view === 'projects' ||
                      view === 'chief' ? (
                        <div className="sidebar-slot" ref={setSidebarSlot} />
                      ) : view === 'artifacts' ? (
                        <ArtifactsRail />
                      ) : (
                        <ProjectRail
                          projects={projects}
                          sessions={sessions}
                          selectedProjectId={selectedProjectId}
                          onSelectProject={handleSelectRailProject}
                          onProjectsChanged={refreshProjects}
                          onNewSession={() => setShowNewSessionForm(true)}
                          onOpenSession={openSessionFrom}
                          openSessionKey={openSessionKey}
                          onShowNeedsYou={handleShowNeedsYou}
                          openTabs={{
                            tabs: tabSessions,
                            activeKey: openSession?.key ?? null,
                            homeUnread: sessions.filter((s) => s.unread).length,
                            onHome: goToSessionsList,
                            onSelect: openSessionByKey,
                            onClose: closeTab,
                            onReorder: reorderTabs,
                            tabLayout
                          }}
                          tabsPlace={tabsPlace}
                        />
                      )}
                      <div
                        className="sidebar-resize-handle"
                        onPointerDown={startSidebarResize}
                        onDoubleClick={() =>
                          onChief
                            ? setChiefSidebarWidth(CHIEF_SIDEBAR_DEFAULT)
                            : setSidebarWidth(SIDEBAR_DEFAULT)
                        }
                        role="separator"
                        aria-orientation="vertical"
                        aria-label="Resize sidebar"
                      />
                    </div>
                  </div>
                )}

                {/* Names the screen actually on show. The shot harness reports this
            back to main, so a capture of the wrong screen is visible in the
            run output rather than only in the image. */}
                <div className="main-pane" data-screen={view}>
                  <ScreenBoundary
                    screen={openSessionKey ? 'session' : view}
                    resetKey={`${view}:${openSessionKey ?? ''}`}
                    onReload={() => {
                      setCrashTest(false)
                      refreshSessions()
                    }}
                  >
                    <ViewRouter
                      crashTest={crashTest}
                      view={view}
                      setOpenSessionKey={setOpenSessionKey}
                      setGridView={setGridView}
                      setView={setView}
                      refreshSessions={refreshSessions}
                      openSessionInGroup={openSessionInGroup}
                      sessions={sessions}
                      openSessionFrom={openSessionFrom}
                      pushToast={pushToast}
                      setComposerSeed={setComposerSeed}
                      setShowNewSessionForm={setShowNewSessionForm}
                      openPeek={openPeek}
                      jiraSetupPreview={jiraSetupPreview}
                      sidebarHidden={sidebarHidden}
                      sidebarWidth={shownSidebarWidth}
                      openSessionByKey={openSessionByKey}
                      openTicket={openTicket}
                      clearOpenTicket={clearOpenTicket}
                      reviewQueue={reviewQueue}
                      openBranch={openBranch}
                      theme={theme}
                      setSetupOpen={setSetupOpen}
                      openProjectId={openProjectId}
                      projects={projects}
                      setOpenProjectId={setOpenProjectId}
                      refreshProjects={refreshProjects}
                      shotProjectTab={shotProjectTab}
                      shotHistoryTab={shotHistoryTab}
                      branchRequest={branchRequest}
                      setNewSessionProjectId={setNewSessionProjectId}
                      setNewSessionNewBranch={setNewSessionNewBranch}
                      tabsPlace={tabsPlace}
                      tabSessions={tabSessions}
                      openSession={openSession}
                      goToSessionsList={goToSessionsList}
                      handleShowUnread={handleShowUnread}
                      closeTab={closeTab}
                      closeOtherTabs={closeOtherTabs}
                      closeTabsToRight={closeTabsToRight}
                      reorderTabs={reorderTabs}
                      tabLayout={tabLayout}
                      closeTabGroup={closeTabGroup}
                      closeTabs={closeTabs}
                      reopenableKey={reopenableKey}
                      reopenClosedTab={reopenClosedTab}
                      gridView={gridView}
                      selectedProjectId={selectedProjectId}
                      unreadOnly={unreadOnly}
                      setUnreadOnly={setUnreadOnly}
                      statusFilter={statusFilter}
                      setStatusFilter={setStatusFilter}
                      setPrPanelRequest={setPrPanelRequest}
                      setSelectedProjectId={setSelectedProjectId}
                      handleOpenInIde={handleOpenInIde}
                      peekTicket={peekTicket}
                      setPeekTicket={setPeekTicket}
                      prPanelRequest={prPanelRequest}
                    />
                  </ScreenBoundary>
                </div>

                {/* The ticket column: the mirror of the sidebar, on the window
              frame. A ticket panel draws into the slot (TicketDock); with none
              open the column takes no room. */}
                <div
                  className="ticket-column"
                  style={{ flexBasis: ticketDocked ? `${ticketWidth + TICKET_GAP}px` : 0 }}
                  data-ticket-column={ticketDocked ? 'docked' : 'closed'}
                >
                  {ticketDocked && (
                    <div
                      className="ticket-resize-handle"
                      onPointerDown={startTicketResize}
                      onDoubleClick={() => {
                        setTicketWidthPref(TICKET_DEFAULT)
                        try {
                          localStorage.setItem('cr:ticket-width', String(TICKET_DEFAULT))
                        } catch {
                          /* see above */
                        }
                      }}
                      role="separator"
                      aria-orientation="vertical"
                      aria-label="Resize ticket"
                    />
                  )}
                  <div className="ticket-slot" ref={setTicketSlot} />
                </div>

                {/* The chief column: Home's docked chief, folded to a strip when hidden. */}
                <div
                  className="chief-column"
                  style={{ flexBasis: chiefDockBasis }}
                  data-chief-column={
                    !chiefDockDocked ? 'closed' : chiefDockCollapsed ? 'collapsed' : 'docked'
                  }
                >
                  {chiefDockDocked && !chiefDockCollapsed && (
                    <div
                      className="chief-resize-handle"
                      onPointerDown={startChiefDockResize}
                      onDoubleClick={() => {
                        setChiefDockPref(chiefDockDefault)
                        void setAppSettings({ chiefDockWidth: chiefDockDefault })
                      }}
                      role="separator"
                      aria-orientation="vertical"
                      aria-label="Resize chief"
                      data-chief-resize
                    />
                  )}
                  {chiefDockDocked && chiefDockCollapsed && (
                    <button
                      type="button"
                      className="chief-strip"
                      data-chief-strip
                      aria-label="Show chief"
                      onClick={() => setChiefDockCollapsed(false)}
                    >
                      <span className="chief-strip-count" data-chief-strip-count>
                        {chiefFeed.waiting}
                      </span>
                      <span className="chief-strip-label">Chief</span>
                    </button>
                  )}
                  <div
                    className="chief-slot"
                    ref={setChiefDockSlot}
                    hidden={chiefDockCollapsed}
                  />
                </div>
              </div>
              {/* A ticket's panel over whatever's on screen: a session's ticket, or
          one from Home. The Backlog shows its own. */}
              {peekTicket && view !== 'backlog' && (
                <BacklogScreen
                  panelOnly
                  sessions={sessions}
                  pushToast={pushToast}
                  // Opening a session from the panel means leaving the ticket:
                  // close the panel, or it sits over the session you asked for.
                  onOpenSession={(key) => {
                    setPeekTicket(null)
                    openSessionByKey(key)
                  }}
                  openTicket={peekTicket}
                  stepKeys={peekList}
                  onStepTo={setPeekTicket}
                  onPanelClose={() => setPeekTicket(null)}
                  onExpand={(key) => {
                    setPeekTicket(null)
                    setOpenTicket(key)
                    setOpenSessionKey(null)
                    setGridView(false)
                    setView('backlog')
                  }}
                  onStartSession={(seed) => {
                    setPeekTicket(null)
                    setComposerSeed(seed)
                    setShowNewSessionForm(true)
                  }}
                />
              )}
            </TicketDockContext.Provider>
          </SidebarSlotContext.Provider>
          </ChiefDockContext.Provider>
        </ArtifactLibraryProvider>

        {(() => {
          const live = reviewSheetId
            ? sessions.find((s) => s.record?.id === reviewSheetId)
            : undefined
          if (!live?.record) return null
          return (
            <SessionSheet
              session={live}
              projectName={projects.find((p) => p.id === live.record?.projectId)?.name ?? ''}
              onClose={() => setReviewSheetId(null)}
              onOpenSession={openSessionByKey}
              onSessionsChanged={refreshSessions}
              pushToast={pushToast}
            />
          )
        })()}

        {chiefMode !== 'closed' && (
          <ChiefPanel variant={chiefMode === 'max' ? 'max' : 'overlay'} />
        )}

        {(() => {
          const card = sessions.find((s) => s.key === externalCardKey)
          if (!card) return null
          const title = card.record?.title ?? card.agentName ?? card.cwd
          const attach = card.backgroundAgentId ? `claude attach ${card.backgroundAgentId}` : null
          return (
            <Modal
              title={title}
              icon="Terminal"
              width={520}
              onClose={() => setExternalCardKey(null)}
            >
              <div className="cr-external-card">
                <Badge status={card.status} variant="bare" />
                <p className="cr-external-card-path">{card.cwd}</p>
                <p>
                  {card.backgroundAgentId
                    ? 'A background agent, with no terminal of its own. Attach to it from any terminal to pick it up.'
                    : 'Running in a terminal Control Room didn’t start, so there’s no terminal to show here. Switch to that terminal to use it.'}
                </p>
                {attach && <code className="cr-external-card-command">{attach}</code>}
                <div className="cr-external-card-actions">
                  {attach && (
                    <Button
                      variant="outlined"
                      onClick={() => {
                        void navigator.clipboard.writeText(attach)
                        pushToast('Copied')
                      }}
                    >
                      Copy command
                    </Button>
                  )}
                  <Button variant="filled" onClick={() => setExternalCardKey(null)}>
                    Done
                  </Button>
                </div>
              </div>
            </Modal>
          )
        })()}

        {showNewSessionForm && (
          <Modal
            title={composerSeed ? composerSeed.title : 'New session'}
            icon="Plus"
            // 880: room to read a pasted ticket without a narrow column, and
            // for the chip row underneath (project, run location, branch) not
            // to wrap. The modal never asks for more than the window has.
            width={880}
            onClose={() => {
              setShowNewSessionForm(false)
              setNewSessionProjectId(null)
              setNewSessionNewBranch(false)
              setComposerSeed(null)
              setPaletteBranchSeed(null)
            }}
          >
            <HomeScreen
              variant="sheet"
              initialProjectId={
                composerSeed
                  ? (repoForJiraProject[composerSeed.jiraProject] ?? newSessionProjectId)
                  : (paletteBranchSeed?.projectId ?? newSessionProjectId)
              }
              initialPrompt={composerSeed?.prompt}
              initialBranch={composerSeed?.branch}
              initialRunBranch={paletteBranchSeed?.branch}
              initialNewBranch={newSessionNewBranch}
              initialTitle={composerSeed?.title}
              ticketKey={composerSeed?.issueKey}
              onSessionCreated={(record, group) => {
                // Next time, an issue from this Jira project starts in this repo.
                if (composerSeed?.jiraProject) {
                  setRepoForJiraProject({
                    ...repoForJiraProject,
                    [composerSeed.jiraProject]: record.projectId
                  })
                }
                setComposerSeed(null)
                setPaletteBranchSeed(null)
                setShowNewSessionForm(false)
                setNewSessionProjectId(null)
                setNewSessionNewBranch(false)
                refreshSessions()
                openSessionInGroup(`record:${record.id}`, group)
                // The sheet closing and a screen changing underneath is not, on its
                // own, confirmation that anything happened. Say so.
                pushToast(`Starting: ${record.title}`, { tone: 'success' })
              }}
            />
          </Modal>
        )}

        {chiefFeed.proposals.cleanupNode}
        <CommandPalette
          open={paletteOpen}
          onClose={() => setPaletteOpen(false)}
          sessions={sessions}
          projects={projects}
          onSelectSession={openSessionByKey}
          openTabKeys={tabSessions.map((s) => s.key)}
          onReopenClosedTab={reopenableKey ? reopenClosedTab : undefined}
          onSelectProject={handleSelectProject}
          onOpenInBackground={openInBackground}
          onSeeChanges={(recordId) => {
            if (!openBranch(recordId)) setView('chief')
          }}
          onCloseTab={closeTab}
          currentThemeId={theme.themeId}
          onSelectTheme={theme.setTheme}
          onPreviewTheme={theme.previewTheme}
          onNewSession={() => setShowNewSessionForm(true)}
          onOpenInIde={handleOpenInIde}
          onInstallHooks={handleInstallHooks}
          onOpenSettings={() => setView('settings')}
          onOpenInbox={() => setInboxOpen(true)}
          onOpenDataFolder={handleOpenDataFolder}
          onOpenSetup={() => setSetupOpen(true)}
          onOpenKeyboardHelp={() => setKeyboardHelpOpen(true)}
          onToggleGrid={() => {
            setView('sessions')
            setOpenSessionKey(null)
            setGridView((v) => !v)
          }}
          gridViewActive={gridView}
          onAskChiefTicket={(text) => {
            // The chief's own reply path, so the draft appears in its panel.
            setPaletteOpen(false)
            setChiefMode((m) => (m === 'closed' ? 'panel' : m))
            void chiefFeed.submit(text)
          }}
          onSelectTicket={(key) => {
            // Same path as a session header's ticket pill (onOpenTicket below).
            setOpenTicket(key)
            setOpenSessionKey(null)
            setGridView(false)
            setView('backlog')
          }}
          onSelectBranch={(projectId, branch) => {
            setPaletteBranchSeed({ projectId, branch })
            setShowNewSessionForm(true)
          }}
        />

        {keyboardHelpOpen && <KeyboardHelp onClose={() => setKeyboardHelpOpen(false)} />}
        {setupOpen && <SetupDialog onClose={() => setSetupOpen(false)} />}

        <ToastStack controller={toastController} />
      </div>
    </TabLayoutContext.Provider>
    </QueueContext.Provider>
    </ChiefContext.Provider>
  )
}

export default App

/** Throws when rendered: the check's way to crash a screen on purpose. */
