import { useEffect, useState } from 'react'
import { Button, StatusDot } from '../components/primitives'
import { archiveSession, copyText, getDay } from '../api'
import { age } from '../lib/format-time'
import { useChiefUi } from '../state/useChief'
import { useChiefKnown } from '../state/useChiefKnown'
import { StatusGlyph } from './backlogGlyphs'
import { seeChanges } from '../components/useSessionActions'
import { dayKey, KIND_WORD, type ChiefMessage } from '../../../main/engine/chiefLogic'
import { FEED_DOT } from '../lib/queueRows'
import type { DayLine } from '../../../main/days'
import type { PlanKind } from '../../../main/engine/planKind'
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
import ChiefQuote from './ChiefQuote'
import ChiefActions, { type ChiefAction } from './ChiefActions'
import { PrHeaderChip } from '../components/PrChip'
import { OverflowMenu } from './SessionsScreen'

const clock = (at: number): string =>
  new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })

/**
 * One drafted action as a card: who and what happened, the words in a quote,
 * why, and one row of buttons. Edit opens the words in a box in place. In the
 * Chief tab's sidebar (`side`) it carries row attributes and drops the time.
 */
export function ProposalMessage({
  p,
  side = false
}: {
  p: Proposal
  side?: boolean
}): React.JSX.Element {
  const ui = useChiefUi()
  const pr = ui.chief.proposals
  const [editing, setEditing] = useState(false)
  const [text, setText] = useState(p.payload)
  const busy = pr.busy.has(p.id)
  const failed = p.state === 'failed'
  const sid = p.sessionId
  // A merge names its sessions through its pull requests; a start has none until it runs.
  const openId = sid ?? p.prs?.[0]?.sessionId ?? p.startedSessionId ?? null
  const open = (id: string | null): void => {
    if (id) ui.openSessionKey(`record:${id}`)
  }
  const actions: ChiefAction[] = [
    {
      label: busy ? 'Working…' : failed ? 'Try again' : primaryLabel(p),
      primary: true,
      outlined: p.action === 'nudge',
      disabled: busy,
      onClick: () => void pr.approve(p),
      attrs: { 'data-chief-approve': true }
    }
  ]
  if (isEditable(p))
    actions.push({
      label: 'Edit',
      disabled: busy,
      onClick: () => {
        setText(p.payload)
        setEditing(true)
      },
      attrs: { 'data-chief-proposal-edit-open': true }
    })
  actions.push({
    label: 'Skip',
    disabled: busy,
    onClick: () => void pr.skip(p),
    attrs: { 'data-chief-skip': true }
  })
  if (p.action === 'ship' && sid)
    actions.push({
      label: 'Review first',
      extra: true,
      onClick: () => seeChanges(sid),
      attrs: { 'data-chief-review-first': true, 'data-chief-see-changes': true }
    })
  if (p.action === 'merge' && p.prs?.[0])
    actions.push({
      label: 'See changes',
      extra: true,
      onClick: () => seeChanges(p.prs![0].sessionId),
      attrs: { 'data-chief-see-changes': true }
    })
  if (p.action === 'nudge' && sid)
    actions.push({
      label: 'Close session',
      extra: true,
      disabled: busy,
      onClick: () => {
        void archiveSession(sid).then((r) => {
          if (r.ok) void pr.skip(p)
        })
      },
      attrs: { 'data-chief-close-session': true }
    })
  if (openId)
    actions.push({
      label: 'Open session',
      extra: true,
      onClick: () => open(openId),
      attrs: { 'data-chief-open-session': true }
    })
  const rowAttrs = side
    ? { 'data-chief-proposal-row': p.id, 'data-chief-action': p.action }
    : { 'data-chief-proposal': p.id, 'data-chief-action': p.action }
  return (
    <ChiefSays
      at={p.createdAt}
      dot={p.dot as SessionStatus}
      title={p.title}
      what={p.what}
      time={!side}
      boxed
      onOpenTitle={openId ? () => open(openId) : undefined}
      role="listitem"
      {...rowAttrs}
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
        <ChiefQuote text={p.payload} data-chief-proposal-text="" />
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
      {editing ? (
        <div className="chief-item-actions">
          <Button
            variant="outlined"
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
        </div>
      ) : (
        <ChiefActions actions={actions} menuLabel={`More for ${p.title}`} fold={side} />
      )}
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

const KIND_ITEMS: Array<{ kind: PlanKind; label: string }> = [
  { kind: 'session', label: 'Start a session' },
  { kind: 'ask', label: 'Ask the chief' },
  { kind: 'note', label: 'Just a note' }
]

/** The Today lines of the brief's day, kept current while the brief is open. */
function useDayLines(at: number): DayLine[] {
  const [lines, setLines] = useState<DayLine[]>([])
  const date = dayKey(at)
  useEffect(() => {
    const load = (): void => void getDay(date).then((d) => setLines(d.lines))
    load()
    return window.api.on('days:changed', (changed) => {
      if (changed === date) load()
    })
    // `at` moves when the brief is brought up to date, which can add lines.
  }, [date, at])
  return lines
}

/** The ⋯ on a plan row that changes what its Today line is. Not offered for the kind it already is. */
function KindMenu({
  date,
  lineId,
  current,
  title
}: {
  date: string
  lineId: string
  current: PlanKind
  title: string
}): React.JSX.Element {
  return (
    <OverflowMenu
      label={`What “${title}” is`}
      actions={KIND_ITEMS.filter((k) => k.kind !== current).map((k) => ({
        label: k.label,
        onClick: () => void window.api.invoke('proposals:lineKind', date, lineId, k.kind)
      }))}
    />
  )
}

const markLine = (date: string, lineId: string, done: boolean): void =>
  void window.api.invoke('days:mark', date, { done: { lineId, done } })

/** The ticket a plan row's Today line is linked to: its status and key, and a way in. */
function PlanTicket({ ticketKey }: { ticketKey: string }): React.JSX.Element {
  const ui = useChiefUi()
  const ticket = useChiefKnown(ui.sessions).tickets.get(ticketKey.toUpperCase())
  return (
    <button
      type="button"
      className="chief-plan-ticket cr-tag"
      data-chief-plan-ticket={ticketKey}
      title={ticket ? `${ticket.status}: ${ticket.summary}` : `Open ${ticketKey}`}
      onClick={() => ui.openTicket?.(ticketKey)}
    >
      {ticket && <StatusGlyph name={ticket.status} category={ticket.category} size={12} />}
      {ticketKey}
    </button>
  )
}

/** A brief: what happened, then a plan you tick. Nothing runs until "Do the N ticked". */
export function BriefMessage({ message }: { message: ChiefMessage }): React.JSX.Element | null {
  const ui = useChiefUi()
  const pr = ui.chief.proposals
  const { tickets } = useChiefKnown(ui.sessions)
  const [off, setOff] = useState<ReadonlySet<string>>(new Set())
  const [said, setSaid] = useState('')
  const dayLines = useDayLines(message.at)
  const brief = message.brief
  if (!brief) return null
  const date = dayKey(message.at)
  const items = brief.plan
    .map((id) => pr.all.find((p) => p.id === id))
    .filter((p): p is Proposal => Boolean(p) && p?.state !== 'skipped')
  const notes = (brief.notes ?? [])
    .map((id) => dayLines.find((l) => l.id === id))
    .filter((l): l is DayLine => Boolean(l))
  const ticketOf = (p: Proposal): string | undefined =>
    p.lineId ? dayLines.find((l) => l.id === p.lineId)?.ticketKey : undefined
  // Its ticket is already done in Jira: offer to tick it off, not to start it.
  const ticketDone = (p: Proposal): boolean => {
    const key = ticketOf(p)
    return Boolean(key && tickets.get(key.toUpperCase())?.category === 'done')
  }
  const ticked = items.filter((p) => isLive(p) && !off.has(p.id) && !ticketDone(p))
  const toggle = (id: string): void =>
    setOff((s) => {
      const next = new Set(s)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  if (brief.lines.length === 0 && items.length === 0 && notes.length === 0) return null
  const left = items.filter(isLive).length + notes.filter((l) => !l.done).length
  const copy = (
    <Button
      variant="ghost"
      size="compact"
      className="chief-brief-copy"
      data-chief-brief-copy
      onClick={() => {
        void copyText(standupText(brief, pr.all)).then((r) =>
          setSaid(r.ok ? 'Copied' : 'Couldn’t copy')
        )
      }}
    >
      {said || 'Copy for standup'}
    </Button>
  )
  return (
    <div className="chief-message chief-brief" data-chief-brief>
      <div className="chief-brief-head">
        <h3 className="chief-brief-title">While you were away</h3>
        <span className="chief-brief-aside">Updated {clock(message.at)}</span>
      </div>
      {brief.items ? (
        brief.items.length > 0 && (
          <ul className="chief-brief-items" data-chief-brief-lines>
            {brief.items.map((it, i) => (
              <li key={i} className="chief-brief-item">
                <StatusDot status={FEED_DOT[it.kind]} size={8} aria-label={KIND_WORD[it.kind]} />
                <span className="chief-brief-what">
                  <b>{it.title}</b> {it.detail}
                </span>
                <span className="chief-brief-aside">{age(it.at)}</span>
              </li>
            ))}
            {brief.more ? <li className="chief-brief-aside">And {brief.more} more</li> : null}
          </ul>
        )
      ) : (
        <ul className="chief-brief-lines" data-chief-brief-lines>
          {brief.lines.map((l, i) => (
            <li key={i}>{l}</li>
          ))}
        </ul>
      )}
      {(items.length > 0 || notes.length > 0) && (
        <>
          <div className="chief-brief-head chief-brief-plan-head">
            <h3 className="chief-brief-title">Today</h3>
            {left > 0 && <span className="chief-brief-aside">{left} left</span>}
            {copy}
          </div>
          <ul className="chief-plan" data-chief-plan>
            {items.map((p) => {
              const live = isLive(p)
              const fromLine = (p.action === 'start' || p.action === 'ask') && p.lineId
              const ticket = ticketOf(p)
              const finished = ticketDone(p)
              return (
                <li
                  key={p.id}
                  className="chief-plan-row"
                  data-chief-plan-item={p.id}
                  data-chief-action={p.action}
                >
                  {live ? (
                    <label className="chief-plan-label">
                      {!finished && (
                        <input
                          type="checkbox"
                          data-chief-plan-tick
                          checked={!off.has(p.id)}
                          disabled={pr.busy.has(p.id)}
                          onChange={() => toggle(p.id)}
                        />
                      )}
                      <span className="chief-plan-body">
                        <span className="chief-plan-text">{fromLine ? p.title : planLine(p)}</span>
                        {ticket && <PlanTicket ticketKey={ticket} />}
                      </span>
                    </label>
                  ) : (
                    <span className="chief-plan-label chief-plan-done">
                      <span className="chief-plan-text">{handledLine(p)}</span>
                    </span>
                  )}
                  {live ? (
                    <span className="chief-plan-end">
                      {fromLine && !finished && (
                        <Button
                          variant="ghost"
                          size="compact"
                          data-chief-plan-mark
                          disabled={pr.busy.has(p.id)}
                          onClick={() => markLine(date, p.lineId as string, true)}
                        >
                          Done
                        </Button>
                      )}
                      {fromLine && (
                        <KindMenu
                          date={date}
                          lineId={p.lineId as string}
                          current={p.action === 'ask' ? 'ask' : 'session'}
                          title={p.title}
                        />
                      )}
                      {finished ? (
                        <Button
                          variant="outlined"
                          size="compact"
                          data-chief-plan-mark
                          onClick={() => markLine(date, p.lineId as string, true)}
                        >
                          Mark done
                        </Button>
                      ) : (
                        <Button
                          variant="outlined"
                          size="compact"
                          data-chief-plan-run
                          disabled={pr.busy.has(p.id)}
                          onClick={() => void pr.approve(p)}
                        >
                          {primaryLabel(p)}
                        </Button>
                      )}
                    </span>
                  ) : (
                    p.action === 'start' &&
                    p.startedSessionId &&
                    !p.undone && (
                      <Button
                        variant="ghost"
                        size="compact"
                        data-chief-undo
                        onClick={() => void pr.undo(p)}
                      >
                        Undo
                      </Button>
                    )
                  )}
                </li>
              )
            })}
            {notes.map((l) => (
              <li key={l.id} className="chief-plan-row" data-chief-plan-note={l.id}>
                {l.done ? (
                  <span className="chief-plan-label chief-plan-done">
                    <span className="chief-plan-text">Done · {l.text.trim()}</span>
                  </span>
                ) : (
                  <label className="chief-plan-label">
                    <input
                      type="checkbox"
                      data-chief-note-tick
                      checked={false}
                      onChange={() => markLine(date, l.id, true)}
                    />
                    <span className="chief-plan-body">
                      <span className="chief-plan-text">{l.text.trim()}</span>
                      {l.ticketKey && <PlanTicket ticketKey={l.ticketKey} />}
                    </span>
                  </label>
                )}
                {l.done ? (
                  <Button
                    variant="ghost"
                    size="compact"
                    data-chief-line-undo
                    onClick={() => markLine(date, l.id, false)}
                  >
                    Undo
                  </Button>
                ) : (
                  <span className="chief-plan-end">
                    <KindMenu date={date} lineId={l.id} current="note" title={l.text.trim()} />
                  </span>
                )}
              </li>
            ))}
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
        {items.length === 0 && notes.length === 0 && copy}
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
        <p className="cr-caption">
          Sent for you <span className="cr-caption-count">{sent.length}</span>
        </p>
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
              {when(p.handledAt ?? p.createdAt)} · {age(p.handledAt ?? p.createdAt)}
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
