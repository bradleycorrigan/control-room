import { StatusDot } from '../components/primitives'
import { relativeTime } from '../lib/format-time'
import type { SessionStatus } from '../../../main/store/types'

/** A message card from the chief: a status dot, who it is about, what happened and when, then the words. */
export default function ChiefSays({
  at,
  dot,
  title,
  what,
  children,
  ...rest
}: {
  at: number
  dot: SessionStatus
  title: string
  what: string
  children: React.ReactNode
} & React.HTMLAttributes<HTMLDivElement>): React.JSX.Element {
  return (
    <div className="chief-message chief-card cr-list-row" {...rest}>
      <span className="chief-card-head">
        <StatusDot status={dot} size={8} aria-label={what} />
        <b className="chief-card-title">{title}</b>
        <span className="chief-message-time">
          {what} · {relativeTime(at)}
        </span>
      </span>
      {children}
    </div>
  )
}
