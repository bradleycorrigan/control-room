import type { ButtonHTMLAttributes } from 'react'
import HintChip from './HintChip'
import { ariaKeys } from './keyCombo'
import './primitives.css'

export type ButtonVariant = 'filled' | 'outlined' | 'ghost'
export type ButtonSize = 'compact' | 'default' | 'primary'

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant
  /** Real heights: compact 24px, default 28px, primary 32px (chrome: title bar, page header,
   * dialog footer). The names are kept so call sites stay readable. */
  size?: ButtonSize
  /** The shortcut that does the same: shown over the button while ⌘ is held. */
  keys?: string
}

const sizeClass: Record<ButtonSize, string> = {
  compact: 'cr-button--compact',
  default: 'cr-button--default',
  primary: 'cr-button--primary-size'
}

/** Per plan 3 section 1.6: at most one filled (accent) button per screen —
 * everything else is outlined or ghost. */
export default function Button({
  variant = 'outlined',
  size = 'default',
  keys,
  className,
  children,
  ...rest
}: ButtonProps): React.JSX.Element {
  const cls = ['cr-button', `cr-button--${variant}`, sizeClass[size], className]
    .filter(Boolean)
    .join(' ')
  return (
    <button className={cls} aria-keyshortcuts={keys ? ariaKeys(keys) : undefined} {...rest}>
      {children}
      {keys && <HintChip keys={keys} />}
    </button>
  )
}
