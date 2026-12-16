import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { OPEN_SETTINGS_EVENT } from './lib/openSettings'
import type { PrPanelTarget } from './components/prPanelTarget'
import type { LiveSession } from '../../main/store/types'
import ProjectRail from './screens/ProjectRail'
import ProjectsListScreen from './screens/ProjectsListScreen'
import ProjectDetail from './screens/ProjectDetail'
import SessionsScreen, { type StatusFilterId } from './screens/SessionsScreen'
import GridView from './screens/GridView'
import SettingsScreen from './screens/SettingsScreen'
import SessionDetail from './screens/SessionDetail'
import HomeScreen from './screens/HomeScreen'
import { Modal, Badge, Button } from './components/primitives'
import ToastStack from './components/ToastStack'
import InboxTray from './screens/InboxPanel'
import { useInbox } from './state/useInbox'
import { ChiefContext, useChief, type ChiefUi } from './state/useChief'
import ChiefPanel from './screens/ChiefPanel'
import { ChiefDockContext } from './components/chiefDockContext'
import { applyPreset, PRESETS } from '../../main/homeGrid'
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
  listProjects,
  linkSessionToTicket,
  listSessions,
  createSession,
  setAppSettings,
  unarchiveSession,
  onCloseTabShortcut,
  closeWindow,
  acknowledgeSession,
  saveDay,
  addChiefMessage,
  askChief
} from './api'
import SessionTabs from './components/SessionTabs'
import ScreenBoundary from './components/ScreenBoundary'
import BacklogScreen, { type ComposerSeed } from './screens/BacklogScreen'
import ArtifactsScreen from './screens/ArtifactsScreen'
import ChiefScreen from './screens/ChiefScreen'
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
import { initShotListener, registerShotScreen, registerShotReset } from './dev/shot'
import { DEFAULT_TERMINAL_FONT_SIZE } from './state/terminalLook'
// Test and gallery code loads only when a check or the gallery asks for it,
// so the app people use doesn't carry it.
const PrimitivesGallery = lazy(() => import('./dev/PrimitivesGallery'))
import { useThemeProvider } from './theme/ThemeProvider'
import { useChatAppearance } from './state/useChatAppearance'
import { getTheme } from './theme/themes'
import { useKeyboardMap, isShortcutMod } from './keyboard'
import { SetupDialog } from './components/SetupDialog'
import { requestOpenFile } from './screens/tabs/openFileBus'

