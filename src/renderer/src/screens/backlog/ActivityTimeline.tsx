import { useState } from 'react'
import './activity-timeline.css'

export interface ActivityLine {
  id: string
  at: string
  /** Who did it; left out for a session you started. */
  who?: string
  text: string
}

const SHOWN = 6

/**
 * How a ticket got here: status moves, assignments and linked sessions, newest
 * first, as small muted lines under the comments.
 */
export function ActivityTimeline({
  lines,
  when,
  fullDate
}: {
  lines: ActivityLine[]
  when: (iso: string) => string
  fullDate: (iso: string) => string
}): React.JSX.Element | null {
  const [all, setAll] = useState(false)
  if (lines.length === 0) return null
  const shown = all ? lines : lines.slice(0, SHOWN)
  return (
    <section className="backlog-drawer-section" aria-label="Activity">
      <div className="backlog-drawer-section-head">
        <h3>Activity</h3>
      </div>
      <ol className="activity-list">
        {shown.map((l) => (
          <li key={l.id} className="activity-line">
            <span className="activity-text">
              {l.text}
              {l.who && <span className="activity-who"> by {l.who}</span>}
            </span>
            <span className="activity-when" title={fullDate(l.at)}>
              {when(l.at)}
            </span>
          </li>
        ))}
      </ol>
      {lines.length > SHOWN && (
        <button
          type="button"
          className="backlog-link backlog-link--quiet"
          onClick={() => setAll((v) => !v)}
        >
          {all ? 'Show fewer' : `Show ${lines.length - SHOWN} more`}
        </button>
      )}
    </section>
  )
}
