import { useEffect, useRef, useState } from 'react'
import type { LiveSession } from '../../../main/store/types'
import TicketHoverCard from './TicketHoverCard'
import { StatusDot } from './primitives'
import { STATUS_WORDS } from '../lib/statusWords'
import { relativeTime } from '../lib/format-time'
import type { KnownTicket } from '../state/useChiefKnown'
import './chief-chips.css'

/** A session named in the chief's words: its dot, its name and its status in words. Opens the session. */
export function SessionChip({
  session,
  onOpen
}: {
  session: LiveSession
  onOpen: () => void
}): React.JSX.Element {
  return (
    <button
      type="button"
      className="cr-tag cr-chief-chip"
      data-chief-session-chip={session.record?.id}
      title={`Open ${session.record?.title}`}
      onClick={onOpen}
    >
      <StatusDot status={session.status} size={8} aria-hidden="true" />
      <span className="cr-chief-chip-name">{session.record?.title}</span>
      <span className="cr-chief-chip-word">{STATUS_WORDS[session.status]}</span>
    </button>
  )
}

/** A ticket's title cut to a few words, so a chip names what it is about. */
function shortTitle(summary: string, max = 28): string {
  const t = summary.trim()
  if (t.length <= max) return t
  const cut = t.slice(0, max)
  const space = cut.lastIndexOf(' ')
  return `${(space > max / 2 ? cut.slice(0, space) : cut).replace(/[\s,.;:-]+$/, '')}…`
}

/**
 * A ticket from your board, by its key and what it is about. Hovering or
 * focusing it shows its details and next steps; clicking opens its panel.
 */
export function TicketChip({
  ticket,
  onOpen
}: {
  ticket: KnownTicket
  onOpen: () => void
}): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  // A short wait both ways: passing over a chip doesn't flash a card, and the
  // pointer can cross the gap into the card without it closing.
  const later = (next: boolean, ms: number): void => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => setOpen(next), ms)
  }
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current)
    },
    []
  )
  return (
    <span
      className="cr-ticket-chip-wrap"
      onMouseEnter={() => later(true, 300)}
      onMouseLeave={() => later(false, 150)}
      onFocus={() => later(true, 0)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) later(false, 0)
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && open) {
          e.stopPropagation()
          setOpen(false)
        }
      }}
    >
      <button
        type="button"
        className="cr-tag cr-chief-chip"
        data-chief-ticket-chip={ticket.key}
        aria-expanded={open}
        onClick={onOpen}
      >
        <span className="cr-chief-chip-name cr-chief-chip-key">{ticket.key}</span>
        <span className="cr-chief-chip-word">
          {ticket.summary ? shortTitle(ticket.summary) : ticket.status.toLowerCase()}
        </span>
      </button>
      {open && <TicketHoverCard ticket={ticket} onOpen={onOpen} />}
    </span>
  )
}

/** A list of sessions as rows: dot, name, status word, last activity. Each opens its session. */
export function SessionRows({
  rows,
  onOpen
}: {
  rows: { session: LiveSession; rest: string }[]
  onOpen: (liveKey: string) => void
}): React.JSX.Element {
  return (
    <ul className="cr-chief-rows" data-chief-session-rows>
      {rows.map(({ session, rest: said }, i) => {
        // The row already says the status; don't say it twice.
        const word = STATUS_WORDS[session.status]
        const rest = said.toLowerCase().startsWith(word)
          ? said.slice(word.length).replace(/^[\s,.:;–—-]+/, '')
          : said
        return (
          <li key={`${session.key}:${i}`}>
            <button
              type="button"
              className="cr-chief-row"
              data-chief-session-row={session.record?.id}
              onClick={() => onOpen(session.key)}
            >
              <StatusDot status={session.status} size={8} aria-hidden="true" />
              <span className="cr-chief-row-name">{session.record?.title}</span>
              <span className="cr-chief-row-word">{STATUS_WORDS[session.status]}</span>
              {rest && <span className="cr-chief-row-rest">{rest}</span>}
              <span className="cr-chief-row-time">{relativeTime(session.updatedAt)}</span>
            </button>
          </li>
        )
      })}
    </ul>
  )
}