// Sidebar geometry. The floor is the narrowest the longest project name stays
// readable at; the ceiling stops the rail eating a window it is only a filter
// for.
const SIDEBAR_MIN = 180
const SIDEBAR_MAX = 420
const SIDEBAR_DEFAULT = 260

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
  const [inboxOpen, setInboxOpen] = useState(false)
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
    (view === 'backlog' || view === 'settings' || view === 'projects') && sidebarClaims > 0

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
  const startSidebarResize = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    event.preventDefault()
    const handle = event.currentTarget
    handle.setPointerCapture(event.pointerId)
    const startX = event.clientX
    const startWidth = handle.parentElement?.getBoundingClientRect().width ?? SIDEBAR_DEFAULT
    // The sidebar slides when it hides; while you drag it, it follows the pointer.
    document.documentElement.dataset.sidebarResizing = '1'

    const onMove = (move: PointerEvent): void => {
      const next = Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, startWidth + move.clientX - startX))
      setSidebarWidth(next)
    }
    const onUp = (): void => {
      delete document.documentElement.dataset.sidebarResizing
      handle.releasePointerCapture(event.pointerId)
      handle.removeEventListener('pointermove', onMove)
      handle.removeEventListener('pointerup', onUp)
      setSidebarWidth((width) => {
        try {
          localStorage.setItem('cr:sidebar-width', String(width))
        } catch {
          /* see above */
        }
        return width
      })
    }
    handle.addEventListener('pointermove', onMove)
    handle.addEventListener('pointerup', onUp)
  }, [])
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
  // "Manage…" links (snippets menu, Home templates) open a Settings section.
  useEffect(() => {
    const go = (): void => setView('settings')
    window.addEventListener(OPEN_SETTINGS_EVENT, go)
    return () => window.removeEventListener(OPEN_SETTINGS_EVENT, go)
  }, [])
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
  useEffect(() => {
    seeChangesRef.current = (id) => {
      if (!openBranch(id)) setView('chief')
    }
  })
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
    openSession: (item) => {
      chiefFeed.markHandled([item.id])
      setChiefMode('closed')
      const live = sessionForFeed(item)
      if (live) openSessionByKey(live.key)
      else if (item.sessionId) openSessionByKey(`record:${item.sessionId}`)
    },
    openReview: (item) => {
      setChiefMode('closed')
      // A feed item names its session: open that branch. Without one, the list.
      if (item?.sessionId && openBranch(item.sessionId)) return
      setView('chief')
    },
    inboxUnread: inbox.view.unread,
    openInbox: () => {
      setChiefMode('closed')
      setInboxOpen(true)
    }
  }

  // A session menu that made a new session (Fork) asks for it to open.
  useEffect(() => {
    const onOpen = (e: Event): void => {
      const key = (e as CustomEvent<string>).detail
      if (typeof key !== 'string') return
      refreshSessions()
      openSessionByKey(key)
    }
    window.addEventListener('cr:open-session', onOpen)
    return () => window.removeEventListener('cr:open-session', onOpen)
  }, [openSessionByKey, refreshSessions])

  // A session's own menu or header asks to see its changes.
  useEffect(() => {
    const onSee = (e: Event): void => {
      const id = (e as CustomEvent<string>).detail
      if (typeof id !== 'string') return
      setChiefMode('closed')
      openBranch(id)
    }
    window.addEventListener('cr:see-changes', onSee)
    return () => window.removeEventListener('cr:see-changes', onSee)
  }, [openBranch])

  // A file dropped anywhere that doesn't take one would otherwise load that
  // file in place of the app — Electron's default for a drop. Places that do
  // take drops (the terminal, Home's composer) handle it themselves first.
  useEffect(() => {
    const stop = (e: DragEvent): void => e.preventDefault()
    window.addEventListener('dragover', stop)
    window.addEventListener('drop', stop)
    return () => {
      window.removeEventListener('dragover', stop)
      window.removeEventListener('drop', stop)
    }
  }, [])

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
  useEffect(
    () =>
      onCloseTabShortcut(() => {
        if (openSessionKey && view === 'sessions') closeTab(openSessionKey)
        else void closeWindow()
      }),
    [openSessionKey, view, closeTab]
  )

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
      const mod = isShortcutMod(e)
      if (mod && e.shiftKey && e.key.toLowerCase() === 't') {
        e.preventDefault()
        e.stopPropagation()
        reopenClosedTab()
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [reopenableKey, reopenClosedTab])

  // Dev-only: `npm run shot -- <screen> <theme>` drives this to reach a
  // screen without clicking through the app by hand. Outside a shot run this
  // returns at once: the dev:* handlers only exist in that run, so calling
  // them from the installed app just logs a rejected promise.
  useEffect(() => {
    if (!window.api.isShotMode) return
    // Runs before every screen in a batch, so none of them inherits what the
    // last one left open. Closing the session detail and the New session
    // modal unmounts them, which is what clears the menu and dialog state
    // living inside those components — there is nothing to reach in here.
    registerShotReset(async () => {
      setShowNewSessionForm(false)
      setNewSessionProjectId(null)
      setNewSessionNewBranch(false)
      setPaletteOpen(false)
      setKeyboardHelpOpen(false)
      setGridView(false)
      setOpenSessionKey(null)
      setOpenProjectId(null)
      setSelectedProjectId(null)
      setShotProjectTab(undefined)
      setShotHistoryTab(undefined)
      // The terminal-font-size shot leaves 17px behind on purpose, so the
      // capture can be compared against the same crop at the default. Reset
      // it here rather than in that screen, or a batch run photographs every
      // later terminal at the wrong size.
      await setAppSettings({
        terminalFontSize: DEFAULT_TERMINAL_FONT_SIZE,
        homeLayout: 'document',
        homeLook: 'standard',
        homeChief: true,
        homeGrid: []
      })
      // Sessions arrive on a 2s poll, so a shot taken straight after boot
      // caught an empty list and captured "No sessions yet" over a fixture
      // with seven in it. Wait for real data before any screen sets up.
      await refreshSessions()
      await refreshProjects()
      // Let React commit the unmounts before the screen sets itself up, or
      // the reset and the setup land in one batch and cancel each other out.
      await new Promise((resolve) => setTimeout(resolve, 50))
    })
    registerShotScreen('home', () => {
      setView('home')
      setOpenProjectId(null)
      setOpenSessionKey(null)
      setPaletteOpen(false)
    })
    // The day with something on it: an earlier day to carry over, and lines in
    // each status. 'home-day-hover' also points at the second line.
    const seedDay = async (): Promise<void> => {
      const d = new Date()
      const pad = (n: number): string => String(n).padStart(2, '0')
      const key = (x: Date): string =>
        `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())}`
      const line = (
        id: string,
        text: string,
        over: Record<string, unknown> = {}
      ): Record<string, unknown> => ({
        id,
        text,
        done: false,
        sessionIds: [],
        createdAt: 1,
        ...over
      })
      await saveDay(key(new Date(d.getFullYear(), d.getMonth(), d.getDate() - 1)), {
        lines: [
          line('y1', 'Review the retry PR', { ticketKey: 'PROJ-102' }),
          line('y2', 'Plan the cycle')
        ],
        notes: ''
      } as never)
      await saveDay(key(d), {
        lines: [
          line('t1', 'Fix the export timeout', { ticketKey: 'PROJ-101', done: true, doneAt: 2 }),
          line('t2', 'Answer the schema question', { sessionIds: ['fixture-rec-waiting'] }),
          line('t3', 'Roll the nightly job back', { sessionIds: ['fixture-rec-errored'] }),
          line('t4', 'Draft the migration plan', { sessionIds: ['fixture-rec-working'] }),
          line('t5', 'Wrap up the docs', { sessionIds: ['fixture-rec-done'] }),
          line('t6', 'Call the vendor about the invoice')
        ],
        notes: 'Standup at 10. Ask Sam about the retry budget.'
      } as never)
    }
    registerShotScreen('home-day', async () => {
      await seedDay()
      setView('sessions')
      await new Promise((r) => setTimeout(r, 100))
      setView('home')
      setOpenProjectId(null)
      setOpenSessionKey(null)
      setPaletteOpen(false)
      await new Promise((r) => setTimeout(r, 600))
    })
    // Home with the chief docked, in the Terminal look, and as a grid with the
    // Planner preset. Each seeds a few chief messages so the panel is not empty.
    const seedChief = async (): Promise<void> => {
      const invoke = (
        window as unknown as { api: { invoke: (c: string, ...a: unknown[]) => Promise<unknown> } }
      ).api.invoke
      const at = Date.now()
      const row = (
        id: string,
        kind: string,
        title: string,
        detail: string,
        age: number,
        extra: Record<string, unknown> = {}
      ): unknown => ({
        id,
        kind,
        at: Math.max(at - age, new Date(new Date().setHours(0, 0, 0, 0)).getTime() + 1000),
        title,
        detail,
        sessionKey: null,
        sessionId: null,
        url: null,
        ticketKey: null,
        prNumber: null,
        read: false,
        cleared: false,
        ...extra
      })
      const pr = (n: number, age: number): unknown =>
        row(`shot-pr-${n}`, 'pr', `Pull request ${n}`, 'Checks passing', age, {
          url: `https://github.com/example/app/pull/${n}`,
          prNumber: n,
          sessionId: 'fixture-rec-ready',
          prReview: 'approved',
          prChecks: 'passing'
        })
      await invoke(
        'dev:inbox-seed',
        [
          row(
            'shot-q',
            'question',
            'Waiting session',
            'Which table should the export read from?',
            12 * 60_000,
            { sessionId: 'fixture-rec-waiting' }
          ),
          row(
            'shot-e',
            'failed',
            'Errored session',
            'dbt build exited with code 1: column refund_amt does not exist',
            40 * 60_000
          ),
          pr(1654, 90 * 60_000),
          pr(1655, 89 * 60_000),
          pr(1656, 88 * 60_000),
          pr(1659, 87 * 60_000),
          row('shot-h', 'question', 'Grants', 'Run passed?', 3 * 3600_000, { read: true })
        ],
        null
      ).catch(() => null)
    }
    const showHome = async (settle = 700): Promise<void> => {
      await seedDay()
      await seedChief()
      setView('sessions')
      await new Promise((r) => setTimeout(r, 100))
      setView('home')
      setOpenProjectId(null)
      setOpenSessionKey(null)
      setPaletteOpen(false)
      await new Promise((r) => setTimeout(r, settle))
    }
    registerShotScreen('home-dock', () => showHome())
    // The docked chief with four proposals (a reply, a fix, two merges in order, a ship),
    // and the same with a brief on top.
    const seedProposals = async (): Promise<void> => {
      const invoke = (
        window as unknown as { api: { invoke: (c: string, ...a: unknown[]) => Promise<unknown> } }
      ).api.invoke
      await seedDay()
      await setAppSettings({ chiefProposals: true, homeChief: true })
      await invoke('dev:proposals-reset')
      await invoke('inbox:clearAll')
      const readme = (await invoke(
        'files:read',
        'fixture-project',
        'fixture-rec-done',
        'README.md'
      )) as { content?: string }
      await invoke(
        'files:write',
        'fixture-project',
        'fixture-rec-done',
        'README.md',
        `${readme.content ?? ''}shot change\n`
      )
      const at = Date.now()
      const row = (id: string, over: Record<string, unknown>): unknown => ({
        id,
        kind: 'pr',
        at: at - 30 * 60_000,
        title: 'Row',
        detail: '',
        sessionKey: null,
        sessionId: null,
        url: null,
        ticketKey: null,
        prNumber: null,
        read: false,
        cleared: false,
        ...over
      })
      const pr = (n: number, session: string, age: number, over = {}): unknown =>
        row(`pp-${n}`, {
          title: `Pull request ${n}`,
          detail: 'Checks passing',
          at: Math.max(at - age, new Date(new Date().setHours(0, 0, 0, 0)).getTime() + 1000),
          url: `https://github.com/example/app/pull/${n}`,
          prNumber: n,
          sessionId: session,
          prReview: 'approved',
          prChecks: 'passing',
          ...over
        })
      await invoke(
        'dev:chat-reply',
        'fixture-idle',
        'Merge #1659 then #1660: 1660 reads the table 1659 adds.'
      )
      await invoke(
        'dev:inbox-seed',
        [
          row('pp-q', {
            kind: 'question',
            title: 'Waiting session',
            detail: 'Can you edit ~/.claude.json, or should I?',
            at: Math.max(
              at - 12 * 60_000,
              new Date(new Date().setHours(0, 0, 0, 0)).getTime() + 1000
            ),
            sessionId: 'fixture-rec-waiting'
          }),
          pr(641, 'fixture-rec-errored', 40 * 60_000, {
            title: 'Errored session',
            detail: 'Checks failing',
            prChecks: 'failing',
            prReview: null
          }),
          pr(1660, 'fixture-rec-data-working', 90 * 60_000),
          pr(1659, 'fixture-rec-idle', 80 * 60_000),
          row('pp-fin', {
            kind: 'finished',
            title: 'Done session',
            detail: 'Finished its turn',
            at: Math.max(
              at - 20 * 60_000,
              new Date(new Date().setHours(0, 0, 0, 0)).getTime() + 1000
            ),
            sessionId: 'fixture-rec-done'
          })
        ],
        null
      )
      await invoke('dev:seed-prompt', {
        session_id: 'fixture-waiting',
        tool_name: 'AskUserQuestion',
        tool_input: {
          questions: [
            {
              question: 'Can you edit ~/.claude.json, or should I?',
              header: 'Edit',
              multiSelect: false,
              options: [{ label: 'I will edit it myself' }, { label: 'You edit it' }]
            }
          ]
        }
      })
      await new Promise((r) => setTimeout(r, 6000))
      const kept = (await invoke('proposals:list')) as unknown[]
      const cfg = (await invoke('settings:get')) as { chiefProposals?: boolean }
      await invoke(
        'dev:log',
        `proposals: ${kept.length} kept, setting ${String(cfg?.chiefProposals)}`
      )
    }
    const showProposals = async (brief: boolean): Promise<void> => {
      await seedProposals()
      setView('sessions')
      await new Promise((r) => setTimeout(r, 100))
      setView('home')
      setOpenProjectId(null)
      setOpenSessionKey(null)
      setPaletteOpen(false)
      await new Promise((r) => setTimeout(r, 800))
      if (brief) {
        await (
          window as unknown as { api: { invoke: (c: string, ...a: unknown[]) => Promise<unknown> } }
        ).api.invoke('proposals:brief', 'morning')
        await new Promise((r) => setTimeout(r, 900))
      }
    }
    registerShotScreen('chief-proposals', () => showProposals(false))
    registerShotScreen('chief-brief', () => showProposals(true))
    registerShotScreen('home-terminal', async () => {
      await setAppSettings({ homeLook: 'terminal' })
      await showHome()
    })
    registerShotScreen('home-grid', async () => {
      await setAppSettings({ homeLayout: 'grid', homeGrid: applyPreset(PRESETS[0]) })
      await showHome()
    })
    registerShotScreen('home-grid-terminal', async () => {
      await setAppSettings({
        homeLayout: 'grid',
        homeLook: 'terminal',
        homeGrid: applyPreset(PRESETS[0])
      })
      await showHome()
    })
    registerShotScreen('home-grid-edit', async () => {
      await setAppSettings({ homeLayout: 'grid', homeGrid: applyPreset(PRESETS[0]) })
      await showHome()
      document.querySelector<HTMLElement>('[data-grid-edit]')?.click()
      await new Promise((r) => setTimeout(r, 300))
    })
    // Edit layout with the Today widget held two rows down: the lifted widget, the
    // ghost where it lands, the others moved aside.
    registerShotScreen('home-grid-drag', async () => {
      await setAppSettings({
        homeLayout: 'grid',
        homeLook: 'standard',
        homeGrid: applyPreset(PRESETS[0])
      })
      await showHome()
      document.querySelector<HTMLElement>('[data-grid-edit]')?.click()
      await new Promise((r) => setTimeout(r, 300))
      const grip = document.querySelector<HTMLElement>('[data-widget="notes"] [data-widget-handle]')
      if (!grip) return
      const r = grip.getBoundingClientRect()
      const at = (type: string, target: EventTarget, x: number, y: number): void => {
        target.dispatchEvent(
          new PointerEvent(type, { bubbles: true, clientX: x, clientY: y, pointerId: 1, button: 0 })
        )
      }
      at('pointerdown', grip, r.left + 20, r.top + 10)
      at('pointermove', window, r.left + 60, r.top - 190)
      await new Promise((res) => setTimeout(res, 500))
    })
    registerShotScreen('home-day-hover', async () => {
      await seedDay()
      setView('sessions')
      await new Promise((r) => setTimeout(r, 100))
      setView('home')
      setOpenProjectId(null)
      setOpenSessionKey(null)
      setPaletteOpen(false)
      await new Promise((r) => setTimeout(r, 600))
      const row = document.querySelectorAll<HTMLElement>('[data-day-line]')[2]
      const r = row?.getBoundingClientRect()
      if (r)
        await (
          window as unknown as { api: { invoke: (c: string, ...a: unknown[]) => Promise<void> } }
        ).api.invoke('dev:input', {
          type: 'mouseMove',
          x: Math.round(r.left + 120),
          y: Math.round(r.top + r.height / 2)
        })
      await new Promise((r) => setTimeout(r, 300))
    })
    // Orbit: Home, then the M key that flips it, as a person would press it.
    registerShotScreen('orbit', async () => {
      setView('home')
      setOpenProjectId(null)
      setOpenSessionKey(null)
      setPaletteOpen(false)
      await new Promise((r) => setTimeout(r, 600))
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'm', bubbles: true }))
      await new Promise((r) => setTimeout(r, 800))
    })
    registerShotScreen('projects', () => {
      setView('projects')
      setOpenProjectId(null)
      setOpenSessionKey(null)
      setPaletteOpen(false)
    })
    const landOnProjectDetail = async (
      tab?: string,
      historyTab?: 'recent' | 'cli'
    ): Promise<void> => {
      setView('projects')
      setOpenSessionKey(null)
      setPaletteOpen(false)
      setShotProjectTab(tab ?? 'overview')
      setShotHistoryTab(historyTab)
      // React's own project list may not have finished its first IPC round
      // trip yet at shot time — fetch fresh rather than trust a possibly
      // stale closure over `projects`. No projects registered in the dev
      // store falls back to the list's own empty state, same as
      // session-detail's shot entry does for sessions.
      const list = projects.length > 0 ? projects : await listProjects()
      setOpenProjectId(list[0]?.id ?? null)
    }
    registerShotScreen('project-detail', () => landOnProjectDetail(undefined))
    registerShotScreen('project-detail-git', async () => {
      await landOnProjectDetail('git')
      // The branch list loads after the tab; wait for it, then pick a worktree.
      for (let i = 0; i < 60 && !document.querySelector('[data-session-branch]'); i++) {
        await new Promise((resolve) => setTimeout(resolve, 100))
      }
      document.querySelector<HTMLElement>('[data-session-branch="fixture/working"]')?.click()
      await new Promise((resolve) => setTimeout(resolve, 800))
    })
    // The branch view on a branch that has a pull request: the PR card.
    registerShotScreen('branch-pr-card', async () => {
      await landOnProjectDetail('git')
      for (let i = 0; i < 60 && !document.querySelector('[data-session-branch]'); i++) {
        await new Promise((resolve) => setTimeout(resolve, 100))
      }
      document.querySelector<HTMLElement>('[data-session-branch="fixture/ready"]')?.click()
      await new Promise((resolve) => setTimeout(resolve, 2500))
    })
    // The project's own checkout with its Switch branch list open.
    registerShotScreen('project-switch-branch', async () => {
      await landOnProjectDetail('git')
      for (let i = 0; i < 60 && !document.querySelector('[data-project-checkout]'); i++) {
        await new Promise((resolve) => setTimeout(resolve, 100))
      }
      document.querySelector<HTMLElement>('[data-project-checkout]')?.click()
      for (let i = 0; i < 60 && !document.querySelector('[data-git-switch-branch]'); i++) {
        await new Promise((resolve) => setTimeout(resolve, 100))
      }
      document.querySelector<HTMLElement>('[data-git-switch-branch]')?.click()
      await new Promise((resolve) => setTimeout(resolve, 600))
    })
    // The Active board's per-tile actions — the surface that could open a
    // session but never act on one.
    registerShotScreen('project-detail-card-menu', async () => {
      await landOnProjectDetail(undefined)
      await new Promise((resolve) => setTimeout(resolve, 400))
      document.querySelector<HTMLButtonElement>('.session-card .overflow-menu-button')?.click()
      await new Promise((resolve) => setTimeout(resolve, 150))
    })
    registerShotScreen('project-detail-files', () => landOnProjectDetail('files'))
    // The Files tab with a SQL file open, to see syntax colours and the editor's height.
    registerShotScreen('project-detail-files-open', async () => {
      await landOnProjectDetail('files')
      const fixture = (await listProjects()).find((p) => p.name === 'fixture-project')
      if (!fixture) return
      setOpenProjectId(fixture.id)
      await new Promise((resolve) => setTimeout(resolve, 600))
      requestOpenFile(fixture.id, 'config/orders.sql')
      await new Promise((resolve) => setTimeout(resolve, 500))
    })
    // The Git tab's graph view: every session branch on one timeline.
    registerShotScreen('project-detail-git-graph', async () => {
      await landOnProjectDetail('git')
      await new Promise((resolve) => setTimeout(resolve, 600))
      ;[
        ...document.querySelectorAll<HTMLButtonElement>(
          '[aria-label="How to show branches"] .cr-segmented__option'
        )
      ]
        .find((b) => b.textContent === 'Graph')
        ?.click()
      await new Promise((resolve) => setTimeout(resolve, 400))
      document.querySelector<HTMLButtonElement>('.git-graph .git-tab-load-more')?.click()
      await new Promise((resolve) => setTimeout(resolve, 150))
    })
    // The Git tab's commit log, which sits below the fold at shot height.
    registerShotScreen('project-detail-git-log', async () => {
      await landOnProjectDetail('git')
      await new Promise((resolve) => setTimeout(resolve, 800))
      for (
        let el: HTMLElement | null | undefined = document.querySelector<HTMLElement>('.git-tab');
        el;
        el = el.parentElement
      ) {
        if (el.scrollHeight > el.clientHeight + 1) el.scrollTop = el.scrollHeight
      }
      await new Promise((resolve) => setTimeout(resolve, 200))
    })
    registerShotScreen('project-detail-skills', () => landOnProjectDetail('skills'))
    registerShotScreen('project-detail-rules', () => landOnProjectDetail('rules'))
    registerShotScreen('project-detail-skill-reader', async () => {
      await landOnProjectDetail('skills')
      for (let i = 0; i < 40 && !document.querySelector('.skill-card'); i++) {
        await new Promise((resolve) => setTimeout(resolve, 50))
      }
      document.querySelector<HTMLElement>('.skill-card')?.click()
      await new Promise((resolve) => setTimeout(resolve, 400))
    })
    registerShotScreen('error-screen', async () => {
      setPaletteOpen(false)
      setOpenSessionKey(null)
      setView('backlog')
      await new Promise((r) => setTimeout(r, 300))
      setCrashTest(true)
      await new Promise((r) => setTimeout(r, 300))
    })
    registerShotScreen('project-detail-cli', () => landOnProjectDetail('overview', 'cli'))
    // The PR panel on the fixture's Ready session (a clean PR), and on the
    // Working session's linked PR (a conflict and a failing check).
    registerShotScreen('pr-panel', async () => {
      setView('sessions')
      setPaletteOpen(false)
      const key = sessions.find((s) => s.record?.id === 'fixture-rec-ready')?.key
      if (!key) return
      setPrPanelRequest({ key, target: { kind: 'branch' } })
      openSessionByKey(key)
      await new Promise((r) => setTimeout(r, 1500))
    })
    registerShotScreen('pr-panel-conflict', async () => {
      setView('sessions')
      setPaletteOpen(false)
      const key = sessions.find((s) => s.record?.title === 'Working session')?.key
      if (!key) return
      setPrPanelRequest({
        key,
        target: {
          kind: 'linked',
          pr: {
            number: 7,
            url: 'https://github.com/example/other-repo/pull/7',
            repository: 'example/other-repo',
            state: null,
            title: null,
            isDraft: false
          }
        }
      })
      openSessionByKey(key)
      await new Promise((r) => setTimeout(r, 1500))
    })
    registerShotScreen('sessions', () => {
      setView('sessions')
      setOpenSessionKey(null)
      setPaletteOpen(false)
    })
    // Collapse used the `hidden` attribute, which a display:flex rule
    // silently overrode — the chevron turned and nothing moved. This clicks it
    // and reports how many rows are left on screen.
    registerShotScreen('sessions-collapsed', async () => {
      setView('sessions')
      setPaletteOpen(false)
      await new Promise((resolve) => setTimeout(resolve, 300))
      document.querySelector<HTMLButtonElement>('.sessions-project-collapse')?.click()
      await new Promise((resolve) => setTimeout(resolve, 200))
      pushToast(`Rows on screen: ${document.querySelectorAll('.sessions-row-line1').length}`)
      await new Promise((resolve) => setTimeout(resolve, 100))
    })
    // Terminal drops, without a real OS drag (synthetic input can start one
    // it never finishes). -hover stops at the drop target; the other drops
    // a line of text, which the shell check then reads back out of tmux.
    const dropOnTerminal = async (drop: boolean): Promise<void> => {
      setPaletteOpen(false)
      setView('sessions')
      const list = sessions.length > 0 ? sessions : await listSessions()
      setOpenSessionKey(list.find((s) => s.tmux)?.key ?? list[0]?.key ?? null)
      await new Promise((r) => setTimeout(r, 1500))
      const surface = document.querySelector('.terminal-surface')
      if (!surface) return
      const dt = new DataTransfer()
      dt.setData('text/plain', 'echo cr-drop-check')
      surface.dispatchEvent(
        new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt })
      )
      await new Promise((r) => setTimeout(r, 300))
      if (!drop) return
      const dropWith = async (build: (d: DataTransfer) => void): Promise<void> => {
        const d = new DataTransfer()
        build(d)
        surface.dispatchEvent(
          new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: d })
        )
        await new Promise((r) => setTimeout(r, 1200))
      }
      // 1. Plain text.
      await dropWith((d) => d.setData('text/plain', 'echo cr-drop-check'))
      // 2. An image with no path on disk — what a screenshot dragged from
      //    its preview thumbnail looks like. A real 1x1 PNG.
      const png = Uint8Array.from(
        atob(
          'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
        ),
        (c) => c.charCodeAt(0)
      )
      await dropWith((d) =>
        d.items.add(new File([png], 'Screenshot 2026-09-24 at 14.30.png', { type: 'image/png' }))
      )
      // 3. A file link.
      await dropWith((d) => d.setData('text/uri-list', 'file:///tmp/cr%20drop%20link.txt'))
    }
    // Idle cost: sit on the Sessions list for 20s and count the updates main
    // pushes. scripts measure CPU between the two log lines.
    registerShotScreen('idle-updates', async () => {
      setPaletteOpen(false)
      setOpenSessionKey(null)
      setView('sessions')
      const api = (
        window as unknown as {
          api: {
            invoke: (c: string, ...a: unknown[]) => Promise<void>
            on: (c: string, fn: (p: unknown) => void) => () => void
          }
        }
      ).api
      // Past the first check and the status dots' opening pulse, so this
      // measures the app at rest.
      await new Promise((r) => setTimeout(r, 12000))
      let updates = 0
      const off = api.on('sessions:changed', () => updates++)
      await api.invoke('dev:log', 'IDLE-START')
      await new Promise((r) => setTimeout(r, 20000))
      off()
      await api.invoke('dev:log', `IDLE-END updates=${updates}`)
    })
    // How long a status change takes to reach the screen: flip the working
    // fixture session to idle and back, timing each until it arrives.
    registerShotScreen('status-latency', async () => {
      setPaletteOpen(false)
      setOpenSessionKey(null)
      setView('sessions')
      const api = (
        window as unknown as {
          api: {
            invoke: (c: string, ...a: unknown[]) => Promise<void>
            on: (c: string, fn: (p: unknown) => void) => () => void
          }
        }
      ).api
      await new Promise((r) => setTimeout(r, 4000))
      const timeTo = async (status: string, expect: string): Promise<number> => {
        const started = performance.now()
        const arrived = new Promise<number>((resolve) => {
          const off = api.on('sessions:changed', (payload) => {
            const s = (payload as LiveSession[]).find((x) => x.agentName === 'fixture-working')
            if (s?.rawStatus === expect) {
              off()
              resolve(performance.now() - started)
            }
          })
          setTimeout(() => {
            off()
            resolve(-1)
          }, 40000)
        })
        await api.invoke('dev:set-fixture-status', 'working.json', status)
        return arrived
      }
      const toIdle = await timeTo('idle', 'idle')
      const toBusy = await timeTo('busy', 'busy')
      await api.invoke(
        'dev:log',
        `LATENCY working→idle ${Math.round(toIdle)}ms, idle→working ${Math.round(toBusy)}ms`
      )
    })
    // Minimise with a session open, come back, capture straight away — the
    // moment the terminal used to show a lost-WebGL placeholder.
    registerShotScreen('terminal-restore', async () => {
      setPaletteOpen(false)
      setView('sessions')
      const list = sessions.length > 0 ? sessions : await listSessions()
      setOpenSessionKey(list.find((s) => s.tmux)?.key ?? list[0]?.key ?? null)
      await new Promise((r) => setTimeout(r, 2000))
      const api = (
        window as unknown as { api: { invoke: (c: string, ...a: unknown[]) => Promise<void> } }
      ).api
      const events: string[] = []
      document
        .querySelector('.terminal-surface canvas')
        ?.addEventListener('webglcontextlost', () => events.push('lost'))
      await api.invoke('dev:window', 'minimize')
      await new Promise((r) => setTimeout(r, 4000))
      const webglCanvas = (): number =>
        [...document.querySelectorAll<HTMLCanvasElement>('.terminal-surface canvas')].filter(
          (c) => c.getContext('webgl2') !== null
        ).length
      await api.invoke(
        'dev:log',
        `minimised: visibility=${document.visibilityState} webgl canvases=${webglCanvas()}`
      )
      await api.invoke('dev:window', 'restore')
      await new Promise((r) => setTimeout(r, 200))
      await api.invoke(
        'dev:log',
        `restore: webgl canvases=${webglCanvas()} ` +
          `events=${events.join(',') || 'none'} visibility=${document.visibilityState}`
      )
    })
    // ⌘F in a session: real keys, a word that's on screen, the match count.
    // Block characters, as Claude Code's banner draws them: rows should touch.
    registerShotScreen('terminal-blocks', async () => {
      setPaletteOpen(false)
      const api = (
        window as unknown as { api: { invoke: (c: string, ...a: unknown[]) => Promise<void> } }
      ).api
      await api.invoke(
        'dev:pane-command',
        "clear; printf ' ▐▛███▜▌\\n▝▜█████▛▘\\n  ▘▘ ▝▝\\n\\n████▀▀▀▀████\\n█  ▄▄▄▄  █\\n╭──────────╮\\n│ > prompt │\\n╰──────────╯\\n'"
      )
      setView('sessions')
      const list = sessions.length > 0 ? sessions : await listSessions()
      setOpenSessionKey(list.find((s) => s.tmux)?.key ?? list[0]?.key ?? null)
      await new Promise((r) => setTimeout(r, 2500))
    })
    registerShotScreen('terminal-search', async () => {
      setPaletteOpen(false)
      setView('sessions')
      const list = sessions.length > 0 ? sessions : await listSessions()
      setOpenSessionKey(list.find((s) => s.tmux)?.key ?? list[0]?.key ?? null)
      await new Promise((r) => setTimeout(r, 2000))
      const api = (
        window as unknown as { api: { invoke: (c: string, ...a: unknown[]) => Promise<void> } }
      ).api
      const send = (e: Record<string, unknown>): Promise<void> => api.invoke('dev:input', e)
      await send({ type: 'keyDown', keyCode: 'f', modifiers: ['meta'] })
      await send({ type: 'keyUp', keyCode: 'f', modifiers: ['meta'] })
      await new Promise((r) => setTimeout(r, 300))
      const opened = Boolean(document.querySelector('.terminal-search'))
      for (const ch of 'feature') {
        await send({ type: 'keyDown', keyCode: ch })
        await send({ type: 'char', keyCode: ch })
        await send({ type: 'keyUp', keyCode: ch })
      }
      await new Promise((r) => setTimeout(r, 500))
      const count = document.querySelector('.terminal-search-count')?.textContent ?? ''
      await api.invoke('dev:log', `SEARCH opened=${opened} count="${count}"`)
    })
    // Claude exited in a session whose pane is still open (the shell script
    // points the Ready fixture at a dead pid first): the banner shows, and
    // Start new Claude types into that same pane.
    registerShotScreen('claude-exited', async () => {
      setPaletteOpen(false)
      setView('sessions')
      setOpenSessionKey('record:fixture-rec-ready')
      await new Promise((r) => setTimeout(r, 2500))
      const api = (
        window as unknown as { api: { invoke: (c: string, ...a: unknown[]) => Promise<void> } }
      ).api
      const banner = document.querySelector('.session-detail-exited')
      const terminal = document.querySelector('.cr-session-body .terminal-surface')
      await api.invoke(
        'dev:log',
        `EXITED banner=${Boolean(banner)} terminal=${Boolean(terminal)} buttons=${[
          ...(banner?.querySelectorAll('button') ?? [])
        ]
          .map((b) => b.textContent)
          .join('|')}`
      )
      {
        const start = [...(banner?.querySelectorAll('button') ?? [])].find((b) =>
          b.textContent?.includes('Start new')
        )
        start?.click()
        await new Promise((r) => setTimeout(r, 1500))
        await api.invoke('dev:log', 'EXITED pressed start')
      }
    })
    // The Sessions list's own card grid (the Grid/List toggle), not the
    // terminal-tile grid behind 'grid'.
    registerShotScreen('sessions-grid', async () => {
      setPaletteOpen(false)
      setOpenSessionKey(null)
      setGridView(false)
      setView('sessions')
      await new Promise((r) => setTimeout(r, 800))
      document
        .querySelector<HTMLButtonElement>('.sessions-view-option[aria-label="Grid view"]')
        ?.click()
      await new Promise((r) => setTimeout(r, 400))
    })
    // Backlog with the sample issues; -start presses Start session on the
    // first one and leaves the pre-filled composer open.
    registerShotScreen('jira-setup', async () => {
      setPaletteOpen(false)
      setJiraSetupPreview(true)
      setView('backlog')
      await new Promise((r) => setTimeout(r, 800))
    })
    registerShotScreen('inbox-tray', async () => {
      // A few rows of each kind, and a "since" band, so the screenshot shows the screen at work.
      const now = Date.now()
      const row = (over: Record<string, unknown>): Record<string, unknown> => ({
        at: now,
        sessionKey: null,
        sessionId: null,
        url: null,
        ticketKey: null,
        prNumber: null,
        read: false,
        cleared: false,
        ...over
      })
      await window.api.invoke(
        'dev:inbox-seed',
        [
          row({
            id: 's1',
            kind: 'question',
            at: now - 90_000,
            title: 'CDC source',
            detail: 'Which of the two tables is the source of truth?'
          }),
          row({
            id: 's2',
            kind: 'finished',
            at: now - 4 * 60_000,
            title: 'Verifications v2 fraud checks',
            detail: 'Finished its turn'
          }),
          row({
            id: 's3',
            kind: 'pr',
            at: now - 22 * 60_000,
            title: 'Add fraud checks to verifications v2',
            detail: 'Merged',
            url: 'https://github.com/example/app/pull/1597',
            prNumber: 1597
          }),
          row({
            id: 's4',
            kind: 'ticket',
            at: now - 50 * 60_000,
            title: 'PROJ-718 Review partner reporting',
            detail: 'Moved from In Progress to In Review',
            ticketKey: 'PROJ-718',
            read: true
          }),
          row({
            id: 's5',
            kind: 'failed',
            at: now - 2 * 3600_000,
            title: 'Partner reporting',
            detail: 'Stopped with an error',
            read: true
          })
        ],
        now - 3 * 3600_000
      )
      setPaletteOpen(false)
      setInboxOpen(true)
      await new Promise((r) => setTimeout(r, 600))
    })
    // The chief, with a question, an error, a ready item and a short conversation.
    const chiefShot = async (mode: 'panel' | 'max'): Promise<void> => {
      const now = Date.now()
      const live = (await window.api.invoke('sessions:list')) as LiveSession[]
      const by = (title: string): LiveSession | undefined =>
        live.find((x) => x.record?.title === title)
      const row = (over: Record<string, unknown>): Record<string, unknown> => ({
        at: now,
        sessionKey: null,
        sessionId: null,
        url: null,
        ticketKey: null,
        prNumber: null,
        read: false,
        cleared: false,
        ...over
      })
      await window.api.invoke('inbox:clearAll')
      await window.api.invoke(
        'dev:inbox-seed',
        [
          row({
            id: 'c1',
            kind: 'question',
            at: now - 4 * 60_000,
            title: 'Waiting session',
            detail: 'Which of the two tables is the source of truth?',
            sessionKey: by('Waiting session')?.key ?? null,
            sessionId: by('Waiting session')?.record?.id ?? null
          }),
          row({
            id: 'c2',
            kind: 'failed',
            at: now - 25 * 60_000,
            title: 'Errored session',
            detail: 'Command failed: dbt build exited with code 1',
            sessionKey: by('Errored session')?.key ?? null,
            sessionId: by('Errored session')?.record?.id ?? null
          }),
          row({
            id: 'c3',
            kind: 'pr',
            at: now - 40 * 60_000,
            title: 'Add fraud checks to verifications v2',
            detail: 'Checks passing',
            url: 'https://github.com/example/app/pull/1597',
            prNumber: 1597
          }),
          row({
            id: 'c4',
            kind: 'question',
            at: now - 90 * 60_000,
            read: true,
            title: 'Partner reporting',
            detail: 'Use the monthly or the weekly table?',
            sessionKey: by('Working session')?.key ?? null,
            sessionId: by('Working session')?.record?.id ?? null
          })
        ],
        null
      )
      await window.api.invoke('dev:seed-prompt', {
        session_id: 'fixture-waiting',
        tool_name: 'AskUserQuestion',
        tool_input: {
          questions: [
            {
              question: 'Which of the two tables is the source of truth?',
              header: 'Table',
              multiSelect: false,
              options: [{ label: 'orders_raw' }, { label: 'orders_clean' }]
            }
          ]
        }
      })
      await addChiefMessage('you', 'Which sessions are blocked on me?')
      await askChief('What is blocked on me right now?')
      setPaletteOpen(false)
      setChiefMode(mode)
      await new Promise((r) => setTimeout(r, 1200))
    }
    registerShotScreen('chief-panel', () => chiefShot('panel'))
    registerShotScreen('chief-max', () => chiefShot('max'))
    registerShotScreen('chief', async () => {
      setPaletteOpen(false)
      await window.api.invoke('settings:set', { chiefProposals: true })
      await window.api.invoke('dev:proposals-reset')
      setView('chief')
      await window.api.invoke('chief:start')
      // A conversation, a few drafted cards, and a thread with a session that answered.
      await window.api.invoke(
        'chief:ask',
        'Which sessions are blocked on me, and what should I do first?'
      )
      const call = (name: string, args: object): Promise<unknown> =>
        window.api.invoke('dev:chief-mcp', 'tools/call', { name, arguments: args })
      await call('answer_question', {
        session: 'Waiting session',
        answer: 'orders_clean',
        reason: 'The newer table, per your notes.'
      })
      await call('ship', { session: 'Idle session', reason: 'Finished with changes, no PR.' })
      await call('send_to_session', {
        session: 'Working session',
        text: 'Add a test for the retry.'
      })
      await window.api.invoke('dev:fake-claude', 'fixture-rec-done', true)
      await window.api.invoke('delivery:send', 'fixture-rec-done', 'Say hello')
      await new Promise((r) => setTimeout(r, 4500))
    })
    registerShotScreen('artifacts', async () => {
      localStorage.setItem('cr.artifacts.view', JSON.stringify('grid'))
      setPaletteOpen(false)
      setView('artifacts')
      await new Promise((r) => setTimeout(r, 4000))
    })
    for (const [name, mode, pick] of [
      ['artifacts-gallery', 'Gallery view', false],
      ['artifacts-list', 'List view', false],
      ['artifacts-picked', 'Grid view', true]
    ] as const) {
      registerShotScreen(name, async () => {
        setPaletteOpen(false)
        setView('artifacts')
        await new Promise((r) => setTimeout(r, 4000))
        document.querySelector<HTMLElement>(`.artifacts-screen [aria-label="${mode}"]`)?.click()
        await new Promise((r) => setTimeout(r, 600))
        if (pick) {
          const cards = [...document.querySelectorAll<HTMLElement>('[data-artifact-row]')]
          for (const el of cards.slice(0, 2))
            el.dispatchEvent(new MouseEvent('click', { bubbles: true, metaKey: true }))
          await new Promise((r) => setTimeout(r, 500))
        }
      })
    }
    registerShotScreen('artifacts-preview', async () => {
      localStorage.setItem('cr.artifacts.view', JSON.stringify('grid'))
      setPaletteOpen(false)
      setView('artifacts')
      await new Promise((r) => setTimeout(r, 4000))
      document
        .querySelectorAll<HTMLElement>('[data-artifact-row]')
        .forEach((el) => el.textContent?.includes('Funnel report') && el.click())
      await new Promise((r) => setTimeout(r, 800))
    })
    registerShotScreen('backlog', async () => {
      setPaletteOpen(false)
      setView('backlog')
      await new Promise((r) => setTimeout(r, 800))
    })
    registerShotScreen('backlog-plan', async () => {
      setPaletteOpen(false)
      setView('backlog')
      await new Promise((r) => setTimeout(r, 800))
      document.querySelector<HTMLButtonElement>('[aria-label="Plan kestrel"]')?.click()
      await new Promise((r) => setTimeout(r, 500))
    })
    // The planner at real volume: 60 more tickets in the fixture first.
    registerShotScreen('backlog-plan-full', async () => {
      setPaletteOpen(false)
      await window.api.invoke('dev:jira-filler', 60)
      setView('backlog')
      await new Promise((r) => setTimeout(r, 1000))
      document.querySelector<HTMLButtonElement>('[aria-label="Plan kestrel"]')?.click()
      await new Promise((r) => setTimeout(r, 500))
    })
    // Completing a cycle: the ended-cycle prompt, then its review dialog.
    registerShotScreen('backlog-complete', async () => {
      setPaletteOpen(false)
      setView('backlog')
      await new Promise((r) => setTimeout(r, 1000))
      ;[...document.querySelectorAll<HTMLButtonElement>('[data-cycle-ended] button')]
        .find((b) => b.textContent?.includes('Complete it'))
        ?.click()
      await new Promise((r) => setTimeout(r, 500))
    })
    registerShotScreen('backlog-board', async () => {
      setPaletteOpen(false)
      setView('backlog')
      await new Promise((r) => setTimeout(r, 800))
      document.querySelector<HTMLButtonElement>('[aria-label="Board view"]')?.click()
      await new Promise((r) => setTimeout(r, 400))
    })
    registerShotScreen('backlog-drawer', async () => {
      setPaletteOpen(false)
      setView('backlog')
      await new Promise((r) => setTimeout(r, 800))
      document.querySelector<HTMLButtonElement>('[aria-label="List view"]')?.click()
      await new Promise((r) => setTimeout(r, 300))
      document.querySelector<HTMLElement>('.backlog-row[data-issue="PROJ-101"]')?.click()
      await new Promise((r) => setTimeout(r, 600))
    })
    registerShotScreen('backlog-drawer-comments', async () => {
      setPaletteOpen(false)
      setView('backlog')
      await new Promise((r) => setTimeout(r, 800))
      document.querySelector<HTMLButtonElement>('[aria-label="List view"]')?.click()
      await new Promise((r) => setTimeout(r, 300))
      document.querySelector<HTMLElement>('.backlog-row[data-issue="PROJ-101"]')?.click()
      await new Promise((r) => setTimeout(r, 1000))
      const panel = document.querySelector<HTMLElement>('.backlog-drawer')
      if (panel) panel.scrollTop = panel.scrollHeight
      await new Promise((r) => setTimeout(r, 300))
    })
    registerShotScreen('backlog-drawer-wide', async () => {
      setPaletteOpen(false)
      setView('backlog')
      await new Promise((r) => setTimeout(r, 800))
      document.querySelector<HTMLButtonElement>('[aria-label="List view"]')?.click()
      await new Promise((r) => setTimeout(r, 300))
      document.querySelector<HTMLElement>('.backlog-row[data-issue="PROJ-101"]')?.click()
      await new Promise((r) => setTimeout(r, 600))
      document.querySelector<HTMLElement>('[data-drawer-expand]')?.click()
      await new Promise((r) => setTimeout(r, 400))
    })
    registerShotScreen('backlog-columns', async () => {
      setPaletteOpen(false)
      setView('backlog')
      await new Promise((r) => setTimeout(r, 800))
      document.querySelector<HTMLButtonElement>('[aria-label="More"]')?.click()
      await new Promise((r) => setTimeout(r, 300))
      ;[...document.querySelectorAll<HTMLButtonElement>('.backlog-menu .cr-popover-item')]
        .find((b) => b.textContent?.includes('Columns'))
        ?.click()
      await new Promise((r) => setTimeout(r, 500))
    })
    registerShotScreen('backlog-board-epics', async () => {
      setPaletteOpen(false)
      setView('backlog')
      await new Promise((r) => setTimeout(r, 800))
      document.querySelector<HTMLButtonElement>('[aria-label="Board view"]')?.click()
      document
        .querySelector<HTMLButtonElement>('.backlog-menu-button[aria-label^="Display"]')
        ?.click()
      await new Promise((r) => setTimeout(r, 300))
      const item = (n: string): HTMLButtonElement | undefined =>
        [
          ...document.querySelectorAll<HTMLButtonElement>(
            '.backlog-display-menu [role="menuitemcheckbox"]'
          )
        ].find((b) => b.textContent?.startsWith(n))
      if (item('Epic')?.getAttribute('aria-checked') !== 'true') item('Epic')?.click()
      await new Promise((r) => setTimeout(r, 100))
      if (item('Status')?.getAttribute('aria-checked') === 'true') item('Status')?.click()
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      await new Promise((r) => setTimeout(r, 400))
    })
    registerShotScreen('backlog-create', async () => {
      setPaletteOpen(false)
      setView('backlog')
      await new Promise((r) => setTimeout(r, 800))
      ;[...document.querySelectorAll<HTMLButtonElement>('.backlog-header-actions button')]
        .find((b) => b.textContent?.includes('New ticket'))
        ?.click()
      await new Promise((r) => setTimeout(r, 600))
    })
    registerShotScreen('backlog-start', async () => {
      setPaletteOpen(false)
      setView('backlog')
      await new Promise((r) => setTimeout(r, 800))
      const start = [...document.querySelectorAll<HTMLButtonElement>('.backlog-row button')].find(
        (b) => b.textContent === 'Start session'
      )
      start?.click()
      await new Promise((r) => setTimeout(r, 600))
      const api = (
        window as unknown as { api: { invoke: (c: string, ...a: unknown[]) => Promise<void> } }
      ).api
      const textarea = document.querySelector<HTMLTextAreaElement>('[role="dialog"] textarea')
      await api.invoke(
        'dev:log',
        `BACKLOG composer=${Boolean(textarea)} title="${document.querySelector('[role="dialog"] .cr-modal-title')?.textContent}" prompt="${(textarea?.value ?? '').slice(0, 60).replace(/\n/g, ' | ')}"`
      )
    })
    registerShotScreen('terminal-drop-hover', () => dropOnTerminal(false))
    registerShotScreen('terminal-drop', () => dropOnTerminal(true))
    // Page checks (Backlog, Home, Sessions rows, Settings, session header,
    // terminal find) — run by the gate next to the tab checks.
    registerShotScreen('pages-interactions', async () => {
      setPaletteOpen(false)
      setOpenTabs([])
      const { runPagesCheck } = await import('./dev/pagesCheck')
      await runPagesCheck({
        goTo: async (target) => {
          // A fresh start for each group of checks: whatever an earlier one
          // left open (a panel, the palette, the composer, a ticket over the
          // screen, focus in a text box) closes first.
          setPaletteOpen(false)
          setShowNewSessionForm(false)
          setPeekTicket(null)
          setCrashTest(false)
          setInboxOpen(false)
          ;(document.activeElement as HTMLElement | null)?.blur()
          setOpenSessionKey(null)
          setGridView(false)
          setView(target === 'composer' ? 'home' : target)
          // 'composer' is Home with the New session sheet open over it.
          if (target === 'composer') setShowNewSessionForm(true)
          await new Promise((r) => setTimeout(r, 150))
        },
        openInbox: async () => {
          setInboxOpen(true)
          await new Promise((r) => setTimeout(r, 250))
        },
        openFirstSession: async () => {
          const list = sessions.length > 0 ? sessions : await listSessions()
          const target = list.find((s) => s.tmux && s.record) ?? list[0]
          if (target) openSessionByKey(target.key)
        },
        refreshSessions: async () => {
          refreshSessions()
          await new Promise((r) => setTimeout(r, 400))
        },
        groupSessions: async (keys, name, colour) => {
          // The sessions open as tabs in one group, as if you had grouped them in the Open sidebar.
          setOpenTabs(keys)
          replaceTabLayout({
            pinned: [],
            colour: {},
            groups: keys.length ? [{ id: 'check-group', name, colour, collapsed: false }] : [],
            groupOf: Object.fromEntries(keys.map((k) => [k, 'check-group']))
          })
          await new Promise((r) => setTimeout(r, 400))
        },
        crashScreen: async () => {
          setCrashTest(true)
          await new Promise((r) => setTimeout(r, 300))
        }
      })
    })
    // Real-input interaction check for tabs; results go to the run output.
    registerShotScreen('tabs-interactions', async () => {
      setPaletteOpen(false)
      setOpenTabs([])
      const { runTabsCheck } = await import('./dev/tabsCheck')
      await runTabsCheck({
        goToSessionsList: async () => {
          setOpenSessionKey(null)
          setGridView(false)
          setSelectedProjectId(null)
          setView('sessions')
        },
        goHome: async () => {
          setOpenSessionKey(null)
          setView('home')
        }
      })
    })
    // Three open tabs, the last one active — the strip only shows from two.
    registerShotScreen('session-tabs', async () => {
      setView('sessions')
      setPaletteOpen(false)
      const list = sessions.length > 0 ? sessions : await listSessions()
      const picks = list.filter((s) => s.record).slice(0, 4)
      setOpenTabs(picks.map((s) => s.key))
      setOpenSessionKey(picks[2]?.key ?? picks[0]?.key ?? null)
    })
    // Pinned, coloured and grouped tabs: one pinned, a coloured lone tab, a
    // named group with the active tab in it, and a folded unnamed group.
    registerShotScreen('session-tabs-layout', async () => {
      setView('sessions')
      setPaletteOpen(false)
      const list = sessions.length > 0 ? sessions : await listSessions()
      const k = list.filter((s) => s.record).map((s) => s.key)
      setOpenTabs(k.slice(0, 7))
      replaceTabLayout({
        pinned: [k[0]],
        colour: { [k[1]]: 'orange' },
        groups: [
          { id: 'shot-a', name: 'Review', colour: 'blue', collapsed: false },
          { id: 'shot-b', name: '', colour: 'green', collapsed: true }
        ],
        groupOf: { [k[2]]: 'shot-a', [k[3]]: 'shot-a', [k[4]]: 'shot-b', [k[5]]: 'shot-b' }
      })
      setOpenSessionKey(k[3] ?? null)
      await new Promise((r) => setTimeout(r, 800))
    })
    // The sidebar's Open page with a named group holding the active tab and
    // a folded one (tabs in the sidebar, so the page is Open).
    registerShotScreen('sidebar-open-groups', async () => {
      setView('sessions')
      setPaletteOpen(false)
      await setAppSettings({ sessionTabsPlace: 'sidebar' })
      const list = sessions.length > 0 ? sessions : await listSessions()
      const k = list.filter((s) => s.record).map((s) => s.key)
      setOpenTabs(k.slice(0, 7))
      replaceTabLayout({
        pinned: [],
        colour: {},
        groups: [
          { id: 'shot-a', name: 'Review', colour: 'blue', collapsed: false },
          { id: 'shot-b', name: 'Later', colour: 'green', collapsed: true }
        ],
        groupOf: { [k[1]]: 'shot-a', [k[2]]: 'shot-a', [k[3]]: 'shot-a', [k[4]]: 'shot-b' }
      })
      setOpenSessionKey(k[2] ?? null)
      await new Promise((r) => setTimeout(r, 800))
    })
    // The same pins, colours and groups, seen from Home's cards and the
    // Sessions list.
    for (const target of ['home', 'sessions'] as const) {
      registerShotScreen(`tab-labels-${target}`, async () => {
        setPaletteOpen(false)
        const list = sessions.length > 0 ? sessions : await listSessions()
        const k = list.filter((s) => s.record).map((s) => s.key)
        setOpenTabs(k.slice(0, 7))
        replaceTabLayout({
          pinned: [k[0]],
          colour: { [k[1]]: 'orange' },
          groups: [
            { id: 'shot-a', name: 'Review', colour: 'blue', collapsed: false },
            { id: 'shot-b', name: '', colour: 'green', collapsed: true }
          ],
          groupOf: { [k[2]]: 'shot-a', [k[3]]: 'shot-a', [k[4]]: 'shot-b', [k[5]]: 'shot-b' }
        })
        setOpenSessionKey(null)
        setGridView(false)
        setView(target)
        await new Promise((r) => setTimeout(r, 800))
      })
    }
    // Enough tabs to overflow the strip, the last one active: it sits flush
    // with the header's right edge.
    registerShotScreen('session-tabs-edge', async () => {
      setView('sessions')
      setPaletteOpen(false)
      const list = sessions.length > 0 ? sessions : await listSessions()
      const picks = list.filter((s) => s.record)
      setOpenTabs(picks.map((s) => s.key))
      setOpenSessionKey(picks[picks.length - 1]?.key ?? null)
      await new Promise((r) => setTimeout(r, 800))
    })
    // The chat view on the waiting session, with a question and a permission
    // prompt held open as the hook would.
    registerShotScreen('session-chat-shell', async () => {
      try {
        sessionStorage.setItem('cr-session-view', 'chat')
      } catch {
        // shot runs have storage; nothing to do without it
      }
      // A ! command with output, so the shot shows it open.
      await window.api.invoke('dev:chat-lines', 'fixture-waiting', [
        {
          type: 'user',
          message: { role: 'user', content: '<bash-input>./print-key.sh</bash-input>' }
        },
        {
          type: 'user',
          message: {
            role: 'user',
            content:
              "<bash-stdout>ALTER USER svc SET RSA_PUBLIC_KEY='MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAxyz';\nfingerprint: SHA256:" +
              'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA'.repeat(4) +
              '</bash-stdout><bash-stderr>warning: key reused</bash-stderr>'
          }
        }
      ])
      setView('sessions')
      setPaletteOpen(false)
      const list = sessions.length > 0 ? sessions : await listSessions()
      setOpenSessionKey(list.find((s) => s.claudeSessionId === 'fixture-waiting')?.key ?? null)
      await new Promise((r) => setTimeout(r, 800))
    })
    registerShotScreen('session-chat', async () => {
      try {
        sessionStorage.setItem('cr-session-view', 'chat')
      } catch {
        // shot runs have storage; nothing to do without it
      }
      await window.api.invoke('dev:seed-prompt', {
        session_id: 'fixture-waiting',
        tool_name: 'AskUserQuestion',
        tool_input: {
          questions: [
            {
              question: 'Delete the branches whose pull requests were closed without merging?',
              header: 'Closed PRs',
              multiSelect: false,
              options: [
                {
                  label: 'Only merged ones',
                  description: 'Leave closed, unmerged branches alone.'
                },
                { label: 'Closed ones too', description: 'Delete every branch whose PR is closed.' }
              ]
            }
          ]
        }
      })
      await window.api.invoke('dev:seed-prompt', {
        session_id: 'fixture-waiting',
        tool_name: 'Bash',
        tool_input: { command: 'git branch -D fixture/old-cleanup' },
        permission_suggestions: [
          { type: 'addRules', rules: [{ toolName: 'Bash' }], behavior: 'allow' }
        ]
      })
      setView('sessions')
      setPaletteOpen(false)
      const list = sessions.length > 0 ? sessions : await listSessions()
      setOpenSessionKey(list.find((s) => s.claudeSessionId === 'fixture-waiting')?.key ?? null)
      await new Promise((r) => setTimeout(r, 800))
    })
    // Saved messages: star the fixture chat's first message and replies, then
    // show them in the chat (the strip) or on Artifacts › Saved messages.
    const seedSaved = async (): Promise<void> => {
      type E = { kind: string; id: string; text: string; at: string | null }
      const have = await window.api.invoke<{ entryId: string }[]>('saved:list')
      const t = await window.api.invoke<{ entries?: E[] } | null>(
        'chat:transcript',
        'fixture-waiting'
      )
      const talk = (t?.entries ?? []).filter((e) => e.kind === 'user' || e.kind === 'assistant')
      const picks = [talk[0], talk[talk.length - 1]].filter((e): e is E => !!e)
      for (const e of picks) {
        if (have.some((h) => h.entryId === e.id)) continue
        await window.api.invoke('saved:toggle', 'fixture-waiting', {
          id: e.id,
          role: e.kind,
          text: e.text,
          at: e.at
        })
      }
      const first = (await window.api.invoke<{ id: string; entryId: string }[]>('saved:list')).find(
        (m) => m.entryId === picks[0]?.id
      )
      if (first) await window.api.invoke('saved:rename', first.id, 'Worktree cleanup ask')
    }
    registerShotScreen('saved-chat', async () => {
      try {
        sessionStorage.setItem('cr-session-view', 'chat')
      } catch {
        // shot runs have storage; nothing to do without it
      }
      await seedSaved()
      setView('sessions')
      setPaletteOpen(false)
      const list = sessions.length > 0 ? sessions : await listSessions()
      setOpenSessionKey(list.find((s) => s.claudeSessionId === 'fixture-waiting')?.key ?? null)
      await new Promise((r) => setTimeout(r, 1500))
    })
    registerShotScreen('saved-page', async () => {
      await seedSaved()
      setPaletteOpen(false)
      setView('artifacts')
      await new Promise((r) => setTimeout(r, 1500))
      const item = [
        ...document.querySelectorAll<HTMLElement>('[data-artifacts-rail] .projects-rail-item')
      ].find((el) => el.textContent?.trim().startsWith('Saved messages'))
      item?.click()
      await new Promise((r) => setTimeout(r, 600))
    })
    // dbt lineage on the Errored session (its worktree is a dbt project in the
    // fixture): the side panel, then the full-screen graph with every level.
    const openDbtSession = async (): Promise<(ms: number) => Promise<void>> => {
      try {
        sessionStorage.setItem('cr-session-view', 'chat')
      } catch {
        // shot runs have storage; nothing to do without it
      }
      setView('sessions')
      setPaletteOpen(false)
      const list = sessions.length > 0 ? sessions : await listSessions()
      setOpenSessionKey(list.find((s) => s.claudeSessionId === 'fixture-errored')?.key ?? null)
      const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
      for (let i = 0; i < 80 && !document.querySelector('[data-lineage-toggle]'); i++)
        await wait(100)
      document.querySelector<HTMLButtonElement>('[data-lineage-toggle]')?.click()
      for (let i = 0; i < 40 && !document.querySelector('[data-dbt-panel]'); i++) await wait(100)
      return wait
    }
    registerShotScreen('session-dbt-panel', async () => {
      const wait = await openDbtSession()
      await wait(800)
    })
    registerShotScreen('session-dbt-full', async () => {
      const wait = await openDbtSession()
      document
        .querySelector<HTMLButtonElement>('[data-dbt-panel] [aria-label="Full screen"]')
        ?.click()
      for (let i = 0; i < 40 && !document.querySelector('[data-dbt-full] .dbt-node'); i++)
        await wait(100)
      await wait(800)
    })
    // The chat view while Claude works: the working line at the foot.
    registerShotScreen('session-chat-working', async () => {
      try {
        sessionStorage.setItem('cr-session-view', 'chat')
      } catch {
        // shot runs have storage; nothing to do without it
      }
      setView('sessions')
      setPaletteOpen(false)
      const list = sessions.length > 0 ? sessions : await listSessions()
      setOpenSessionKey(list.find((s) => s.claudeSessionId === 'fixture-working')?.key ?? null)
      await new Promise((r) => setTimeout(r, 2500))
    })
    // A turn's work folded to one line, then opened: Claude's note, each step,
    // and one command opened to show all of it.
    for (const opened of [false, true]) {
      registerShotScreen(opened ? 'session-chat-work-open' : 'session-chat-work', async () => {
        try {
          sessionStorage.setItem('cr-session-view', 'chat')
        } catch {
          // shot runs have storage; nothing to do without it
        }
        setView('sessions')
        setPaletteOpen(false)
        const list = sessions.length > 0 ? sessions : await listSessions()
        setOpenSessionKey(list.find((s) => s.claudeSessionId === 'fixture-waiting')?.key ?? null)
        await new Promise((r) => setTimeout(r, 1500))
        document.querySelector('[data-chat-work]')?.scrollIntoView({ block: 'center' })
        if (opened) {
          document.querySelector<HTMLElement>('.cr-chat-work-summary')?.click()
          await new Promise((r) => setTimeout(r, 200))
          document.querySelectorAll<HTMLElement>('[data-chat-work] .cr-chat-tool')[1]?.click()
        }
        await new Promise((r) => setTimeout(r, 300))
      })
    }
    // A message sent while Claude works: it shows at once, marked queued.
    registerShotScreen('session-chat-queued', async () => {
      try {
        sessionStorage.setItem('cr-session-view', 'chat')
      } catch {
        // shot runs have storage; nothing to do without it
      }
      setView('sessions')
      setPaletteOpen(false)
      const list = sessions.length > 0 ? sessions : await listSessions()
      setOpenSessionKey(list.find((s) => s.claudeSessionId === 'fixture-working')?.key ?? null)
      await new Promise((r) => setTimeout(r, 1500))
      const box = document.querySelector<HTMLTextAreaElement>('.cr-chat-input')
      if (box) {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set?.call(
          box,
          '# and add the org id too'
        )
        box.dispatchEvent(new Event('input', { bubbles: true }))
      }
      await new Promise((r) => setTimeout(r, 100))
      document.querySelector<HTMLElement>('.cr-chat-send')?.click()
      await new Promise((r) => setTimeout(r, 300))
    })
    // The chat view's history: a long paste folded, its file as a chip, and a
    // reply with a code block (hovered, so its copy button shows).
    registerShotScreen('session-chat-history', async () => {
      try {
        sessionStorage.setItem('cr-session-view', 'chat')
      } catch {
        // shot runs have storage; nothing to do without it
      }
      setView('sessions')
      setPaletteOpen(false)
      const list = sessions.length > 0 ? sessions : await listSessions()
      setOpenSessionKey(list.find((s) => s.claudeSessionId === 'fixture-waiting')?.key ?? null)
      await new Promise((r) => setTimeout(r, 1500))
      document.querySelectorAll('[data-chat-you]')[1]?.scrollIntoView({ block: 'start' })
      await new Promise((r) => setTimeout(r, 300))
    })
    // The chat's boxes in focus: find open with a query, the message box
    // typed into, a question's "something else" field in use. Each should
    // show one ring, never a box inside a box.
    registerShotScreen('session-chat-focus', async () => {
      try {
        sessionStorage.setItem('cr-session-view', 'chat')
      } catch {
        // shot runs have storage; nothing to do without it
      }
      await window.api.invoke('dev:seed-prompt', {
        session_id: 'fixture-waiting',
        tool_name: 'AskUserQuestion',
        tool_input: {
          questions: [
            {
              question: 'Which branches should go?',
              header: 'Branches',
              multiSelect: false,
              options: [{ label: 'Only merged ones', description: 'Leave the rest.' }]
            }
          ]
        }
      })
      setView('sessions')
      setPaletteOpen(false)
      const list = sessions.length > 0 ? sessions : await listSessions()
      setOpenSessionKey(list.find((s) => s.claudeSessionId === 'fixture-waiting')?.key ?? null)
      await new Promise((r) => setTimeout(r, 1500))
      const fill = (el: HTMLInputElement | HTMLTextAreaElement | null, value: string): void => {
        if (!el) return
        const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement : HTMLInputElement
        Object.getOwnPropertyDescriptor(proto.prototype, 'value')?.set?.call(el, value)
        el.dispatchEvent(new Event('input', { bubbles: true }))
      }
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', metaKey: true }))
      await new Promise((r) => setTimeout(r, 300))
      fill(document.querySelector<HTMLInputElement>('.cr-chat-find-input'), 'worktree')
      fill(
        document.querySelector<HTMLTextAreaElement>('.cr-chat-input'),
        'Only the merged ones, thanks'
      )
      document.querySelector<HTMLTextAreaElement>('.cr-chat-input')?.focus()
      await new Promise((r) => setTimeout(r, 400))
    })
    registerShotScreen('session-detail', async () => {
      setView('sessions')
      setPaletteOpen(false)
      // React's own session list may not have finished its first IPC round
      // trip yet at shot time — fetch fresh rather than trust a possibly
      // stale closure over `sessions` (same fix as project-detail's shot
      // entry above; this one used to silently fall back to the plain
      // sessions list instead of opening a card).
      const list = sessions.length > 0 ? sessions : await listSessions()
      setOpenSessionKey(list[0]?.key ?? null)
    })
    // A session with its ticket's panel open over it: the terminal has to
    // keep drawing what it had. -before is the same session without it.
    const openTicketSession = async (): Promise<void> => {
      setView('sessions')
      setPaletteOpen(false)
      const list = await listSessions()
      const first =
        list.find((s) => s.record?.id === 'fixture-rec-ready') ?? list.find((s) => s.record)
      if (first?.record) await linkSessionToTicket(first.record.id, 'PROJ-101')
      setOpenSessionKey(first?.key ?? null)
      await new Promise((r) => setTimeout(r, 2500))
    }
    registerShotScreen('session-ticket-before', openTicketSession)
    // The Working session's header: its PRs, then the artifact it published,
    // with the artifact's menu open.
    registerShotScreen('session-artifact-menu', async () => {
      setPaletteOpen(false)
      const list = await listSessions()
      const working = list.find((s) => s.record?.id === 'fixture-rec-working')
      setView('sessions')
      setOpenSessionKey(working?.key ?? null)
      const prs = (): HTMLElement | undefined =>
        [...document.querySelectorAll<HTMLElement>('.cr-pill-folder')].find((el) =>
          /PRs/.test(el.textContent ?? '')
        )
      for (let i = 0; i < 60 && !prs(); i++) {
        await new Promise((r) => setTimeout(r, 100))
      }
      prs()?.click()
      await new Promise((r) => setTimeout(r, 400))
    })
    registerShotScreen('session-ticket-panel', async () => {
      await openTicketSession()
      for (let i = 0; i < 50 && !document.querySelector('.session-detail-ticket'); i++) {
        await new Promise((r) => setTimeout(r, 100))
      }
      document.querySelector<HTMLElement>('.session-detail-ticket')?.click()
      await new Promise((r) => setTimeout(r, 2500))
    })
    // Resume's positive case. The plain 'session-detail' shot opens list[0],
    // which is never the resumable record, so the control shipped verified only
    // in its hidden state. This targets the fixture's stopped-and-resumable
    // session by record id so the visible state is checkable too.
    registerShotScreen('new-session', async () => {
      setView('sessions')
      setPaletteOpen(false)
      setShowNewSessionForm(true)
    })
    // The project picker sits at the very bottom of the New session modal, so
    // it is the one menu whose panel lands outside the modal's clipped box —
    // this is the shot that catches it going missing again.
    registerShotScreen('new-session-projects', async () => {
      setView('sessions')
      setPaletteOpen(false)
      setShowNewSessionForm(true)
      await new Promise((resolve) => setTimeout(resolve, 300))
      document.querySelector<HTMLButtonElement>('.home-add-project-pill')?.click()
    })
    registerShotScreen('session-detail-menu', async () => {
      setView('sessions')
      setPaletteOpen(false)
      const list = sessions.length > 0 ? sessions : await listSessions()
      setOpenSessionKey(list[0]?.key ?? null)
      await new Promise((resolve) => setTimeout(resolve, 300))
      document.querySelector<HTMLButtonElement>('button[aria-label="More actions"]')?.click()
    })
    // Proves the menu is arrow-navigable and that the focus ring is visible:
    // open, then step down twice, so the shot lands on the third item.
    registerShotScreen('titlebar-menu-keyboard', async () => {
      setView('sessions')
      await new Promise((resolve) => setTimeout(resolve, 300))
      document.querySelector<HTMLButtonElement>('.app-titlebar-menu-button')?.click()
      await new Promise((resolve) => setTimeout(resolve, 150))
      for (let i = 0; i < 2; i++) {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
        await new Promise((resolve) => setTimeout(resolve, 50))
      }
      // Says in the shot which row focus actually landed on, so the check does
      // not rest on spotting a 2px ring in a screenshot.
      pushToast(`Focus: ${document.activeElement?.textContent?.trim() ?? 'nothing'}`)
      await new Promise((resolve) => setTimeout(resolve, 100))
    })
    registerShotScreen('history-cli', () => landOnProjectDetail('overview', 'cli'))
    // The worktree choice only exists once a project is picked, so the shot
    // has to pick one before there is anything to look at.
    registerShotScreen('new-session-worktree', async () => {
      setView('sessions')
      setPaletteOpen(false)
      setShowNewSessionForm(true)
      await new Promise((resolve) => setTimeout(resolve, 300))
      document.querySelector<HTMLButtonElement>('.home-add-project-pill')?.click()
      await new Promise((resolve) => setTimeout(resolve, 150))
      // The longest project name available, because a short one hides a row
      // that is too narrow for a real one.
      const items = Array.from(
        document.querySelectorAll<HTMLButtonElement>('.home-composer-popover-item')
      )
      const longest = items.sort(
        (a, b) => (b.textContent?.length ?? 0) - (a.textContent?.length ?? 0)
      )[0]
      ;(longest ?? items[0])?.click()
      await new Promise((resolve) => setTimeout(resolve, 250))
      // Nothing in this row may wrap: an option taller than its 28px means a
      // label broke across lines, which is what "cramped" looked like.
      const measure = (): string => {
        const opts = Array.from(document.querySelectorAll('.cr-segmented__option'))
        const tallest = Math.max(
          0,
          ...opts.map((el) => Math.round(el.getBoundingClientRect().height))
        )
        const row = document.querySelector('.home-composer-chips')
        return `${Math.round(row?.getBoundingClientRect().height ?? 0)}/${tallest}`
      }
      const checkout = measure()
      Array.from(document.querySelectorAll<HTMLButtonElement>('.cr-segmented__option'))
        .find((el) => /new worktree/i.test(el.textContent ?? ''))
        ?.click()
      await new Promise((resolve) => setTimeout(resolve, 250))
      // row height / tallest option, in both modes. 34/28 is one line; an
      // option above 28 means a label broke, and a row above ~34 means the
      // whole line wrapped.
      pushToast(`checkout ${checkout} · worktree ${measure()}`)
      await new Promise((resolve) => setTimeout(resolve, 200))
    })
    // Escape precedence: with a menu open inside the New session modal, one
    // Escape must close the menu and leave the modal standing. Before the
    // dismiss stack, both listened separately and both acted on the press.
    registerShotScreen('escape-precedence', async () => {
      setView('sessions')
      setShowNewSessionForm(true)
      await new Promise((resolve) => setTimeout(resolve, 300))
      document.querySelector<HTMLButtonElement>('.home-add-project-pill')?.click()
      await new Promise((resolve) => setTimeout(resolve, 150))
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      await new Promise((resolve) => setTimeout(resolve, 150))
      pushToast(
        `Menu: ${document.querySelector('.home-composer-popover') ? 'open' : 'closed'} · Modal: ${
          document.querySelector('.cr-modal') ? 'open' : 'closed'
        }`
      )
      await new Promise((resolve) => setTimeout(resolve, 100))
    })
    // Toasts used to render behind the title bar. This is the shot that says
    // whether they are visible, so it deliberately fires one long enough to
    // wrap and one with an action button.
    registerShotScreen('toast', async () => {
      setView('sessions')
      pushToast('Session deleted: feature/working. The worktree was removed.')
      pushToast('Hooks installed. Claude Code will report status to Control Room.')
      await new Promise((resolve) => setTimeout(resolve, 200))
    })
    registerShotScreen('titlebar-menu', async () => {
      setView('sessions')
      setPaletteOpen(false)
      await new Promise((resolve) => setTimeout(resolve, 300))
      document.querySelector<HTMLButtonElement>('.app-titlebar-menu-button')?.click()
    })
    // Why a session's terminal does or does not render — the fixture has had
    // real tmux panes all along and the detail screen still says there is no
    // pane to mirror, which has blocked every terminal check so far.
    // The terminal text size, checked the only way it can be: by looking.
    // This sets 17px on a terminal that is already running and leaves it
    // there, so the capture is compared against the same crop at 13px. Every
    // DOM proxy tried here lied — .xterm-rows has no height under the WebGL
    // renderer, and .xterm-helper-textarea is a constant 7.5x15 whatever the
    // terminal is doing. The setting is restored afterwards so the next shot
    // in a batch starts where it expects to.
    registerShotScreen('terminal-font-size', async () => {
      setView('sessions')
      setPaletteOpen(false)
      const list = sessions.length > 0 ? sessions : await listSessions()
      setOpenSessionKey(list.find((s) => s.tmux)?.key ?? list[0]?.key ?? null)
      await new Promise((resolve) => setTimeout(resolve, 800))
      await setAppSettings({ terminalFontSize: 17 })
      await new Promise((resolve) => setTimeout(resolve, 1200))
    })
    registerShotScreen('session-tmux-join', async () => {
      setView('sessions')
      const list = sessions.length > 0 ? sessions : await listSessions()
      const s0 = list[0]
      setOpenSessionKey(s0?.key ?? null)
      await new Promise((resolve) => setTimeout(resolve, 400))
      pushToast(
        `${s0?.record?.title ?? '?'} cwd=${s0?.cwd ?? '?'} tmux=${JSON.stringify(s0?.tmux)}`
      )
      await new Promise((resolve) => setTimeout(resolve, 100))
    })
    // Clicks an OSC 8 hyperlink in a real terminal. The link points at a
    // file:// URL, which main refuses and logs — proving our handler ran,
    // without opening anything. If xterm's own handler were still in play a
    // confirm dialog would appear instead and nothing would be logged.
    registerShotScreen('terminal-link-click', async () => {
      setView('sessions')
      const list = sessions.length > 0 ? sessions : await listSessions()
      setOpenSessionKey(list[0]?.key ?? null)
      await new Promise((resolve) => setTimeout(resolve, 1500))
      const screenEl = document.querySelector('.xterm-screen')
      if (!screenEl) {
        pushToast('No terminal on screen')
        return
      }
      const rect = screenEl.getBoundingClientRect()
      const rows = document.querySelectorAll('.xterm-rows > div').length || 24
      const cellH = rect.height / rows
      const cols = 80
      const cellW = rect.width / cols
      // Row 1, a few characters into "CLICKME".
      const x = rect.left + cellW * 3.5
      const y = rect.top + cellH * 0.5
      for (const type of ['mousedown', 'mouseup', 'click']) {
        screenEl.dispatchEvent(
          new MouseEvent(type, { bubbles: true, clientX: x, clientY: y, button: 0 })
        )
      }
      await new Promise((resolve) => setTimeout(resolve, 300))
      pushToast(`Clicked at ${Math.round(x)},${Math.round(y)}`)
      await new Promise((resolve) => setTimeout(resolve, 200))
    })
    // One of the asks that used to be a system confirm() dialog.
    // Clicking a card on a project page did nothing: the session detail only
    // renders under the Sessions view, and opening stopped switching to it.
    // Scrolls Home to the very bottom and reports the gap between the last
    // card and the end of the scroll. Padding on a flex scroll container is
    // silently dropped, so this measures rather than trusts the stylesheet.
    // Marking a session done has to clear it off Home. That is the whole
    // point of the action, and it is a filter in one file away from silently
    // not happening — so the round trip is exercised rather than assumed.
    registerShotScreen('home-mark-done', async () => {
      setView('home')
      setPaletteOpen(false)
      await new Promise((resolve) => setTimeout(resolve, 500))
      const titles = (): string[] =>
        Array.from(document.querySelectorAll('.session-card-title')).map(
          (el) => el.textContent?.trim() ?? ''
        )
      const before = titles()
      const list = sessions.length > 0 ? sessions : await listSessions()
      const target = list.find(
        (s) => s.record && !s.record.archivedAt && before.includes(s.record.title)
      )
      if (!target?.record) {
        pushToast('no eligible session on Home to mark done')
        return
      }
      const marked = target.record.title
      // Through the card's own menu, not the API behind it: the point of this
      // check is that the control on Home works, and calling archiveSession
      // directly would pass even with no menu on the card at all.
      const card = Array.from(document.querySelectorAll('.session-card')).find((el) =>
        el.querySelector('.session-card-title')?.textContent?.includes(marked)
      )
      card?.querySelector<HTMLButtonElement>('.cr-icon-button')?.click()
      await new Promise((resolve) => setTimeout(resolve, 200))
      const item = Array.from(
        document.querySelectorAll<HTMLButtonElement>('.cr-popover-item')
      ).find((el) => /mark as done/i.test(el.textContent ?? ''))
      if (!item) {
        pushToast('no "Mark as done" on the card menu')
        return
      }
      await new Promise((resolve) => setTimeout(resolve, 400))
      item.click()
      await new Promise((resolve) => setTimeout(resolve, 600))
      const after = titles()
      pushToast(
        `"${marked}": on Home ${before.length} -> ${after.length} cards, still listed: ${after.includes(marked)}`
      )
      await new Promise((resolve) => setTimeout(resolve, 200))
      await unarchiveSession(target.record.id)
      await refreshSessions()
    })
    // The card menu itself, left open.
    // The sessions list row menu, so the third of the three can be compared
    // with the other two.
    registerShotScreen('sessions-row-menu', async () => {
      setView('sessions')
      setPaletteOpen(false)
      await new Promise((resolve) => setTimeout(resolve, 700))
      // The row's own overflow trigger, not the project header's — the first
      // .overflow-menu-button on the page belongs to the project row above.
      // The row's own trigger. `.sessions-row-overflow` is the row's wrapper —
      // matching on .overflow-menu-button alone opened the project header's
      // menu instead, which is a different menu entirely.
      document
        .querySelector('.sessions-row-overflow')
        ?.querySelector<HTMLButtonElement>('.overflow-menu-button')
        ?.click()
      await new Promise((resolve) => setTimeout(resolve, 300))
    })
    registerShotScreen('home-card-menu', async () => {
      setView('home')
      setPaletteOpen(false)
      await new Promise((resolve) => setTimeout(resolve, 600))
      document
        .querySelector('.session-card')
        ?.querySelector<HTMLButtonElement>('.cr-icon-button')
        ?.click()
      await new Promise((resolve) => setTimeout(resolve, 300))
    })
    // Rename from a card. It is the one action in that menu that needed new
    // UI to exist there at all, so it is the one most likely to be a menu
    // entry that opens nothing.
    registerShotScreen('home-card-rename', async () => {
      setView('home')
      setPaletteOpen(false)
      await new Promise((resolve) => setTimeout(resolve, 600))
      const card = document.querySelector('.session-card')
      const was = card?.querySelector('.session-card-title')?.textContent?.trim() ?? '?'
      card?.querySelector<HTMLButtonElement>('.cr-icon-button')?.click()
      await new Promise((resolve) => setTimeout(resolve, 200))
      Array.from(document.querySelectorAll<HTMLButtonElement>('.cr-popover-item'))
        .find((el) => /rename/i.test(el.textContent ?? ''))
        ?.click()
      await new Promise((resolve) => setTimeout(resolve, 300))
      const field = document.querySelector<HTMLInputElement>('input[aria-label="Session name"]')
      if (!field) {
        pushToast('Rename opened no dialog')
        return
      }
      const setter = Object.getOwnPropertyDescriptor(
        window.HTMLInputElement.prototype,
        'value'
      )?.set
      setter?.call(field, `${was} renamed`)
      field.dispatchEvent(new Event('input', { bubbles: true }))
      await new Promise((resolve) => setTimeout(resolve, 150))
      Array.from(document.querySelectorAll<HTMLButtonElement>('button'))
        .find((el) => el.textContent?.trim() === 'Rename')
        ?.click()
      await new Promise((resolve) => setTimeout(resolve, 800))
      const now = document.querySelector('.session-card-title')?.textContent?.trim() ?? '?'
      pushToast(`"${was}" -> "${now}"`)
      await new Promise((resolve) => setTimeout(resolve, 200))
    })
    // A big text paste becomes a chip, not a wall of text and not an "empty
    // paste" error. Driven through a real paste event on the textarea.
    registerShotScreen('home-paste-text', async () => {
      setView('home')
      setPaletteOpen(false)
      await new Promise((resolve) => setTimeout(resolve, 500))
      const box = document.querySelector<HTMLTextAreaElement>('.home-composer textarea')
      if (!box) {
        pushToast('no composer textarea')
        return
      }
      box.focus()
      const data = new DataTransfer()
      data.setData(
        'text/plain',
        Array.from({ length: 120 }, (_, i) => `line ${i + 1} of a pasted log`).join('\n')
      )
      box.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true }))
      await new Promise((resolve) => setTimeout(resolve, 900))
      const chip = document.querySelector('.cr-attachment-chip-name')?.textContent?.trim()
      pushToast(`chip: "${chip ?? 'none'}" · composer holds ${box.value.length} chars`)
      await new Promise((resolve) => setTimeout(resolve, 200))
    })
    registerShotScreen('home-scrolled', async () => {
      setView('home')
      await new Promise((resolve) => setTimeout(resolve, 400))
      // Which element actually scrolls, rather than which one the stylesheet
      // says should — padding on the wrong element is invisible.
      const scrollers = Array.from(document.querySelectorAll('*'))
        .filter((el) => el.scrollHeight > el.clientHeight + 4)
        .map((el) => `${el.className || el.tagName}:${el.scrollHeight - el.clientHeight}`)
      pushToast(`Scrolling: ${scrollers.join(' | ').slice(0, 220)}`)
      const scroller = document.querySelector('.home-screen')
      if (!scroller) {
        pushToast('No home scroller')
        return
      }
      scroller.scrollTop = scroller.scrollHeight
      await new Promise((resolve) => setTimeout(resolve, 200))
      const cards = document.querySelectorAll('.session-card')
      const last = cards[cards.length - 1]
      const gap = last
        ? Math.round(scroller.getBoundingClientRect().bottom - last.getBoundingClientRect().bottom)
        : -1
      pushToast(`Gap below last card: ${gap}px`)
      await new Promise((resolve) => setTimeout(resolve, 200))
    })
    // Home with a project picked and New worktree selected — the branch box
    // only exists in that state.
    // Creates a session on a new worktree and reports whether the branch and
    // directory actually appeared. This is the path that failed with "branch
    // 'session/…' not found locally or on origin".
    // A sweep of the creation flows as a user drives them, through the
    // composer rather than the API behind it. Each check reports its own
    // toast, so the capture carries the whole run.
    // The starting-up state, caught in the window between the record existing
    // and discovery joining its pane. That window is exactly where "Not
    // running" used to be shown.
    // ⌘⏎ must start the session wherever focus is in the composer. Bound to
    // the prompt box alone, it stopped working the moment you touched the
    // branch field or the run-location switch.
    registerShotScreen('composer-cmd-enter', async () => {
      const results: string[] = []
      for (const spot of ['textarea', 'branch', 'switch']) {
        // The project page's composer: the branch field and the run-location
        // switch only exist once a project is chosen, and those are two of the
        // three places focus can be.
        await landOnProjectDetail(undefined)
        await new Promise((resolve) => setTimeout(resolve, 900))
        const box = document.querySelector<HTMLTextAreaElement>('.home-composer textarea')
        if (!box) {
          results.push(`${spot}: no composer`)
          continue
        }
        Array.from(document.querySelectorAll<HTMLButtonElement>('.cr-segmented__option'))
          .find((el) => /new worktree/i.test(el.textContent ?? ''))
          ?.click()
        await new Promise((resolve) => setTimeout(resolve, 200))
        Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set?.call(
          box,
          `cmd-enter from ${spot}`
        )
        box.dispatchEvent(new Event('input', { bubbles: true }))
        await new Promise((resolve) => setTimeout(resolve, 200))

        const target =
          spot === 'textarea'
            ? box
            : spot === 'branch'
              ? document.querySelector<HTMLElement>('.home-branch-input')
              : Array.from(
                  document.querySelectorAll<HTMLButtonElement>('.cr-segmented__option')
                ).find((el) => /new worktree/i.test(el.textContent ?? ''))
        if (!target) {
          results.push(`${spot}: not found`)
          continue
        }
        target.focus()
        // A session either got made or it did not. The button's label is no
        // use as the observable: on success the app navigates to the new
        // session, so the composer — and its button — is gone either way.
        const before = (await listSessions()).length
        target.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Enter', metaKey: true, bubbles: true })
        )
        await new Promise((resolve) => setTimeout(resolve, 4000))
        const after = (await listSessions()).length
        results.push(`${spot}: ${after > before ? 'started' : 'NOTHING HAPPENED'}`)
      }
      pushToast(results.join('  |  '))
      await new Promise((resolve) => setTimeout(resolve, 300))
    })
    registerShotScreen('session-starting', async () => {
      const list = projects.length > 0 ? projects : await listProjects()
      const project = list.find((p) => p.id !== 'general')
      if (!project) return pushToast('no project')
      const result = await createSession({
        creationId: crypto.randomUUID(),
        projectId: project.id,
        basedOn: 'new'
      })
      if (!result.ok || !result.record) return pushToast(`create failed: ${result.error}`)
      setView('sessions')
      await refreshSessions()
      setOpenSessionKey(`record:${result.record.id}`)
      // Deliberately short: discovery runs on a 2s poll, so waiting for it
      // would photograph the terminal instead of the state under test.
      await new Promise((resolve) => setTimeout(resolve, 500))
      const live = (await listSessions()).find((x) => x.record?.id === result.record?.id)
      pushToast(
        live
          ? `tmuxWindowId=${Boolean(live.record?.tmuxWindowId)} tmux=${Boolean(live.tmux)} alive=${live.alive} status=${live.status} reason=${live.record?.waitingReason ?? 'none'}`
          : 'no live session for the new record'
      )
      await new Promise((resolve) => setTimeout(resolve, 300))
    })
    registerShotScreen('flows-create', async () => {
      const say = (m: string): void => pushToast(m)
      const list = projects.length > 0 ? projects : await listProjects()
      const project = list.find((p) => p.id !== 'general')
      if (!project) return say('no project to create in')

      await landOnProjectDetail(undefined)
      await new Promise((resolve) => setTimeout(resolve, 900))

      const type = (text: string): boolean => {
        const box = document.querySelector<HTMLTextAreaElement>('.home-composer textarea')
        if (!box) return false
        Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set?.call(
          box,
          text
        )
        box.dispatchEvent(new Event('input', { bubbles: true }))
        return true
      }
      const fill = (sel: string, text: string): boolean => {
        const el = document.querySelector<HTMLInputElement>(sel)
        if (!el) return false
        Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set?.call(
          el,
          text
        )
        el.dispatchEvent(new Event('input', { bubbles: true }))
        return true
      }
      const pick = (label: RegExp): void => {
        Array.from(document.querySelectorAll<HTMLButtonElement>('.cr-segmented__option'))
          .find((el) => label.test(el.textContent ?? ''))
          ?.click()
      }
      const start = (): void => {
        Array.from(document.querySelectorAll<HTMLButtonElement>('button'))
          .find(
            (el) => !el.dataset.devContainerStart && /^Start in/.test(el.textContent?.trim() ?? '')
          )
          ?.click()
      }
      const countBefore = (await listSessions()).length

      // 1. Worktree session with a branch name of our own.
      const named = `sweep/${Date.now().toString(36)}`
      if (!type('sweep: worktree with a named branch'))
        return say('no composer on the project page')
      pick(/new worktree/i)
      await new Promise((resolve) => setTimeout(resolve, 200))
      if (!fill('.home-branch-input', named)) say('no branch field in worktree mode')
      await new Promise((resolve) => setTimeout(resolve, 200))
      start()
      await new Promise((resolve) => setTimeout(resolve, 6000))
      const after1 = await listSessions()
      const made = after1.find((x) => x.record?.branch === named)
      say(`named worktree: ${made ? `ok on ${made.record?.branch}` : 'NOT CREATED'}`)

      // 2. The same branch name again — must fail cleanly, not half-create.
      await landOnProjectDetail(undefined)
      await new Promise((resolve) => setTimeout(resolve, 900))
      type('sweep: duplicate branch name')
      pick(/new worktree/i)
      await new Promise((resolve) => setTimeout(resolve, 200))
      fill('.home-branch-input', named)
      await new Promise((resolve) => setTimeout(resolve, 200))
      start()
      await new Promise((resolve) => setTimeout(resolve, 6000))
      const err = document.querySelector('.home-composer-error')?.textContent?.trim()
      const after2 = await listSessions()
      say(`duplicate branch (${after2.length - after1.length} new): ${err ?? 'NO ERROR SHOWN'}`)

      // 3. This-checkout session.
      await landOnProjectDetail(undefined)
      await new Promise((resolve) => setTimeout(resolve, 900))
      type('sweep: investigate in the checkout')
      pick(/this checkout/i)
      await new Promise((resolve) => setTimeout(resolve, 200))
      start()
      await new Promise((resolve) => setTimeout(resolve, 6000))
      const after3 = await listSessions()
      say(
        `checkout session: ${after3.length - after2.length} new (total ${after3.length - countBefore} this run)`
      )
      await refreshSessions()
      await new Promise((resolve) => setTimeout(resolve, 400))
    })
    // Resume and delete, driven from the UI. Delete is the destructive one,
    // so it is checked against the filesystem afterwards, not just the list.
    registerShotScreen('flows-lifecycle', async () => {
      const results: string[] = []
      const say = (m: string): void => {
        results.push(m)
      }
      await landOnProjectDetail(undefined)
      await new Promise((resolve) => setTimeout(resolve, 900))
      const scroller = document.querySelector('.project-detail')
      scroller?.scrollTo(0, scroller.scrollHeight)
      await new Promise((resolve) => setTimeout(resolve, 400))

      // Resume, from History's Done tab.
      const tab = (label: RegExp): void => {
        Array.from(document.querySelectorAll<HTMLButtonElement>('.cr-segmented__option'))
          .find((el) => label.test(el.textContent?.trim() ?? ''))
          ?.click()
      }
      tab(/^Done/)
      await new Promise((resolve) => setTimeout(resolve, 400))
      const resume = Array.from(document.querySelectorAll<HTMLButtonElement>('button')).find(
        (el) => el.textContent?.trim() === 'Resume'
      )
      if (!resume) {
        say('resume: no Resume button under Done')
      } else {
        resume.click()
        await new Promise((resolve) => setTimeout(resolve, 25000))
        tab(/^Done/)
        await new Promise((resolve) => setTimeout(resolve, 300))
        const counts = Array.from(document.querySelectorAll('.cr-segmented__option'))
          .map((el) => el.textContent?.trim() ?? '')
          .filter((t) => /^(Active|Done|Ended)/.test(t))
          .join(' · ')
        say(`resume: ${counts}`)
      }

      // Delete, from a card menu on the Active board.
      scroller?.scrollTo(0, 0)
      await new Promise((resolve) => setTimeout(resolve, 400))
      const card = document.querySelector('.session-card')
      const title = card?.querySelector('.session-card-title')?.textContent?.trim() ?? '?'
      card?.querySelector<HTMLButtonElement>('.cr-icon-button')?.click()
      await new Promise((resolve) => setTimeout(resolve, 250))
      Array.from(document.querySelectorAll<HTMLButtonElement>('.cr-popover-item'))
        .find((el) => /^Delete/.test(el.textContent?.trim() ?? ''))
        ?.click()
      await new Promise((resolve) => setTimeout(resolve, 600))
      // The fixture's worktrees carry uncommitted changes on purpose, so the
      // dialog refuses until this is ticked. That refusal is the guard working;
      // tick it so the destructive path itself gets exercised.
      const discard = Array.from(
        document.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')
      ).find((el) => /discard/i.test(el.closest('label')?.textContent ?? ''))
      if (discard && !discard.checked) discard.click()
      await new Promise((resolve) => setTimeout(resolve, 300))
      const confirm = Array.from(document.querySelectorAll<HTMLButtonElement>('button')).find(
        (el) => /^Confirm delete$/.test(el.textContent?.trim() ?? '')
      )
      if (!confirm) {
        say('delete: no confirm button in the dialog')
      } else {
        confirm.click()
        await new Promise((resolve) => setTimeout(resolve, 5000))
        // A deleted record is kept on purpose, so the check is where it
        // lands, not whether it survived: Ended, never Done.
        const rec = (await listSessions()).find((x) => x.record?.title === title)?.record
        say(
          `delete "${title}": ${rec ? `kept, deletedAt=${Boolean(rec.deletedAt)}` : 'record gone'}`
        )
      }
      await refreshSessions()
      // Where a deleted session lands, and that it is not offered a Resume it
      // could only fail at.
      scroller?.scrollTo(0, scroller.scrollHeight)
      await new Promise((resolve) => setTimeout(resolve, 500))
      tab(/^Ended/)
      await new Promise((resolve) => setTimeout(resolve, 400))
      const rows = Array.from(document.querySelectorAll('.history-row, .cr-history-row'))
      const endedText = document.querySelector('.history-list, .cr-history-list')?.textContent ?? ''
      say(
        `ended tab: has "${title}" = ${endedText.includes(title)}, resume offered = ${/Resume/.test(endedText)} (${rows.length} rows)`
      )
      pushToast(results.join('  |  '))
      await new Promise((resolve) => setTimeout(resolve, 400))
    })
    registerShotScreen('create-worktree-session', async () => {
      const list = projects.length > 0 ? projects : await listProjects()
      const project = list.find((p) => p.id !== 'general')
      if (!project) {
        pushToast('No project to create in')
        return
      }
      const result = await createSession({
        creationId: crypto.randomUUID(),
        projectId: project.id,
        basedOn: 'new',
        prompt: undefined
      })
      pushToast(
        result.ok
          ? `Created on ${result.record?.branch ?? '?'} at ${result.record?.worktreePath ?? '?'}`
          : `Failed: ${result.error}`
      )
      await new Promise((resolve) => setTimeout(resolve, 300))
    })
    registerShotScreen('home-worktree', async () => {
      setView('home')
      await new Promise((resolve) => setTimeout(resolve, 400))
      document.querySelector<HTMLButtonElement>('.home-add-project-pill')?.click()
      await new Promise((resolve) => setTimeout(resolve, 150))
      document.querySelector<HTMLButtonElement>('.home-composer-popover-item')?.click()
      await new Promise((resolve) => setTimeout(resolve, 200))
      const segs = (): HTMLButtonElement[] =>
        Array.from(document.querySelectorAll<HTMLButtonElement>('.cr-segmented__option'))
      const worktreeX = (): number =>
        Math.round(
          segs()
            .find((el) => /new worktree/i.test(el.textContent ?? ''))
            ?.getBoundingClientRect().left ?? -1
        )
      // The switch must not move when you use it. This row is centred, so a
      // branch field that appears in one mode and not the other used to shift
      // both options ~114px sideways: the one you just clicked slid out from
      // under the pointer. Reported rather than eyeballed, because eyeballing
      // a screenshot is exactly what missed it.
      // Toggle to "This checkout" and back: the composer already opens in
      // worktree mode, so clicking "New worktree" is a no-op that moves
      // nothing and measures nothing.
      const before = worktreeX()
      segs()
        .find((el) => /this checkout/i.test(el.textContent ?? ''))
        ?.click()
      await new Promise((resolve) => setTimeout(resolve, 250))
      const during = worktreeX()
      segs()
        .find((el) => /new worktree/i.test(el.textContent ?? ''))
        ?.click()
      await new Promise((resolve) => setTimeout(resolve, 250))
      pushToast(`"New worktree" left: ${before} -> ${during} -> ${worktreeX()}`)
      await new Promise((resolve) => setTimeout(resolve, 200))
    })
    // Marking a session done has to move its row out of History's Active tab
    // then and there. The list is loaded once per project, so a refresh that
    // reloads live sessions instead of records leaves the row sitting exactly
    // where it was — which is what was reported.
    registerShotScreen('history-mark-done', async () => {
      await landOnProjectDetail(undefined)
      await new Promise((resolve) => setTimeout(resolve, 600))
      const scroller = document.querySelector('.project-detail')
      scroller?.scrollTo(0, scroller.scrollHeight)
      await new Promise((resolve) => setTimeout(resolve, 300))
      const counts = (): string =>
        Array.from(document.querySelectorAll('.cr-segmented__option'))
          .map((el) => el.textContent?.trim() ?? '')
          .filter((t) => /^(Active|Done|Ended)/.test(t))
          .join(' · ')
      const before = counts()
      const markDone = Array.from(document.querySelectorAll<HTMLButtonElement>('button')).find(
        (el) => el.textContent?.trim() === 'Mark done'
      )
      if (!markDone) {
        pushToast('no "Mark done" button in History')
        return
      }
      markDone.click()
      await new Promise((resolve) => setTimeout(resolve, 800))
      pushToast(`${before}  ->  ${counts()}`)
      await new Promise((resolve) => setTimeout(resolve, 200))
    })
    registerShotScreen('history-done', async () => {
      await landOnProjectDetail(undefined)
      await new Promise((resolve) => setTimeout(resolve, 500))
      const scroller = document.querySelector('.project-detail')
      scroller?.scrollTo(0, scroller.scrollHeight)
      await new Promise((resolve) => setTimeout(resolve, 200))
      const tabs = Array.from(document.querySelectorAll<HTMLButtonElement>('.cr-segmented__option'))
      const doneTab = tabs.find((el) => /^done/i.test(el.textContent?.trim() ?? ''))
      doneTab?.click()
      // Says so rather than photographing whichever tab was already selected,
      // which is what the old /archived/ match quietly started doing the
      // moment the tab was renamed.
      if (!doneTab) console.error('dev-shot: no "Done" tab to click')
      await new Promise((resolve) => setTimeout(resolve, 250))
      scroller?.scrollTo(0, scroller.scrollHeight)
      await new Promise((resolve) => setTimeout(resolve, 200))
    })
    registerShotScreen('project-scrolled', async () => {
      await landOnProjectDetail(undefined)
      await new Promise((resolve) => setTimeout(resolve, 500))
      const scroller = document.querySelector('.project-detail')
      if (!scroller) {
        pushToast('No project scroller')
        return
      }
      scroller.scrollTop = scroller.scrollHeight
      await new Promise((resolve) => setTimeout(resolve, 200))
      const last = scroller.lastElementChild
      const gap = last
        ? Math.round(scroller.getBoundingClientRect().bottom - last.getBoundingClientRect().bottom)
        : -1
      pushToast(`Gap below last section: ${gap}px`)
      await new Promise((resolve) => setTimeout(resolve, 200))
    })
    registerShotScreen('open-from-project', async () => {
      await landOnProjectDetail(undefined)
      await new Promise((resolve) => setTimeout(resolve, 400))
      document.querySelector<HTMLButtonElement>('.session-card')?.click()
      await new Promise((resolve) => setTimeout(resolve, 400))
    })
    registerShotScreen('confirm-remove-project', async () => {
      setView('sessions')
      setPaletteOpen(false)
      await new Promise((resolve) => setTimeout(resolve, 300))
      document.querySelector<HTMLButtonElement>('.overflow-menu-button')?.click()
      await new Promise((resolve) => setTimeout(resolve, 150))
      const items = Array.from(document.querySelectorAll<HTMLButtonElement>('.overflow-menu-item'))
      items.find((el) => /remove/i.test(el.textContent ?? ''))?.click()
      await new Promise((resolve) => setTimeout(resolve, 200))
    })
    registerShotScreen('session-menu', async () => {
      await landOnProjectDetail(undefined)
      await new Promise((resolve) => setTimeout(resolve, 400))
      document.querySelector<HTMLButtonElement>('.session-card .overflow-menu-button')?.click()
      await new Promise((resolve) => setTimeout(resolve, 300))
    })
    registerShotScreen('confirm-dialog', async () => {
      await landOnProjectDetail(undefined)
      await new Promise((resolve) => setTimeout(resolve, 400))
      document.querySelector<HTMLButtonElement>('.session-card .overflow-menu-button')?.click()
      await new Promise((resolve) => setTimeout(resolve, 150))
      const items = Array.from(document.querySelectorAll<HTMLButtonElement>('.cr-popover-item'))
      items.find((el) => /delete/i.test(el.textContent ?? ''))?.click()
      await new Promise((resolve) => setTimeout(resolve, 200))
    })
    registerShotScreen('session-detail-resumable', async () => {
      setView('sessions')
      setPaletteOpen(false)
      const list = sessions.length > 0 ? sessions : await listSessions()
      const resumable = list.find((s) => s.record?.id === 'fixture-rec-resumable')
      setOpenSessionKey(resumable?.key ?? list[0]?.key ?? null)
    })
    // Plan 4 Part 10 verification — expanded terminal, same screen, plus a
    // synthetic ⌘⏎ (SessionDetail's own maximize shortcut) so the shot
    // harness can capture the expanded state without a private test rig.
    registerShotScreen('session-detail-maximized', async () => {
      setView('sessions')
      setPaletteOpen(false)
      const list = sessions.length > 0 ? sessions : await listSessions()
      setOpenSessionKey(list[0]?.key ?? null)
      await new Promise((resolve) => setTimeout(resolve, 300))
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', metaKey: true }))
    })
    // Verification shots for plan 4 Part 7.2/7.4 — these two panels are
    // collapsed/closed by default, so land on the screen, wait a tick for
    // the first render, then simulate the same click a person would make to
    // open them, rather than adding a private "start open" test-only prop.
    registerShotScreen('project-detail-worktree-settings', async () => {
      setView('projects')
      setOpenSessionKey(null)
      setPaletteOpen(false)
      setShotProjectTab(undefined)
      setShotHistoryTab(undefined)
      const list = projects.length > 0 ? projects : await listProjects()
      setOpenProjectId(list[0]?.id ?? null)
      await new Promise((resolve) => setTimeout(resolve, 300))
      // Matched on the visible label, which CSS uppercases — so match it
      // case-insensitively rather than on a shape the DOM never had.
      const toggle = Array.from(
        document.querySelectorAll<HTMLButtonElement>('.cr-disclosure-header')
      ).find((el) => /worktree settings/i.test(el.textContent ?? ''))
      toggle?.click()
      await new Promise((resolve) => setTimeout(resolve, 400))
      document.querySelector('.cr-worktree-preview')?.scrollIntoView({ block: 'center' })
    })
    registerShotScreen('project-detail-worktree-overlay', async () => {
      setView('projects')
      setOpenSessionKey(null)
      setPaletteOpen(false)
      setShotProjectTab(undefined)
      setShotHistoryTab(undefined)
      const list = projects.length > 0 ? projects : await listProjects()
      setOpenProjectId(list[0]?.id ?? null)
      await new Promise((resolve) => setTimeout(resolve, 300))
      Array.from(document.querySelectorAll<HTMLButtonElement>('.cr-disclosure-header'))
        .find((el) => /^\s*worktrees/i.test(el.textContent ?? ''))
        ?.click()
      await new Promise((resolve) => setTimeout(resolve, 800))
      Array.from(document.querySelectorAll<HTMLElement>('.cr-worktree-card--clickable'))
        .find((c) => /fixture\/working/.test(c.textContent ?? ''))
        ?.querySelector<HTMLElement>('.cr-worktree-card-path')
        ?.click()
      await new Promise((resolve) => setTimeout(resolve, 1200))
    })
    registerShotScreen('project-detail-history', async () => {
      setView('projects')
      setOpenSessionKey(null)
      setPaletteOpen(false)
      setShotProjectTab(undefined)
      setShotHistoryTab(undefined)
      const list = projects.length > 0 ? projects : await listProjects()
      setOpenProjectId(list[0]?.id ?? null)
      await new Promise((resolve) => setTimeout(resolve, 900))
      document.querySelector('.history-bar')?.scrollIntoView({ block: 'start' })
    })
    registerShotScreen('project-detail-worktrees', async () => {
      setView('projects')
      setOpenSessionKey(null)
      setPaletteOpen(false)
      setShotProjectTab(undefined)
      setShotHistoryTab(undefined)
      const list = projects.length > 0 ? projects : await listProjects()
      setOpenProjectId(list[0]?.id ?? null)
      await new Promise((resolve) => setTimeout(resolve, 300))
      const toggle = Array.from(
        document.querySelectorAll<HTMLButtonElement>('.cr-disclosure-header')
      ).find((el) => /^\s*worktrees/i.test(el.textContent ?? ''))
      toggle?.click()
      await new Promise((resolve) => setTimeout(resolve, 600))
      toggle?.scrollIntoView({ block: 'start' })
    })
    // The branch view with its pull request card: the ready session's PR has a
    // failed check, so the card shows its log and "Ask Claude to fix".
    registerShotScreen('branch-pr-card', async () => {
      await landOnProjectDetail('git')
      for (let i = 0; i < 60 && !document.querySelector('[data-session-branch]'); i++) {
        await new Promise((resolve) => setTimeout(resolve, 100))
      }
      document.querySelector<HTMLElement>('[data-session-branch="fixture/ready"]')?.click()
      for (let i = 0; i < 60 && !document.querySelector('[data-pr-check]'); i++) {
        await new Promise((resolve) => setTimeout(resolve, 100))
      }
      document.querySelector<HTMLElement>('[data-pr-check="failed"] button')?.click()
      await new Promise((resolve) => setTimeout(resolve, 900))
    })
    // The same PR as a chip in the session's header, opened into the card.
    registerShotScreen('session-pr-chip', async () => {
      setView('sessions')
      setPaletteOpen(false)
      const list = sessions.length > 0 ? sessions : await listSessions()
      setOpenSessionKey(list.find((s) => s.record?.id === 'fixture-rec-ready')?.key ?? null)
      const chip = (): HTMLElement | null =>
        document.querySelector<HTMLElement>('[data-pr-header-chip] button')
      for (let i = 0; i < 60 && !chip(); i++) await new Promise((r) => setTimeout(r, 100))
      chip()?.click()
      await new Promise((r) => setTimeout(r, 1200))
    })
    registerShotScreen('session-detail-context-window', async () => {
      setView('sessions')
      setPaletteOpen(false)
      const list = sessions.length > 0 ? sessions : await listSessions()
      setOpenSessionKey(list[0]?.key ?? null)
      await new Promise((resolve) => setTimeout(resolve, 600))
      document.querySelector<HTMLButtonElement>('button[aria-label="More actions"]')?.click()
      await new Promise((resolve) => setTimeout(resolve, 150))
      Array.from(
        document.querySelectorAll<HTMLButtonElement>('.session-detail-menu [role="menuitem"]')
      )
        .find((b) => b.textContent?.trim() === 'Token usage')
        ?.click()
    })
    // Shots for the add-rule and new-skill bars and the keyboard help, so
    // each can be looked at in the real app.
    registerShotScreen('add-rule-dialog', async () => {
      await landOnProjectDetail('rules')
      await new Promise((resolve) => setTimeout(resolve, 300))
      document.querySelector<HTMLButtonElement>('[data-rules-add]')?.click()
    })
    registerShotScreen('new-skill-dialog', async () => {
      await landOnProjectDetail('skills')
      await new Promise((resolve) => setTimeout(resolve, 300))
      document.querySelector<HTMLButtonElement>('.skills-tab-new-button')?.click()
    })
    registerShotScreen('keyboard-help', () => {
      setView('sessions')
      setOpenSessionKey(null)
      setPaletteOpen(false)
      setKeyboardHelpOpen(true)
    })
    registerShotScreen('setup', () => {
      setView('sessions')
      setOpenSessionKey(null)
      setPaletteOpen(false)
      setSetupOpen(true)
    })
    // The terminal-tile grid, in each of its layouts. The layout is remembered
    // in localStorage, so the shot sets it before the grid mounts.
    for (const layout of ['urgency', 'activity'] as const) {
      registerShotScreen(layout === 'urgency' ? 'grid' : 'grid-activity', async () => {
        localStorage.setItem('grid-layout', JSON.stringify(layout))
        setView('sessions')
        setOpenSessionKey(null)
        setGridView(false)
        setPaletteOpen(false)
        await new Promise((r) => setTimeout(r, 100))
        setGridView(true)
        await new Promise((r) => setTimeout(r, 1500))
      })
    }
    registerShotScreen('gallery', () => {
      setView('gallery')
      setPaletteOpen(false)
    })
    registerShotScreen('settings', () => {
      setView('settings')
      setPaletteOpen(false)
    })
    // One Settings section per shot: the screen remembers the last section
    // it showed, so the shot sets it before opening the screen.
    for (const section of [
      'home',
      'views',
      'sessions',
      'editor',
      'containers',
      'appearance',
      'hooks',
      'health'
    ]) {
      registerShotScreen(`settings-${section}`, () => {
        try {
          localStorage.setItem('settings-section', JSON.stringify(section))
        } catch {
          // Blocked storage: the shot shows whichever section it has.
        }
        setView('settings')
        setPaletteOpen(false)
      })
    }
    // Appearance with the theme picker open.
    registerShotScreen('settings-themes', async () => {
      try {
        localStorage.setItem('settings-section', JSON.stringify('appearance'))
      } catch {
        // Blocked storage: the shot shows whichever section it has.
      }
      setView('settings')
      setPaletteOpen(false)
      await new Promise((r) => setTimeout(r, 300))
      const toggle = document.querySelector<HTMLElement>('.settings-item--disclosure button')
      if (toggle?.getAttribute('aria-expanded') !== 'true') toggle?.click()
      await new Promise((r) => setTimeout(r, 300))
    })
    // Each moving-scene layer, behind the Appearance chat preview, as an
    // unsaved draft theme (Backdrop.tsx).
    for (const kind of ['blobs', 'gradient', 'stars', 'snow', 'rain', 'waves', 'grid'] as const) {
      registerShotScreen(`theme-scene-${kind}`, async () => {
        try {
          localStorage.setItem('settings-section', JSON.stringify('appearance'))
        } catch {
          // Blocked storage: the shot shows whichever section it has.
        }
        const base = getTheme(theme.themeId)
        theme.previewDraftTheme({
          id: 'custom-shot',
          name: 'Shot',
          isDark: base.isDark,
          bg: base.bg,
          surface: base.surface,
          text: base.text,
          accent: base.accent,
          basedOn: base.id,
          backdropDim: 0.35,
          backdropMotion: false,
          scene: {
            layers: [
              {
                kind,
                colours: [base.accent, base.status.working, base.status.done],
                seconds: 20,
                amount: kind === 'blobs' ? 4 : kind === 'waves' ? 3 : 6,
                opacity: 0.9,
                angle: kind === 'rain' ? 14 : 120
              }
            ]
          }
        })
        setView('settings')
        setPaletteOpen(false)
        await new Promise((r) => setTimeout(r, 400))
        document.querySelector('[data-chat-appearance]')?.scrollIntoView({ block: 'start' })
        await new Promise((r) => setTimeout(r, 300))
      })
    }
    registerShotScreen('command-palette', () => {
      setView('sessions')
      setOpenSessionKey(null)
      setPaletteOpen(true)
    })
    // The palette with a query, its filters and the preview of the first result.
    const typeInPalette = async (text: string): Promise<HTMLInputElement | null> => {
      const input = document.querySelector<HTMLInputElement>('.command-palette-input')
      if (input) {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, text)
        input.dispatchEvent(new Event('input', { bubbles: true }))
      }
      return input
    }
    registerShotScreen('palette-preview', async () => {
      setView('sessions')
      setOpenSessionKey(null)
      setPaletteOpen(true)
      await new Promise((r) => setTimeout(r, 400))
      await typeInPalette('session')
      await new Promise((r) => setTimeout(r, 1500))
    })
    // A question to the chief, answered inline.
    registerShotScreen('palette-ask', async () => {
      setView('sessions')
      setOpenSessionKey(null)
      setPaletteOpen(true)
      await new Promise((r) => setTimeout(r, 400))
      const input = await typeInPalette('which sessions need me?')
      await new Promise((r) => setTimeout(r, 400))
      input?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
      await new Promise((r) => setTimeout(r, 2500))
    })
    // The palette with a word typed that two messages of the Waiting session hold.
    registerShotScreen('message-search', async () => {
      setView('sessions')
      setOpenSessionKey(null)
      setPaletteOpen(true)
      await new Promise((r) => setTimeout(r, 400))
      const input = document.querySelector<HTMLInputElement>('.command-palette-input')
      if (input) {
        // React tracks the value itself, so set it the way the browser does.
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(
          input,
          'worktrees'
        )
        input.dispatchEvent(new Event('input', { bubbles: true }))
      }
      await new Promise((r) => setTimeout(r, 1200))
    })
    // Route through the theme controller (not a raw DOM attribute write) so
    // it doesn't race with ThemeProvider's own settings-driven effect.
    initShotListener((themeId) => theme.setTheme(themeId))
  }, [
    sessions,
    theme,
    projects,
    pushToast,
    refreshSessions,
    refreshProjects,
    setOpenTabs,
    openSessionByKey,
    replaceTabLayout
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
      if (!result.ok) pushToast(result.error ?? 'Could not open it in your editor.')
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
      setInboxOpen(false)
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
      const scope = document.querySelector('[data-inbox-tray]') ?? document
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
    palette: () => setPaletteOpen(true),
    projects: () => setView('projects'),
    sessions: () => setView('sessions'),
    inbox: () => setInboxOpen((o) => !o),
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
      if (view !== 'sessions' && view !== 'backlog' && view !== 'artifacts') return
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
    <ChiefContext.Provider value={chiefUi}>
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
          inboxUnread={inbox.view.unread}
          size={shellSize}
          onOpenPalette={() => setPaletteOpen(true)}
          onOpenSettings={() => setView('settings')}
          onOpenDataFolder={handleOpenDataFolder}
          onNewSession={() => setShowNewSessionForm(true)}
          inboxOpen={inboxOpen}
          onToggleInbox={() => setInboxOpen((o) => !o)}
          chiefWaiting={chiefFeed.waiting}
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
                    style={{ flexBasis: sidebarHidden ? 0 : `${sidebarWidth}px` }}
                    inert={sidebarHidden || undefined}
                    aria-hidden={sidebarHidden || undefined}
                    data-sidebar
                  >
                    <div className="sidebar-column-inner" style={{ width: `${sidebarWidth}px` }}>
                      {view === 'backlog' || view === 'settings' || view === 'projects' ? (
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
                        onDoubleClick={() => setSidebarWidth(SIDEBAR_DEFAULT)}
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
                    {crashTest && <CrashForTest />}
                    {view === 'home' ? (
                      <HomeScreen
                        dock={<ChiefPanel variant="docked" />}
                        onViewTickets={() => {
                          setOpenSessionKey(null)
                          setGridView(false)
                          setView('backlog')
                        }}
                        onSessionCreated={(record, group) => {
                          refreshSessions()
                          // `LiveSession.key` comes from sessionIdentityCandidates()
                          // (engine/status.ts), which puts `record:<id>` first whenever a
                          // record exists — and a session we just created always has one.
                          // Building the key any other way here matched nothing, so Start
                          // silently dropped you back on the Sessions list.
                          openSessionInGroup(`record:${record.id}`, group)
                        }}
                        onViewAllProjects={() => setView('projects')}
                        sessions={sessions}
                        onOpenSession={openSessionFrom}
                        onViewAllSessions={() => setView('sessions')}
                        onSessionsChanged={refreshSessions}
                        pushToast={pushToast}
                        onStartTicketSession={(seed) => {
                          setComposerSeed(seed)
                          setShowNewSessionForm(true)
                        }}
                        onOpenTicket={openPeek}
                      />
                    ) : view === 'backlog' ? (
                      <BacklogScreen
                        previewSetup={jiraSetupPreview}
                        sidebarHidden={sidebarHidden}
                        sidebarWidth={sidebarWidth}
                        sessions={sessions}
                        pushToast={pushToast}
                        onOpenSession={openSessionByKey}
                        openTicket={openTicket}
                        onTicketOpened={clearOpenTicket}
                        onStartSession={(seed) => {
                          setComposerSeed(seed)
                          setShowNewSessionForm(true)
                        }}
                      />
                    ) : view === 'artifacts' ? (
                      <ArtifactsScreen
                        onOpenTicket={(key) => openPeek(key)}
                        onOpenSession={(key) => {
                          setView('sessions')
                          openSessionByKey(key)
                        }}
                        onStartSession={(seed) => {
                          setComposerSeed(seed)
                          setShowNewSessionForm(true)
                        }}
                        pushToast={pushToast}
                      />
                    ) : view === 'chief' ? (
                      <ChiefScreen review={reviewQueue} onOpenBranch={openBranch} />
                    ) : view === 'settings' ? (
                      <SettingsScreen theme={theme} onOpenSetup={() => setSetupOpen(true)} />
                    ) : view === 'gallery' ? (
                      <Suspense fallback={null}>
                        <PrimitivesGallery />
                      </Suspense>
                    ) : view === 'projects' ? (
                      openProjectId && projects.find((p) => p.id === openProjectId) ? (
                        <ProjectDetail
                          key={openProjectId}
                          project={projects.find((p) => p.id === openProjectId)!}
                          sessions={sessions}
                          onBack={() => setOpenProjectId(null)}
                          onSessionsChanged={refreshSessions}
                          onProjectsChanged={refreshProjects}
                          onOpenSession={openSessionFrom}
                          pushToast={pushToast}
                          initialTab={shotProjectTab}
                          initialHistoryTab={shotHistoryTab}
                          reviewQueue={reviewQueue}
                          branchRequest={branchRequest}
                          onOpenTicket={openPeek}
                          onNewSession={(projectId) => {
                            setNewSessionProjectId(projectId)
                            setNewSessionNewBranch(true)
                            setShowNewSessionForm(true)
                          }}
                        />
                      ) : (
                        <ProjectsListScreen
                          projects={projects}
                          sessions={sessions}
                          onProjectsChanged={refreshProjects}
                          onOpenProject={setOpenProjectId}
                          pushToast={pushToast}
                        />
                      )
                    ) : (
                      // Sessions: one strip of tabs, the list pinned first under a house.
                      // The list stays mounted beneath an open session (hidden, not
                      // removed), so its filters, sort and scroll are where you left
                      // them when you come back — switching tabs, not reloading a page.
                      <div
                        className={
                          tabsPlace === 'sidebar'
                            ? 'cr-session-screen cr-session-screen--no-strip'
                            : 'cr-session-screen'
                        }
                      >
                        {tabsPlace === 'top' && (
                          <SessionTabs
                            tabs={tabSessions}
                            activeKey={openSession?.key ?? null}
                            homeUnread={sessions.filter((s) => s.unread).length}
                            onHome={goToSessionsList}
                            onShowUnread={handleShowUnread}
                            onSelect={openSessionByKey}
                            onClose={closeTab}
                            onCloseOthers={closeOtherTabs}
                            onCloseToRight={closeTabsToRight}
                            onReorder={reorderTabs}
                            tabLayout={tabLayout}
                            onCloseGroup={closeTabGroup}
                            onCloseTabs={closeTabs}
                            onChanged={refreshSessions}
                            onReopenClosed={reopenableKey ? reopenClosedTab : undefined}
                            pushToast={pushToast}
                          />
                        )}
                        <div className="cr-session-body">
                          <div
                            className={
                              openSession
                                ? 'cr-sessions-home cr-sessions-home--behind'
                                : 'cr-sessions-home'
                            }
                            aria-hidden={openSession ? true : undefined}
                          >
                            {gridView ? (
                              // Grid tiles poll their panes; no point while hidden.
                              !openSession && (
                                <GridView
                                  sessions={sessions}
                                  projects={projects}
                                  onOpenSession={openSessionFrom}
                                  onExitGrid={() => setGridView(false)}
                                />
                              )
                            ) : (
                              <SessionsScreen
                                sessions={sessions}
                                projects={projects}
                                selectedProjectId={selectedProjectId}
                                pushToast={pushToast}
                                unreadOnly={unreadOnly}
                                onUnreadOnlyChange={setUnreadOnly}
                                statusFilter={statusFilter}
                                onStatusFilterChange={setStatusFilter}
                                onOpenTicket={openPeek}
                                onAdopted={refreshSessions}
                                onOpenSession={openSessionFrom}
                                onOpenSessionPr={(key, target) => {
                                  setPrPanelRequest({ key, target })
                                  openSessionByKey(key)
                                }}
                                onClearFilter={() => {
                                  setSelectedProjectId(null)
                                }}
                                onNewSession={(projectId) => {
                                  setNewSessionProjectId(projectId ?? null)
                                  setShowNewSessionForm(true)
                                }}
                                onProjectsChanged={refreshProjects}
                                onOpenInIde={handleOpenInIde}
                              />
                            )}
                          </div>
                          {openSession && (
                            <SessionDetail
                              // A fresh detail per tab, so nothing — a half-typed rename,
                              // an open menu, the terminal — carries over from the last.
                              key={openSession.key}
                              session={openSession}
                              projectName={
                                projects.find((p) => p.id === openSession.record?.projectId)
                                  ?.name ??
                                projects.find(
                                  (p) =>
                                    openSession.cwd === p.repoPath ||
                                    openSession.cwd.startsWith(`${p.worktreeRoot}/`)
                                )?.name ??
                                null
                              }
                              // Deleted or ended from inside: its tab goes with it.
                              onClose={() => closeTab(openSession.key)}
                              sessions={sessions}
                              projectId={
                                projects.find((p) => p.id === openSession.record?.projectId)?.id ??
                                null
                              }
                              onOpenSession={openSessionByKey}
                              onOpenProject={(id) => {
                                setView('projects')
                                setOpenProjectId(id)
                              }}
                              onSessionUpdated={refreshSessions}
                              pushToast={pushToast}
                              // Opens over the session, so you stay in it; the panel's
                              // "Open on Backlog" carries on there.
                              // The pill toggles: open, or closed if it's the one open.
                              onOpenTicket={(key) =>
                                peekTicket === key ? setPeekTicket(null) : openPeek(key)
                              }
                              onShowTicket={openPeek}
                              openPrPanel={
                                prPanelRequest?.key === openSession.key
                                  ? prPanelRequest.target
                                  : null
                              }
                              onPrPanelOpened={() => setPrPanelRequest(null)}
                            />
                          )}
                        </div>
                      </div>
                    )}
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

        {inboxOpen && (
          <InboxTray
            inbox={inbox}
            sessions={sessions}
            onClose={() => setInboxOpen(false)}
            onOpenSession={openSessionByKey}
            onOpenTicket={(key) => openPeek(key)}
          />
        )}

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
                        pushToast('Attach command copied.')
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
                pushToast(`Session created: ${record.title}. The agent is starting.`)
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
    </ChiefContext.Provider>
  )
}

export default App

/** Throws when rendered: the check's way to crash a screen on purpose. */
function CrashForTest(): React.JSX.Element {
  throw new Error('test crash from the pages check')
}
