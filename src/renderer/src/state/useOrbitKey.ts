import { useEffect, useRef } from 'react'
import { getAppSettings } from '../api'

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  const tag = target.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable
}

/**
 * M flips Home between the day and Orbit. It does nothing in a text field, with
 * a dialog open, or while Settings › Home has Orbit off (leaving Orbit always works).
 */
export function useOrbitKey(enabled: boolean, isOpen: boolean, toggle: () => void): void {
  const latest = useRef({ isOpen, toggle })
  useEffect(() => {
    latest.current = { isOpen, toggle }
  })
  useEffect(() => {
    if (!enabled) return undefined
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key.toLowerCase() !== 'm' || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return
      if (e.repeat || isTypingTarget(e.target)) return
      if (document.querySelector('[role="dialog"], [aria-modal="true"]')) return
      if (latest.current.isOpen) {
        e.preventDefault()
        latest.current.toggle()
        return
      }
      void getAppSettings().then((s) => {
        if (s.orbitView !== false) latest.current.toggle()
      })
      e.preventDefault()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [enabled])
}
