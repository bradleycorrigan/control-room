import { StatusDot } from '../components/primitives'
import { relativeTime } from '../lib/format-time'
import type { SessionStatus } from '../../../main/store/types'

/** A message card from the chief: a status dot, who it is about, what happened and when, then the words. */
export default function ChiefSays({
  at,
  dot,
  title,
  what,
  onOpenTitle,
  boxed,
  time = true,
  children,
  ...rest
}: {
  at: number
  dot: SessionStatus
  title: string
  what: string
  /** Makes the title a link to its session. */
  onOpenTitle?: () => void
  /** Drawn as a bordered card with the dot and name wrapping rather than cut. */
  boxed?: boolean
  /** Adds how long ago after `what`. */
  time?: boolean
  children: React.ReactNode
} & React.HTMLAttributes<HTMLDivElement>): React.JSX.Element {
  return (
    <div
      className={`chief-message chief-card cr-list-row${boxed ? ' chief-card--box' : ''}`}
      {...rest}
    >
      <span className="chief-card-head">
        <StatusDot status={dot} size={8} aria-label={what} />
        {onOpenTitle ? (
          <button
            type="button"
            className="chief-card-title chief-card-title--link"
            data-chief-title-link
            onClick={onOpenTitle}
          >
            {title}
          </button>
        ) : (
          <b className="chief-card-title">{title}</b>
        )}
        <span className="chief-message-time">{time ? `${what} · ${relativeTime(at)}` : what}</span>
      </span>
      {children}
    </div>
  )
}
