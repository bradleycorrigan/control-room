import { keyText } from '../lib/platform'
import { useCallback, useEffect, useRef, useState } from 'react'
import Terminal, { type TerminalHandle } from './Terminal'
import type { PromptMarks } from '../../../main/exec/promptMarks'
import { ActiveBackdrop } from './Backdrop'
import { SkillsMenu } from './SkillsMenu'
import { useTerminalExtras } from '../state/useTerminalExtras'
import type { SessionBackdrop } from '../../../main/store/scene'
import PaneOutput from './PaneOutput'
import { IconButton, SegmentedControl, type SegmentedOption } from './primitives'
import {
  splitTerminalPane,
  focusTerminalPane,
  closeTerminalPane,
  listTerminalWindowPanes,
  showBothTerminalPanes,
  selectTerminalPane,
  getPromptMarks,
  scrollPaneToLine
} from '../api'
import './terminal-frame.css'

// Plan 7, Stage B5 — terminal fills the session detail pane edge to edge.
// Focus shows as a ring, the actions sit in a toolbar that appears on hover. The raw xterm surface lives in Terminal.tsx;
// this file only handles layout (maximize/shrink). tmux's own status bar is
// hidden in the grouped view session by src/main/exec/tmux-pty.ts, once, when
// that session is created — there is nothing to do here per-render.
//
// Plan 7 — "add a second tmux window" (a plain shell beside the agent, same
// worktree). It's a split of the session's *own* window (exec/tmux.ts owns
// why), not a real second window, and that one extra pane is presented as a
// second tab rather than a permanent side-by-side split: this component's
// single Terminal/xterm surface is already attached to the whole window, so
// a real split would render both panes inside it at once, and a second
// xterm for the new pane would render the exact same merged content again
// (see exec/tmux.ts's header comment) — doubled, and fighting the first
// over the window's size. Switching tabs instead sends `select-pane` +
// `resize-pane -Z` (exec/tmux.ts's focusPane) so the one attached surface
// always shows exactly one pane, full size, and typed input already lands
// on whichever pane tmux considers active — select-pane is what makes that
// true, so no separate input path is needed for the second pane either.

interface Props {
  tmuxSessionName: string
  paneId: string
  maximized: boolean
  onToggleMaximize: () => void
  onFocusChange?: (focused: boolean) => void
  /** The session's own background, shown behind the terminal when that setting is on. */
  backdrop?: SessionBackdrop | null
  /** The session's project, for its skills in the quick keys bar. */
  projectId?: string
}

// Claude Code's modes, as its status line names them, in the words of the
// quick keys bar.
const MODE_LABEL: Record<string, string> = {
  'accept edits': 'Accept edits',
  'plan mode': 'Plan mode',
  'bypass permissions': 'Bypass permissions',
  'auto mode': 'Auto mode'
}

// The quick keys bar: two keys, then your commands (Settings › Terminal),
// then your skills. Commands and skills are typed, not sent: you press Enter
// to run them, so a stray click can't clear a conversation.
const QUICK_KEYS: Array<{ label: string; keys: string; tip: string }> = [
  { label: 'Esc', keys: '\x1b', tip: 'Stop what Claude is doing (Esc)' },
  { label: '↑ Last message', keys: '\x1b[A', tip: 'Bring back your last message (↑)' }
]

type PaneTab = 'agent' | 'shell'

// How long a failed split/switch/close note stays up before clearing itself.
const PANE_ACTION_ERROR_MS = 4000
// Catches the extra pane closing outside the app (tmux directly, or `exit`
// typed into the shell) and a split that already existed from a previous
// visit to this session — see the effect below.
const PANE_POLL_MS = 5000
// How often the marks ask tmux where your messages are, while they're on.
const MARKS_POLL_MS = 1000

const PANE_TAB_OPTIONS: SegmentedOption<PaneTab>[] = [
  { value: 'agent', label: 'Agent' },
  { value: 'shell', label: 'Shell' }
]

