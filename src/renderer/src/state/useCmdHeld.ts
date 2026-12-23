import { isModKey } from '../keyboard'
import { useEffect, useState } from 'react'

/**
 * True while ⌘ is held on its own: the cue to show each tab's ⌘1–⌘9 number.
 * Shows at once on the press; any other key (an actual shortcut) or leaving
 * the window hides them again.
 */
export function useCmdHeld(delayMs = 0): boolean {
  const [held, setHeld] = useState(false)
  useEffect(() => {
    let timer: number | undefined
    let down = false
    const clear = (): void => {
      window.clearTimeout(timer)
      timer = undefined
      down = false
      setHeld(false)
    }
    const onDown = (e: KeyboardEvent): void => {
      if (isModKey(e)) {
        if (e.repeat || down) return
        down = true
        if (delayMs === 0) setHeld(true)
        else timer = window.setTimeout(() => setHeld(true), delayMs)
      } else clear()
    }
    const onUp = (e: KeyboardEvent): void => {
      if (isModKey(e)) clear()
    }
    window.addEventListener('keydown', onDown, true)
    window.addEventListener('keyup', onUp, true)
    window.addEventListener('blur', clear)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('keydown', onDown, true)
      window.removeEventListener('keyup', onUp, true)
      window.removeEventListener('blur', clear)
    }
  }, [delayMs])
  return held
}
