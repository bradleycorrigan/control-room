import { useEffect, useRef, useState } from 'react'
import { askChief } from '../api'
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
  onChange
}: {
  value: string
  onChange: (notes: string) => void
}): React.JSX.Element {
  const [answers, setAnswers] = useState<Answer[]>([])
  const [hint, setHint] = useState<string | null>(null)
  const next = useRef(1)
  const root = useRef<HTMLElement>(null)
  // The line to put the caret on once the boxes are redrawn.
  const focusLine = useRef<number | null>(null)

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

  useEffect(() => {
    const line = focusLine.current
    if (line === null) return
    focusLine.current = null
    const index = segments.findIndex((seg) => line >= seg.start && line <= seg.end)
    root.current?.querySelectorAll('textarea')[index]?.focus()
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
      <p className="day-answer-text">{a.text ?? 'Reading your sessions…'}</p>
    </div>
  )

  return (
    <section className="day-notes" aria-label="Notes" ref={root}>
      <h2 className="day-section-title">Notes</h2>
      {segments.map((seg, i) => (
        <div key={i} className="day-notes-part">
          <Textarea
            className="day-notes-input"
            aria-label={i === 0 ? 'Notes' : 'Notes, continued'}
            placeholder={i === 0 ? 'Anything else for today' : undefined}
            rows={
              segments.length === 1
                ? 3
                : Math.max(i === segments.length - 1 ? 2 : 1, seg.end - seg.start + 1)
            }
            value={lines.slice(seg.start, seg.end + 1).join('\n')}
            onChange={(e) => {
              edit(seg, e.target.value)
              const el = e.target
              setHint(slashHint(lineAt(el.value, el.selectionStart).line))
            }}
            onKeyDown={(e) => {
              if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return
              const el = e.currentTarget
              const here = lineAt(el.value, el.selectionStart)
              const question = parseAsk(here.line)
              if (!question) return
              // The new line goes in by hand, so the answer lands between the
              // ask and whatever you type next.
              e.preventDefault()
              const index = seg.start + el.value.slice(0, here.start).split('\n').length - 1
              onChange([...lines.slice(0, index + 1), '', ...lines.slice(index + 1)].join('\n'))
              setAnswers((cur) =>
                cur.map((a) => (a.after > index ? { ...a, after: a.after + 1 } : a))
              )
              focusLine.current = index + 1
              void ask(question, index)
            }}
            onBlur={() => setHint(null)}
          />
          {i === segments.length - 1 && hint && (
            <p className="day-notes-hint" data-day-notes-hint>
              {hint}
            </p>
          )}
          {answers.filter((a) => Math.min(a.after, lines.length - 1) === seg.end).map(card)}
        </div>
      ))}
    </section>
  )
}
