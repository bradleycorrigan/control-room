import { keyText } from '../lib/platform'
import { useMemo, useState } from 'react'
import { KEYBOARD_MAP, KEYBOARD_SCOPES } from '../keyboard'
import { Input, KeyChips, Modal } from './primitives'

interface Props {
  onClose: () => void
}

/** Lower-case text the filter looks in: the words, the scope and the keys. */
function haystack(entry: (typeof KEYBOARD_MAP)[number]): string {
  return `${entry.description} ${entry.scope} ${keyText(entry.combo)}`.toLowerCase()
}

export default function KeyboardHelp({ onClose }: Props): React.JSX.Element {
  const [query, setQuery] = useState('')
  const groups = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean)
    const shown = KEYBOARD_MAP.filter((e) => words.every((w) => haystack(e).includes(w)))
    return KEYBOARD_SCOPES.map((scope) => ({
      scope,
      entries: shown.filter((e) => e.scope === scope)
    })).filter((g) => g.entries.length > 0)
  }, [query])

  return (
    <Modal title="Keyboard shortcuts" icon="Keyboard" width={440} onClose={onClose}>
      <Input
        className="keyboard-help-filter"
        type="search"
        placeholder="Filter shortcuts"
        aria-label="Filter shortcuts"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        autoFocus
      />
      <div className="keyboard-help-list">
        {groups.length === 0 && <p className="keyboard-help-empty">No shortcut matches.</p>}
        {groups.map((g) => (
          <section key={g.scope} className="keyboard-help-group" aria-label={g.scope}>
            <h3 className="keyboard-help-heading">{g.scope}</h3>
            {g.entries.map((entry) => (
              <div key={entry.id} className="keyboard-help-row" data-shortcut={entry.id}>
                <span className="keyboard-help-description">{keyText(entry.description)}</span>
                <KeyChips keys={entry.combo} />
              </div>
            ))}
          </section>
        ))}
      </div>
    </Modal>
  )
}
