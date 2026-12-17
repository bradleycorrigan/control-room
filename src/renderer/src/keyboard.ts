import { useEffect, useRef } from 'react'

// The global keyboard map (plan section 2.0, "Keyboard map" table). One
// source of truth for the key combos themselves — the command palette and
// the keyboard-help overlay both render from KEYBOARD_MAP rather than
// hard-coding the combo strings again.
export type KeyboardActionId =
  | 'palette'
  | 'projects'
  | 'sessions'
  | 'inbox'
  | 'chief'
  | 'new-session'
  | 'open-ide'
  | 'grid'
  | 'toggle-sidebar'
  | 'help'
  | 'settings'
  | 'move-down'
  | 'move-up'
  | 'open-selected'
  | 'back'
  | 'forward'
  | 'next-tab'
  | 'prev-tab'
  | 'close-tab'
  | 'jump-tab'
  | 'new-tab'
  | 'home-tab'

/**
 * The key that makes a press an app shortcut: ⌘, never Ctrl. Control Room
 * runs on macOS, where Ctrl combinations belong to the terminal: Ctrl+B is
 * tmux's prefix, Ctrl+K deletes to the end of the line, Ctrl+F moves forward
 * a character. Treating Ctrl like ⌘ took all of those away from tmux and the
 * shell.
 */
export const isShortcutMod = (e: KeyboardEvent | React.KeyboardEvent): boolean => e.metaKey

/** Where a shortcut works. The help list groups by this, in this order. */
export type KeyboardScope =
  | 'Anywhere'
  | 'Home'
  | 'Sessions'
  | 'Queue'
  | 'Inbox'
  | 'Tabs'
  | 'Terminal'
  | 'Chat'
  | 'Tickets'
  | 'Files'

export const KEYBOARD_SCOPES: KeyboardScope[] = [
  'Anywhere',
  'Home',
  'Sessions',
  'Queue',
  'Inbox',
  'Tabs',
  'Terminal',
  'Chat',
  'Tickets',
  'Files'
]

export interface KeyboardMapEntry {
  /** A KeyboardActionId for the ones useKeyboardMap wires; any other id is bound where its scope lives. */
  id: string
  combo: string
  description: string
  scope: KeyboardScope
}

