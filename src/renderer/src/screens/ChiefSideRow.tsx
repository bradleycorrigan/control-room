import { Button, StatusDot } from '../components/primitives'
import type { MenuItem } from '../components/MenuItems'
import type { SessionStatus } from '../../../main/store/types'
import { OverflowMenu } from './SessionsScreen'

/**
 * One sidebar row: status dot and title, one muted line under it. The primary
 * action shows on hover or focus; the rest are in the ⋯ menu. The row itself
 * is a button that opens the item in the main area.
 */
export function ChiefSideRow({
  dot,
  title,
  sub,
  selected,
  onOpen,
  tag,
  fact,
  primary,
  menu,
  menuLabel,
  ...data
}: {
  dot: SessionStatus
  title: string
  sub: string
  selected?: boolean
  onOpen: () => void
  /** A small tag after the title. */
  tag?: string
  /** A faint fact at the end of the title line, such as a time. */
  fact?: string
  primary?: { label: string; onClick: () => void; disabled?: boolean }
  menu: MenuItem[]
  menuLabel: string
} & Record<`data-${string}`, string | undefined>): React.JSX.Element {
  return (
    <div
      className={`cr-list-row chief-srow${selected ? ' cr-list-row--selected chief-srow--selected' : ''}`}
      data-chief-srow
      {...data}
    >
      <button type="button" className="chief-srow-main" onClick={onOpen} title={`${title}\n${sub}`}>
        <span className="chief-srow-line">
          <StatusDot status={dot} size={8} aria-label={dot} />
          <span className="cr-list-row__title chief-srow-title">{title}</span>
          {tag && <span className="cr-tag chief-srow-tag">{tag}</span>}
          {fact && <span className="cr-list-row__fact chief-srow-fact">{fact}</span>}
        </span>
        <span className="cr-list-row__sub chief-srow-sub">{sub}</span>
      </button>
      <span className="chief-srow-actions">
        {primary && (
          <Button
            variant="filled"
            size="compact"
            data-chief-srow-primary
            disabled={primary.disabled}
            onClick={primary.onClick}
          >
            {primary.label}
          </Button>
        )}
        <OverflowMenu label={menuLabel} actions={menu} className="chief-srow-menu" />
      </span>
    </div>
  )
}
