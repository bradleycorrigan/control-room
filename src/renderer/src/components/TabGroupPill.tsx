import type { LiveSession } from '../../../main/store/types'
import { loudestStatus } from '../lib/tabSummary'
import { Count, StatusDot } from './primitives'
import type { TabGroup } from '../lib/tabLayout'
import type { LabelId } from '../theme/themes'
import './session-tabs.css'

/**
 * A tab group's name: a short filled pill in its colour, with no tab shape
 * around it, so it never reads as one more tab. Folded, it also carries the
 * loudest status and the count of hidden tabs that want you: unread, or
 * waiting on an answer. A folded group with nothing new shows just its name,
 * because a bare count of hidden tabs reads as an unread badge. The same
 * pill heads a group in the top strip and in the sidebar's Open page. Sets no
 * colour itself: the group's container sets --tab-colour.
 */
export default function TabGroupPill({
  group,
  hidden,
  current = false
}: {
  group: TabGroup
  /** The group's tabs that are folded away; empty when it's open. */
  hidden: LiveSession[]
  /** Folded with the session on screen inside it: the pill stands in for its tab. */
  current?: boolean
}): React.JSX.Element {
  const wanting = hidden.filter((s) => s.unread || s.status === 'needs_attention')
  const loudest = loudestStatus(wanting)
  return (
    <span
      className={current ? 'cr-tab-group-pill cr-tab-group-pill--current' : 'cr-tab-group-pill'}
    >
      {group.name.trim() ? (
        <span className="cr-tab-group-name">{group.name}</span>
      ) : (
        <span className="cr-tab-group-swatch" aria-hidden="true" />
      )}
      {wanting.length > 0 && (
        <span className="cr-tab-group-folded">
          {loudest && <StatusDot status={loudest} size={8} read={false} />}
          <Count value={wanting.length} />
        </span>
      )}
    </span>
  )
}

/** A group's colour as the small rounded square used on cards and in pickers. */
export function GroupSwatch({ colour }: { colour: LabelId }): React.JSX.Element {
  return (
    <span
      className="cr-group-swatch"
      style={{ '--tab-colour': `var(--label-${colour})` } as React.CSSProperties}
      aria-hidden="true"
    >
      <span className="cr-session-label-swatch" />
    </span>
  )
}
