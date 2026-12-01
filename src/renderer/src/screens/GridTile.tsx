import { useEffect, useRef, useState } from 'react'
import type { LiveSession } from '../../../main/store/types'
import { Badge, Button, Input, StatusDot } from '../components/primitives'
import { getLastReply, getSessionPane, sendKeysToSession } from '../api'
import { relativeTime } from '../lib/format-time'
import type { TileKind } from '../lib/gridLayout'

// How often an on-screen, actively-polled tile refreshes its preview. Kept
// well above SessionDetail's PaneOutput cadence (1.5s, src/renderer/src/
// components/PaneOutput.tsx) — a grid can show many tiles at once, and plan
// 2.5 asks this screen to stay near-idle between polls, not match the
// single-session detail view's responsiveness.
const TILE_POLL_MS = 2500
// Only the tail of the pane is useful in a small tile — asking for the full
// 2000-line scrollback PaneOutput uses would waste an IPC round trip per
// active tile, every poll.
const TILE_PANE_LINES = 40

// Strips ANSI SGR/cursor/OSC escape sequences so the preview can render as
// plain text in a <pre> — no dangerouslySetInnerHTML in this file. Colour
// rendering of pane output is out of scope for a small tile preview;
// PaneOutput (U5) is where the full ANSI-to-HTML conversion lives, with its
// own escapeXML: true. Pane content is untrusted either way.
// Matching literal ESC (0x1b) and BEL (0x07) bytes is the point here — these
// are ANSI escape sequences.
// eslint-disable-next-line no-control-regex
const ANSI_ESCAPE_RE = /\x1b\[[0-9;?]*[a-zA-Z]|\x1b\][^\x07]*\x07|\x1b[()][A-Z0-9]/g

function stripAnsi(raw: string): string {
  return raw.replace(ANSI_ESCAPE_RE, '').replace(/\s+$/, '')
}

interface Props {
  session: LiveSession
  projectName: string | null
  kind: TileKind
  /** Polls the terminal tail. GridView caps how many tiles do at once. */
  active: boolean
  /** Something happened since you last opened it. */
  unread: boolean
  onVisibilityChange: (key: string, visible: boolean) => void
  onFocus: () => void
  /** `background`: ⌘- or middle-click — open it in a tab without switching. */
  onOpen: (background?: boolean) => void
}

/** A one-line box that types into the session's terminal, same path as the terminal's own input. */
function ReplyBox({
  paneId,
  autoFocus,
  label
}: {
  paneId: string
  autoFocus?: boolean
  label: string
}): React.JSX.Element {
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const [failed, setFailed] = useState(false)

  const send = async (): Promise<void> => {
    const body = text.trim()
    if (!body || sending) return
    setSending(true)
    setFailed(false)
    const ok = await sendKeysToSession(paneId, body).catch(() => false)
    setSending(false)
    if (ok) setText('')
    else setFailed(true)
  }

  return (
    <form
      className="cr-grid-reply"
      data-no-open
      onSubmit={(e) => {
        e.preventDefault()
        void send()
      }}
    >
      <Input
        className="cr-grid-reply-input"
        value={text}
        autoFocus={autoFocus}
        aria-label={label}
        placeholder="Reply"
        onChange={(e) => setText(e.target.value)}
      />
      <Button type="submit" variant="filled" size="compact" disabled={!text.trim() || sending}>
        Send
      </Button>
      {failed && <span className="cr-grid-reply-error">Could not send. Open the session.</span>}
    </form>
  )
}