export default function TerminalFrame({
  tmuxSessionName,
  paneId,
  maximized,
  onToggleMaximize,
  onFocusChange,
  backdrop,
  projectId
}: Props): React.JSX.Element {
  const extras = useTerminalExtras()
  // Your messages in the scrollback, while marks are on.
  const [marks, setMarks] = useState<PromptMarks | null>(null)
  // Asked of tmux about once a second while marks are on: the history is
  // tmux's, and so is the scrolling (the wheel drives its copy mode).
  const refreshMarks = useCallback(async (): Promise<void> => {
    setMarks(await getPromptMarks(paneId))
  }, [paneId])
  useEffect(() => {
    if (!extras.marks) return undefined
    let stopped = false
    const tick = async (): Promise<void> => {
      if (stopped) return
      if (!document.hidden) await refreshMarks()
      if (!stopped) timer = setTimeout(() => void tick(), MARKS_POLL_MS)
    }
    let timer = setTimeout(() => void tick(), 0)
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [extras.marks, refreshMarks])
  // Scrolled up, tmux is in copy mode and swallows typed keys: back to the
  // live view first, then the keys.
  const quickKey = useCallback(
    async (keys: string): Promise<void> => {
      await scrollPaneToLine(paneId, Number.MAX_SAFE_INTEGER)
      termRef.current?.send(keys)
      termRef.current?.focus()
    },
    [paneId]
  )
  const jumpPrompt = useCallback(
    async (direction: -1 | 1): Promise<void> => {
      const now = marks ?? (await getPromptMarks(paneId))
      if (!now) return
      const target =
        direction === -1
          ? [...now.marks].reverse().find((m) => m.line < now.top)
          : now.marks.find((m) => m.line > now.top)
      // Past the last one: back to the live view.
      await scrollPaneToLine(paneId, target ? target.line : now.length)
      await refreshMarks()
    },
    [marks, paneId, refreshMarks]
  )
  const [fallback, setFallback] = useState<string | null>(null)
  const [focused, setFocused] = useState(false)
  const [atBottom, setAtBottom] = useState(true)
  const [secondPaneId, setSecondPaneId] = useState<string | null>(null)
  const [activeTab, setActiveTab] = useState<PaneTab>('agent')
  // Both panes on screen at once (tmux unzoomed) rather than one per tab.
  const [sideBySide, setSideBySide] = useState(false)
  const [paneBusy, setPaneBusy] = useState(false)
  const [paneError, setPaneError] = useState<string | null>(null)
  const termRef = useRef<TerminalHandle>(null)
  const paneBusyRef = useRef(false)
  /** Goes up with every add, close, switch or side by side, so a slow poll can tell it is out of date. */
  const paneActionsRef = useRef(0)

  const handleFallback = useCallback((reason: string) => setFallback(reason), [])
  // Focus events don't fire while the window is in the background, so the
  // ring also follows where focus actually is after any click or key, read
  // from document.activeElement. Keeps the ring true when you come back to
  // the app, and lets the checks run in a window that isn't frontmost.
  const bodyRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    let frame = 0
    const sync = (): void => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        const inside = Boolean(bodyRef.current?.contains(document.activeElement))
        setFocused((f) => (f === inside ? f : inside))
      })
    }
    document.addEventListener('mousedown', sync, true)
    document.addEventListener('mouseup', sync, true)
    document.addEventListener('keydown', sync, true)
    window.addEventListener('focus', sync)
    return () => {
      cancelAnimationFrame(frame)
      document.removeEventListener('mousedown', sync, true)
      document.removeEventListener('mouseup', sync, true)
      document.removeEventListener('keydown', sync, true)
      window.removeEventListener('focus', sync)
    }
  }, [])
  const jumpToLatest = useCallback(() => termRef.current?.scrollToBottom(), [])
  const handleFocusChange = useCallback(
    (f: boolean) => {
      setFocused(f)
      onFocusChange?.(f)
    },
    [onFocusChange]
  )

  const flashPaneError = useCallback((message: string) => {
    setPaneError(message)
    setTimeout(
      () => setPaneError((current) => (current === message ? null : current)),
      PANE_ACTION_ERROR_MS
    )
  }, [])

  // Discovers a split that already exists (reopening a session that had one)
  // and notices one going away from outside the app — the only two ways
  // this component's own idea of "is there a second pane" can go stale,
  // since every action this file initiates already updates state from its
  // own result. Skipped while an action is in flight so a slow poll tick
  // can never stomp an optimistic update (paneBusyRef, not state, so the
  // interval closure always reads the current value), and skipped entirely
  // with no live window (fallback) — the controls are hidden either way, so
  // a stale secondPaneId sitting unused in state is harmless, and this
  // picks the real state up again within one tick once fallback clears.
  useEffect(() => {
    if (fallback) return
    let cancelled = false

    const sync = (): void => {
      if (paneBusyRef.current) return
      // An answer asked for before a click is out of date once the click is done:
      // using it put the buttons back to how they were, or lost the second terminal.
      const actions = paneActionsRef.current
      listTerminalWindowPanes(paneId).then((panes) => {
        if (cancelled || paneBusyRef.current || actions !== paneActionsRef.current) return
        const other = panes.find((p) => p.paneId !== paneId)
        if (!other) {
          setSecondPaneId(null)
          setActiveTab('agent')
          setSideBySide(false)
          return
        }
        setSecondPaneId(other.paneId)
        setSideBySide(!other.zoomed)
        setActiveTab(panes.find((p) => p.active)?.paneId === other.paneId ? 'shell' : 'agent')
      })
    }

    sync()
    const interval = setInterval(sync, PANE_POLL_MS)
    return () => {
      cancelled = true
      clearInterval(interval)
    }
  }, [paneId, fallback])

  const handleAddPane = useCallback(async (): Promise<void> => {
    paneBusyRef.current = true
    paneActionsRef.current++
    setPaneBusy(true)
    try {
      const result = await splitTerminalPane(paneId)
      if (result.ok && result.paneId) {
        setSecondPaneId(result.paneId)
        setActiveTab('agent') // splitTerminalPane already restores the agent's full view
        // Settings › Terminal: a second terminal opens beside the agent.
        if (extras.sideBySide && (await showBothTerminalPanes(paneId, true))) setSideBySide(true)
      } else {
        flashPaneError(result.error ?? "Couldn't add a terminal.")
      }
    } finally {
      paneBusyRef.current = false
      setPaneBusy(false)
    }
  }, [paneId, flashPaneError, extras.sideBySide])

  const handleTabChange = useCallback(
    async (tab: PaneTab): Promise<void> => {
      if (tab === activeTab) return
      const target = tab === 'agent' ? paneId : secondPaneId
      if (!target) return
      paneBusyRef.current = true
      paneActionsRef.current++
      setPaneBusy(true)
      try {
        // Side by side, a tab only moves where typing goes.
        const ok = sideBySide ? await selectTerminalPane(target) : await focusTerminalPane(target)
        if (ok) setActiveTab(tab)
        else flashPaneError("Couldn't switch terminals.")
      } finally {
        paneBusyRef.current = false
        setPaneBusy(false)
      }
    },
    [activeTab, paneId, secondPaneId, sideBySide, flashPaneError]
  )

  const handleSideBySide = useCallback(async (): Promise<void> => {
    paneBusyRef.current = true
    paneActionsRef.current++
    setPaneBusy(true)
    try {
      const next = !sideBySide
      if (await showBothTerminalPanes(paneId, next)) setSideBySide(next)
      else flashPaneError(next ? "Couldn't show both." : "Couldn't go back to one.")
    } finally {
      paneBusyRef.current = false
      setPaneBusy(false)
    }
  }, [paneId, sideBySide, flashPaneError])

  const handleClosePane = useCallback(async (): Promise<void> => {
    if (!secondPaneId) return
    paneBusyRef.current = true
    paneActionsRef.current++
    setPaneBusy(true)
    try {
      const ok = await closeTerminalPane(secondPaneId)
      if (ok) {
        setSecondPaneId(null)
        setActiveTab('agent')
        setSideBySide(false)
      } else {
        flashPaneError("Couldn't close that terminal.")
      }
    } finally {
      paneBusyRef.current = false
      setPaneBusy(false)
    }
  }, [secondPaneId, flashPaneError])

  const focusTargetLabel = activeTab === 'shell' ? 'shell' : 'agent'
  // What the footer used to say when something went wrong, now a quiet line
  // across the top, and only then.
  const note = paneError
    ? { text: paneError, error: true }
    : fallback
      ? {
          text: `Live terminal unavailable (${fallback}). Showing read-only output.`,
          error: false
        }
      : null

  return (
    <div className={maximized ? 'terminal-frame terminal-frame-maximized' : 'terminal-frame'}>
      {note && (
        <div
          className={
            note.error ? 'terminal-frame-note terminal-frame-note-error' : 'terminal-frame-note'
          }
          role={note.error ? 'alert' : 'status'}
        >
          {note.text}
        </div>
      )}
      {/* Always there while marks are on, even with none found yet: if it came
          and went, the terminal would change height, Claude Code would redraw,
          the message could leave the screen, and the strip would go again. */}
      {extras.marks && !fallback && <MarksStrip marks={marks} onJump={(d) => void jumpPrompt(d)} />}
      <div
        ref={bodyRef}
        className={
          focused && !fallback
            ? 'terminal-frame-body terminal-frame-body-focused'
            : 'terminal-frame-body'
        }
        data-term-backdrop={extras.backdrop || undefined}
      >
        {extras.backdrop && !fallback && <ActiveBackdrop session={backdrop} />}
        {fallback ? (
          <PaneOutput paneId={paneId} />
        ) : (
          <Terminal
            ref={termRef}
            tmuxSessionName={tmuxSessionName}
            paneId={paneId}
            onFallback={handleFallback}
            onFocusChange={handleFocusChange}
            onAtBottomChange={setAtBottom}
            // The shell scrolls back through tmux's copy mode, 5 lines a
            // report. The agent draws its own history; left as it was.
            linesPerScrollReport={activeTab === 'shell' && !sideBySide ? 5 : undefined}
            onJumpKey={extras.marks ? (d) => void jumpPrompt(d) : undefined}
            transparent={extras.backdrop}
          />
        )}
        {extras.marks && !fallback && marks && marks.marks.length > 0 && (
          <div className="terminal-marks-gutter" aria-hidden="true" data-terminal-marks>
            <span
              className="terminal-marks-view"
              style={{
                top: `${(marks.top / marks.length) * 100}%`,
                height: `${Math.max(2, (marks.rows / marks.length) * 100)}%`
              }}
            />
            {marks.marks.map((m) => (
              <span
                key={m.line}
                className="terminal-marks-tick"
                style={{ top: `${(m.line / marks.length) * 100}%` }}
              />
            ))}
          </div>
        )}
        {!fallback && !atBottom && (
          <button type="button" className="terminal-frame-jump" onClick={jumpToLatest}>
            Jump to latest ↓
          </button>
        )}
        {focused && !fallback && (
          <span className="terminal-frame-focus-label">
            Typing to {focusTargetLabel} · Esc Esc to release
          </span>
        )}
        <div className="terminal-frame-toolbar" role="toolbar" aria-label="Terminal actions">
          {!fallback && (
            <>
              <IconButton
                icon="Search"
                label="Find"
                tooltip={keyText('Find in terminal (⌘F)')}
                size={28}
                variant="ghost"
                onClick={() => termRef.current?.openFind()}
              />
              <IconButton
                icon="Copy"
                label="Copy all"
                tooltip="Copy everything in the terminal"
                size={28}
                variant="ghost"
                onClick={() => void termRef.current?.copyAll()}
              />
              {secondPaneId ? (
                <>
                  <SegmentedControl<PaneTab>
                    aria-label="Terminal pane"
                    options={PANE_TAB_OPTIONS}
                    value={activeTab}
                    onChange={(tab) => void handleTabChange(tab)}
                  />
                  <IconButton
                    icon={sideBySide ? 'PanelRightClose' : 'Columns2'}
                    label={sideBySide ? 'Show one at a time' : 'Show both side by side'}
                    size={28}
                    variant="ghost"
                    aria-pressed={sideBySide}
                    data-side-by-side={sideBySide ? 'on' : 'off'}
                    onClick={() => void handleSideBySide()}
                    disabled={paneBusy}
                  />
                  <IconButton
                    icon="X"
                    label="Close second terminal"
                    size={28}
                    variant="ghost"
                    onClick={() => void handleClosePane()}
                    disabled={paneBusy}
                  />
                </>
              ) : (
                <IconButton
                  icon="SquareTerminal"
                  label="Add terminal"
                  tooltip="Add a second terminal in this session"
                  size={28}
                  variant="ghost"
                  onClick={() => void handleAddPane()}
                  disabled={paneBusy}
                />
              )}
            </>
          )}
          <IconButton
            icon={maximized ? 'Minimize2' : 'Maximize2'}
            label={maximized ? 'Shrink' : 'Expand'}
            size={28}
            variant="ghost"
            onClick={onToggleMaximize}
            keys="⌘⏎"
          />
        </div>
      </div>
      {extras.quickKeys && !fallback && (
        <QuickKeysBar
          mode={marks?.mode ?? null}
          commands={extras.commands}
          projectId={projectId}
          onKeys={(k) => void quickKey(k)}
        />
      )}
    </div>
  )
}

