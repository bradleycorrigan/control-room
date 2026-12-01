import { useCallback, useEffect, useRef, useState } from 'react'
import Terminal, { type TerminalHandle } from './Terminal'
import PaneOutput from './PaneOutput'
import { IconButton, SegmentedControl, type SegmentedOption } from './primitives'
import {
  splitTerminalPane,
  focusTerminalPane,
  closeTerminalPane,
  listTerminalWindowPanes,
  showBothTerminalPanes,
  selectTerminalPane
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
}

type PaneTab = 'agent' | 'shell'

// How long a failed split/switch/close note stays up before clearing itself.
const PANE_ACTION_ERROR_MS = 4000
// Catches the extra pane closing outside the app (tmux directly, or `exit`
// typed into the shell) and a split that already existed from a previous
// visit to this session — see the effect below.
const PANE_POLL_MS = 5000

const PANE_TAB_OPTIONS: SegmentedOption<PaneTab>[] = [
  { value: 'agent', label: 'Agent' },
  { value: 'shell', label: 'Shell' }
]

export default function TerminalFrame({
  tmuxSessionName,
  paneId,
  maximized,
  onToggleMaximize,
  onFocusChange
}: Props): React.JSX.Element {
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
      listTerminalWindowPanes(paneId).then((panes) => {
        if (cancelled || paneBusyRef.current) return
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
    setPaneBusy(true)
    try {
      const result = await splitTerminalPane(paneId)
      if (result.ok && result.paneId) {
        setSecondPaneId(result.paneId)
        setActiveTab('agent') // splitTerminalPane already restores the agent's full view
      } else {
        flashPaneError(result.error ?? "Couldn't add a terminal.")
      }
    } finally {
      paneBusyRef.current = false
      setPaneBusy(false)
    }
  }, [paneId, flashPaneError])

  const handleTabChange = useCallback(
    async (tab: PaneTab): Promise<void> => {
      if (tab === activeTab) return
      const target = tab === 'agent' ? paneId : secondPaneId
      if (!target) return
      paneBusyRef.current = true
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
      <div
        ref={bodyRef}
        className={
          focused && !fallback
            ? 'terminal-frame-body terminal-frame-body-focused'
            : 'terminal-frame-body'
        }
      >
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
          />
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
                tooltip="Find in terminal (⌘F)"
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
    </div>
  )
}
