import { useEffect, useState } from 'react'

/**
 * True once `waiting` has been true for `delayMs`. A loading placeholder shown
 * through this never flashes for a load that finishes fast.
 */
export function useShowDelay(waiting: boolean, delayMs = 150): boolean {
  const [shown, setShown] = useState(false)
  useEffect(() => {
    if (!waiting) return
    const t = setTimeout(() => setShown(true), delayMs)
    return () => {
      clearTimeout(t)
      setShown(false)
    }
  }, [waiting, delayMs])
  return waiting && shown
}
