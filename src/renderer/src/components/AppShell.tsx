import { keyText } from '../lib/platform'
import { useLayoutEffect, useRef, useState } from 'react'
import type { LiveSession } from '../../../main/store/types'
import { KEYBOARD_MAP, type KeyboardActionId } from '../keyboard'
import { Button, SegmentedControl, IconButton, Icon, Popover, Tooltip } from './primitives'
import { isLiveStatus } from '../lib/gridLayout'

const comboOf = (id: KeyboardActionId): string | undefined =>
  KEYBOARD_MAP.find((e) => e.id === id)?.combo

export type MainView = 'home' | 'projects' | 'sessions' | 'backlog' | 'artifacts' | 'chief'
// 'gallery' is a dev-only route (the primitives gallery, plan 3 milestone
// V1) reached only via the shot harness — never a MainView, so it never
// appears in normal navigation.
export type AppView = MainView | 'settings' | 'gallery'

/**
 * How much of the title bar's right side has folded to fit, 0 to 3. Search
 * becomes an icon first, then "N need you" becomes an icon and a count, then
 * "New" becomes a plus. The left side (the tabs) never gives way.
 */
const MAX_FOLD = 3

/**
 * Folds the right side, one step at a time, until it fits the room the tabs
 * leave. Measured, not guessed: the tabs' width changes with the counts on
 * them, and the right side's with "9 need you" against "All clear". The width
 * each step takes is remembered, so the bar can open back up the moment there
 * is room, and one that was never measured is tried once.
 */
function useTitlebarFold(
  barRef: React.RefObject<HTMLDivElement | null>,
  rightRef: React.RefObject<HTMLDivElement | null>,
  content: string
): number {
  const [fold, setFold] = useState(0)
  const widths = useRef<Record<number, number>>({})
  const [tick, setTick] = useState(0)
  const lastContent = useRef(content)
  useLayoutEffect(() => {
    const bar = barRef.current
    if (!bar) return
    const ro = new ResizeObserver(() => setTick((n) => n + 1))
    ro.observe(bar)
    const left = bar.querySelector('.app-titlebar-left')
    if (left) ro.observe(left)
    return () => ro.disconnect()
  }, [barRef])
  useLayoutEffect(() => {
    const right = rightRef.current
    if (!right) return
    if (lastContent.current !== content) {
      // The words changed, so the widths measured for them no longer hold.
      lastContent.current = content
      widths.current = {}
    }
    const kids = Array.from(right.children) as HTMLElement[]
    const gap = parseFloat(getComputedStyle(right).columnGap) || 0
    const used = kids.reduce((n, k) => n + k.offsetWidth, 0) + gap * Math.max(0, kids.length - 1)
    const room = right.clientWidth
    widths.current[fold] = used
    if (used > room + 0.5 && fold < MAX_FOLD) setFold(fold + 1)
    else if (fold > 0) {
      const wider = widths.current[fold - 1]
      if (wider === undefined || wider <= room + 0.5) setFold(fold - 1)
    }
    // tick: the bar or the tabs changed size.
  }, [rightRef, content, fold, tick])
  return fold
}

export type ShellSize = 'wide' | 'medium' | 'narrow'

interface Props {
  view: AppView
  onSelectView: (view: MainView) => void
  sessions: LiveSession[]
  /** Inbox rows not yet read: the count beside the Inbox button. */
  inboxUnread: number
  /** Finished sessions not yet marked "Looks good": the count beside Review. */
  /** The Inbox tray is open. */
  inboxOpen: boolean
  onToggleInbox: () => void
  /** Things waiting on you (chief items, which include sessions that ask or fail): the number on "need you". */
  chiefWaiting: number
  chiefOpen: boolean
  onToggleChief: () => void
  /** Home has a docked chief column: the toggle beside Chief folds it. */
  chiefDockAvailable: boolean
  chiefDockHidden: boolean
  onToggleChiefDock: () => void
  // Which breakpoint (plan 3, 1.5) the shell currently sits in, computed by a
  // ResizeObserver on the shell in App.tsx — never a viewport media query.
  size: ShellSize
  onOpenPalette: () => void
  onOpenSettings: () => void
  onOpenDataFolder: () => void
  onNewSession: () => void
  onViewSessions: () => void
  onToggleSidebar: () => void
  sidebarHidden: boolean
  /** The rail only exists on the Sessions view, so the toggle only exists there. */
  sidebarAvailable: boolean
  onToggleGridView: () => void
  gridViewActive: boolean
  onOpenKeyboardHelp: () => void
}

