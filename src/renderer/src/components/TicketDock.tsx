import { useContext, useEffect } from 'react'
import { createPortal } from 'react-dom'
import { TicketDockContext } from './ticketDockContext'

/**
 * Draws its children into the ticket column on the window frame (see
 * ticketDockContext). Where the window is too narrow it draws them in place,
 * and the panel floats over the page as it always did. `floating` keeps the
 * panel out of the column (the expanded reading view): the column then takes
 * no room, but the panel stays mounted in the same place.
 */
export function TicketDock({
  children,
  floating = false
}: {
  children: React.ReactNode
  floating?: boolean
}): React.JSX.Element | null {
  const { slot, enabled, claim } = useContext(TicketDockContext)
  const docked = enabled && !floating
  useEffect(() => {
    if (!docked) return undefined
    claim(true)
    return () => claim(false)
  }, [docked, claim])
  if (!enabled) return <>{children}</>
  return slot ? createPortal(children, slot) : null
}