export default function GridTile({
  session,
  projectName,
  kind,
  active,
  unread,
  onVisibilityChange,
  onFocus,
  onOpen
}: Props): React.JSX.Element {
  const [preview, setPreview] = useState('')
  const [previewError, setPreviewError] = useState(false)
  const [lastReply, setLastReply] = useState<string | null>(null)
  const [replying, setReplying] = useState(false)
  const elRef = useRef<HTMLElement>(null)
  const paneId = session.tmux?.paneId ?? null
  const recordId = session.record?.id ?? null
  const title = session.record?.title ?? session.agentName ?? session.cwd
  const branch = session.record?.branch ?? null
  const showsTerminal = kind === 'needs' || kind === 'working'

  // Reports this tile's own on-screen visibility up to GridView, which caps
  // how many tiles poll at once (plan 2.5) — a tile scrolled out of view
  // stops asking for pane content the moment it leaves the viewport.
  useEffect(() => {
    const el = elRef.current
    if (!el) return
    const observer = new IntersectionObserver(
      ([entry]) => onVisibilityChange(session.key, entry.isIntersecting),
      { threshold: 0.1 }
    )
    observer.observe(el)
    return () => {
      observer.disconnect()
      onVisibilityChange(session.key, false)
    }
  }, [session.key, onVisibilityChange])

  useEffect(() => {
    if (!active || !paneId || !showsTerminal) return
    let cancelled = false

    const poll = (): void => {
      getSessionPane(paneId, TILE_PANE_LINES)
        .then((raw) => {
          if (!cancelled) {
            setPreview(stripAnsi(raw))
            setPreviewError(false)
          }
        })
        // A session can die (worktree removed, tmux window killed) between
        // polls — getSessionPane rejecting just leaves the last-known
        // preview on screen rather than clearing the tile or throwing.
        .catch(() => {
          if (!cancelled) setPreviewError(true)
        })
    }

    poll()
    const timer = setInterval(poll, TILE_POLL_MS)
    return () => {
      cancelled = true
      clearInterval(timer)
    }
  }, [active, paneId, showsTerminal])

  // "Your turn" tiles show what Claude last said. It changes only when the
  // session does, so ask again when its activity time moves.
  useEffect(() => {
    if (kind !== 'turn' || !recordId) return
    let cancelled = false
    void getLastReply(recordId)
      .then((text) => {
        if (!cancelled) setLastReply(text)
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [kind, recordId, session.activityAt])

  const open = (background: boolean): void => {
    onFocus()
    onOpen(background)
  }

  const handleClick = (e: React.MouseEvent): void => {
    // The reply box and its buttons are theirs; only the rest of the tile opens the session.
    if ((e.target as HTMLElement).closest('[data-no-open]')) return
    open(e.metaKey || e.ctrlKey)
  }

  const terminal = paneId ? (
    previewError ? (
      <span className="cr-grid-tile-note">Preview unavailable.</span>
    ) : (
      <pre>{preview}</pre>
    )
  ) : (
    <span className="cr-grid-tile-note">No live pane.</span>
  )

  return (
    <article
      ref={elRef}
      tabIndex={0}
      role="button"
      aria-label={`Open ${title}`}
      data-session-item
      data-session-key={session.key}
      data-tile-kind={kind}
      className={['cr-grid-tile', `cr-grid-tile--${kind}`, unread && 'cr-grid-tile-unread']
        .filter(Boolean)
        .join(' ')}
      onClick={handleClick}
      onKeyDown={(e) => {
        if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault()
          open(false)
        }
      }}
      onAuxClick={(e) => {
        if (e.button === 1) onOpen(true)
      }}
    >
      <header className="cr-grid-tile-header">
        <div className="cr-grid-tile-status">
          <Badge status={session.status} variant="bare" read={!session.unread} dot={false} />
          {kind === 'needs' && <span className="cr-grid-tile-needs">Needs you</span>}
        </div>
        <span className="cr-grid-tile-time">{relativeTime(session.activityAt)}</span>
      </header>
      <div className="cr-grid-tile-heading">
        <div className="cr-grid-tile-title-row">
          <StatusDot
            status={session.status}
            size={8}
            read={!session.unread}
            aria-label={session.unread ? 'unread' : undefined}
          />
          <span className="cr-grid-tile-title">{title}</span>
        </div>
        <div className="cr-grid-tile-meta">
          {projectName && <span className="cr-grid-tile-project">{projectName}</span>}
          {branch && <span className="cr-grid-tile-branch">{branch}</span>}
        </div>
      </div>

      {kind === 'needs' && (
        <>
          <p className="cr-grid-tile-question">{session.waitingFor ?? session.statusReason}</p>
          <div className="cr-grid-tile-preview">{terminal}</div>
          {paneId ? (
            <ReplyBox paneId={paneId} label={`Reply to ${title}`} />
          ) : (
            <p className="cr-grid-tile-note">No live terminal. Open the session to answer.</p>
          )}
        </>
      )}

      {kind === 'turn' && (
        <>
          <p className="cr-grid-tile-reply">{lastReply ?? 'Waiting for your next message.'}</p>
          {paneId &&
            (replying ? (
              <ReplyBox paneId={paneId} autoFocus label={`Reply to ${title}`} />
            ) : (
              <div className="cr-grid-tile-actions" data-no-open>
                <Button variant="outlined" size="compact" onClick={() => setReplying(true)}>
                  Reply
                </Button>
              </div>
            ))}
        </>
      )}

      {kind === 'working' && <div className="cr-grid-tile-preview">{terminal}</div>}
    </article>
  )
}
