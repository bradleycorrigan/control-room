import { useState } from 'react'
import { Button, StatusDot } from '../components/primitives'
import { relativeTime } from '../lib/format-time'
import { useChiefUi } from '../state/useChief'
import ChiefText from '../components/ChiefText'
import { threadOf } from './chiefThreads'
import type { ChiefMessage, Delivery } from '../../../main/engine/chiefLogic'
import type { SessionStatus } from '../../../main/store/types'

const SEEN_KEY = 'cr.chief.threads.seen'

function readSeen(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(SEEN_KEY) ?? '{}') as Record<string, string>
  } catch {
    return {}
  }
}

function stateLine(d: Delivery): string {
  switch (d.state) {
    case 'sending':
      return 'Sending…'
    case 'delivered':
      return 'Delivered, waiting for a reply'
    case 'replied':
      return 'Replied'
    case 'failed':
      return `Couldn't deliver: ${d.reason ?? 'no reason given'}`
  }
}

/** The session's reply: its name in its status colour, three lines, then "Show more". */
function Reply({
  d,
  status,
  openSession
}: {
  d: Delivery
  status: SessionStatus
  openSession: () => void
}): React.JSX.Element {
  const [more, setMore] = useState(false)
  const long = (d.reply ?? '').split('\n').length > 3 || (d.reply ?? '').length > 220
  return (
    <div className="chief-reply" data-chief-reply>
      <span className="chief-reply-who" data-status={status}>
        <StatusDot status={status} size={8} aria-label={status} />
        <button type="button" className="chief-reply-name" onClick={openSession}>
          {d.title}
        </button>
      </span>
      <div className={more ? 'chief-reply-text' : 'chief-reply-text chief-reply-text--folded'}>
        <ChiefText text={d.reply ?? ''} />
      </div>
      <div className="chief-item-actions">
        {long && (
          <Button
            variant="ghost"
            size="compact"
            data-chief-reply-more
            onClick={() => setMore((v) => !v)}
          >
            {more ? 'Show less' : 'Show more'}
          </Button>
        )}
        <Button variant="ghost" size="compact" data-chief-open-session onClick={openSession}>
          Open session
        </Button>
      </div>
    </div>
  )
}

/**
 * A conversation with one session, like an inline reply thread: what you sent
 * stays in the main column with its delivery state under it, the session's
 * reply sits indented beneath on a thin line, and anything you say back goes
 * in the same thread from its own small box.
 */
export function DeliveryThread({ message }: { message: ChiefMessage }): React.JSX.Element | null {
  const ui = useChiefUi()
  const d = message.delivery
  const [draft, setDraft] = useState('')
  const [seen, setSeen] = useState(readSeen)
  if (!d) return null
  const msgs = threadOf(ui.chief.messages, d.sessionId)
  const live = ui.sessions.find((s) => s.record?.id === d.sessionId)
  const status = (live?.status ?? 'stopped') as SessionStatus
  const open = (): void => ui.openSessionKey(live?.key ?? `record:${d.sessionId}`)
  const lastReplied = [...msgs].reverse().find((m) => m.delivery?.state === 'replied')
  const unseen = lastReplied !== undefined && seen[d.sessionId] !== lastReplied.id
  const markSeen = (): void => {
    if (!lastReplied) return
    const next = { ...seen, [d.sessionId]: lastReplied.id }
    localStorage.setItem(SEEN_KEY, JSON.stringify(next))
    setSeen(next)
  }
  const replies = msgs.filter((m) => m.delivery?.state === 'replied').length
  const send = (): void => {
    const text = draft.trim()
    if (!text) return
    setDraft('')
    void window.api.invoke('delivery:send', d.sessionId, text)
  }
  return (
    <div
      className="chief-thread-block"
      data-chief-delivery={d.sessionId}
      data-unseen={unseen || undefined}
      onClick={markSeen}
    >
      {msgs.map((m, i) => {
        const x = m.delivery as Delivery
        return (
          <div key={m.id} className={i === 0 ? undefined : 'chief-thread-follow'}>
            <div
              className="chief-message chief-you"
              data-chief-message="you"
              data-chief-delivery-message={m.id}
            >
              <span className="chief-message-who">
                {i === 0 ? `You to ${x.title}` : 'You'}
                <span className="chief-message-time">{relativeTime(m.at)}</span>
              </span>
              <p className="chief-message-text">{m.text}</p>
            </div>
            <p
              className="chief-delivery-state"
              data-delivery-state={x.state}
              data-failed={x.state === 'failed' || undefined}
            >
              {x.state === 'replied' && i === 0 && replies > 0
                ? `${replies} ${replies === 1 ? 'reply' : 'replies'}`
                : stateLine(x)}
              {i === 0 && unseen && (
                <span className="chief-new-reply" data-chief-new-reply>
                  new reply
                </span>
              )}
            </p>
            {x.state === 'failed' && (
              <div className="chief-item-actions chief-thread-indent">
                {x.canResume && (
                  <Button
                    variant="outlined"
                    size="compact"
                    data-chief-resume
                    onClick={() => {
                      void window.api
                        .invoke('sessions:resume', x.sessionId)
                        .then(() => window.api.invoke('delivery:retry', m.id))
                    }}
                  >
                    Resume and send
                  </Button>
                )}
                <Button variant="ghost" size="compact" data-chief-open-session onClick={open}>
                  Open session
                </Button>
              </div>
            )}
            {x.state === 'replied' && x.reply && (
              <div className="chief-thread-indent">
                <Reply d={x} status={status} openSession={open} />
              </div>
            )}
          </div>
        )
      })}
      <div className="chief-thread-indent chief-thread-box">
        <input
          className="chief-thread-input"
          data-chief-thread-input
          aria-label={`Reply to ${d.title}`}
          placeholder={`Reply to ${d.title}`}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
              e.preventDefault()
              send()
            }
          }}
        />
      </div>
    </div>
  )
}
