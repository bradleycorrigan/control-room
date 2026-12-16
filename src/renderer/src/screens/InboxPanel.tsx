import { useEffect, useMemo, useRef, useState } from 'react'
import { Button, Card, EmptyState, IconButton, StatusDot } from '../components/primitives'
import { useDismissible } from '../keyboard'
import PrChip from '../components/PrChip'
import { GitHubGlyph, StatusGlyph } from './backlogGlyphs'
import { openExternal, type InboxItem } from '../api'
import { relativeTime } from '../lib/format-time'
import { digestLines } from '../lib/inboxDigest'
import type { InboxController } from '../state/useInbox'
import type { LiveSession, SessionStatus } from '../../../main/store/types'
import './sessions-list.css'
import './inbox.css'

interface InboxTrayProps {
  inbox: InboxController
  sessions: LiveSession[]
  onOpenSession: (key: string) => void
  onOpenTicket: (key: string) => void
  onClose: () => void
}

const SESSION_DOT: Record<string, SessionStatus> = {
  finished: 'done',
  question: 'needs_attention',
  failed: 'errored'
}

const KIND_WORD: Record<InboxItem['kind'], string> = {
  finished: 'Finished',
  question: 'Asked a question',
  failed: 'Stopped with an error',
  pr: 'Pull request',
  ticket: 'Ticket'
}

const prState = (detail: string): 'OPEN' | 'MERGED' | 'CLOSED' =>
  /^Merged/.test(detail) ? 'MERGED' : /^Closed/.test(detail) ? 'CLOSED' : 'OPEN'

/** "11:30" in the clock you use; "yesterday 11:30" or "Thu 11:30" when it was not today. */
function clock(ts: number): string {
  const time = new Date(ts).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  const start = new Date()
  start.setHours(0, 0, 0, 0)
  if (ts >= start.getTime()) return time
  start.setDate(start.getDate() - 1)
  if (ts >= start.getTime()) return `yesterday ${time}`
  return `${new Date(ts).toLocaleDateString([], { weekday: 'short' })} ${time}`
}

function Marker({ item }: { item: InboxItem }): React.JSX.Element {
  if (item.kind === 'pr') return <GitHubGlyph size={14} />
  if (item.kind === 'ticket')
    return <StatusGlyph name={item.detail.split(' to ').pop() ?? ''} category="indeterminate" />
  return <StatusDot status={SESSION_DOT[item.kind]} size={8} aria-label={KIND_WORD[item.kind]} />
}

/**
 * The Inbox: a tray that slides in from the right over whatever screen you are
 * on. The screen behind stays mounted. Escape, the X and a click outside close
 * it; opening a row closes it and goes there.
 */
