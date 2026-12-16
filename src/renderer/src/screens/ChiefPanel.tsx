import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Button, Card, IconButton, Pill, StatusDot } from '../components/primitives'
import { useDismissible } from '../keyboard'
import { openExternal } from '../api'
import { relativeTime } from '../lib/format-time'
import { useChiefUi } from '../state/useChief'
import {
  dayKey,
  isToday,
  KIND_WORD,
  matchingSessions,
  mentionName,
  mentionQuery,
  type ChiefMessage,
  type FeedItem,
  type FeedKind
} from '../../../main/engine/chiefLogic'
import type { PendingPrompt, PromptAnswer } from '../../../main/engine/prompts'
import type { SessionStatus } from '../../../main/store/types'
import './chief.css'

export type ChiefVariant = 'docked' | 'overlay' | 'max'

interface Props {
  /** Docked sits in a page (Home); overlay slides in over any screen; max is full screen. */
  variant: ChiefVariant
}

const DOT: Record<FeedKind, SessionStatus> = {
  question: 'needs_attention',
  error: 'errored',
  ready: 'ready',
  finished: 'done'
}

type Filter = 'all' | FeedKind

const FILTERS: { value: Filter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'question', label: 'Questions' },
  { value: 'error', label: 'Errors' },
  { value: 'ready', label: 'Ready to ship' }
]

/** What a held prompt lets you answer without leaving the chief. */
function promptAnswers(p: PendingPrompt): { label: string; answer: PromptAnswer }[] {
  if (p.kind === 'question') {
    const q = p.questions[0]
    if (p.questions.length !== 1 || !q || q.multiSelect) return []
    return q.options.map((o) => ({
      label: o.label,
      answer: { kind: 'answers', answers: { [q.question]: o.label } }
    }))
  }
  if (p.kind === 'permission') {
    return [
      { label: 'Allow', answer: { kind: 'allow' } },
      ...(p.canAlwaysAllow
        ? [{ label: 'Always allow', answer: { kind: 'allowAlways' } as PromptAnswer }]
        : []),
      { label: 'Deny', answer: { kind: 'deny' } }
    ]
  }
  return []
}

