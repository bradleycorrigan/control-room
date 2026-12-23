import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Button, Card, IconButton, Pill, StatusDot } from '../components/primitives'
import { useDismissible } from '../keyboard'
import { loadJiraBoard, getJiraStatus, openExternal, type JiraBoardData } from '../api'
import { CreateTicket } from './backlog/CreateTicket'
import { age } from '../lib/format-time'
import { useNeedCount, useNeeds } from '../state/useQueue'
import { FEED_DOT, QUEUE_DOT, type QueueRow } from '../lib/queueRows'
import { useChiefUi } from '../state/useChief'
import ChiefText from '../components/ChiefText'
import {
  buildThread,
  isToday,
  KIND_WORD,
  matchingSessions,
  mentionName,
  mentionQuery,
  type ChiefMessage,
  type FeedItem,
  type FeedKind,
  type PrNeed
} from '../../../main/engine/chiefLogic'
import type { PendingPrompt } from '../../../main/engine/prompts'
import { promptAnswers } from './chiefPrompts'
import ChiefSays from './ChiefSays'
import { DeliveryThread } from './ChiefThread'
import { startsThread } from './chiefThreads'
import {
  ApproveAllConfirm,
  BriefMessage,
  ChiefLog,
  ProposalDone,
  ProposalMessage
} from './ChiefProposals'
import { OverflowMenu } from './SessionsScreen'
import { ACTION_WORD, type Proposal } from '../../../main/engine/proposals'
import './chief.css'

export type ChiefVariant = 'docked' | 'overlay' | 'max'

interface Props {
  /** Docked sits in a page (Home); overlay slides in over any screen; max is full screen. */
  variant: ChiefVariant
}

type Filter = 'all' | FeedKind

/** Which filter chip shows a proposal: a reply is a question, a fix an error, ship and merge are ready work. Others show under All. */
const proposalInFilter = (p: Proposal, filter: Filter): boolean =>
  filter === 'all' ||
  (filter === 'question' && p.action === 'reply') ||
  (filter === 'error' && p.action === 'fix') ||
  (filter === 'ready' && (p.action === 'ship' || p.action === 'merge'))

const FILTERS: { value: Filter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'question', label: 'Questions' },
  { value: 'error', label: 'Errors' },
  { value: 'ready', label: 'Ready to ship' }
]

const ITEM_WHAT: Record<FeedKind, string> = {
  question: 'asks',
  error: 'hit an error',
  ready: 'finished, changes to review',
  finished: 'finished',
  pr: 'pull request'
}

const PR_WHAT: Record<PrNeed, string> = {
  merge: 'ready to merge',
  failed: 'checks failed',
  comments: 'review comments'
}

const prName = (i: FeedItem): string => (i.prNumber ? `#${i.prNumber}` : i.title)

const listOf = (items: FeedItem[]): string => items.map(prName).join(', ')

