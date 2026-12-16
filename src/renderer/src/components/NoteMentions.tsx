import { useState } from 'react'
import type { LiveSession } from '../../../main/store/types'
import { sessionsMentioning } from '../lib/noteLinks'
import { Disclosure } from './primitives'
import './note-mentions.css'

/**
 * "Mentioned in N notes": the sessions whose notes link to a ticket or a
 * session by name ([[PROJ-101]], [[session name]]). Click one to open it.
 * Shows nothing when no note mentions it.
 */
export default function NoteMentions({
  targets,
  sessions,
  exceptRecordId,
  onOpenSession
}: {
  /** Every name this thing goes by: a ticket's key, a session's title. */
  targets: string[]
  sessions: LiveSession[]
  /** A session's own notes don't count as mentioning it. */
  exceptRecordId?: string
  onOpenSession: (liveKey: string) => void
}): React.JSX.Element | null {
  const [open, setOpen] = useState(false)
  const found = sessionsMentioning(targets, sessions, exceptRecordId)
  if (found.length === 0) return null
  return (
    <Disclosure
      className="note-mentions"
      label={`Mentioned in ${found.length} ${found.length === 1 ? 'note' : 'notes'}`}
      open={open}
      onToggle={setOpen}
    >
      <ul className="note-mentions-list">
        {found.map((s) => (
          <li key={s.key}>
            <button
              type="button"
              className="note-mentions-row"
              data-note-mention={s.record?.id}
              onClick={() => onOpenSession(s.key)}
            >
              {s.record?.title}
            </button>
          </li>
        ))}
      </ul>
    </Disclosure>
  )
}
