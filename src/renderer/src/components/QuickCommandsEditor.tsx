import { useState } from 'react'
import { Button, Icon } from './primitives'
import {
  DEFAULT_QUICK_COMMANDS,
  MAX_QUICK_COMMANDS,
  cleanQuickCommand
} from '../state/terminalLook'

/**
 * Settings › Appearance › Terminal: the commands on the quick keys bar, as
 * they'll look there, each with a way to take it off, and a box to add one.
 * Saved as you go.
 */
export function QuickCommandsEditor({
  commands,
  onChange
}: {
  commands: string[]
  onChange: (next: string[]) => void
}): React.JSX.Element {
  const [draft, setDraft] = useState('')
  const next = cleanQuickCommand(draft)
  const full = commands.length >= MAX_QUICK_COMMANDS
  const add = (): void => {
    if (!next || full || commands.includes(next)) return
    onChange([...commands, next])
    setDraft('')
  }
  const isDefault =
    commands.length === DEFAULT_QUICK_COMMANDS.length &&
    commands.every((c, i) => c === DEFAULT_QUICK_COMMANDS[i])
  return (
    <div className="quick-commands-editor" data-quick-commands-editor>
      <div className="quick-commands-list">
        {commands.map((c) => (
          <span key={c} className="terminal-quick-key quick-commands-chip">
            {c}
            <button
              type="button"
              className="quick-commands-remove"
              aria-label={`Take ${c} off the bar`}
              onClick={() => onChange(commands.filter((x) => x !== c))}
            >
              <Icon name="X" size={12} />
            </button>
          </span>
        ))}
        {commands.length === 0 && (
          <span className="quick-commands-empty">No commands: just the keys and Skills.</span>
        )}
      </div>
      <div className="quick-commands-add">
        <input
          className="cr-input"
          aria-label="Add a command to the keys bar"
          placeholder={full ? `Up to ${MAX_QUICK_COMMANDS} commands` : '/review'}
          value={draft}
          maxLength={60}
          disabled={full}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              add()
            }
          }}
        />
        <Button
          variant="outlined"
          size="compact"
          disabled={!next || full || commands.includes(next)}
          onClick={add}
        >
          Add
        </Button>
        {!isDefault && (
          <Button variant="ghost" size="compact" onClick={() => onChange(DEFAULT_QUICK_COMMANDS)}>
            Reset
          </Button>
        )}
      </div>
    </div>
  )
}
