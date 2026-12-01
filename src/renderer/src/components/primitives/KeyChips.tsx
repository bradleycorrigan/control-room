import { splitKeys } from './keyCombo'
import './primitives.css'

export interface KeyChipsProps {
  /** The combo as written in the keyboard map: "⌘⇧K", "Esc Esc", "O". */
  keys: string
  className?: string
}

/** A shortcut as key chips, for a tooltip, a menu row or the help list. */
export default function KeyChips({ keys, className }: KeyChipsProps): React.JSX.Element {
  return (
    <span className={['cr-keys', className].filter(Boolean).join(' ')} data-keys={keys}>
      {splitKeys(keys).map((k, i) => (
        <kbd key={i} className="cr-key">
          {k}
        </kbd>
      ))}
    </span>
  )
}
