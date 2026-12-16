import { useRef, useState } from 'react'
import { askChief } from '../api'
import { IconButton, Textarea } from '../components/primitives'
import { lineAt, parseAsk, slashHint } from '../../../main/homeText'

interface Answer {
  id: number
  question: string
  /** Null while the chief is still reading your sessions. */
  text: string | null
}

/**
 * Free notes for the day, plain text. A line that starts with `/ask ` and ends
 * with Enter goes to the chief; the answer shows as a quiet card under the box
 * and also lands in the chief's conversation. The line itself stays as typed.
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

  const ask = async (question: string): Promise<void> => {
    const id = next.current++
    setAnswers((cur) => [...cur, { id, question, text: null }])
    let text: string
    try {
      const reply = await askChief(question)
      text = reply?.text ?? 'The chief had no answer.'
    } catch {
      text = 'Could not reach the chief.'
    }
    setAnswers((cur) => cur.map((a) => (a.id === id ? { ...a, text } : a)))
  }

  return (
    <section className="day-notes" aria-label="Notes">
      <h2 className="day-section-title">Notes</h2>
      <Textarea
        className="day-notes-input"
        aria-label="Notes"
        placeholder="Anything else for today"
        rows={3}
        value={value}
        onChange={(e) => {
          onChange(e.target.value)
          const el = e.target
          setHint(slashHint(lineAt(el.value, el.selectionStart).line))
        }}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return
          const el = e.currentTarget
          const question = parseAsk(lineAt(el.value, el.selectionStart).line)
          if (question) void ask(question)
        }}
        onBlur={() => setHint(null)}
      />
      {hint && (
        <p className="day-notes-hint" data-day-notes-hint>
          {hint}
        </p>
      )}
      {answers.map((a) => (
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
      ))}
    </section>
  )
}
