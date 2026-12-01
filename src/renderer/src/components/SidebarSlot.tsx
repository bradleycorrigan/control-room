import { useContext, useEffect } from 'react'
import { createPortal } from 'react-dom'
import { SidebarSlotContext } from './sidebarSlotContext'

/** Draws its children into the frame sidebar column App.tsx mounts (see sidebarSlotContext). */
export function SidebarPortal({
  children
}: {
  children: React.ReactNode
}): React.JSX.Element | null {
  const { slot, claim } = useContext(SidebarSlotContext)
  useEffect(() => {
    claim(true)
    return () => claim(false)
  }, [claim])
  return slot ? createPortal(children, slot) : null
}
