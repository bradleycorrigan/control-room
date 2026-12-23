import { keyText } from '../../lib/platform'
import { useCmdHeld } from '../../state/useCmdHeld'
import './primitives.css'

export interface HintChipProps {
  /** The control's shortcut, as written in the keyboard map. */
  keys: string
}

/**
 * The control's shortcut, drawn over its corner while ⌘ is held on its own.
 * Positioned absolutely inside the control, so it never moves anything. The
 * one place the hold-⌘ hint is built: IconButton and Button render it for
 * their `keys`.
 */
export default function HintChip({ keys }: HintChipProps): React.JSX.Element | null {
  const held = useCmdHeld()
  if (!held) return null
  // ⌘ is already down, so the chip shows what to press with it.
  const label = keys.startsWith('⌘') && keys.length > 1 ? keyText(keys.slice(1)) : keyText(keys)
  return (
    <span
      className="cr-kbd-hint cr-kbd-hint--overlay"
      data-kbd-hint
      data-hint-keys={keys}
      aria-hidden="true"
    >
      {label}
    </span>
  )
}
