import { useContext } from 'react'
import { TicketDockContext } from './ticketDockContext'

/** True when a panel drawn by <TicketDock> sits docked in the column (not floating over the page). */
export function useTicketDocked(floating: boolean): boolean {
  return useContext(TicketDockContext).enabled && !floating
}
