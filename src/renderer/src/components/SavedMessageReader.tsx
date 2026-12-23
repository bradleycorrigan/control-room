import { computer } from '../lib/platform'
import { useEffect, useState } from 'react'
import type { ChatOnDisk } from '../../../main/engine/sessions'
import type { ResumeSessionResult } from '../../../main/exec/claude'
import { copyText, listSessions } from '../api'
import { age } from '../lib/format-time'
import { jumpWhenOpened, savedLabel, type SavedMessage } from '../state/savedMessages'
import MarkdownText from './MarkdownText'
import { Button, Modal } from './primitives'
import './saved-message-reader.css'

/** Where the message's chat is: running, can be brought back, or gone. */
type Chat =
  | { state: 'running'; key: string }
  | { state: 'closed'; sessionId: string; freshFrom: string | null }
  | { state: 'gone' }

async function findChat(m: SavedMessage): Promise<Chat> {
  const live = (await listSessions()).find(
    (s) =>
      s.alive &&
      ((m.sessionId !== null && s.record?.id === m.sessionId) ||
        s.claudeSessionId === m.claudeSessionId)
  )
  if (live) return { state: 'running', key: live.key }
  if (!m.sessionId) return { state: 'gone' }
  const disk = await window.api.invoke<ChatOnDisk>('sessions:chatOnDisk', m.sessionId)
  return disk.canReopen
    ? { state: 'closed', sessionId: m.sessionId, freshFrom: disk.freshFrom }
    : { state: 'gone' }
}

/**
 * One saved message, whole. The words are kept with the save, so this opens
 * whatever became of the session; its one button goes on to the chat,
 * starting Claude again first when the session had stopped or was deleted.
 */
export default function SavedMessageReader({
  m,
  onClose
}: {
  m: SavedMessage
  onClose: () => void
}): React.JSX.Element {
  const [chat, setChat] = useState<Chat | null>(null)
  const [opening, setOpening] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const when = m.at ? Date.parse(m.at) : NaN

  useEffect(() => {
    let current = true
    findChat(m).then(
      (c) => current && setChat(c),
      () => current && setChat({ state: 'gone' })
    )
    return () => {
      current = false
    }
  }, [m])

  const goTo = (key: string, claudeSessionId: string): void => {
    jumpWhenOpened(claudeSessionId, m.entryId)
    window.dispatchEvent(new CustomEvent('cr:open-session', { detail: key }))
    onClose()
  }
  const open = async (): Promise<void> => {
    if (!chat || chat.state === 'gone') return
    if (chat.state === 'running') return goTo(chat.key, m.claudeSessionId)
    setOpening(true)
    setError(null)
    const r = await window.api
      .invoke<ResumeSessionResult>('sessions:reopenChat', chat.sessionId)
      .catch((e: unknown): ResumeSessionResult => ({ ok: false, error: String(e) }))
    setOpening(false)
    if (r.ok) goTo(`record:${chat.sessionId}`, r.newClaudeSessionId ?? m.claudeSessionId)
    else setError(r.error ?? 'Try again in a moment.')
  }

  return (
    <Modal
      title={m.name || (m.role === 'user' ? 'Your message' : 'Claude’s message')}
      width={720}
      trapFocus
      onClose={onClose}
      className="saved-reader-modal"
    >
      <div className="saved-reader" data-saved-reader={m.entryId} aria-label={savedLabel(m)}>
        <div className="saved-reader-meta">
          <span className="saved-reader-session">{m.sessionTitle}</span>
          {m.projectName && <span>{m.projectName}</span>}
          {!Number.isNaN(when) && <time dateTime={m.at ?? undefined}>{age(when)}</time>}
        </div>
        <div className="saved-reader-text" data-saved-reader-text tabIndex={0}>
          <MarkdownText text={m.text} copyable />
        </div>
        <div className="saved-reader-foot">
          <p className="saved-reader-note" role={error ? 'alert' : undefined} data-error={!!error}>
            {error
              ? `Couldn’t reopen the chat. ${error}`
              : chat?.state === 'gone'
                ? `The chat is no longer on ${computer}.`
                : chat?.state === 'closed' && chat.freshFrom
                  ? `Its branch is gone, so the chat reopens on a new copy of ${chat.freshFrom.replace(/^origin\//, '')}.`
                  : ''}
          </p>
          <Button
            variant="ghost"
            onClick={() =>
              void copyText(m.text).then((r) => {
                setCopied(r.ok)
                setTimeout(() => setCopied(false), 1500)
              })
            }
          >
            {copied ? 'Copied' : 'Copy'}
          </Button>
          {chat && chat.state !== 'gone' && (
            <Button
              variant="filled"
              disabled={opening}
              data-saved-reader-open={chat.state}
              onClick={() => void open()}
            >
              {opening ? 'Reopening…' : chat.state === 'running' ? 'Open chat' : 'Reopen chat'}
            </Button>
          )}
        </div>
      </div>
    </Modal>
  )
}
