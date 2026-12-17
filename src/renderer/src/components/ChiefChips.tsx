import type { LiveSession } from '../../../main/store/types'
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

/** A ticket key from your board, with its status word. Opens the ticket's panel. */
export function TicketChip({
  ticket,
  onOpen
}: {
  ticket: KnownTicket
  onOpen: () => void
}): React.JSX.Element {
  return (
    <button
      type="button"
      className="cr-tag cr-chief-chip"
      data-chief-ticket-chip={ticket.key}
      title={`Open ${ticket.key}`}
      onClick={onOpen}
    >
      <span className="cr-chief-chip-name">{ticket.key}</span>
      <span className="cr-chief-chip-word">{ticket.status.toLowerCase()}</span>
    </button>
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
