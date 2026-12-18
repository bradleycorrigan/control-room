import { useState } from 'react'
import type { AppNoteLine } from '../../../main/exec/chatTranscript'
import { relativeTime } from '../lib/format-time'

/** Asks App to open a session in a tab (handled in useAppWindowEvents). */
function openSession(sessionId: string): void {
  window.dispatchEvent(new CustomEvent('cr:open-session', { detail: `record:${sessionId}` }))
}

/**
 * A note Control Room sent the chief, shown as what it is: a line per thing
 * that happened, from the app, not a message you wrote. A line about a
 * session opens it; "you asked" and "watching" say why the chief acted.
 */
export default function AppNoteRow({
  lines,
  more,
  at
}: {
  lines: AppNoteLine[]
  more: string
  at: string | null
}): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const when = at ? relativeTime(Date.parse(at)) : ''
  return (
    <div className="cr-chat-app" data-app-note>
      {lines.map((l, i) => {
        const inner = (
          <>
            <span className="cr-chat-app-mark" aria-hidden="true" />
            <span className="cr-chat-app-text">{l.text}</span>
            {l.asked && <span className="cr-tag cr-chat-app-tag">you asked</span>}
            {l.watching && <span className="cr-tag cr-chat-app-tag">watching</span>}
            {i === 0 && when && <span className="cr-chat-app-when">{when}</span>}
          </>
        )
        return l.sessionId ? (
          <button
            key={i}
            type="button"
            className="cr-chat-app-line cr-chat-app-line--link"
            data-app-note-session={l.sessionId}
            title="Open this session"
            onClick={() => openSession(l.sessionId as string)}
          >
            {inner}
          </button>
        ) : (
          <div key={i} className="cr-chat-app-line">
            {inner}
          </div>
        )
      })}
      {more && (
        <>
          <button
            type="button"
            className="cr-chat-app-more"
            aria-expanded={open}
            onClick={() => setOpen(!open)}
          >
            {open ? 'Hide what came with it' : 'Show what came with it'}
          </button>
          {open && <pre className="cr-chat-app-body">{more}</pre>}
        </>
      )}
    </div>
  )
}
