import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { LiveSession } from '../../../main/store/types'
import type { DayDoc, DayLine, LineStatus } from '../../../main/days'
import { termLeader, termMarker, termRule } from '../../../main/homeText'
import { relativeTime } from '../lib/format-time'
import { statusWord } from '../lib/statusWords'
import { KIND_WORD, type FeedItem } from '../../../main/engine/chiefLogic'
import { openExternal } from '../api'
import { useNeedCount } from '../state/useQueue'
import { useChiefUi } from '../state/useChief'
import { promptAnswers } from './chiefPrompts'
import type { PendingPrompt } from '../../../main/engine/prompts'
import HomeNotes from './HomeNotes'
import type { TabGroup } from '../lib/tabLayout'
import { keysFree } from '../lib/keysFree'
import './home-terminal.css'

/** One line of today's list with what the terminal draws from it. */
export interface TermRow {
  line: DayLine
  status: LineStatus | null
  sessions: LiveSession[]
  /** The group it's in. Lines of one group come one after another. */
  group: TabGroup | null
  /** Its session has finished, so offer to tick it. */
  offerDone?: boolean
}

export interface TermActions {
  toggleDone: (line: DayLine) => void
  edit: (line: DayLine) => void
  remove: (line: DayLine) => void
  /** Opens the linked session, or starts one. */
  open: (row: TermRow, anchor: HTMLElement) => void
  /** Opens the ticket, or makes one. */
  ticket: (row: TermRow) => void
  copy: (anchor: HTMLElement) => void
}

/** One window key listener that always calls the newest handler. */
function useKeys(handler: (e: KeyboardEvent) => void): void {
  const latest = useRef(handler)
  useEffect(() => {
    latest.current = handler
  })
  useEffect(() => {
    const on = (e: KeyboardEvent): void => latest.current(e)
    window.addEventListener('keydown', on)
    return () => window.removeEventListener('keydown', on)
  }, [])
}