/**
 * Above the terminal while marks are on: the message of yours you're reading
 * (the last one at or above the top row), where it is among them, and jumps.
 */
/**
 * Under the terminal while the quick keys bar is on: Claude's mode (from its
 * status line, when marks are on) with ⇧Tab to change it, then the keys.
 */
export function QuickKeysBar({
  mode,
  commands,
  projectId,
  onKeys
}: {
  mode: string | null
  commands: string[]
  /** For the Skills menu: this project's skills beside your global ones. */
  projectId?: string
  onKeys: (keys: string) => void
}): React.JSX.Element {
  return (
    <div className="terminal-quick-keys" role="toolbar" aria-label="Quick keys" data-quick-keys>
      <button
        type="button"
        className="terminal-quick-key"
        title={keyText('Change Claude’s mode (⇧Tab)')}
        onClick={() => onKeys('\x1b[Z')}
      >
        <span className="terminal-quick-key-dot" data-on={mode ? true : undefined} />
        {mode ? (MODE_LABEL[mode] ?? mode) : 'Mode'} · {keyText('⇧Tab')}
      </button>
      {QUICK_KEYS.map((k) => (
        <button
          key={k.label}
          type="button"
          className="terminal-quick-key"
          title={k.tip}
          onClick={() => onKeys(k.keys)}
        >
          {k.label}
        </button>
      ))}
      {commands.map((c) => (
        <button
          key={c}
          type="button"
          className="terminal-quick-key"
          title={`Types ${c}: press Enter to run it`}
          data-quick-command={c}
          onClick={() => onKeys(c)}
        >
          {c}
        </button>
      ))}
      <SkillsMenu projectId={projectId} onPick={(name) => onKeys(`/${name} `)} />
    </div>
  )
}

