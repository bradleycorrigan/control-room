import Icon, { type IconName } from './Icon'
import HintChip from './HintChip'
import { ariaKeys } from './keyCombo'
import Tooltip from './Tooltip'

export type IconButtonVariant = 'ghost' | 'filled'
export type IconButtonSize = 24 | 28 | 32

export interface IconButtonProps extends Omit<
  React.ButtonHTMLAttributes<HTMLButtonElement>,
  'children'
> {
  icon: IconName
  /**
   * What this button does, in a few words. Used as the aria-label AND as the
   * hover tooltip — an icon-only control must always be able to say what it is.
   * Pass `tooltip` when the hover text should differ from the accessible name
   * (e.g. label "Active sessions", tooltip "3 active").
   */
  label: string
  /** Overrides the hover text; defaults to `title`, then `label`. */
  tooltip?: string
  /**
   * Real pixels, the same heights as Button: **32 for chrome** (the title bar,
   * a page header), **28 by default**, **24 inside a dense row or a card**.
   * Every control in one row takes the same height.
   */
  size?: IconButtonSize
  variant?: IconButtonVariant
  /**
   * The shortcut that does the same: "⌘B". Shown as chips in the tooltip, and
   * over the button while ⌘ is held.
   */
  keys?: string
  /**
   * For a button that switches something on and off (a star): true when it is
   * on. It reads as pressed to screen readers and draws lit, in the accent.
   */
  pressed?: boolean
  onClick: (event: React.MouseEvent<HTMLButtonElement>) => void
}

/**
 * Icon button (plan 7, stage A2).
 *
 * Icon buttons are square with a 6px radius, 24, 28 or 32px. The icon is always 15px.
 * Every one of them carries a tooltip: an icon with no words is a guess, and
 * the label is the accessible name anyway, so there is no excuse for both.
 */
export default function IconButton({
  icon,
  label,
  tooltip,
  keys,
  pressed,
  title,
  size = 28,
  variant = 'ghost',
  className = '',
  ...rest
}: IconButtonProps): React.JSX.Element {
  const sizeClass = `cr-icon-button--${size}`
  const variantClass = `cr-icon-button--${variant}`

  // `title` is swallowed deliberately: forwarding it to the <button> would put
  // the OS's own tooltip on top of ours.
  return (
    <Tooltip label={tooltip ?? title ?? label} keys={keys}>
      <button
        className={`cr-icon-button ${sizeClass} ${variantClass} ${className}`}
        aria-label={label}
        aria-pressed={pressed}
        data-pressed={pressed || undefined}
        aria-keyshortcuts={keys ? ariaKeys(keys) : undefined}
        {...rest}
      >
        <Icon name={icon} size={15} filled={pressed} />
        {keys && <HintChip keys={keys} />}
      </button>
    </Tooltip>
  )
}
