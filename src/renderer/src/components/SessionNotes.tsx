import type { LiveSession, SessionRecord } from '../../../main/store/types'
import { setSessionNotes } from '../api-sessions'
import { resolveNoteLink } from '../lib/noteLinks'
import type { PushToast } from '../state/useToasts'
import NoteEditor from './NoteEditor'
import NoteMentions from './NoteMentions'
import { IconButton } from './primitives'
import './session-notes.css'

/**
 * A session's own notes (⌘J): a small Markdown pane over the terminal or
 * chat. Saved with the session; the hover peek and the hand-off note show
 * them. [[PROJ-101]] opens that ticket, [[session name]] opens that session.
 */
export default function SessionNotes({
  record,
  sessions,
  onSaved,
  onClose,
  onOpenTicket,
  onOpenSession,
  pushToast
}: {
  record: SessionRecord
  sessions: LiveSession[]
  onSaved: () => void
  onClose: () => void
  onOpenTicket?: (key: string) => void
  onOpenSession?: (liveKey: string) => void
  pushToast: PushToast
}): React.JSX.Element {
  const follow = (target: string): void => {
    const hit = resolveNoteLink(target, sessions)
    if (hit?.kind === 'ticket' && onOpenTicket) onOpenTicket(hit.key)
    else if (hit?.kind === 'session' && onOpenSession) onOpenSession(hit.liveKey)
    else if (hit?.kind === 'ticket') pushToast(`Couldn’t open ${hit.key} here.`)
    else pushToast(`No session called "${target}".`)
  }
  const openSession = onOpenSession ?? ((): void => undefined)
  return (
    <section className="session-notes" aria-label="Session notes" data-session-notes>
      <div className="session-notes-close">
        <IconButton
          icon="X"
          label="Close notes"
          keys="⌘J"
          size={28}
          variant="ghost"
          onClick={onClose}
        />
      </div>
      <NoteEditor
        resetKey={record.id}
        notes={record.notes ?? ''}
        save={(text) => setSessionNotes(record.id, text)}
        heading="Notes"
        ariaLabel="Session notes, Markdown"
        emptyText="Jot a decision, or what to check later. Link a ticket with [[PROJ-101]]."
        startEditing={(record.notes ?? '') === ''}
        onLink={follow}
        compact
        onChanged={onSaved}
        pushToast={pushToast}
      />
      {onOpenSession && (
        <NoteMentions
          targets={[record.title]}
          sessions={sessions}
          exceptRecordId={record.id}
          onOpenSession={openSession}
        />
      )}
    </section>
  )
}
