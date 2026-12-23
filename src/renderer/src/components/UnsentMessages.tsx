import { copyText } from '../api'
import { dropUnsent, retryUnsent, useUnsent } from '../state/unsent'
import { Button, IconButton, StatusDot } from './primitives'
import './unsent-messages.css'

/**
 * What you sent a session that Claude hasn't had: waiting while it starts, or
 * not sent, with why and a way to send it again. `failedOnly` is for beside
 * the terminal, where a message on its way needs no note.
 */
export default function UnsentMessages({
  sessionId,
  failedOnly = false
}: {
  sessionId: string
  failedOnly?: boolean
}): React.JSX.Element | null {
  const mine = useUnsent().filter(
    (m) => m.sessionId === sessionId && (!failedOnly || m.state === 'failed')
  )
  if (mine.length === 0) return null
  return (
    <>
      {mine.map((m) => (
        <div key={m.id} className="cr-chat-you-wrap" data-unsent={m.state}>
          <div className="cr-chat-you">{m.text}</div>
          {m.state === 'waiting' ? (
            <span className="cr-unsent-note" role="status">
              <StatusDot status="working" size={8} aria-label="Starting" />
              Waiting for Claude to start
            </span>
          ) : (
            <span className="cr-unsent-note" role="alert">
              <StatusDot status="errored" size={8} aria-label="Not sent" />
              <span>Not sent: {m.reason}</span>
              <Button
                variant="outlined"
                size="compact"
                data-unsent-retry
                onClick={() => void retryUnsent(m.id)}
              >
                Try again
              </Button>
              <Button variant="ghost" size="compact" onClick={() => void copyText(m.text)}>
                Copy
              </Button>
              <IconButton
                icon="X"
                label="Discard this message"
                size={28}
                variant="ghost"
                onClick={() => void dropUnsent(m.id)}
              />
            </span>
          )}
        </div>
      ))}
    </>
  )
}
