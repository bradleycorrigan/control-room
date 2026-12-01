import type { SessionStatus } from '../../../../main/store/types'
import StatusDot from './StatusDot'
import { statusWord } from '../../lib/statusWords'

const READ_TITLE_STATUSES: SessionStatus[] = ['ready', 'idle', 'done']

export type BadgeVariant = 'chip' | 'bare'

export interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  status: SessionStatus
  /**
   * Sizing/emphasis context:
   * - 'chip': compact pill background (sessions list row)
   * - 'bare': dot + word without background (session detail header)
   */
  variant?: BadgeVariant
  /** Passed to the dot: a read "your turn" draws quieter. Default unread. */
  read?: boolean
  /**
   * Draw the dot before the word. Off where the row already shows the dot
   * beside the title, so each session has exactly one.
   */
  dot?: boolean
}

/**
 * Badge component (plan 7, stage A2).
 *
 * Status badge showing a donut dot + word, never colour alone (for accessibility).
 * Uses the StatusDot primitive for the icon.
 *
 * Variant 'chip' includes a pill background; 'bare' is just the dot and word.
 */
export default function Badge({
  status,
  variant = 'chip',
  read = false,
  dot = true,
  className = '',
  ...rest
}: BadgeProps): React.JSX.Element {
  const word = statusWord(status)

  return (
    <span
      className={`status-badge ${variant === 'chip' ? 'status-badge--chip' : 'status-badge--bare'} ${className}`}
      data-status={status}
      title={read && READ_TITLE_STATUSES.includes(status) ? 'your turn, read' : undefined}
      {...rest}
    >
      {dot && <StatusDot status={status} size={8} read={read} />}
      <span className="status-badge-word">{word}</span>
    </span>
  )
}

export { STATUS_WORDS } from '../../lib/statusWords'
