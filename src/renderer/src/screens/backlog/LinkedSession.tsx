import { plainPreview } from '../../lib/firstLine'
import { useEffect, useState } from 'react'
import { getLastReply } from '../../api'
import { Button } from '../../components/primitives'
import { STATUS_WORDS } from '../../components/primitives/Badge'
import StatusDot from '../../components/primitives/StatusDot'
import type { SessionEntry } from './ticketSessions'

/**
 * Top of a ticket's panel when a session works on it: its status, title and
 * latest reply, and a way in. Several sessions: the most recent one, and a count.
 * Nothing at all when no session is linked.
 */
export function LinkedSession({
  entries,
  onOpenSession
}: {
  entries: SessionEntry[]
  onOpenSession: (liveKey: string) => void
}): React.JSX.Element | null {
  const recent = [...entries].sort(
    (a, b) => (b.session.activityAt ?? 0) - (a.session.activityAt ?? 0)
  )[0]?.session
  const id = recent?.record?.id
  const [reply, setReply] = useState<{ id: string; text: string | null } | null>(null)
  useEffect(() => {
    if (!id) return
    let live = true
    void getLastReply(id).then((r) => {
      if (live) setReply({ id, text: (r && plainPreview(r).replace(/\s+/g, ' ')) || null })
    })
    return () => {
      live = false
    }
  }, [id, recent?.activityAt])
  if (!recent) return null
  const others = entries.length - 1
  const text = recent.waitingFor ?? (reply && reply.id === id ? reply.text : null)
  return (
    <div className="backlog-linked-session" data-linked-session={recent.key}>
      <div className="backlog-linked-session-head">
        <StatusDot
          status={recent.status}
          size={8}
          read={!recent.unread}
          aria-label={recent.unread ? 'unread' : undefined}
        />
        <span className="backlog-linked-session-status">{STATUS_WORDS[recent.status]}</span>
        <span className="backlog-linked-session-title" title={recent.record?.title}>
          {recent.record?.title}
        </span>
        {others > 0 && <span className="backlog-linked-session-more">+{others} more</span>}
        {/* In the head row, on the right: a button on its own line sat
            indented by its own padding and read as loose text. */}
        <Button
          variant="outlined"
          size="compact"
          className="backlog-linked-session-open"
          onClick={() => onOpenSession(recent.key)}
        >
          Open session
        </Button>
      </div>
      {text && <p className="backlog-linked-session-reply">{text}</p>}
    </div>
  )
}