/** One session's message: a question, an error, finished work. One main action, the rest quiet. */
function ItemMessage({
  item,
  selected,
  prompt,
  errorText
}: {
  item: FeedItem
  selected: boolean
  prompt: PendingPrompt | null
  errorText: string
}): React.JSX.Element {
  const ui = useChiefUi()
  const { chief } = ui
  const [showError, setShowError] = useState(false)
  const answers = item.kind === 'question' && prompt ? promptAnswers(prompt) : []
  const canTarget = Boolean(item.sessionId)
  const hasSession = Boolean(item.sessionKey || item.sessionId)
  const open = hasSession ? (
    <Button
      variant="ghost"
      size="compact"
      data-chief-open-session
      onClick={() => ui.openSession(item)}
    >
      Open session
    </Button>
  ) : null
  let text: React.ReactNode
  let primary: React.ReactNode = null
  if (item.kind === 'question') {
    text = `“${item.detail}”`
    primary =
      answers.length > 0 ? (
        answers.map((a) => (
          <Button
            key={a.label}
            variant="outlined"
            size="compact"
            data-chief-answer={a.label}
            onClick={() => void chief.answerPrompt(prompt!.id, a.answer, item.id)}
          >
            {a.label}
          </Button>
        ))
      ) : canTarget ? (
        <Button
          variant="outlined"
          size="compact"
          data-chief-reply
          onClick={() => chief.select(item.id)}
        >
          Reply
        </Button>
      ) : null
  } else if (item.kind === 'error') {
    text = item.detail
    primary = open && (
      <Button
        variant="outlined"
        size="compact"
        data-chief-open-session
        onClick={() => ui.openSession(item)}
      >
        Open session
      </Button>
    )
  } else if (item.kind === 'ready') {
    text = item.detail
    primary = (
      <Button
        variant="outlined"
        size="compact"
        data-chief-review
        onClick={() => ui.openReview(item)}
      >
        See changes
      </Button>
    )
  } else {
    text = item.detail
    primary = open && (
      <Button
        variant="outlined"
        size="compact"
        data-chief-open-session
        onClick={() => ui.openSession(item)}
      >
        Open session
      </Button>
    )
  }
  // Open session is the main action for an error or a finished turn, a quiet link elsewhere.
  const quietOpen = item.kind === 'question' || item.kind === 'ready' ? open : null
  return (
    <ChiefSays
      at={item.at}
      dot={FEED_DOT[item.kind]}
      title={item.title}
      what={ITEM_WHAT[item.kind]}
      role="listitem"
      data-chief-item={item.id}
      data-chief-kind={item.kind}
      data-selected={selected || undefined}
      aria-selected={canTarget ? selected : undefined}
      onClick={(e) => {
        if ((e.target as HTMLElement).closest('button')) return
        if (canTarget) chief.select(selected ? null : item.id)
      }}
    >
      <div className="chief-message-text">
        {typeof text === 'string' ? <ChiefText text={text} /> : text}
      </div>
      {showError && <pre className="chief-item-error">{errorText}</pre>}
      <div className="chief-item-actions">
        {primary}
        {item.kind === 'error' && (
          <Button
            variant="ghost"
            size="compact"
            aria-expanded={showError}
            data-chief-show-error
            onClick={() => setShowError((v) => !v)}
          >
            {showError ? 'Hide error' : 'Show error'}
          </Button>
        )}
        {quietOpen}
      </div>
    </ChiefSays>
  )
}