// Every entry is a binding that exists in the code. Add one here only when
// the key really does the thing: the help list and the palette read this.
export const KEYBOARD_MAP: KeyboardMapEntry[] = [
  { id: 'palette', combo: '⌘K', description: 'Command palette', scope: 'Anywhere' },
  { id: 'help', combo: '⌘/', description: 'Keyboard shortcuts', scope: 'Anywhere' },
  { id: 'settings', combo: '⌘,', description: 'Settings', scope: 'Anywhere' },
  { id: 'projects', combo: '⌘⇧1', description: 'Projects', scope: 'Anywhere' },
  { id: 'sessions', combo: '⌘⇧2', description: 'Sessions', scope: 'Anywhere' },
  { id: 'inbox', combo: '⌘⇧I', description: 'Inbox', scope: 'Anywhere' },
  {
    id: 'chief',
    combo: '⌘J',
    description: 'Chief: every session in one chat (in a session, ⌘J is its notes: use ⌘⇧J)',
    scope: 'Anywhere'
  },
  {
    id: 'chief-in-session',
    combo: '⌘⇧J',
    description: 'Chief, from inside a session',
    scope: 'Anywhere'
  },
  { id: 'grid', combo: '⌘G', description: 'Grid view on or off', scope: 'Anywhere' },
  { id: 'toggle-sidebar', combo: '⌘B', description: 'Show or hide the sidebar', scope: 'Anywhere' },
  { id: 'back', combo: '⌘[', description: 'Back', scope: 'Anywhere' },
  { id: 'forward', combo: '⌘]', description: 'Forward', scope: 'Anywhere' },
  { id: 'orbit', combo: 'M', description: 'Flip between the day and Orbit', scope: 'Home' },
  { id: 'new-session', combo: '⌘N', description: 'New session', scope: 'Sessions' },
  { id: 'session-notes', combo: '⌘J', description: 'Notes for the session', scope: 'Sessions' },
  {
    id: 'open-ide',
    combo: '⌘⇧O',
    description: 'Open the session in your editor',
    scope: 'Sessions'
  },
  { id: 'move-down', combo: 'J', description: 'Move down the list', scope: 'Sessions' },
  { id: 'move-up', combo: 'K', description: 'Move up the list', scope: 'Sessions' },
  {
    id: 'open-selected',
    combo: 'Enter',
    description: 'Open the selected session',
    scope: 'Sessions'
  },
  { id: 'queue-move', combo: 'J / K', description: 'Move down or up the queue', scope: 'Queue' },
  { id: 'queue-open', combo: 'Enter', description: 'Open the selected row', scope: 'Queue' },
  {
    id: 'queue-run',
    combo: '⌘⏎',
    description: "Run the selected row's drafted action",
    scope: 'Queue'
  },
  { id: 'queue-done', combo: 'E', description: 'Mark done (skip a card)', scope: 'Queue' },
  { id: 'queue-snooze', combo: 'S', description: 'Snooze for an hour', scope: 'Queue' },
  { id: 'queue-undo', combo: 'Z', description: 'Undo the last done or snooze', scope: 'Queue' },
  { id: 'inbox-clear', combo: 'E', description: 'Clear the focused row', scope: 'Inbox' },
  { id: 'inbox-move', combo: 'J / K', description: 'Move down or up the rows', scope: 'Inbox' },
  { id: 'inbox-open', combo: 'Enter', description: 'Open the focused row', scope: 'Inbox' },
  { id: 'sessions-search', combo: '/', description: 'Search the list', scope: 'Sessions' },
  {
    id: 'sessions-start',
    combo: '⌘⏎',
    description: 'Start the session (new session form)',
    scope: 'Sessions'
  },
  {
    id: 'expand-terminal',
    combo: '⌘⏎',
    description: 'Expand or shrink the terminal',
    scope: 'Sessions'
  },
  { id: 'home-tab', combo: '⌘0', description: 'All sessions (the pinned tab)', scope: 'Tabs' },
  { id: 'jump-tab', combo: '⌘1–9', description: 'Jump to a tab (⌘9: the last one)', scope: 'Tabs' },
  { id: 'new-tab', combo: '⌘T', description: 'New session, in a new tab', scope: 'Tabs' },
  { id: 'close-tab', combo: '⌘W', description: 'Close the tab, or the window', scope: 'Tabs' },
  { id: 'reopen-closed-tab', combo: '⌘⇧T', description: 'Reopen the closed tab', scope: 'Tabs' },
  { id: 'next-tab', combo: '⌘⇧]', description: 'Next tab', scope: 'Tabs' },
  { id: 'prev-tab', combo: '⌘⇧[', description: 'Previous tab', scope: 'Tabs' },
  { id: 'terminal-find', combo: '⌘F', description: 'Find in the terminal', scope: 'Terminal' },
  {
    id: 'terminal-release',
    combo: 'Esc Esc',
    description: 'Give the keyboard back to the app',
    scope: 'Terminal'
  },
  { id: 'chat-find', combo: '⌘F', description: 'Find in the chat', scope: 'Chat' },
  { id: 'tickets-new', combo: 'C', description: 'New ticket', scope: 'Tickets' },
  { id: 'tickets-select', combo: 'X', description: 'Select the focused ticket', scope: 'Tickets' },
  { id: 'tickets-status', combo: 'S', description: 'Set status', scope: 'Tickets' },
  { id: 'tickets-priority', combo: 'P', description: 'Set priority', scope: 'Tickets' },
  { id: 'tickets-assign', combo: 'A', description: 'Assign to me', scope: 'Tickets' },
  {
    id: 'tickets-cycle',
    combo: 'M',
    description: 'Move between the current cycle and backlog',
    scope: 'Tickets'
  },
  { id: 'tickets-epic', combo: 'E', description: 'Set epic', scope: 'Tickets' },
  {
    id: 'tickets-session',
    combo: 'O',
    description: 'Open its session, or start one',
    scope: 'Tickets'
  },
  {
    id: 'tickets-search',
    combo: '/',
    description: 'Filter tickets (or just start typing)',
    scope: 'Tickets'
  },
  { id: 'tickets-view', combo: '⌥1–9', description: 'Apply a saved view', scope: 'Tickets' },
  { id: 'files-find', combo: '⌘P', description: 'Find a file', scope: 'Files' }
]

