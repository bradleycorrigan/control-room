import { useState } from 'react'
import { Button } from '../components/primitives'
import { archiveSession, copyText } from '../api'
import { relativeTime } from '../lib/format-time'
import { useChiefUi } from '../state/useChief'
import { seeChanges } from '../components/useSessionActions'
import type { ChiefMessage } from '../../../main/engine/chiefLogic'
import {
  ACTION_WORD,
  handledLine,
  isEditable,
  isLive,
  planLine,
  primaryLabel,
  standupText,
  type Proposal
} from '../../../main/engine/proposals'
import type { SessionStatus } from '../../../main/store/types'
import ChiefSays from './ChiefSays'
import { PrHeaderChip } from '../components/PrChip'

const clock = (at: number): string =>
  new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })

/** One drafted action: who, what happened, the words in a quote, why, and the three ways on. */
export function ProposalMessage({
  p,
  startEditing = false
}: {
  p: Proposal
  /** Opens with the text already in its edit box (from the sidebar's Edit). */
  startEditing?: boolean
}): React.JSX.Element {
  const ui = useChiefUi()
  const pr = ui.chief.proposals
  const [editing, setEditing] = useState(startEditing)
  const [text, setText] = useState(p.payload)
  const busy = pr.busy.has(p.id)
  const failed = p.state === 'failed'
  const sid = p.sessionId
  // A merge names its sessions through its pull requests; a start has none until it runs.
  const openId = sid ?? p.prs?.[0]?.sessionId ?? p.startedSessionId ?? null
  const open = (id: string | null): void => {
    if (id) ui.openSessionKey(`record:${id}`)
  }
  return (
    <ChiefSays
      at={p.createdAt}
      dot={p.dot as SessionStatus}
      title={p.title}
      what={p.what}
      onOpenTitle={openId ? () => open(openId) : undefined}
      role="listitem"
      data-chief-proposal={p.id}
      data-chief-action={p.action}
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
        <blockquote className="chief-quote" data-chief-proposal-text>
          {p.payload}
        </blockquote>
      )}
      {p.action === 'merge' && p.prs && p.prs.length > 0 && (
        <p className="chief-pr-states">
          {p.prs.map((x) =>
            x.number ? (
              <PrHeaderChip
                key={x.url}
                sessionId={x.sessionId}
                prRef={x.number}
                pr={{ number: x.number, url: x.url, state: 'OPEN' }}
                onOpen={() => seeChanges(x.sessionId)}
              />
            ) : null
          )}
        </p>
      )}
      {p.reason && <p className="chief-reason">{p.reason}</p>}
      {failed && p.result && (
        <p className="chief-error" role="alert" data-chief-proposal-error>
          {p.result}
        </p>
      )}
      <div className="chief-item-actions">
        {editing ? (
          <>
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
            <Button
              variant="ghost"
              size="compact"
              onClick={() => {
                setText(p.payload)
                setEditing(false)
              }}
            >
              Cancel
            </Button>
          </>
        ) : (
          <>
            <Button
              variant="filled"
              size="compact"
              data-chief-approve
              disabled={busy}
              onClick={() => void pr.approve(p)}
            >
              {busy ? 'Working…' : failed ? 'Try again' : primaryLabel(p)}
            </Button>
            {isEditable(p) && (
              <Button
                variant="ghost"
                size="compact"
                data-chief-proposal-edit-open
                disabled={busy}
                onClick={() => {
                  setText(p.payload)
                  setEditing(true)
                }}
              >
                Edit
              </Button>
            )}
            <Button
              variant="ghost"
              size="compact"
              data-chief-skip
              disabled={busy}
              onClick={() => void pr.skip(p)}
            >
              Skip
            </Button>
            {p.action === 'ship' && sid && (
              <Button
                variant="ghost"
                size="compact"
                data-chief-review-first
                onClick={() => seeChanges(sid)}
              >
                Review first
              </Button>
            )}
            {p.action === 'merge' && p.prs?.[0] && (
              <Button
                variant="ghost"
                size="compact"
                data-chief-see-changes
                onClick={() => seeChanges(p.prs![0].sessionId)}
              >
                See changes
              </Button>
            )}
            {p.action === 'nudge' && sid && (
              <Button
                variant="ghost"
                size="compact"
                data-chief-close-session
                disabled={busy}
                onClick={() => {
                  void archiveSession(sid).then((r) => {
                    if (r.ok) void pr.skip(p)
                  })
                }}
              >
                Close session
              </Button>
            )}
            {openId && (
              <Button
                variant="ghost"
                size="compact"
                data-chief-open-session
                onClick={() => open(openId)}
              >
                Open session
              </Button>
            )}
          </>
        )}
      </div>
    </ChiefSays>
  )
}