function FeedCard({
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
  return (
    <div
      className="chief-item"
      role="listitem"
      data-chief-item={item.id}
      data-chief-kind={item.kind}
      data-handled={item.handled || undefined}
      data-selected={selected || undefined}
      aria-selected={canTarget ? selected : undefined}
      onClick={(e) => {
        if ((e.target as HTMLElement).closest('button')) return
        if (canTarget) chief.select(selected ? null : item.id)
      }}
    >
      <div className="chief-item-head">
        <StatusDot status={DOT[item.kind]} size={8} aria-label={KIND_WORD[item.kind]} />
        <span className="chief-item-title">{item.title}</span>
        <span className="chief-item-kind">{KIND_WORD[item.kind]}</span>
        <span className="chief-item-time">{relativeTime(item.at)}</span>
      </div>
      <p className="chief-item-detail">{item.detail}</p>
      {showError && <pre className="chief-item-error">{errorText}</pre>}
      <div className="chief-item-actions">
        {answers.map((a) => (
          <Button
            key={a.label}
            variant="outlined"
            size="compact"
            data-chief-answer={a.label}
            onClick={() => void chief.answerPrompt(prompt!.id, a.answer, item.id)}
          >
            {a.label}
          </Button>
        ))}
        {item.kind === 'ready' && (
          <Button variant="outlined" size="compact" data-chief-review onClick={ui.openReview}>
            Review
          </Button>
        )}
        {item.kind === 'ready' && item.url && (
          <Button variant="outlined" size="compact" onClick={() => void openExternal(item.url!)}>
            Open PR
          </Button>
        )}
        {item.kind === 'error' && (
          <Button
            variant="ghost"
            size="compact"
            aria-expanded={showError}
            data-chief-show-error
            onClick={() => setShowError((s) => !s)}
          >
            {showError ? 'Hide error' : 'Show error'}
          </Button>
        )}
        {(item.sessionKey || item.sessionId) && (
          <Button
            variant="ghost"
            size="compact"
            data-chief-open-session
            onClick={() => ui.openSession(item)}
          >
            Open session
          </Button>
        )}
      </div>
    </div>
  )
}

function Bubble({ message }: { message: ChiefMessage }): React.JSX.Element {
  const { chief } = useChiefUi()
  if (message.role === 'note')
    return (
      <p className="chief-note" data-chief-message="note">
        {message.text}
      </p>
    )
  const mine = message.role === 'you'
  const sug = message.suggestion
  return (
    <div
      className="chief-message"
      data-chief-message={message.role}
      data-failed={message.failed || undefined}
    >
      <span className="chief-message-who">
        {mine ? 'You' : 'Chief'}
        {mine && message.targets && message.targets.length > 0
          ? ` to ${message.targets.map((t) => t.title).join(', ')}`
          : ''}
        <span className="chief-message-time">{relativeTime(message.at)}</span>
      </span>
      <p className="chief-message-text">{message.text}</p>
      {sug && (
        <div className="chief-item-actions">
          <Button
            variant="outlined"
            size="compact"
            data-chief-suggestion
            onClick={() => chief.offerSuggestion(message)}
          >
            {sug.targets.length > 1
              ? `Send to ${sug.targets.length}`
              : `Send to ${sug.targets[0].title}`}
          </Button>
        </div>
      )}
    </div>
  )
}

function dayLabel(ts: number, now: number): string {
  if (isToday(ts, now)) return 'Today'
  if (dayKey(ts) === dayKey(now - 24 * 60 * 60 * 1000)) return 'Yesterday'
  return new Date(ts).toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'short' })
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
  const max = variant === 'max'
  const [filter, setFilter] = useState<Filter>('all')
  const [draft, setDraft] = useState('')
  const [pick, setPick] = useState(0)
  const [pickerOpen, setPickerOpen] = useState(true)
  const text = useRef<HTMLTextAreaElement>(null)
  const thread = useRef<HTMLDivElement>(null)
  const [now] = useState(() => Date.now())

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

  // Picking a message to reply to puts the cursor in the box.
  useEffect(() => {
    if (chief.selectedId) text.current?.focus()
  }, [chief.selectedId])

  const visible = useMemo(
    () =>
      chief.timeline.filter((t) => {
        if (t.type === 'message') return true
        if (filter !== 'all' && t.item.kind !== filter) return false
        // What you have dealt with stays for today and yesterday; what waits stays until dealt with.
        return !t.item.handled || t.at >= now - 2 * 24 * 60 * 60 * 1000
      }),
    [chief.timeline, filter, now]
  )

  // Follow the newest message, as a chat does.
  const lastId = visible[visible.length - 1]?.id
  useLayoutEffect(() => {
    const el = thread.current
    if (el) el.scrollTop = el.scrollHeight
  }, [lastId, chief.pending, chief.asking])

  const liveFor = (item: FeedItem): { prompt: PendingPrompt | null; errorText: string } => {
    const live = ui.sessionFor(item)
    const prompt =
      (live?.claudeSessionId &&
        chief.prompts.find((p) => p.claudeSessionId === live.claudeSessionId)) ||
      null
    const errorText = live?.lastEvent?.message || live?.statusReason || item.detail
    return { prompt, errorText }
  }

  const waiting = chief.feed.filter((f) => !f.handled && (filter === 'all' || f.kind === filter))
  const handled = chief.feed.filter(
    (f) => f.handled && isToday(f.at, now) && (filter === 'all' || f.kind === filter)
  )
  const selected = chief.feed.find((f) => f.id === chief.selectedId) ?? null
  const mentioned = /(^|\s)@[a-z0-9]/i.test(draft)

  const jump = (item: FeedItem): void => {
    if (item.sessionId) chief.select(item.id)
    const el = thread.current?.querySelector<HTMLElement>(
      `[data-chief-item="${CSS.escape(item.id)}"]`
    )
    el?.scrollIntoView({ block: 'center' })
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

  const list = (
    <div className="chief-thread" ref={thread} role="list" aria-label="Chief">
      {visible.length === 0 && !chief.asking && (
        <p className="chief-empty">
          Nothing is waiting on you. Questions, errors and finished work from your sessions land
          here.
        </p>
      )}
      {visible.map((t, i) => {
        const day = dayLabel(t.at, now)
        const divider = i === 0 || day !== dayLabel(visible[i - 1].at, now)
        return (
          <div key={`${t.type}:${t.id}`} className="chief-entry">
            {divider && <div className="chief-day">{day}</div>}
            {t.type === 'feed' ? (
              <FeedCard
                item={t.item}
                selected={chief.selectedId === t.item.id}
                {...liveFor(t.item)}
              />
            ) : (
              <Bubble message={t.message} />
            )}
          </div>
        )
      })}
      {chief.asking && (
        <p className="chief-note" data-chief-thinking>
          The chief is reading your sessions…
        </p>
      )}
    </div>
  )

  const composer = (
    <div className="chief-composer">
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
          <span>To {selected.title}</span>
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
          placeholder="Reply, or tell any session what to do. @ to name one."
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

  const header = (
    <div className="chief-header">
      <div className="chief-heading">
        <h2 className="chief-title">Chief</h2>
        <p className="chief-caption">
          {chief.waiting === 0 ? 'All clear' : `${chief.waiting} waiting on you`}
        </p>
      </div>
      <div className="chief-controls">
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
      <StatusDot status={DOT[item.kind]} size={8} aria-label={KIND_WORD[item.kind]} />
      <span className="chief-side-text">
        <span className="chief-side-title">{item.title}</span>
        <span className="chief-side-kind">
          {KIND_WORD[item.kind]} · {relativeTime(item.at)}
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
        <h3 className="chief-side-head">Waiting on you · {waiting.length}</h3>
        <div className="chief-side-list" data-chief-waiting>
          {waiting.map(row)}
        </div>
        <h3 className="chief-side-head">Handled today · {handled.length}</h3>
        <div className="chief-side-list" data-chief-handled>
          {handled.map(row)}
        </div>
      </nav>
      <div className="chief-main">
        {list}
        {composer}
      </div>
    </div>
  ) : (
    <>
      {list}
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