export default function AppShell({
  view,
  onSelectView,
  sessions,
  inboxUnread,
  inboxOpen,
  onToggleInbox,
  chiefWaiting,
  chiefOpen,
  onToggleChief,
  chiefDockAvailable,
  chiefDockHidden,
  onToggleChiefDock,
  size, // Kept for Props compatibility (B6 doesn't use responsive sizing)
  onOpenPalette,
  onOpenSettings,
  onOpenDataFolder,
  onNewSession,
  onViewSessions,
  onToggleSidebar,
  sidebarHidden,
  sidebarAvailable,
  onToggleGridView,
  gridViewActive,
  onOpenKeyboardHelp
}: Props): React.JSX.Element {
  void size
  // Running sessions now show on the Sessions tab, and the Inbox is in the menu.
  void inboxOpen
  void onViewSessions
  const [overflowOpen, setOverflowOpen] = useState(false)
  const overflowAnchor = useRef<HTMLDivElement>(null)
  const barRef = useRef<HTMLDivElement>(null)
  const rightRef = useRef<HTMLDivElement>(null)

  // Count active sessions (working status)
  // Running sessions: everything with a live agent, not only those mid-turn.
  // Counting 'working' alone said "No active sessions" whenever every agent
  // was waiting on you, which is most of the time.
  const running = sessions.filter((s) => isLiveStatus(s.status) && s.status !== 'shell')
  const activeCount = running.length
  // Only what needs you. Unread Inbox rows (ticket moves and the like) stay in the menu.
  const need = chiefWaiting
  const fold = useTitlebarFold(barRef, rightRef, `${need}|${inboxUnread}`)

  return (
    <div className="app-titlebar" ref={barRef}>
      <div className="app-titlebar-left">
        {/* Only on Sessions, because that is the only view with a rail to
            toggle. A button that visibly does nothing on three of four screens
            is worse than no button — CLAUDE.md: a control exists only if it
            works. ⌘B is gated the same way in App.tsx.

            The slot is always here though, empty on the other views. It used
            to appear and disappear with the button, which shoved Home /
            Projects / Sessions sideways every time you opened or left a
            session — the one control on this bar you navigate by, moving
            under the cursor. */}
        <div className="app-titlebar-sidebar-slot">
          {sidebarAvailable && (
            <div className="app-titlebar-no-drag">
              {/* Hiding the rail is also ⌘B. The button exists because a state you
              can only get out of with a shortcut is a state people get stuck
              in — and it carries aria-pressed so it reads as a toggle. */}
              <IconButton
                icon={sidebarHidden ? 'PanelLeftOpen' : 'PanelLeftClose'}
                label={sidebarHidden ? 'Show sidebar' : 'Hide sidebar'}
                keys="⌘B"
                size={32}
                variant="ghost"
                aria-pressed={!sidebarHidden}
                onClick={onToggleSidebar}
              />
            </div>
          )}
        </div>
        <div className="app-titlebar-no-drag">
          <SegmentedControl
            options={[
              { value: 'home' as MainView, label: 'Home' },
              { value: 'projects' as MainView, label: 'Projects' },
              {
                value: 'sessions' as MainView,
                label: 'Sessions',
                count: activeCount > 0 ? activeCount : undefined
              },
              { value: 'backlog' as MainView, label: 'Tickets' },
              { value: 'artifacts' as MainView, label: 'Artifacts' },
              { value: 'chief' as MainView, label: 'Chief' }
            ]}
            // Home is where the app starts, and until now nothing could get
            // back to it — the switcher offered only the other two, so the
            // composer screen was unreachable the moment you navigated away.
            // Nothing selected on Settings or the dev gallery, rather than
            // lighting up Sessions — the switcher was claiming you were
            // somewhere you were not.
            value={
              view === 'home' ||
              view === 'projects' ||
              view === 'sessions' ||
              view === 'backlog' ||
              view === 'artifacts' ||
              view === 'chief'
                ? view
                : ('' as MainView)
            }
            onChange={onSelectView}
            variant="quiet"
            aria-label="Primary view"
          />
        </div>
      </div>

      <div className="app-titlebar-right" ref={rightRef} data-fold={fold}>
        <button
          type="button"
          className="app-titlebar-search-button app-titlebar-no-drag"
          onClick={onOpenPalette}
          title={
            fold >= 1
              ? keyText('Search sessions, projects, commands… (⌘K)')
              : 'Search sessions, projects, commands…'
          }
          aria-label="Search sessions, projects, commands…"
        >
          <Icon name="Search" size={14} />
          <span className="app-titlebar-search-text">Search</span>
          <kbd className="app-titlebar-search-kbd">{keyText('⌘K')}</kbd>
        </button>

        {/* The one accent control on the bar: what waits on you. On Home, where
            the chief is docked, it folds and opens that column; elsewhere it
            opens the chief. */}
        <Tooltip
          label={
            need > 0
              ? `${chiefWaiting} ${chiefWaiting === 1 ? 'needs' : 'need'} you`
              : 'Nothing needs you'
          }
        >
          <button
            type="button"
            className={`app-titlebar-need app-titlebar-no-drag${need > 0 ? ' app-titlebar-need--on' : ''}`}
            data-titlebar-need
            data-count={need}
            data-chief-dock-toggle={chiefDockAvailable || undefined}
            aria-pressed={chiefDockAvailable ? !chiefDockHidden : chiefOpen}
            aria-keyshortcuts="Meta+J"
            aria-label={need > 0 ? `${need} need you` : 'All clear'}
            onClick={chiefDockAvailable ? onToggleChiefDock : onToggleChief}
          >
            <Icon name="Sparkles" size={14} />
            <span className="app-titlebar-need-text">
              {need > 0 ? `${need} need you` : 'All clear'}
            </span>
            {need > 0 && <span className="app-titlebar-need-count">{need}</span>}
          </button>
        </Tooltip>

        <Button
          variant="outlined"
          size="primary"
          className="app-titlebar-new app-titlebar-no-drag"
          aria-label="New session"
          title="Create new session"
          keys="⌘N"
          onClick={onNewSession}
        >
          <Icon name="Plus" size={14} />
          <span className="app-titlebar-new-label">New</span>
        </Button>

        <div className="app-titlebar-menu app-titlebar-no-drag" ref={overflowAnchor}>
          <Tooltip label="More options">
            <button
              type="button"
              className="app-titlebar-menu-button"
              aria-haspopup="menu"
              aria-expanded={overflowOpen}
              data-inbox-unread={inboxUnread}
              onClick={() => setOverflowOpen((v) => !v)}
            >
              <Icon name="MoreHorizontal" size={16} />
            </button>
          </Tooltip>
          <Popover
            open={overflowOpen}
            onClose={() => setOverflowOpen(false)}
            anchorRef={overflowAnchor}
            placement="bottom-end"
            className="app-titlebar-menu-list"
            aria-label="More options"
          >
            <button
              type="button"
              role="menuitem"
              className="app-titlebar-menu-item"
              data-menu-inbox
              onClick={() => {
                setOverflowOpen(false)
                onToggleInbox()
              }}
            >
              <span>{inboxUnread > 0 ? `Updates · ${inboxUnread} unread` : 'Updates'}</span>
              <kbd className="app-titlebar-menu-kbd">{comboOf('inbox')}</kbd>
            </button>
            <button
              type="button"
              role="menuitem"
              className="app-titlebar-menu-item"
              onClick={() => {
                setOverflowOpen(false)
                onToggleGridView()
              }}
            >
              <span>{gridViewActive ? 'Hide grid' : 'Show grid'}</span>
              <kbd className="app-titlebar-menu-kbd">{comboOf('grid')}</kbd>
            </button>
            <button
              type="button"
              role="menuitem"
              className="app-titlebar-menu-item"
              onClick={() => {
                setOverflowOpen(false)
                onOpenKeyboardHelp()
              }}
            >
              <span>Keyboard shortcuts</span>
              <kbd className="app-titlebar-menu-kbd">{comboOf('help')}</kbd>
            </button>
            <button
              type="button"
              role="menuitem"
              className="app-titlebar-menu-item"
              onClick={() => {
                setOverflowOpen(false)
                onOpenSettings()
              }}
            >
              <span>Settings</span>
              <kbd className="app-titlebar-menu-kbd">{comboOf('settings')}</kbd>
            </button>
            <button
              type="button"
              role="menuitem"
              className="app-titlebar-menu-item"
              onClick={() => {
                setOverflowOpen(false)
                onOpenDataFolder()
              }}
            >
              <span>Open data folder</span>
            </button>
          </Popover>
        </div>
      </div>
    </div>
  )
}