export default function InboxTray({
  inbox,
  sessions,
  onOpenSession,
  onOpenTicket,
  onClose
}: InboxTrayProps): React.JSX.Element {
  const { view } = inbox
  const items = view.items
  const listRef = useRef<HTMLDivElement>(null)
  const focusAfter = useRef<string | null>(null)
  const trayRef = useRef<HTMLElement>(null)
  const [, tick] = useState(0)

  // Focus goes into the tray so J, K and E work at once, and goes back to
  // what had it when the tray is closed (not when a row opens something).
  const before = useRef<HTMLElement | null>(
    document.activeElement instanceof HTMLElement ? document.activeElement : null
  )
  useEffect(() => {
    trayRef.current?.focus()
  }, [])
  const dismiss_ = (): void => {
    onClose()
    const back = before.current
    if (back?.isConnected) setTimeout(() => back.focus(), 0)
  }
  useDismissible(true, 'overlay', () => dismiss_())

  // Pull requests and tickets are looked at when the screen opens.
  const { refresh } = inbox
  useEffect(() => {
    void refresh()
  }, [refresh])
  // So "5m ago" stays true while the screen is open.
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 30_000)
    return () => clearInterval(t)
  }, [])

  const lines = useMemo(
    () => (view.awaySince ? digestLines(items, view.awaySince) : []),
    [items, view.awaySince]
  )
  // The band goes once you have seen it and moved on.
  const bandShown = useRef(false)
  useEffect(() => {
    bandShown.current = lines.length > 0
  }, [lines.length])
  const dismiss = inbox.dismissDigest
  // Armed a tick after mount, so the dev-only mount/unmount/mount React does
  // in StrictMode does not count as leaving.
  useEffect(() => {
    let armed = false
    const t = setTimeout(() => (armed = true), 0)
    return () => {
      clearTimeout(t)
      if (armed && bandShown.current) dismiss()
    }
  }, [dismiss])

  // After E, the focus goes to the row that took its place.
  useEffect(() => {
    const id = focusAfter.current
    if (!id) return
    focusAfter.current = null
    listRef.current?.querySelector<HTMLElement>(`[data-inbox-row="${CSS.escape(id)}"]`)?.focus()
  }, [items])

  const open = (item: InboxItem): void => {
    inbox.read([item.id])
    onClose()
    if (item.kind === 'ticket' && item.ticketKey) return onOpenTicket(item.ticketKey)
    if (item.kind === 'pr' && item.url) {
      void openExternal(item.url)
      return
    }
    const key = sessions.some((s) => s.key === item.sessionKey)
      ? item.sessionKey
      : item.sessionId
        ? `record:${item.sessionId}`
        : item.sessionKey
    if (key) onOpenSession(key)
  }

  const clearRow = (item: InboxItem): void => {
    const at = items.findIndex((i) => i.id === item.id)
    focusAfter.current = (items[at + 1] ?? items[at - 1])?.id ?? null
    inbox.clear([item.id])
  }

  // E clears the focused row, as in Linear. J, K and Enter are the app's own
  // (App.tsx moveSessionFocus; a row opens on Enter below).
  const clearRef = useRef(clearRow)
  const itemsRef = useRef(items)
  useEffect(() => {
    clearRef.current = clearRow
    itemsRef.current = items
  })
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key.toLowerCase() !== 'e' || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return
      const row = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>(
        '[data-inbox-row]'
      )
      if (!row) return
      const item = itemsRef.current.find((i) => i.id === row.dataset.inboxRow)
      if (!item) return
      e.preventDefault()
      clearRef.current(item)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  return (
    <>
      <div className="inbox-tray-scrim" onMouseDown={dismiss_} />
      <Card
        level="floating"
        as="aside"
        className="inbox-tray"
        role="dialog"
        aria-label="Inbox"
        tabIndex={-1}
        ref={trayRef}
        data-inbox-tray
      >
        <div className="inbox-tray-header">
          <div className="inbox-tray-heading">
            <h2 className="inbox-tray-title">Inbox</h2>
            <p className="inbox-tray-caption">
              {items.length === 0
                ? 'All clear'
                : view.unread > 0
                  ? `${view.unread} unread of ${items.length}`
                  : `${items.length} read, waiting to be cleared`}
            </p>
          </div>
          <div className="inbox-tray-controls">
            {items.length > 0 && (
              <Button variant="ghost" size="compact" onClick={inbox.clearAll}>
                Clear all
              </Button>
            )}
            <IconButton
              icon="X"
              label="Close"
              tooltip="Close (Esc)"
              size={28}
              variant="ghost"
              onClick={dismiss_}
            />
          </div>
        </div>
        <div className="inbox-tray-body">
          {lines.length > 0 && view.awaySince && (
            <section className="inbox-digest" data-inbox-digest aria-label="Since you left">
              <div className="inbox-band-head">
                <h2 className="inbox-band-title">Since {clock(view.awaySince)}</h2>
                <IconButton
                  icon="X"
                  label="Dismiss"
                  size={28}
                  variant="ghost"
                  onClick={inbox.dismissDigest}
                />
              </div>
              <ul className="inbox-digest-lines">
                {lines.map((l) => (
                  <li key={l.id}>
                    <button
                      type="button"
                      className="inbox-digest-line"
                      data-digest-line={l.id}
                      onClick={() => open(l.first)}
                    >
                      <Marker item={l.first} />
                      <span>{l.text}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {items.length === 0 ? (
            <EmptyState
              icon="Inbox"
              title="Nothing new"
              body="Finished turns, questions, pull request changes and ticket moves land here. Press E on a row to clear it."
            />
          ) : (
            <div className="inbox-list" ref={listRef} role="list" aria-label="Inbox">
              {items.map((item) => (
                <div
                  key={item.id}
                  role="listitem"
                  tabIndex={0}
                  className="inbox-row cr-list-row"
                  data-inbox-row={item.id}
                  data-inbox-kind={item.kind}
                  data-nav-item
                  data-unread={!item.read || undefined}
                  onClick={() => open(item)}
                  onKeyDown={(e) => {
                    if (e.target !== e.currentTarget) return
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault()
                      open(item)
                    }
                  }}
                >
                  <span className="inbox-row-unread" aria-hidden="true" />
                  <span className="inbox-row-marker">
                    <Marker item={item} />
                  </span>
                  <span className="inbox-row-text">
                    <span className="inbox-row-title">{item.title}</span>
                    <span className="inbox-row-detail">{item.detail}</span>
                  </span>
                  {item.kind === 'pr' && item.url && item.prNumber !== null && (
                    <PrChip
                      pr={{ number: item.prNumber, url: item.url, state: prState(item.detail) }}
                      size={22}
                    />
                  )}
                  <span className="inbox-row-time">{relativeTime(item.at)}</span>
                  <span className="inbox-row-clear">
                    <IconButton
                      icon="Check"
                      label="Clear"
                      keys="E"
                      size={28}
                      variant="ghost"
                      onClick={(e) => {
                        e.stopPropagation()
                        clearRow(item)
                      }}
                    />
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </Card>
    </>
  )
}
