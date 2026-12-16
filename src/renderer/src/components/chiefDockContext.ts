import { createContext } from 'react'

/**
 * The chief's column on the right of the window frame, the mirror of the
 * sidebar column. Home claims it when it docks the chief and draws the chief
 * into `slot`; App owns the width, the collapsed strip and the title bar toggle.
 */
export interface ChiefDockValue {
  /** The element to draw into; null until the column has mounted. */
  slot: HTMLElement | null
  /** Tells App Home has a docked chief, so the column is there for it. */
  claim: (claimed: boolean) => void
  /** Folded to a strip: Home draws nothing into the slot. */
  collapsed: boolean
  setCollapsed: (collapsed: boolean) => void
  /** The column's width in pixels, as dragged, with the gap beside the main panel. */
  width: number
}

export const ChiefDockContext = createContext<ChiefDockValue>({
  slot: null,
  claim: () => undefined,
  collapsed: false,
  setCollapsed: () => undefined,
  width: 0
})
