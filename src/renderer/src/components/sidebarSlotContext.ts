import { createContext } from 'react'

/**
 * The sidebar column App.tsx draws on the window frame, beside the main
 * panel. A screen that owns the state its sidebar shows (Tickets, Settings)
 * keeps that state and sends the sidebar's content here with <SidebarPortal>,
 * so every screen's sidebar sits in the same slot, slides shut the same way
 * and shares one resize handle and width.
 */
export interface SidebarSlotValue {
  /** The element to draw into; null until the column has mounted. */
  slot: HTMLElement | null
  /** Tells App a screen has sidebar content, so the column is there for it. */
  claim: (claimed: boolean) => void
}

export const SidebarSlotContext = createContext<SidebarSlotValue>({
  slot: null,
  claim: () => undefined
})