/** A proposal you dealt with, as one line. Undo closes a session it started, or puts a skip back. */
export function ProposalDone({ p }: { p: Proposal }): React.JSX.Element {
  const pr = useChiefUi().chief.proposals
  const canUndo =
    p.state === 'skipped'
      ? !p.undone
      : p.action === 'start' && Boolean(p.startedSessionId) && !p.undone
  return (
    <p className="chief-done chief-done--proposal" data-chief-proposal-done={p.id}>
      <span>{p.undone ? `Undone · ${p.title}` : handledLine(p)}</span>
      {canUndo && (
        <Button
          variant="ghost"
          size="compact"
          data-chief-undo
          onClick={() => void (p.state === 'skipped' ? pr.reopen(p) : pr.undo(p))}
        >
          Undo
        </Button>
      )}
    </p>
  )
}

/** The words asking you to confirm "Approve all": exactly which proposals will run. */
export function ApproveAllConfirm({
  list,
  onCancel,
  onConfirm
}: {
  list: Proposal[]
  onCancel: () => void
  onConfirm: () => void
}): React.JSX.Element {
  return (
    <div className="chief-confirm" data-chief-approve-confirm role="group" aria-label="Approve all">
      <div className="chief-confirm-head">
        Approve {list.length} {list.length === 1 ? 'proposal' : 'proposals'}
      </div>
      <ul className="chief-confirm-list">
        {list.map((p) => (
          <li key={p.id} data-chief-approve-item={p.id}>
            <span className="chief-confirm-who">{p.title}</span>
            <span className="chief-confirm-what">
              {isEditable(p) ? `${ACTION_WORD[p.action]}: ${p.payload}` : planLine(p)}
            </span>
          </li>
        ))}
      </ul>
      <div className="chief-item-actions">
        <Button variant="ghost" size="compact" onClick={onCancel}>
          Cancel
        </Button>
        <Button variant="filled" size="compact" data-chief-approve-all-go onClick={onConfirm}>
          Approve {list.length}
        </Button>
      </div>
    </div>
  )
}

