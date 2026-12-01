import type { PromptEntry } from '../../../main/store/types'
import './prompt-library.css'

/**
 * The list of matching snippets. `float` lifts it above the box (the chat
 * box, which has room); otherwise it sits in the flow, below the text, so a
 * modal can't clip it.
 */
export function SnippetPicker({
  items,
  pick,
  onPick,
  onHover,
  float = false
}: {
  items: PromptEntry[]
  pick: number
  onPick: (entry: PromptEntry) => void
  onHover: (i: number) => void
  float?: boolean
}): React.JSX.Element {
  return (
    <div
      className={`snippet-picker${float ? ' snippet-picker--float' : ''}`}
      role="listbox"
      aria-label="Snippets"
      data-snippet-picker
    >
      {items.map((s, i) => (
        <button
          key={s.id}
          type="button"
          role="option"
          aria-selected={i === pick}
          className="snippet-picker-item"
          onMouseEnter={() => onHover(i)}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => onPick(s)}
        >
          <span className="snippet-picker-name">;{s.name}</span>
          <span className="snippet-picker-text">{s.text.replace(/\s+/g, ' ')}</span>
        </button>
      ))}
    </div>
  )
}