// `jump-tab` takes the tab's position; everything else takes nothing.
// `close-tab` isn't here: ⌘W belongs to the app menu, so main catches it and
// sends it over (see App.tsx's onCloseTabShortcut).
export type KeyboardActions = Partial<
  Record<Exclude<KeyboardActionId, 'jump-tab' | 'close-tab'>, () => void>
> & { 'jump-tab'?: (index: number) => void }

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  const tag = target.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable
}

/**
 * Wires every shortcut in KEYBOARD_MAP to a `document`-level keydown
 * listener. `actions` is looked up fresh on every keydown via a ref-free
 * closure swap (the effect re-runs when the actions object identity
 * changes), so callers can pass inline handlers without worrying about
 * stale closures.
 *
 * ⌘-prefixed combos fire regardless of focus (a command palette should open
 * even while a text field is focused). The bare list-navigation keys
 * (J / K / Enter) are suppressed while the user is typing into an input,
 * textarea, select or a contenteditable element.
 */
export function useKeyboardMap(actions: KeyboardActions): void {
  // A ref so callers can pass a fresh inline object every render without
  // tearing down and re-attaching the listener each time.
  const actionsRef = useRef(actions)
  useEffect(() => {
    actionsRef.current = actions
  })

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      const actions = actionsRef.current
      const mod = isShortcutMod(e)
      const key = e.key.toLowerCase()

      if (mod && !e.shiftKey && key === 'k') {
        e.preventDefault()
        actions.palette?.()
        return
      }
      // ⌘1–9 are the session tabs, as in a browser, so the two screens they
      // used to open moved up a shift. `code`, because shift turns the digit
      // into a symbol in `key`.
      if (mod && e.shiftKey && e.code === 'Digit1') {
        e.preventDefault()
        actions.projects?.()
        return
      }
      if (mod && e.shiftKey && e.code === 'Digit2') {
        e.preventDefault()
        actions.sessions?.()
        return
      }
      // ⌘J is the chief, except inside a session, where it has always been the
      // session's notes (SessionDetail); ⌘⇧J reaches the chief from there.
      if (mod && !e.altKey && !e.ctrlKey && e.code === 'KeyJ') {
        if (e.shiftKey || !document.querySelector('[data-has-notes]')) {
          e.preventDefault()
          actions.chief?.()
        }
        return
      }
      if (mod && e.shiftKey && !e.altKey && e.code === 'KeyI') {
        e.preventDefault()
        actions.inbox?.()
        return
      }
      if (mod && !e.shiftKey && !e.altKey && e.code === 'Digit0') {
        e.preventDefault()
        actions['home-tab']?.()
        return
      }
      if (mod && !e.shiftKey && !e.altKey && /^Digit[1-9]$/.test(e.code)) {
        e.preventDefault()
        actions['jump-tab']?.(Number(e.code.slice(5)) - 1)
        return
      }
      if (mod && !e.shiftKey && key === 't') {
        e.preventDefault()
        actions['new-tab']?.()
        return
      }
      if (mod && !e.shiftKey && key === 'n') {
        e.preventDefault()
        actions['new-session']?.()
        return
      }
      if (mod && e.shiftKey && key === 'o') {
        e.preventDefault()
        actions['open-ide']?.()
        return
      }
      if (mod && !e.shiftKey && key === 'b') {
        e.preventDefault()
        actions['toggle-sidebar']?.()
        return
      }
      if (mod && !e.shiftKey && key === 'g') {
        e.preventDefault()
        actions.grid?.()
        return
      }
      if (mod && key === '/') {
        e.preventDefault()
        actions.help?.()
        return
      }
      if (mod && key === ',') {
        e.preventDefault()
        actions.settings?.()
        return
      }
      // Session tabs. Before back/forward below, which would otherwise take
      // ⌘⇧[ as ⌘[ — `code` is the bracket key whatever shift makes of it.
      // ⌃Tab too, the other thing hands already know for tabs.
      if (
        (mod && e.shiftKey && e.code === 'BracketRight') ||
        (e.ctrlKey && !e.shiftKey && key === 'tab')
      ) {
        e.preventDefault()
        actions['next-tab']?.()
        return
      }
      if (
        (mod && e.shiftKey && e.code === 'BracketLeft') ||
        (e.ctrlKey && e.shiftKey && key === 'tab')
      ) {
        e.preventDefault()
        actions['prev-tab']?.()
        return
      }

      // Browser back/forward, because that is what everyone's hands already
      // know. `key` is the bracket itself on a US layout; `code` covers the
      // layouts where it is not.
      if (mod && (key === '[' || e.code === 'BracketLeft')) {
        e.preventDefault()
        actions.back?.()
        return
      }
      if (mod && (key === ']' || e.code === 'BracketRight')) {
        e.preventDefault()
        actions.forward?.()
        return
      }

      // Bare, unmodified keys — only when not typing somewhere.
      if (!mod && !e.altKey && !isTypingTarget(e.target)) {
        if (key === 'j') {
          e.preventDefault()
          actions['move-down']?.()
          return
        }
        if (key === 'k') {
          e.preventDefault()
          actions['move-up']?.()
          return
        }
        if (key === 'enter') {
          actions['open-selected']?.()
          return
        }
      }
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])
}

