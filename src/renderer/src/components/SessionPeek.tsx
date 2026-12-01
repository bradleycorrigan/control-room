import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { LiveSession } from '../../../main/store/types'
import { STATUS_WORDS } from './primitives/Badge'
import { relativeTime } from '../lib/format-time'
import { getLastReply } from '../api'
import './session-peek.css'

/** How long you point at a row before the peek opens. */
const PEEK_DELAY_MS = 400

/**
 * What the session last said or asked: its open question first, then its
 * latest reply from the transcript, then the last hook message.
 */
function peekText(
  session: LiveSession,
  reply: string | null
): { label: string; text: string } | null {
  if (session.waitingFor) return { label: 'Asking', text: session.waitingFor }
  if (reply) return { label: 'Last reply', text: reply }
  const message = session.lastEvent?.message?.trim()
  if (message) return { label: 'Last', text: message }
  return null
}

/** A session's notes in one short line: Markdown marks dropped, [[links]] as plain names. */
function notePreview(notes: string | undefined): string | null {
  const text = (notes ?? '')
    .replace(/\[\[([^\]]+)\]\]/g, '$1')
    .replace(/^[#>\-*+\s]+/gm, '')
    .replace(/[*_`]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  if (!text) return null
  return text.length > 140 ? `${text.slice(0, 140).trimEnd()}…` : text
}

/**
 * Point at a session in the sidebar for a moment to see what it last said
 * or asked, its status and where it is, without opening it. Wraps the row;
 * opens beside it, never over it, and goes as soon as you move off.
 */
export default function SessionPeek({
  session,
  children
}: {
  session: LiveSession
  children: React.ReactElement
}): React.JSX.Element {
  const wrapRef = useRef<HTMLSpanElement>(null)
  const timer = useRef<number | undefined>(undefined)
  const [at, setAt] = useState<{ left: number; top: number } | null>(null)
  // The latest reply, fetched while you hover (during the delay), so it's
  // there when the peek opens. undefined: not asked yet.
  const [reply, setReply] = useState<string | null | undefined>(undefined)
  const content = peekText(session, reply ?? null)

  useEffect(() => () => window.clearTimeout(timer.current), [])

  const open = (): void => {
    window.clearTimeout(timer.current)
    const id = session.record?.id
    if (id && !session.waitingFor)
      void getLastReply(id).then((r) => setReply(r?.replace(/\s+/g, ' ').trim() || null))
    timer.current = window.setTimeout(() => {
      // The wrapper is display: contents (no box of its own): measure the row.
      const r = wrapRef.current?.firstElementChild?.getBoundingClientRect()
      if (r) setAt({ left: r.right + 8, top: r.top })
    }, PEEK_DELAY_MS)
  }
  const close = (): void => {
    window.clearTimeout(timer.current)
    setAt(null)
  }

  const notes = notePreview(session.record?.notes)
  const where = [
    session.record?.branch,
    session.activityAt ? relativeTime(session.activityAt) : null
  ]
    .filter(Boolean)
    .join(' · ')

  return (
    <span
      ref={wrapRef}
      className="cr-peek-anchor"
      onMouseEnter={open}
      onMouseLeave={close}
      onMouseDown={close}
    >
      {children}
      {at &&
        createPortal(
          <div
            className="cr-peek"
            role="tooltip"
            data-session-peek={session.key}
            style={{ left: at.left, top: at.top }}
          >
            {content ? (
              <p className="cr-peek-text">
                <span className="cr-peek-label">{content.label}:</span> {content.text}
              </p>
            ) : (
              <p className="cr-peek-text cr-peek-text--empty">
                {reply === undefined ? 'Reading…' : 'Nothing said yet.'}
              </p>
            )}
            {notes && (
              <p className="cr-peek-text cr-peek-notes" data-peek-notes>
                <span className="cr-peek-label">Notes:</span> {notes}
              </p>
            )}
            <p className="cr-peek-meta">
              {STATUS_WORDS[session.status]}
              {where ? ` · ${where}` : ''}
            </p>
          </div>,
          document.body
        )}
    </span>
  )
}