/** A brief: what happened, then a plan you tick. Nothing runs until "Do the N ticked". */
export function BriefMessage({ message }: { message: ChiefMessage }): React.JSX.Element | null {
  const pr = useChiefUi().chief.proposals
  const [off, setOff] = useState<ReadonlySet<string>>(new Set())
  const [said, setSaid] = useState('')
  const brief = message.brief
  if (!brief) return null
  const items = brief.plan
    .map((id) => pr.all.find((p) => p.id === id))
    .filter((p): p is Proposal => Boolean(p))
  const ticked = items.filter((p) => isLive(p) && !off.has(p.id))
  const toggle = (id: string): void =>
    setOff((s) => {
      const next = new Set(s)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  return (
    <div className="chief-message chief-card cr-list-row chief-brief" data-chief-brief>
      <p className="cr-caption">
        {brief.kind === 'morning' ? 'Morning brief' : 'Brief'} · {clock(message.at)}
      </p>
      <h3 className="chief-brief-title">While you were away</h3>
      {brief.lines.length > 0 ? (
        <ul className="chief-brief-lines" data-chief-brief-lines>
          {brief.lines.map((l, i) => (
            <li key={i}>{l}</li>
          ))}
        </ul>
      ) : (
        <p className="chief-reason">Nothing new since you last looked.</p>
      )}
      {items.length > 0 && (
        <>
          <p className="cr-caption chief-brief-plan-head">Plan for today</p>
          <ul className="chief-plan" data-chief-plan>
            {items.map((p) => {
              const live = isLive(p)
              return (
                <li key={p.id} className="chief-plan-row" data-chief-plan-item={p.id}>
                  {live ? (
                    <label className="chief-plan-label">
                      <input
                        type="checkbox"
                        data-chief-plan-tick
                        checked={!off.has(p.id)}
                        disabled={pr.busy.has(p.id)}
                        onChange={() => toggle(p.id)}
                      />
                      <span className="chief-plan-text">{planLine(p)}</span>
                    </label>
                  ) : (
                    <span className="chief-plan-label chief-plan-done">
                      <span className="chief-plan-text">{handledLine(p)}</span>
                      {p.action === 'start' && p.startedSessionId && !p.undone && (
                        <Button
                          variant="ghost"
                          size="compact"
                          data-chief-undo
                          onClick={() => void pr.undo(p)}
                        >
                          Undo
                        </Button>
                      )}
                    </span>
                  )}
                  <span className="cr-tag">{ACTION_WORD[p.action]}</span>
                </li>
              )
            })}
          </ul>
        </>
      )}
      <div className="chief-item-actions">
        {items.some(isLive) && (
          <Button
            variant="filled"
            size="compact"
            data-chief-brief-do
            disabled={ticked.length === 0 || ticked.some((p) => pr.busy.has(p.id))}
            onClick={() => void pr.approveMany(ticked)}
          >
            Do the {ticked.length} ticked
          </Button>
        )}
        <Button
          variant="ghost"
          size="compact"
          data-chief-brief-copy
          onClick={() => {
            void copyText(standupText(brief, pr.all)).then((r) =>
              setSaid(r.ok ? 'Copied' : 'Could not copy')
            )
          }}
        >
          {said || 'Copy for standup'}
        </Button>
      </div>
    </div>
  )
}

const when = (at: number): string =>
  new Date(at).toLocaleString([], {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit'
  })

/** Everything the chief did on your behalf: when, to where, with the exact words. */
export function ChiefLog({ onBack }: { onBack: () => void }): React.JSX.Element {
  const pr = useChiefUi().chief.proposals
  const sent = pr.all
    .filter((p) => p.state === 'sent')
    .sort((a, b) => (b.handledAt ?? 0) - (a.handledAt ?? 0))
  return (
    <div className="chief-thread chief-log" data-chief-log role="list" aria-label="Sent for you">
      <div className="chief-log-head">
        <Button variant="ghost" size="compact" data-chief-log-back onClick={onBack}>
          Back to the chief
        </Button>
        <p className="cr-caption">Sent for you · {sent.length}</p>
      </div>
      {sent.length === 0 && (
        <p className="chief-empty">Nothing yet. Each thing you approve is listed here.</p>
      )}
      {sent.map((p) => (
        <div
          key={p.id}
          className="chief-log-row cr-list-row"
          role="listitem"
          data-chief-log-row={p.id}
        >
          <span className="chief-log-line">
            <b>{p.undone ? `${p.result ?? p.title} (undone)` : (p.result ?? p.title)}</b>
            <span className="chief-message-time">
              {when(p.handledAt ?? p.createdAt)} · {relativeTime(p.handledAt ?? p.createdAt)}
            </span>
          </span>
          {p.sentTo && <span className="chief-reason">To {p.sentTo}</span>}
          {(p.sentPayload ?? p.payload) && (
            <blockquote className="chief-quote">{p.sentPayload ?? p.payload}</blockquote>
          )}
        </div>
      ))}
    </div>
  )
}
