import { useState } from 'react'
import { Button } from './primitives'
import { Avatar, PriorityGlyph, StatusGlyph } from '../screens/backlogGlyphs'
import { assignJiraIssue, moveJiraIssue } from '../api'
import { refreshChiefKnown, type KnownTicket } from '../state/useChiefKnown'

/**
 * A ticket's details and its next steps, shown over a chip in the chief's
 * words: status, title, project, assignee, sprint and priority, with Assign
 * to me and Move to In Progress where they would change something.
 */
export default function TicketHoverCard({
  ticket,
  onOpen
}: {
  ticket: KnownTicket
  onOpen: () => void
}): React.JSX.Element {
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const run = async (
    label: string,
    act: () => Promise<{ ok: boolean; error?: string }>
  ): Promise<void> => {
    setBusy(label)
    setError(null)
    const r = await act()
    setBusy(null)
    if (!r.ok) setError(r.error ?? 'That didn’t work.')
    else void refreshChiefKnown()
  }
  return (
    <span
      className="cr-ticket-hover"
      role="dialog"
      aria-label={`${ticket.key} details`}
      data-ticket-card={ticket.key}
    >
      <span className="cr-ticket-hover-top">
        <span className="cr-ticket-hover-key">{ticket.key}</span>
        <span className="cr-ticket-hover-status">
          <StatusGlyph name={ticket.status} category={ticket.category} size={12} />
          {ticket.status}
        </span>
      </span>
      <span className="cr-ticket-hover-title">{ticket.summary}</span>
      <span className="cr-ticket-hover-facts">
        <span className="cr-ticket-hover-label">Project</span>
        <span>{ticket.project}</span>
        <span className="cr-ticket-hover-label">Assignee</span>
        <span className="cr-ticket-hover-value">
          <Avatar name={ticket.assignee} size={16} />
          {ticket.assignedToMe ? 'You' : (ticket.assignee ?? 'Unassigned')}
        </span>
        <span className="cr-ticket-hover-label">Cycle</span>
        <span>{ticket.sprint ?? 'None'}</span>
        {ticket.priority && (
          <>
            <span className="cr-ticket-hover-label">Priority</span>
            <span className="cr-ticket-hover-value">
              <PriorityGlyph priority={ticket.priority} size={12} />
              {ticket.priority}
            </span>
          </>
        )}
      </span>
      {error && <span className="cr-ticket-hover-error">{error}</span>}
      <span className="cr-ticket-hover-actions">
        {!ticket.assignedToMe && (
          <Button
            variant="outlined"
            size="compact"
            data-ticket-card-assign
            disabled={busy !== null}
            onClick={() => void run('assign', () => assignJiraIssue(ticket.key, true))}
          >
            {busy === 'assign' ? 'Assigning…' : 'Assign to me'}
          </Button>
        )}
        {ticket.category === 'new' && (
          <Button
            variant="outlined"
            size="compact"
            data-ticket-card-start
            disabled={busy !== null}
            onClick={() => void run('move', () => moveJiraIssue(ticket.key, 'In Progress'))}
          >
            {busy === 'move' ? 'Moving…' : 'Move to In Progress'}
          </Button>
        )}
        <Button variant="ghost" size="compact" className="cr-ticket-hover-open" onClick={onOpen}>
          Open
        </Button>
      </span>
    </span>
  )
}
