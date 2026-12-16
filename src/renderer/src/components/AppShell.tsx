import { useRef, useState } from 'react'
import type { LiveSession } from '../../../main/store/types'
import { KEYBOARD_MAP, type KeyboardActionId } from '../keyboard'
import { SegmentedControl, IconButton, Icon, Popover, Tooltip } from './primitives'
import { isLiveStatus } from '../lib/gridLayout'

const comboOf = (id: KeyboardActionId): string | undefined =>
  KEYBOARD_MAP.find((e) => e.id === id)?.combo

/**
 * A count beside an icon. Always drawn, so its width never changes; at zero it
 * is transparent. Keeps the last non-zero number while it fades out.
 */
function CountSlot({ value }: { value: number }): React.JSX.Element {
  const [shown, setShown] = useState(value)
  if (value > 0 && value !== shown) setShown(value)
  return (
    <span className="app-titlebar-icon-count" data-visible={value > 0} aria-hidden={value === 0}>
      {shown || ''}
    </span>
  )
}

export type MainView = 'home' | 'projects' | 'sessions' | 'backlog' | 'artifacts' | 'review'
// 'gallery' is a dev-only route (the primitives gallery, plan 3 milestone
// V1) reached only via the shot harness — never a MainView, so it never
// appears in normal navigation.
export type AppView = MainView | 'settings' | 'gallery'

export type ShellSize = 'wide' | 'medium' | 'narrow'

interface Props {
  view: AppView
  onSelectView: (view: MainView) => void
  sessions: LiveSession[]
  /** Inbox rows not yet read: the count beside the Inbox button. */
  inboxUnread: number
  /** Changed files not yet marked "Looks good": the count beside Review. */
  reviewWaiting: number
  /** The Inbox tray is open. */
  inboxOpen: boolean
  onToggleInbox: () => void
  /** Chief messages waiting on you: the count beside the Chief button. */
  chiefWaiting: number
  chiefOpen: boolean
  onToggleChief: () => void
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
  reviewWaiting,
  inboxOpen,
  onToggleInbox,
  chiefWaiting,
  chiefOpen,
  onToggleChief,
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
  const [overflowOpen, setOverflowOpen] = useState(false)
  const overflowAnchor = useRef<HTMLDivElement>(null)

  // Count active sessions (working status)
  // Running sessions: everything with a live agent, not only those mid-turn.
  // Counting 'working' alone said "No active sessions" whenever every agent
  // was waiting on you, which is most of the time.
  const running = sessions.filter((s) => isLiveStatus(s.status) && s.status !== 'shell')
  const activeCount = running.length
  const workingCount = running.filter((s) => s.status === 'working').length

  return (
    <div className="app-titlebar">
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
                size={36}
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
              { value: 'sessions' as MainView, label: 'Sessions' },
              { value: 'backlog' as MainView, label: 'Tickets' },
              { value: 'artifacts' as MainView, label: 'Artifacts' },
              {
                value: 'review' as MainView,
                label: 'Review',
                count: reviewWaiting > 0 ? reviewWaiting : undefined
              }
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
              view === 'review'
                ? view
                : ('' as MainView)
            }
            onChange={onSelectView}
            aria-label="Primary view"
          />
        </div>
      </div>

      <div className="app-titlebar-center">
        <button
          type="button"
          className="app-titlebar-search-button app-titlebar-no-drag"
          onClick={onOpenPalette}
          title="Search sessions, projects, commands…"
          aria-label="Search sessions, projects, commands…"
        >
          <Icon name="Search" size={15} />
          <span className="app-titlebar-search-text">Search or jump to…</span>
          <kbd className="app-titlebar-search-kbd">⌘K</kbd>
        </button>
      </div>

      <div className="app-titlebar-right">
        <IconButton
          icon="Plus"
          label="New session"
          size={36}
          variant="filled"
          className="app-titlebar-no-drag"
          title="Create new session"
          keys="⌘N"
          onClick={onNewSession}
        />

        {/* Both count controls are always here, so the bar never shifts when a
            count appears or goes: the number fades in beside the icon, in a
            slot that already has room for it. */}
        <div
          className={`app-titlebar-icon-group app-titlebar-no-drag${inboxUnread > 0 ? ' app-titlebar-attention' : ''}`}
          data-titlebar-count="inbox"
        >
          <IconButton
            icon="Inbox"
            label="Inbox"
            size={36}
            variant="ghost"
            keys="⌘⇧I"
            tooltip={inboxUnread > 0 ? `${inboxUnread} new in your inbox` : 'Inbox is clear'}
            aria-pressed={inboxOpen}
            aria-expanded={inboxOpen}
            onClick={onToggleInbox}
          />
          <CountSlot value={inboxUnread} />
        </div>

        <div
          className={`app-titlebar-icon-group app-titlebar-no-drag${chiefWaiting > 0 ? ' app-titlebar-attention' : ''}`}
          data-titlebar-count="chief"
        >
          <IconButton
            icon="MessageSquare"
            label="Chief"
            size={36}
            variant="ghost"
            keys="⌘J"
            tooltip={chiefWaiting > 0 ? `${chiefWaiting} waiting on you` : 'Chief: nothing waiting'}
            aria-pressed={chiefOpen}
            aria-expanded={chiefOpen}
            onClick={onToggleChief}
          />
          <CountSlot value={chiefWaiting} />
        </div>

        <div className="app-titlebar-icon-group app-titlebar-no-drag" data-titlebar-count="active">
          <IconButton
            icon="Boxes"
            label="Running sessions"
            size={36}
            variant="ghost"
            tooltip={
              activeCount === 0
                ? 'No sessions running'
                : `${activeCount} running${workingCount > 0 ? `, ${workingCount} working now` : ''}`
            }
            onClick={onViewSessions}
          />
          <CountSlot value={activeCount} />
        </div>

        <div className="app-titlebar-menu app-titlebar-no-drag" ref={overflowAnchor}>
          <Tooltip label="More options">
            <button
              type="button"
              className="app-titlebar-menu-button"
              aria-haspopup="menu"
              aria-expanded={overflowOpen}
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