export function MarksStrip({
  marks,
  onJump
}: {
  /** Null until the first read. */
  marks: PromptMarks | null
  onJump: (direction: -1 | 1) => void
}): React.JSX.Element {
  const list = marks?.marks ?? []
  const none = !marks || list.length === 0
  // At the bottom, the latest; scrolled up, the last one at or above the top row.
  let at = -1
  if (marks && !none) {
    const atBottom = marks.top + marks.rows >= marks.length - 1
    if (atBottom) at = list.length - 1
    else for (let i = 0; i < list.length; i++) if (list[i].line <= marks.top + 1) at = i
  }
  // Nothing of yours above the top row yet: the first one is the nearest.
  const shown = list[Math.max(0, at)]
  return (
    <div className="terminal-marks-strip" data-terminal-marks-strip data-empty={none || undefined}>
      <span className="terminal-marks-strip-label">You asked</span>
      {none ? (
        <span className="terminal-marks-strip-text terminal-marks-strip-none">Nothing yet</span>
      ) : (
        <>
          <span className="terminal-marks-strip-text">{shown.text}</span>
          <span className="terminal-marks-strip-count">
            {Math.max(0, at) + 1} of {list.length}
          </span>
        </>
      )}
      <button
        type="button"
        className="terminal-quick-key"
        aria-label="Your previous message"
        title={keyText('Your previous message (⌥↑)')}
        disabled={none}
        onClick={() => onJump(-1)}
      >
        {keyText('⌥↑')}
      </button>
      <button
        type="button"
        className="terminal-quick-key"
        aria-label="Your next message"
        title={keyText('Your next message (⌥↓)')}
        disabled={none}
        onClick={() => onJump(1)}
      >
        {keyText('⌥↓')}
      </button>
    </div>
  )
}
