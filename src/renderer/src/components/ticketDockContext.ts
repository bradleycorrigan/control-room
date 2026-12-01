import { createContext } from 'react'

/**
 * The ticket column App.tsx draws on the window frame, on the right of the
 * main panel: the mirror of the sidebar column. A ticket panel draws into it
 * with <TicketDock>, and the main panel shrinks to make room.
 */
export interface TicketDockValue {
  /** The element to draw into; null until the column has mounted. */
  slot: HTMLElement | null
  /** False when the window is too narrow to share: the panel then floats over the page. */
  enabled: boolean
  /** Tells App a panel is docked, so the column takes its width. */
  claim: (claimed: boolean) => void
}

export const TicketDockContext = createContext<TicketDockValue>({
  slot: null,
  enabled: false,
  claim: () => undefined
})
