import { useCallback, useEffect, useRef, useState } from 'react'

/**
 * The "a ticket is over me" highlight on a drop target. Dragover fires every
 * few milliseconds, and a leave-then-enter pair as the pointer crosses a
 * child, so the highlight follows the latest intent and the page hears of it
 * at most once per animation frame: no flicker, no work per dragover event.
 */
export function useDropHighlight(): {
  over: boolean
  enter: () => void
  leave: () => void
  clear: () => void
} {
  const [over, setOver] = useState(false)
  const want = useRef(false)
  const frame = useRef(0)
  const schedule = useCallback((value: boolean) => {
    if (want.current === value) return
    want.current = value
    if (frame.current) return
    frame.current = requestAnimationFrame(() => {
      frame.current = 0
      setOver(want.current)
    })
  }, [])
  const clear = useCallback(() => {
    want.current = false
    if (frame.current) cancelAnimationFrame(frame.current)
    frame.current = 0
    setOver(false)
  }, [])
  useEffect(() => () => cancelAnimationFrame(frame.current), [])
  return { over, enter: () => schedule(true), leave: () => schedule(false), clear }
}