/** The ticket the chief offers to make: the words, who it links to, and the two ways on. */
function TicketDraftMessage(): React.JSX.Element | null {
  const { chief } = useChiefUi()
  const draft = chief.ticketDraft
  const [editing, setEditing] = useState<{ board: JiraBoardData; projects: string[] } | null>(null)
  if (!draft) return null
  const edit = async (): Promise<void> => {
    const [status, board] = await Promise.all([getJiraStatus(), loadJiraBoard()])
    if (board.ok) setEditing({ board: board.value, projects: status.projects })
  }
  return (
    <div className="chief-message chief-card" data-chief-ticket-draft>
      <span className="chief-card-head">
        <b className="chief-card-title">Draft ticket</b>
        <span className="chief-message-time">
          {draft.session ? `will link to ${draft.session.title}` : 'not linked to a session'}
        </span>
      </span>
      <p className="chief-message-text" data-chief-ticket-title>
        {draft.title}
      </p>
      {draft.error && <p className="chief-error">{draft.error}</p>}
      <div className="chief-item-actions">
        <Button
          variant="outlined"
          size="compact"
          data-chief-ticket-create
          disabled={draft.busy}
          onClick={() => void chief.createTicket()}
        >
          {draft.busy ? 'Creating…' : 'Create ticket'}
        </Button>
        <Button
          variant="ghost"
          size="compact"
          data-chief-ticket-edit
          disabled={draft.busy}
          onClick={() => void edit()}
        >
          Edit
        </Button>
        <Button variant="ghost" size="compact" onClick={chief.dropTicket}>
          Cancel
        </Button>
      </div>
      {editing && (
        <CreateTicket
          projects={editing.projects}
          board={editing.board}
          defaultInCycle={false}
          initialSummary={draft.title}
          initialDescription={draft.description}
          onCreated={(issue, skipped) => void chief.ticketCreated(issue, skipped)}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  )
}

/** Pull requests that need the same thing from you, in one message. */
function PrMessage({ need, items }: { need: PrNeed; items: FeedItem[] }): React.JSX.Element {
  const { chief } = useChiefUi()
  const [pick, setPick] = useState(false)
  const [busy, setBusy] = useState(false)
  const one = items.length === 1
  const names = listOf(items)
  const text =
    need === 'merge'
      ? one
        ? `Pull request ${names} is ready to merge. All checks pass.`
        : `${items.length} pull requests are ready to merge: ${names}. All checks pass.`
      : need === 'failed'
        ? one
          ? `Pull request ${names} failed its checks.`
          : `${items.length} pull requests failed their checks: ${names}.`
        : one
          ? `Pull request ${names} has review comments to address.`
          : `${items.length} pull requests have review comments to address: ${names}.`
  const merge = async (which: FeedItem[]): Promise<void> => {
    setBusy(true)
    try {
      await chief.mergePrs(which)
    } finally {
      setBusy(false)
    }
  }
  const openAll = (which: FeedItem[]): void => {
    for (const i of which) if (i.url) void openExternal(i.url)
  }
  const canMerge = need === 'merge' && chief.canMerge(items)
  const openLabel = one ? 'Open pull request' : 'Open pull requests'
  return (
    <ChiefSays
      at={Math.max(...items.map((i) => i.at))}
      dot={need === 'merge' ? 'ready' : 'errored'}
      title={one ? 'Pull request' : 'Pull requests'}
      what={PR_WHAT[need]}
      role="listitem"
      data-chief-prs={need}
    >
      <p className="chief-message-text">{text}</p>
      <div className="chief-item-actions">
        {canMerge ? (
          <>
            <Button
              variant="outlined"
              size="compact"
              data-chief-merge
              disabled={busy}
              onClick={() => void merge(items)}
            >
              {busy ? 'Merging…' : one ? 'Merge' : 'Merge all'}
            </Button>
            {!one && (
              <Button
                variant="ghost"
                size="compact"
                aria-expanded={pick}
                data-chief-pick
                onClick={() => setPick((v) => !v)}
              >
                Pick which
              </Button>
            )}
            <Button
              variant="ghost"
              size="compact"
              data-chief-open-prs
              onClick={() => openAll(items)}
            >
              {openLabel}
            </Button>
          </>
        ) : (
          <Button
            variant="outlined"
            size="compact"
            data-chief-open-prs
            onClick={() => openAll(items)}
          >
            {openLabel}
          </Button>
        )}
      </div>
      {pick && (
        <ul className="chief-pick" data-chief-pick-list>
          {items.map((i) => (
            <li key={i.id} className="chief-pick-row">
              <span className="chief-pick-name">
                {prName(i)} {i.prNumber ? i.title : ''}
              </span>
              <Button
                variant="ghost"
                size="compact"
                data-chief-merge-one={i.prNumber ?? i.id}
                disabled={busy}
                onClick={() => void merge([i])}
              >
                Merge
              </Button>
              <Button variant="ghost" size="compact" onClick={() => openAll([i])}>
                Open
              </Button>
            </li>
          ))}
        </ul>
      )}
    </ChiefSays>
  )
}

/** Something that needs you with no message of its own: the session, why, and the way in. */
function NeedRow({ row }: { row: QueueRow }): React.JSX.Element {
  const ui = useChiefUi()
  return (
    <ChiefSays
      at={row.at}
      dot={QUEUE_DOT[row.kind] ?? 'ready'}
      title={row.title}
      what={row.word}
      role="listitem"
      data-chief-need={row.key}
    >
      <p className="chief-message-text">{row.what}</p>
      <div className="chief-item-actions">
        {row.group ? (
          <Button
            variant="outlined"
            size="compact"
            onClick={() =>
              window.dispatchEvent(new CustomEvent('cr:review-sheet', { detail: row.sessionId }))
            }
          >
            See changes
          </Button>
        ) : (
          (row.liveKey || row.sessionId) && (
            <Button
              variant="outlined"
              size="compact"
              onClick={() => ui.openSessionKey(row.liveKey ?? `record:${row.sessionId}`)}
            >
              Open session
            </Button>
          )
        )}
      </div>
    </ChiefSays>
  )
}

/** Lines on Today that nothing is working on yet. */
function PlanRows({ rows }: { rows: QueueRow[] }): React.JSX.Element {
  const { chief } = useChiefUi()
  // Under a brief that has its own Today, these are the lines written since.
  const since = chief.messages.some((m) => m.brief)
  return (
    <div className="chief-message" role="listitem" data-chief-plan-left>
      <div className="chief-brief-head">
        <h3 className="chief-brief-title">{since ? 'Added since' : 'Today'}</h3>
        <span className="chief-brief-aside">{rows.length} left</span>
      </div>
      <ul className="chief-plan-lines">
        {rows.map((r) => (
          <li key={r.key}>{r.title}</li>
        ))}
      </ul>
      <div className="chief-item-actions">
        <Button variant="outlined" size="compact" onClick={() => void chief.brief()}>
          {since ? 'Update the brief' : 'Brief me'}
        </Button>
      </div>
    </div>
  )
}

function Bubble({ message }: { message: ChiefMessage }): React.JSX.Element | null {
  const { chief } = useChiefUi()
  if (message.delivery)
    return startsThread(chief.messages, message) ? <DeliveryThread message={message} /> : null
  if (message.brief) return <BriefMessage message={message} />
  if (message.role === 'note')
    return (
      <p className="chief-note" data-chief-message="note">
        {message.link && message.text.includes(message.link.word) ? (
          <>
            {message.text.slice(0, message.text.indexOf(message.link.word))}
            <a
              href={message.link.url}
              data-chief-link
              onClick={(e) => {
                e.preventDefault()
                void openExternal(message.link!.url)
              }}
            >
              {message.link.word}
            </a>
            {message.text.slice(message.text.indexOf(message.link.word) + message.link.word.length)}
          </>
        ) : (
          message.text
        )}
      </p>
    )
  const mine = message.role === 'you'
  return (
    <div
      className={mine ? 'chief-message chief-you' : 'chief-message chief-card'}
      data-chief-message={message.role}
      data-failed={message.failed || undefined}
    >
      <span className="chief-message-who">
        {mine ? 'You' : 'Chief'}
        {mine && message.targets && message.targets.length > 0
          ? ` to ${message.targets.map((t) => t.title).join(', ')}`
          : ''}
        <span className="chief-message-time">{age(message.at)}</span>
      </span>
      {mine ? (
        <p className="chief-message-text">{message.text}</p>
      ) : (
        <div className="chief-message-text">
          <ChiefText text={message.text} />
        </div>
      )}
    </div>
  )
}

/**
 * The chief: every session's questions, errors and finished work in one
 * thread, with one box to answer from. One component in three places: a panel
 * that slides over any screen (⌘J), the same panel full screen, and docked on
 * Home.
 */
export default function ChiefPanel({ variant }: Props): React.JSX.Element {
  const ui = useChiefUi()
  const { chief } = ui
  // The title bar's number, so the header never says something else.
  const need = useNeedCount(chief.waiting)
  const needs = useNeeds()
  const max = variant === 'max'
  const [filter, setFilter] = useState<Filter>('all')
  const [draft, setDraft] = useState('')
  const [pick, setPick] = useState(0)
  const [pickerOpen, setPickerOpen] = useState(true)
  const text = useRef<HTMLTextAreaElement>(null)
  const thread = useRef<HTMLDivElement>(null)
  const now = chief.now

  // Escape: a max view goes back to the panel; the panel closes. An open
  // @ list closes before either.
  const query = mentionQuery(draft)
  const matches = useMemo(
    () => (query === null ? [] : matchingSessions(query, chief.named).slice(0, 6)),
    [query, chief.named]
  )
  const picking = pickerOpen && matches.length > 0
  useDismissible(picking, 'popover', () => setPickerOpen(false))
  useDismissible(variant !== 'docked', 'overlay', () => {
    ui.setMode(max ? 'panel' : 'closed')
  })

  useEffect(() => {
    if (variant !== 'docked') text.current?.focus()
  }, [variant])

  const shown = useMemo(
    () =>
      chief.feed.filter(
        (f) => filter === 'all' || f.kind === filter || (filter === 'ready' && f.kind === 'pr')
      ),
    [chief.feed, filter]
  )
  const { all: allProposals, live: liveProposals } = chief.proposals
  const visibleProposals = useMemo(
    () => liveProposals.filter((p) => proposalInFilter(p, filter)),
    [liveProposals, filter]
  )
  const handledProposals = useMemo(
    () =>
      allProposals.filter(
        (p) => (p.state === 'sent' || p.state === 'skipped') && proposalInFilter(p, filter)
      ),
    [allProposals, filter]
  )
  const blocks = useMemo(
    () =>
      buildThread(shown, chief.messages, now, {
        live: visibleProposals,
        handled: handledProposals
      }),
    [shown, chief.messages, now, visibleProposals, handledProposals]
  )
  const [view, setView] = useState<'thread' | 'log'>('thread')
  const [approveList, setApproveList] = useState<Proposal[] | null>(null)
  const [earlierOpen, setEarlierOpen] = useState(false)

  // Follow the newest message, as a chat does.
  const lastId = blocks[blocks.length - 1]?.id
  useLayoutEffect(() => {
    const el = thread.current
    if (el) el.scrollTop = el.scrollHeight
  }, [lastId, chief.pending, chief.asking, chief.ticketDraft])

  const liveFor = (item: FeedItem): { prompt: PendingPrompt | null; errorText: string } => {
    const live = ui.sessionFor(item)
    const prompt =
      (live?.claudeSessionId &&
        chief.prompts.find((p) => p.claudeSessionId === live.claudeSessionId)) ||
      null
    const errorText = live?.lastEvent?.message || live?.statusReason || item.detail
    return { prompt, errorText }
  }

  const waiting = shown
    .filter((f) => !f.handled)
    .filter((f) => !visibleProposals.some((p) => p.covers.some((c) => f.ids.includes(c))))
  // Proposals that stand in for a feed message are listed once, as the message was.
  const sideProposals = visibleProposals
  const handled = shown.filter((f) => f.handled && isToday(f.at, now))
  const working = ui.sessions.filter((s) => s.status === 'working').length
  // The number in the header counts these too, so the list shows them: whatever
  // needs you that no message above stands for.
  const inBrief = new Set(
    chief.messages.filter((m) => isToday(m.at, now)).flatMap((m) => m.brief?.plan ?? [])
  )
  const briefNotes = new Set(
    chief.messages.filter((m) => isToday(m.at, now)).flatMap((m) => m.brief?.notes ?? [])
  )
  const briefed = allProposals.filter((p) => inBrief.has(p.id))
  const listedSessions = new Set(
    [
      ...shown.filter((f) => !f.handled).map((f) => f.sessionId),
      ...visibleProposals.map((p) => p.sessionId),
      ...visibleProposals.flatMap((p) => (p.prs ?? []).map((x) => x.sessionId)),
      ...briefed.map((p) => p.sessionId)
    ].filter(Boolean)
  )
  const listedFeed = new Set(shown.filter((f) => !f.handled).flatMap((f) => f.ids))
  const missing =
    filter === 'all'
      ? needs.filter(
          (r) =>
            !(r.sessionId && listedSessions.has(r.sessionId)) &&
            !r.feedIds.some((id) => listedFeed.has(id)) &&
            !r.proposals.some((p) => visibleProposals.some((v) => v.id === p.id)) &&
            !(r.lineId && (briefNotes.has(r.lineId) || briefed.some((p) => p.lineId === r.lineId)))
        )
      : []
  const unlisted = missing.filter((r) => r.kind !== 'plan' && r.proposals.length === 0)
  const planRows = missing.filter((r) => r.kind === 'plan')
  const selected = chief.replyTo
  const mentioned = /(^|\s)@[a-z0-9]/i.test(draft)

  // Clicking a row in the side list scrolls to its message, opening "Earlier" if it hides there.
  const [jumpId, setJumpId] = useState<string | null>(null)
  useEffect(() => {
    if (!jumpId) return
    const el =
      thread.current?.querySelector<HTMLElement>(`[data-chief-item="${CSS.escape(jumpId)}"]`) ??
      thread.current?.querySelector<HTMLElement>(`[data-chief-prs-ids~="${CSS.escape(jumpId)}"]`)
    el?.scrollIntoView({ block: 'center' })
    if (el) setJumpId(null)
  }, [jumpId, earlierOpen, blocks])
  const jump = (item: FeedItem): void => {
    if (item.sessionId) chief.select(item.id)
    if (!isToday(item.at, now)) setEarlierOpen(true)
    setJumpId(item.id)
  }

  const insertMention = (title: string): void => {
    const next = draft.replace(/@[a-z0-9-]*$/i, `@${mentionName(title)} `)
    setDraft(next)
    setPickerOpen(true)
    text.current?.focus()
  }

  const submit = async (): Promise<void> => {
    const sent = await chief.submit(draft)
    if (sent) setDraft('')
  }

  const itemMessage = (item: FeedItem): React.JSX.Element => (
    <ItemMessage
      key={item.id}
      item={item}
      selected={chief.selectedId === item.id}
      {...liveFor(item)}
    />
  )

  const list = (
    <div
      className="chief-thread"
      ref={thread}
      role="list"
      aria-label="Chief"
      onClick={(e) => {
        // Picking a message to reply to puts the cursor in the box.
        const t = e.target as HTMLElement
        if (
          t.closest('[data-chief-item]') &&
          (!t.closest('button') || t.closest('[data-chief-reply]'))
        )
          text.current?.focus()
      }}
    >
      {blocks.map((b) => {
        if (b.type === 'earlier')
          return (
            <div key={b.id} className="chief-entry" data-chief-earlier-block>
              <Button
                variant="ghost"
                size="compact"
                className="chief-earlier"
                aria-expanded={earlierOpen}
                data-chief-earlier
                onClick={() => setEarlierOpen((v) => !v)}
              >
                Earlier <span className="cr-caption-count">{b.items.length}</span>
              </Button>
              {earlierOpen && b.items.map(itemMessage)}
            </div>
          )
        return (
          <div key={`${b.type}:${b.id}`} className="chief-entry">
            {b.type === 'item' ? (
              itemMessage(b.item)
            ) : b.type === 'prs' ? (
              <div data-chief-prs-ids={b.items.flatMap((i) => i.ids).join(' ')}>
                <PrMessage need={b.need} items={b.items} />
              </div>
            ) : b.type === 'proposal' ? (
              <ProposalMessage p={b.proposal} />
            ) : b.type === 'proposal-done' ? (
              <ProposalDone p={b.proposal} />
            ) : b.type === 'done' ? (
              <p className="chief-done" data-chief-done>
                {b.text}
              </p>
            ) : (
              <Bubble message={b.message} />
            )}
          </div>
        )
      })}
      {unlisted.map((r) => (
        <NeedRow key={r.key} row={r} />
      ))}
      {planRows.length > 0 && <PlanRows rows={planRows} />}
      <TicketDraftMessage />
      {need === 0 &&
        !blocks.some(
          (b) =>
            b.type === 'item' || b.type === 'prs' || b.type === 'earlier' || b.type === 'proposal'
        ) &&
        !chief.asking && (
          <p className="chief-empty chief-clear" data-chief-empty>
            <StatusDot status="done" size={8} aria-label="All clear" />
            <b>All clear</b>
            {working > 0 && (
              <span>
                {working} {working === 1 ? 'session' : 'sessions'} working
              </span>
            )}
          </p>
        )}
      {chief.asking && (
        <p className="chief-note" data-chief-thinking>
          The chief is reading your sessions…
        </p>
      )}
    </div>
  )

  const composer = (
    <div className="chief-composer">
      {approveList && (
        <ApproveAllConfirm
          list={approveList}
          onCancel={() => setApproveList(null)}
          onConfirm={() => {
            const run = approveList
            setApproveList(null)
            void chief.proposals.approveMany(run)
          }}
        />
      )}
      {chief.pending && (
        <div className="chief-confirm" data-chief-confirm role="group" aria-label="Confirm send">
          <div className="chief-confirm-head">Send to {chief.pending.targets.length}</div>
          <blockquote className="chief-confirm-text">{chief.pending.text}</blockquote>
          <ul className="chief-confirm-targets">
            {chief.pending.targets.map((t) => (
              <li key={t.sessionId}>{t.title}</li>
            ))}
          </ul>
          <div className="chief-item-actions">
            <Button variant="ghost" size="compact" onClick={chief.cancel}>
              Cancel
            </Button>
            <Button
              variant="filled"
              size="compact"
              data-chief-confirm-send
              onClick={() => {
                void chief.confirm()
                text.current?.focus()
              }}
            >
              Send to {chief.pending.targets.length}
            </Button>
          </div>
        </div>
      )}
      {picking && (
        <ul className="chief-mentions" role="listbox" aria-label="Sessions">
          {matches.map((m, i) => (
            <li key={m.sessionId} role="option" aria-selected={i === pick % matches.length}>
              <button
                type="button"
                className="chief-mention"
                data-active={i === pick % matches.length || undefined}
                onMouseDown={(e) => {
                  e.preventDefault()
                  insertMention(m.title)
                }}
              >
                {m.title}
              </button>
            </li>
          ))}
        </ul>
      )}
      {selected && !mentioned && selected.sessionId && (
        <div className="chief-to" data-chief-to>
          <span>
            Replying to <strong>{selected.title}</strong>
          </span>
          <IconButton
            icon="X"
            label="Stop replying to this session"
            size={28}
            variant="ghost"
            onClick={() => chief.select(null)}
          />
        </div>
      )}
      {chief.error && (
        <p className="chief-error" role="alert">
          {chief.error}
        </p>
      )}
      <div className="chief-box">
        <textarea
          ref={text}
          className="chief-input"
          rows={2}
          value={draft}
          placeholder={
            selected && !mentioned
              ? `Reply to ${selected.title}`
              : 'Ask the chief, or @ to tell a session something'
          }
          aria-label="Reply to the chief"
          onChange={(e) => {
            setDraft(e.target.value)
            setPickerOpen(true)
            setPick(0)
          }}
          onKeyDown={(e) => {
            if (picking && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
              e.preventDefault()
              setPick((p) => p + (e.key === 'ArrowDown' ? 1 : matches.length - 1))
              return
            }
            if (picking && (e.key === 'Tab' || e.key === 'Enter') && !e.shiftKey) {
              e.preventDefault()
              insertMention(matches[pick % matches.length].title)
              return
            }
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              void submit()
            }
          }}
        />
        <Button
          variant="filled"
          size="compact"
          data-chief-send
          disabled={!draft.trim() || chief.asking}
          onClick={() => void submit()}
        >
          {selected && !mentioned ? 'Reply' : 'Send'}
        </Button>
      </div>
    </div>
  )

  const needText = need === 0 ? 'All clear' : `${need} ${need === 1 ? 'needs' : 'need'} you`
  const captionText = [
    needText,
    liveProposals.length > 0 && liveProposals.length !== need
      ? `${liveProposals.length} ${liveProposals.length === 1 ? 'proposal' : 'proposals'}`
      : null,
    ui.inboxUnread > 0 ? `${ui.inboxUnread} ${ui.inboxUnread === 1 ? 'update' : 'updates'}` : null
  ]
    .filter(Boolean)
    .join(', ')
  const header = (
    <div className="chief-header cr-panel-header">
      <div className="chief-heading cr-panel-header__heading">
        <h2 className="chief-title cr-panel-header__title">Chief</h2>
        <p
          className="chief-caption cr-panel-header__sub"
          data-needs={need > 0 || undefined}
          title={captionText}
        >
          {needText}
          {liveProposals.length > 0 &&
            liveProposals.length !== need &&
            `, ${liveProposals.length} ${liveProposals.length === 1 ? 'proposal' : 'proposals'}`}
          {ui.inboxUnread > 0 && (
            <>
              {', '}
              <button
                type="button"
                className="chief-inbox-link"
                data-chief-inbox
                onClick={ui.openInbox}
              >
                {ui.inboxUnread} {ui.inboxUnread === 1 ? 'update' : 'updates'}
              </button>
            </>
          )}
        </p>
      </div>
      <div className="chief-controls cr-panel-header__actions">
        {visibleProposals.length > 1 && (
          <Button
            variant="filled"
            size="compact"
            data-chief-approve-all
            onClick={() => setApproveList(visibleProposals)}
          >
            Approve all {visibleProposals.length}
          </Button>
        )}
        <OverflowMenu
          className="chief-overflow"
          label="More"
          actions={[
            {
              label: 'Log of what was sent',
              onClick: () => setView('log')
            },
            { label: 'Brief me', onClick: () => void chief.brief() }
          ]}
        />
        <IconButton
          icon={max ? 'Minimize2' : 'Maximize2'}
          label={max ? 'Back to the panel' : 'Maximise'}
          tooltip={max ? 'Back to the panel (Esc)' : 'Maximise'}
          size={28}
          variant="ghost"
          data-chief-maximise
          onClick={() => ui.setMode(max ? 'panel' : 'max')}
        />
        {variant !== 'docked' && (
          <IconButton
            icon="X"
            label="Close"
            tooltip="Close (Esc)"
            size={28}
            variant="ghost"
            onClick={() => ui.setMode('closed')}
          />
        )}
      </div>
    </div>
  )

  const row = (item: FeedItem): React.JSX.Element => (
    <button
      key={item.id}
      type="button"
      className="chief-side-row"
      data-chief-side={item.id}
      data-selected={chief.selectedId === item.id || undefined}
      onClick={() => jump(item)}
    >
      <StatusDot status={FEED_DOT[item.kind]} size={8} aria-label={KIND_WORD[item.kind]} />
      <span className="chief-side-text">
        <span className="chief-side-title">{item.title}</span>
        <span className="chief-side-kind">
          {KIND_WORD[item.kind]} · {age(item.at)}
        </span>
      </span>
    </button>
  )

  const body = max ? (
    <div className="chief-max-body">
      <nav className="chief-side" aria-label="Messages">
        <div className="chief-filters" role="group" aria-label="Show">
          {FILTERS.map((f) => (
            <Pill
              key={f.value}
              active={filter === f.value}
              aria-pressed={filter === f.value}
              data-chief-filter={f.value}
              onClick={() => setFilter(f.value)}
            >
              {f.label}
            </Pill>
          ))}
        </div>
        <h3 className="chief-side-head">
          Needs you{' '}
          <span className="cr-caption-count">{waiting.length + sideProposals.length}</span>
        </h3>
        <div className="chief-side-list" data-chief-waiting>
          {waiting.map(row)}
          {sideProposals.map((p) => (
            <button
              key={p.id}
              type="button"
              className="chief-side-row"
              data-chief-side-proposal={p.id}
              onClick={() =>
                thread.current
                  ?.querySelector<HTMLElement>(`[data-chief-proposal="${CSS.escape(p.id)}"]`)
                  ?.scrollIntoView({ block: 'center' })
              }
            >
              <StatusDot status={p.dot} size={8} aria-label={ACTION_WORD[p.action]} />
              <span className="chief-side-text">
                <span className="chief-side-title">{p.title}</span>
                <span className="chief-side-kind">
                  {ACTION_WORD[p.action]} · {age(p.createdAt)}
                </span>
              </span>
            </button>
          ))}
        </div>
        <h3 className="chief-side-head">
          Handled today <span className="cr-caption-count">{handled.length}</span>
        </h3>
        <div className="chief-side-list" data-chief-handled>
          {handled.map(row)}
        </div>
      </nav>
      <div className="chief-main">
        {view === 'log' ? <ChiefLog onBack={() => setView('thread')} /> : list}
        {composer}
      </div>
    </div>
  ) : (
    <>
      {view === 'log' ? <ChiefLog onBack={() => setView('thread')} /> : list}
      {composer}
    </>
  )

  if (variant === 'docked')
    return (
      <section className="chief chief--docked" aria-label="Chief" data-chief-panel="docked">
        {header}
        {body}
      </section>
    )

  return (
    <>
      <div
        className={max ? 'chief-scrim chief-scrim--max' : 'chief-scrim'}
        aria-hidden="true"
        onMouseDown={() => ui.setMode(max ? 'panel' : 'closed')}
      />
      <Card
        level="floating"
        as="aside"
        className={max ? 'chief chief--max' : 'chief chief--overlay'}
        role="dialog"
        aria-label="Chief"
        data-chief-panel={max ? 'max' : 'overlay'}
      >
        {header}
        {body}
      </Card>
    </>
  )
}