/** How many monospace characters fit in an element, read from a probe of known length. */
function useColumns(): {
  ref: React.RefObject<HTMLDivElement | null>
  probe: React.RefObject<HTMLSpanElement | null>
  cols: number
} {
  const ref = useRef<HTMLDivElement>(null)
  const probe = useRef<HTMLSpanElement>(null)
  const [cols, setCols] = useState(80)
  useLayoutEffect(() => {
    const el = ref.current
    const p = probe.current
    if (!el || !p) return
    const measure = (): void => {
      const style = getComputedStyle(el)
      const inner =
        el.clientWidth -
        parseFloat(style.paddingLeft || '0') -
        parseFloat(style.paddingRight || '0')
      const char = p.getBoundingClientRect().width / 10
      if (char > 0) setCols(Math.max(30, Math.min(200, Math.floor(inner / char))))
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return { ref, probe, cols }
}

interface TermDayProps {
  day: DayDoc
  rows: TermRow[]
  carry: { id: string; text: string }[]
  carryDay: string
  actions: TermActions
  /** The row being edited, drawn as an input. */
  editingId: string | null
  renderEditor: (line: DayLine) => React.ReactNode
  newLine: React.ReactNode
  onNotes: (notes: string) => void
  onNoteLink?: (target: string) => void
  onKeepCarried: (id: string | null) => void
  onDropCarried: (id: string) => void
  /** Whether single keys belong to the list: false while the chief side has them. */
  active: boolean
  onActivate: () => void
  /** Hands the keys to the chief side; absent when there is no chief beside the day. */
  onGoChief?: () => void
}

const MARK_DONE = '[mark done?]'

/**
 * The day as text: monospace, box lines, [ ] [x] [●] markers, status words after
 * dot leaders. The same lines and the same actions as the document, drawn
 * differently: every action works by click and by a single key.
 */
export function TermDay(props: TermDayProps): React.JSX.Element {
  const { rows, actions, active } = props
  const { ref, probe, cols } = useColumns()
  const [pick, setSelected] = useState<string | null>(null)
  const selected = rows.some((r) => r.line.id === pick) ? pick : null
  const rowEls = useRef(new Map<string, HTMLElement>())

  const move = useCallback(
    (by: number) => {
      if (rows.length === 0) return
      const at = rows.findIndex((r) => r.line.id === selected)
      const next =
        at === -1 ? (by > 0 ? 0 : rows.length - 1) : Math.min(Math.max(at + by, 0), rows.length - 1)
      setSelected(rows[next].line.id)
    },
    [rows, selected]
  )

  // Keys act on the selected line. Held in a ref so one listener serves every render.
  useKeys((e) => {
    if (!active || !keysFree(e)) return
    const row = rows.find((r) => r.line.id === selected)
    const el = row ? rowEls.current.get(row.line.id) : undefined
    switch (e.key) {
      case 'j':
        move(1)
        break
      case 'k':
        move(-1)
        break
      case 'x':
        if (!row) return
        actions.toggleDone(row.line)
        break
      case 'e':
        if (!row) return
        actions.edit(row.line)
        break
      case 'd':
        if (!row) return
        actions.remove(row.line)
        break
      case 'o':
        if (!row || !el) return
        actions.open(row, el)
        break
      case 't':
        if (!row) return
        actions.ticket(row)
        break
      case 'c': {
        const anchor = document.querySelector<HTMLElement>('[data-term-copy]')
        if (!anchor) return
        actions.copy(anchor)
        break
      }
      case 'l':
        if (!props.onGoChief) return
        props.onGoChief()
        break
      case 'n':
        document.querySelector<HTMLElement>('[data-day-input="new"]')?.focus()
        break
      default:
        return
    }
    e.preventDefault()
  })

  // The selected line stays in view; a deleted one is simply no longer selected.
  useEffect(() => {
    if (selected) rowEls.current.get(selected)?.scrollIntoView({ block: 'nearest' })
  }, [selected])

  const done = rows.filter((r) => r.line.done).length
  const renderRow = (row: TermRow): React.JSX.Element => {
    const { line, status } = row
    const isSel = selected === line.id
    const word = !line.done && status ? statusWord(status) : ''
    const body = termLeader(
      line.ticketKey && !line.text.includes(line.ticketKey)
        ? `${line.ticketKey} ${line.text}`
        : line.text,
      word,
      Math.max(10, cols - 4 - (row.offerDone && !isSel ? MARK_DONE.length + 2 : 0))
    )
    const left = word ? body.slice(0, body.length - word.length) : body
    const editing = props.editingId === line.id
    return (
      <div
        key={line.id}
        ref={(el) => {
          if (el) rowEls.current.set(line.id, el)
          else rowEls.current.delete(line.id)
        }}
        className={`term-line${isSel ? ' term-line--selected' : ''}${line.done ? ' term-line--done' : ''}`}
        data-term-line
        data-selected={isSel || undefined}
        onClick={() => {
          setSelected(line.id)
          props.onActivate()
        }}
      >
        <div className="term-row">
          <button
            type="button"
            className="term-marker term-marker-button"
            data-term-marker={termMarker(line.done, status)}
            aria-label={line.done ? 'Mark not done' : 'Mark done'}
            onClick={(e) => {
              e.stopPropagation()
              actions.toggleDone(line)
            }}
          >
            {termMarker(line.done, status)}
          </button>
          {editing ? (
            <span className="term-edit">{props.renderEditor(line)}</span>
          ) : (
            <span className="term-text" data-term-text>
              {left}
              {word && (
                <span className="term-word" data-term-word={status ?? undefined}>
                  {word}
                </span>
              )}
            </span>
          )}
          {row.offerDone && !editing && !isSel && (
            <button
              type="button"
              className="term-key-button"
              onClick={(e) => {
                e.stopPropagation()
                actions.toggleDone(line)
              }}
            >
              {MARK_DONE}
            </button>
          )}
        </div>
        {isSel && !editing && (
          <div className="term-hints" data-term-hints>
            <button type="button" className="term-key-button" onClick={() => actions.edit(line)}>
              [e] edit
            </button>
            <button
              type="button"
              className="term-key-button"
              onClick={() => actions.toggleDone(line)}
            >
              [x] {line.done ? 'not done' : 'done'}
            </button>
            <button type="button" className="term-key-button" onClick={() => actions.remove(line)}>
              [d] delete
            </button>
            <button
              type="button"
              className="term-key-button"
              onClick={(e) => {
                const el = rowEls.current.get(line.id) ?? e.currentTarget
                actions.open(row, el)
              }}
            >
              [o] {row.sessions.length > 0 ? 'open session' : 'start session'}
            </button>
            <button type="button" className="term-key-button" onClick={() => actions.ticket(row)}>
              [t] {line.ticketKey ? `open ${line.ticketKey}` : 'make a ticket'}
            </button>
          </div>
        )}
      </div>
    )
  }
  // Lines of one group follow each other, so each run of them is one box.
  const runs: { group: TabGroup | null; rows: TermRow[] }[] = []
  for (const row of rows) {
    const last = runs.at(-1)
    if (last && last.group?.id === row.group?.id) last.rows.push(row)
    else runs.push({ group: row.group, rows: [row] })
  }

  return (
    <div className="term" ref={ref} data-home-term onMouseDown={props.onActivate}>
      <span className="term-probe" ref={probe} aria-hidden>
        0000000000
      </span>
      {props.carry.length > 0 && (
        <div className="term-section" data-term-carry>
          <div className="term-header">
            <h2 className="term-rule">
              {termRule(`From ${props.carryDay}`, cols - '[keep all]'.length - 1)}
            </h2>
            <button
              type="button"
              className="term-key-button"
              onClick={() => props.onKeepCarried(null)}
            >
              [keep all]
            </button>
          </div>
          {props.carry.map((c) => (
            <div key={c.id} className="term-row term-row--carry">
              <span className="term-marker">[ ]</span>
              <span className="term-text">{c.text}</span>
              <button
                type="button"
                className="term-key-button"
                onClick={() => props.onKeepCarried(c.id)}
              >
                [keep]
              </button>
              <button
                type="button"
                className="term-key-button"
                onClick={() => props.onDropCarried(c.id)}
              >
                [drop]
              </button>
            </div>
          ))}
        </div>
      )}

      <div className="term-section" data-term-today>
        <div className="term-header">
          <h2 className="term-rule" data-term-header>
            {termRule(`Today  ${done}/${rows.length}`, cols - '[c] copy for standup'.length - 1)}
          </h2>
          <button
            type="button"
            className="term-key-button"
            data-term-copy
            onClick={(e) => actions.copy(e.currentTarget)}
          >
            [c] copy for standup
          </button>
        </div>
        {runs.map(({ group, rows: inRun }) =>
          group ? (
            <div
              key={group.id}
              className="term-group-box"
              data-term-group={group.id}
              style={{ '--tab-colour': `var(--label-${group.colour})` } as React.CSSProperties}
            >
              <div className="term-group">{group.name}</div>
              {inRun.map(renderRow)}
            </div>
          ) : (
            inRun.map(renderRow)
          )
        )}
        <div className="term-row term-row--new">
          <span className="term-marker">[ ]</span>
          <span className="term-edit">{props.newLine}</span>
        </div>
      </div>

      <div className="term-section term-notes">
        <h2 className="term-rule">{termRule('Notes', cols)}</h2>
        <HomeNotes value={props.day.notes} onChange={props.onNotes} onLink={props.onNoteLink} />
      </div>

      <p className="term-footer">
        j/k move · x done · e edit · d delete · o session · t ticket · c copy · n new line
      </p>
    </div>
  )
}

/** The chief as text: waiting items numbered, with the keys that answer them, and one line to reply on. */
export function TermChief({
  active,
  onActivate,
  onLeave
}: {
  active: boolean
  onActivate: () => void
  onLeave: () => void
}): React.JSX.Element {
  const ui = useChiefUi()
  const { chief } = ui
  const need = useNeedCount(chief.waiting)
  const { ref, probe, cols } = useColumns()
  const waiting = useMemo(() => chief.feed.filter((f) => !f.handled).slice(0, 9), [chief.feed])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [draft, setDraft] = useState('')
  const selected = waiting.find((f) => f.id === selectedId) ?? null

  const promptFor = (item: FeedItem): PendingPrompt | null => {
    const live = ui.sessionFor(item)
    return (
      (live?.claudeSessionId &&
        chief.prompts.find((p) => p.claudeSessionId === live.claudeSessionId)) ||
      null
    )
  }
  const selectedPrompt = selected && selected.kind === 'question' ? promptFor(selected) : null
  const answers = selectedPrompt ? promptAnswers(selectedPrompt) : []

  const select = (item: FeedItem | null): void => {
    setSelectedId(item?.id ?? null)
    chief.select(item?.sessionId ? item.id : null)
  }

  useKeys((e) => {
    if (!keysFree(e)) return
    if (/^[1-9]$/.test(e.key)) {
      const item = waiting[Number(e.key) - 1]
      if (!item) return
      onActivate()
      select(item)
      e.preventDefault()
      return
    }
    if (chief.pending) {
      if (e.key === 'y') void chief.confirm()
      else if (e.key === 'n') chief.cancel()
      else return
      e.preventDefault()
      return
    }
    if (!active) return
    const at = waiting.findIndex((w) => w.id === selectedId)
    switch (e.key) {
      case 'j':
        select(waiting[Math.min(at + 1, waiting.length - 1)] ?? null)
        break
      case 'k':
        select(waiting[Math.max(at - 1, 0)] ?? null)
        break
      case 'h':
        onLeave()
        break
      case 'm':
        ui.setMode('max')
        break
      case 'o':
        if (!selected || !(selected.sessionKey || selected.sessionId)) return
        ui.openSession(selected)
        break
      case 'r':
        if (selected?.kind !== 'ready') return
        ui.openReview(selected)
        break
      case 'p':
        if (!selected?.url) return
        void openExternal(selected.url)
        break
      case 'x':
        if (!selected) return
        chief.markHandled([selected.id])
        break
      case 'a':
      case 'b':
      case 'c': {
        const pick = answers['abc'.indexOf(e.key)]
        if (!pick || !selectedPrompt || !selected) return
        void chief.answerPrompt(selectedPrompt.id, pick.answer, selected.id)
        break
      }
      default:
        return
    }
    e.preventDefault()
  })

  const recent = chief.messages.filter((m) => m.role !== 'note').slice(-4)
  return (
    <section
      className="term term--chief"
      ref={ref}
      aria-label="Chief"
      data-home-term-chief
      onMouseDown={onActivate}
    >
      <span className="term-probe" ref={probe} aria-hidden>
        0000000000
      </span>
      <div className="term-header">
        <span className="term-rule">
          {termRule(
            `Chief  ${need === 0 ? 'all clear' : `${need} waiting`}`,
            cols - '[m] maximise'.length - 1
          )}
        </span>
        <button
          type="button"
          className="term-key-button"
          data-chief-maximise
          onClick={() => ui.setMode('max')}
        >
          [m] maximise
        </button>
      </div>
      {waiting.length === 0 && <p className="term-empty">nothing is waiting on you</p>}
      {waiting.map((item, i) => {
        const isSel = item.id === selectedId
        const word = KIND_WORD[item.kind].toLowerCase()
        const text = termLeader(
          `${item.title}`,
          `${word} ${relativeTime(item.at)}`,
          Math.max(10, cols - 4)
        )
        return (
          <div
            key={item.id}
            className={`term-line${isSel ? ' term-line--selected' : ''}`}
            data-term-chief-item={item.id}
            data-selected={isSel || undefined}
            onClick={() => {
              onActivate()
              select(isSel ? null : item)
            }}
          >
            <div className="term-row">
              <span className="term-marker">[{i + 1}]</span>
              <span className="term-text" data-term-kind={item.kind}>
                {text}
              </span>
            </div>
            {isSel && (
              <div className="term-hints">
                <p className="term-detail">{item.detail}</p>
                {answers.map((a, n) => (
                  <button
                    key={a.label}
                    type="button"
                    className="term-key-button"
                    onClick={(e) => {
                      e.stopPropagation()
                      const prompt = promptFor(item)
                      if (prompt) void chief.answerPrompt(prompt.id, a.answer, item.id)
                    }}
                  >
                    [{'abc'[n] ?? '?'}] {a.label.toLowerCase()}
                  </button>
                ))}
                {item.kind === 'ready' && (
                  <button
                    type="button"
                    className="term-key-button"
                    onClick={(e) => {
                      e.stopPropagation()
                      ui.openReview(item)
                    }}
                  >
                    [r] changes
                  </button>
                )}
                {item.url && (
                  <button
                    type="button"
                    className="term-key-button"
                    onClick={(e) => {
                      e.stopPropagation()
                      void openExternal(item.url!)
                    }}
                  >
                    [p] open pr
                  </button>
                )}
                {(item.sessionKey || item.sessionId) && (
                  <button
                    type="button"
                    className="term-key-button"
                    onClick={(e) => {
                      e.stopPropagation()
                      ui.openSession(item)
                    }}
                  >
                    [o] open session
                  </button>
                )}
                <button
                  type="button"
                  className="term-key-button"
                  onClick={(e) => {
                    e.stopPropagation()
                    chief.markHandled([item.id])
                  }}
                >
                  [x] dismiss
                </button>
              </div>
            )}
          </div>
        )
      })}

      {recent.length > 0 && (
        <div className="term-section">
          <div className="term-rule">{termRule('Conversation', cols)}</div>
          {recent.map((m) => (
            <p key={m.id} className="term-message" data-term-message={m.role}>
              <span className="term-who">{m.role === 'you' ? 'you>' : 'chief>'}</span> {m.text}
            </p>
          ))}
        </div>
      )}

      {chief.pending && (
        <div className="term-section" data-term-confirm>
          <p className="term-message">
            send to {chief.pending.targets.map((t) => t.title).join(', ')}: {chief.pending.text}
          </p>
          <button type="button" className="term-key-button" onClick={() => void chief.confirm()}>
            [y] send
          </button>
          <button type="button" className="term-key-button" onClick={chief.cancel}>
            [n] cancel
          </button>
        </div>
      )}
      {chief.error && <p className="term-error">{chief.error}</p>}
      {chief.asking && <p className="term-empty">reading your sessions…</p>}

      <label className="term-prompt">
        <span className="term-who">&gt;</span>
        <input
          className="term-input"
          aria-label="Reply to the chief"
          placeholder="reply, or @session to tell one what to do"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
              e.preventDefault()
              void chief.submit(draft).then((sent) => sent && setDraft(''))
            }
          }}
        />
      </label>
      <p className="term-footer">
        1-9 pick · o session · r review · x dismiss · m maximise · h back to list
      </p>
    </section>
  )
}
