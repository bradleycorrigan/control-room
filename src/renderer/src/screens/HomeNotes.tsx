import { useEffect, useRef, useState } from 'react'
import { askChief } from '../api'
import ChiefText from '../components/ChiefText'
import MarkdownText from '../components/MarkdownText'
import { toggleTask } from '../lib/noteTasks'
import { IconButton, Textarea } from '../components/primitives'
import { lineAt, parseAsk, slashHint } from '../../../main/homeText'

interface Answer {
  id: number
  /** Index of the notes line this answers; the card sits right under it. */
  after: number
  question: string
  /** Null while the chief is still reading your sessions. */
  text: string | null
}

/**
 * Free notes for the day, plain text. A line that starts with `/ask ` and ends
 * with Enter goes to the chief; the answer shows as a quiet card right under
 * that line and also lands in the chief's conversation. The line itself stays
 * as typed. The notes are one text, drawn as a box per stretch of lines
 * between answers, so a card can sit between two of them.
 */
export default function HomeNotes({
  value,
  onChange,
  onLink
}: {
  value: string
  onChange: (notes: string) => void
  /** A [[link]] in the notes was clicked: a ticket key or a session name. */
  onLink?: (target: string) => void
}): React.JSX.Element {
  const [answers, setAnswers] = useState<Answer[]>([])
  const [hint, setHint] = useState<string | null>(null)
  const next = useRef(1)
  const root = useRef<HTMLElement>(null)
  // The box being typed in is the one starting at this line; the rest read as
  // Markdown. null: none, unless the notes are empty, which always take typing.
  const [editLine, setEditLine] = useState<number | null>(null)
  // Where the caret goes once that box is on screen.
  const caretAt = useRef<'start' | 'end' | null>(null)

  const lines = value.split('\n')
  // Each box ends on a line that has an answer under it; the last takes the rest.
  const breaks = [...new Set(answers.map((a) => Math.min(a.after, lines.length - 1)))].sort(
    (a, b) => a - b
  )
  const segments: { start: number; end: number }[] = []
  let from = 0
  for (const b of breaks) {
    segments.push({ start: from, end: b })
    from = b + 1
  }
  segments.push({ start: from, end: lines.length - 1 })

  // Clicking anywhere else goes back to the Markdown view. A blur would not do:
  // it also fires when the window loses focus, in the middle of typing.
  const editing = editLine !== null
  useEffect(() => {
    if (!editing) return undefined
    const away = (e: MouseEvent): void => {
      if (!(e.target as HTMLElement).closest('.day-notes-box')) setEditLine(null)
    }
    document.addEventListener('mousedown', away, true)
    return () => document.removeEventListener('mousedown', away, true)
  }, [editing])

  useEffect(() => {
    const where = caretAt.current
    if (!where) return
    caretAt.current = null
    const el = root.current?.querySelector('textarea')
    if (!el) return
    el.focus()
    const pos = where === 'end' ? el.value.length : 0
    el.setSelectionRange(pos, pos)
  })

  const ask = async (question: string, after: number): Promise<void> => {
    const id = next.current++
    setAnswers((cur) => [...cur, { id, after, question, text: null }])
    let text: string
    try {
      const reply = await askChief(question)
      text = reply?.text ?? 'The chief had no answer.'
    } catch {
      text = 'Could not reach the chief.'
    }
    setAnswers((cur) => cur.map((a) => (a.id === id ? { ...a, text } : a)))
  }

  // A box was edited: put its lines back into the whole, and move the answers
  // below it by however many lines it gained or lost.
  const edit = (seg: { start: number; end: number }, text: string): void => {
    const mine = text.split('\n')
    const delta = mine.length - (seg.end - seg.start + 1)
    onChange([...lines.slice(0, seg.start), ...mine, ...lines.slice(seg.end + 1)].join('\n'))
    if (delta !== 0) {
      setAnswers((cur) =>
        cur.map((a) =>
          a.after >= seg.start ? { ...a, after: Math.max(seg.start, a.after + delta) } : a
        )
      )
    }
  }

  const card = (a: Answer): React.JSX.Element => (
    <div key={a.id} className="day-answer" data-day-answer>
      <div className="day-answer-head">
        <span className="day-answer-who">Chief</span>
        <span className="day-answer-question">{a.question}</span>
        <IconButton
          icon="X"
          label="Dismiss answer"
          size={28}
          variant="ghost"
          onClick={() => setAnswers((cur) => cur.filter((x) => x.id !== a.id))}
        />
      </div>
      <div className="day-answer-text">
        {a.text === null ? 'Reading your sessions…' : <ChiefText text={a.text} />}
      </div>
    </div>
  )

  const lone = segments.length === 1 && value.trim() === ''
  return (
    <section className="day-notes" aria-label="Notes" ref={root}>
      <h2 className="day-section-title">Notes</h2>
      {segments.map((seg, i) => {
        const text = lines.slice(seg.start, seg.end + 1).join('\n')
        const editing = lone || editLine === seg.start
        return (
          <div key={i} className="day-notes-part">
            {editing ? (
              <div className="day-notes-box">
                {/* The same text, unseen, gives the box its height: it grows with what you type. */}
                <div className="cr-textarea day-notes-mirror" aria-hidden="true">
                  {text}
                  {'\n'}
                </div>
                <Textarea
                  className="day-notes-input"
                  aria-label={i === 0 ? 'Notes' : 'Notes, continued'}
                  placeholder={i === 0 ? 'Anything else for today' : undefined}
                  value={text}
                  onChange={(e) => {
                    // Typing means this is the box being edited, whether or not a focus event came.
                    setEditLine(seg.start)
                    edit(seg, e.target.value)
                    const el = e.target
                    setHint(slashHint(lineAt(el.value, el.selectionStart).line))
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      e.preventDefault()
                      e.stopPropagation()
                      setEditLine(null)
                      e.currentTarget.blur()
                      return
                    }
                    if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return
                    const el = e.currentTarget
                    const here = lineAt(el.value, el.selectionStart)
                    const question = parseAsk(here.line)
                    if (!question) return
                    // The new line goes in by hand, so the answer lands between the
                    // ask and whatever you type next.
                    e.preventDefault()
                    const index = seg.start + el.value.slice(0, here.start).split('\n').length - 1
                    onChange(
                      [...lines.slice(0, index + 1), '', ...lines.slice(index + 1)].join('\n')
                    )
                    setAnswers((cur) =>
                      cur.map((a) => (a.after > index ? { ...a, after: a.after + 1 } : a))
                    )
                    setEditLine(index + 1)
                    caretAt.current = 'start'
                    void ask(question, index)
                  }}
                  onFocus={() => setEditLine(seg.start)}
                  onBlur={() => setHint(null)}
                />
              </div>
            ) : (
              <div
                className="day-notes-read"
                role="button"
                tabIndex={0}
                aria-label="Edit the notes"
                data-day-notes-read
                onClick={(e) => {
                  // A link or a check box inside does its own thing; it does not start editing.
                  if ((e.target as HTMLElement).closest('a, button, input')) return
                  caretAt.current = 'end'
                  setEditLine(seg.start)
                }}
                onKeyDown={(e) => {
                  if (e.target !== e.currentTarget) return
                  if ((e.key === 'e' || e.key === 'E') && !e.metaKey && !e.ctrlKey && !e.altKey) {
                    e.preventDefault()
                    e.stopPropagation()
                    caretAt.current = 'end'
                    setEditLine(seg.start)
                  } else if (e.key === 'Enter') {
                    caretAt.current = 'end'
                    setEditLine(seg.start)
                  }
                }}
              >
                {text.trim() === '' ? (
                  <span className="day-notes-empty">Click to write</span>
                ) : (
                  <MarkdownText
                    text={text}
                    onNoteLink={onLink}
                    onToggleTask={(n) => edit(seg, toggleTask(text, n))}
                  />
                )}
                {text.trim() !== '' && (
                  <span className="day-notes-edit-hint">Click or press E to edit</span>
                )}
              </div>
            )}
            {i === segments.length - 1 && hint && (
              <p className="day-notes-hint" data-day-notes-hint>
                {hint}
              </p>
            )}
            {answers.filter((a) => Math.min(a.after, lines.length - 1) === seg.end).map(card)}
          </div>
        )
      })}
    </section>
  )
}
