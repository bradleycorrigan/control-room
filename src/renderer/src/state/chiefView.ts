import { useSyncExternalStore } from 'react'

/** The Chief page shows the queue (default) or the chat. Remembered across restarts. */
export type ChiefViewMode = 'queue' | 'chat'
const KEY = 'cr.chief.view'
const listeners = new Set<() => void>()

function read(): ChiefViewMode {
  try {
    return localStorage.getItem(KEY) === 'chat' ? 'chat' : 'queue'
  } catch {
    return 'queue'
  }
}

export function setChiefView(mode: ChiefViewMode): void {
  try {
    localStorage.setItem(KEY, mode)
  } catch {
    // Not remembered; the change still shows.
  }
  listeners.forEach((l) => l())
}

export function useChiefView(): [ChiefViewMode, (m: ChiefViewMode) => void] {
  const mode = useSyncExternalStore(
    (cb) => {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
    read
  )
  return [mode, setChiefView]
}