// ---------------------------------------------------------------------------
// Escape precedence
// ---------------------------------------------------------------------------

/**
 * Which layer a dismissible thing sits on. Mirrors the stacking order in
 * theme/tokens.css, because "what Escape closes" and "what is drawn on top"
 * are the same question asked twice.
 */
export type DismissLayer = 'overlay' | 'modal' | 'popover'

const LAYER_RANK: Record<DismissLayer, number> = { overlay: 1, modal: 2, popover: 3 }

interface Dismissible {
  rank: number
  /** Breaks ties between two things on the same layer — newest wins. */
  seq: number
  dismiss: () => boolean | void
}

const stack: Dismissible[] = []
let seqCounter = 0
let listening = false

function onEscape(e: KeyboardEvent): void {
  if (e.key !== 'Escape' || stack.length === 0) return
  // Topmost first: highest layer, and within a layer the one opened last. A
  // menu inside a modal closes before the modal; the modal closes before the
  // maximized terminal behind it. Walk down until something takes the press.
  // An entry returning false is registered but not interested right now — the
  // maximized terminal declines while the terminal has keyboard focus, so
  // Escape reaches the agent. If nobody takes it, the event goes on untouched.
  for (const entry of [...stack].sort((a, b) => b.rank - a.rank || b.seq - a.seq)) {
    if (entry.dismiss() === false) continue
    e.preventDefault()
    e.stopPropagation()
    return
  }
}

/**
 * Closes this thing when Escape is pressed and nothing is stacked above it.
 *
 * Every overlay used to listen for Escape on its own, in whatever phase it
 * happened to pick, so which one closed came down to listener order — an
 * accident that happened to look right. One stack makes it a decision.
 *
 * Tooltips stay out of this deliberately: a tooltip is showing because you
 * are pointing at something, not because you opened it, so Escape should
 * dismiss it *and* whatever is underneath, in one press.
 */
export function useDismissible(
  active: boolean,
  layer: DismissLayer,
  /** Return false to decline this press and let the layer below try. */
  onDismiss: () => boolean | void
): void {
  // Kept in a ref so a caller passing an inline arrow — which is all of them —
  // does not re-register the entry on every render and jump its own seq to the
  // top of its layer.
  const latest = useRef(onDismiss)
  useEffect(() => {
    latest.current = onDismiss
  })

  useEffect(() => {
    if (!active) return
    const entry: Dismissible = {
      rank: LAYER_RANK[layer],
      seq: ++seqCounter,
      dismiss: () => latest.current()
    }
    stack.push(entry)
    if (!listening) {
      // Capture, so this resolves before any component's own bubble-phase
      // handler gets a chance to act on the same press.
      window.addEventListener('keydown', onEscape, true)
      listening = true
    }
    return () => {
      stack.splice(stack.indexOf(entry), 1)
      if (stack.length === 0 && listening) {
        window.removeEventListener('keydown', onEscape, true)
        listening = false
      }
    }
  }, [active, layer])
}
