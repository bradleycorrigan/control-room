import { useState } from 'react'
import { Button } from '../components/primitives'
import { seeChanges } from '../components/useSessionActions'
import { useChiefUi } from '../state/useChief'
import type { ReviewGroup } from '../state/useReviewQueue'
import type { ChiefMessage } from '../../../main/engine/chiefLogic'
import { isEditable, primaryLabel, type Proposal } from '../../../main/engine/proposals'
import type { SessionStatus } from '../../../main/store/types'
import ChiefSays from './ChiefSays'
import ChiefQuote from './ChiefQuote'
import ChiefActions, { type ChiefAction } from './ChiefActions'
import ThreadReplyBox from './ThreadReplyBox'

const fileCount = (n: number): string => `${n} file${n === 1 ? '' : 's'}`

const THREAD_WORD = { sending: 'sending', delivered: 'sent', replied: 'replied', failed: 'failed' }

/**
 * One session, one card: its thread reply, its finished work and any drafted
 * action for it, which would otherwise be two or three cards. The quote is the
 * latest thing it said. The first button is the draft's own action, or Review.
 * Skip clears the draft and the thread; the finished work leaves only when it
 * is shipped, cleaned up or put aside.
 */
export default function ChiefSessionCard({
  thread,
  group,
  proposals
}: {
  thread: ChiefMessage
  group: ReviewGroup
  proposals: Proposal[]
}): React.JSX.Element | null {
  const ui = useChiefUi()
  const pr = ui.chief.proposals
  const [replying, setReplying] = useState(false)
  const [reply, setReply] = useState('')
  const [editing, setEditing] = useState(false)
  const [text, setText] = useState('')
  const d = thread.delivery
  if (!d) return null
  const p = proposals[0] as Proposal | undefined
  const live = ui.sessions.find((s) => s.record?.id === d.sessionId)
  const status = (live?.status ?? 'done') as SessionStatus
  const open = (): void => ui.openSessionKey(live?.key ?? `record:${d.sessionId}`)
  const busy = p ? pr.busy.has(p.id) : false
  const failed = p?.state === 'failed'
  const quote = d.state === 'replied' && d.reply ? d.reply : (p?.payload ?? group.summary)
  const facts = [
    THREAD_WORD[d.state],
    `${fileCount(group.files.length + group.newFiles.length)}, +${group.added} −${group.removed}`
  ].join(' · ')
  const send = (): void => {
    const t = reply.trim()
    if (!t) return
    setReply('')
    setReplying(false)
    void window.api.invoke('delivery:send', d.sessionId, t)
  }
  const review: ChiefAction = {
    label: 'Review',
    primary: !p,
    onClick: () => seeChanges(group.sessionId),
    attrs: { 'data-chief-review': true }
  }
  const actions: ChiefAction[] = []
  if (p)
    actions.push({
      label: busy ? 'Working…' : failed ? 'Try again' : primaryLabel(p),
      primary: true,
      outlined: p.action === 'nudge',
      disabled: busy,
      onClick: () => void pr.approve(p),
      attrs: { 'data-chief-approve': true }
    })
  else actions.push(review)
  actions.push({
    label: 'Reply',
    onClick: () => setReplying(true),
    attrs: { 'data-chief-thread-reply': true }
  })
  if (p) actions.push(review)
  if (p && isEditable(p))
    actions.push({
      label: 'Edit',
      extra: true,
      disabled: busy,
      onClick: () => {
        setText(p.payload)
        setEditing(true)
      },
      attrs: { 'data-chief-proposal-edit-open': true }
    })
  actions.push({
    label: p ? 'Skip' : 'Dismiss',
    extra: true,
    disabled: busy,
    onClick: () => {
      for (const x of proposals) void pr.skip(x)
      void window.api.invoke('delivery:dismissThread', d.sessionId)
    },
    attrs: { 'data-chief-dismiss': true }
  })
  actions.push({
    label: 'Open session',
    extra: true,
    onClick: open,
    attrs: { 'data-chief-open-session': true }
  })
  return (
    <ChiefSays
      at={Math.max(thread.at, group.finishedAt ?? 0)}
      dot={status}
      title={d.title}
      what={facts}
      boxed
      onOpenTitle={open}
      role="listitem"
      data-chief-session-card={d.sessionId}
    >
      {editing ? (
        <textarea
          className="chief-quote-edit"
          data-chief-proposal-edit
          aria-label="Edit the text"
          autoFocus
          rows={3}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
      ) : (
        quote && <ChiefQuote text={quote} />
      )}
      {failed && p?.result && (
        <p className="chief-error" role="alert">
          {p.result}
        </p>
      )}
      {editing && p ? (
        <div className="chief-item-actions">
          <Button
            variant="filled"
            size="compact"
            data-chief-proposal-save
            disabled={!text.trim()}
            onClick={() => {
              void pr.edit(p, text).then(() => setEditing(false))
            }}
          >
            Save
          </Button>
          <Button variant="ghost" size="compact" onClick={() => setEditing(false)}>
            Cancel
          </Button>
        </div>
      ) : replying ? (
        <ThreadReplyBox
          title={d.title}
          draft={reply}
          setDraft={setReply}
          send={send}
          cancel={() => setReplying(false)}
        />
      ) : (
        <ChiefActions actions={actions} menuLabel={`More for ${d.title}`} />
      )}
    </ChiefSays>
  )
}
