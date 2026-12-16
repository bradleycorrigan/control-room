import type { ReactNode } from 'react'
import './primitives.css'

export interface PanelHeaderProps {
  title: ReactNode
  /** Small muted line after the title. */
  sub?: ReactNode
  /** Buttons on the right. */
  actions?: ReactNode
  className?: string
}

/** The strip at the top of a card or panel: 40px, a hairline under it, the
 * title in 13px semibold, actions on the right. The content sits directly
 * under it in the same panel, never in a box of its own. */
export default function PanelHeader({
  title,
  sub,
  actions,
  className
}: PanelHeaderProps): React.JSX.Element {
  return (
    <div className={['cr-panel-header', className].filter(Boolean).join(' ')}>
      <div className="cr-panel-header__heading">
        <h3 className="cr-panel-header__title">{title}</h3>
        {sub && <p className="cr-panel-header__sub">{sub}</p>}
      </div>
      {actions && <div className="cr-panel-header__actions">{actions}</div>}
    </div>
  )
}
