import { useSyncExternalStore } from 'react'
import type { UnsentMessage } from '../../../main/unsent'

export type { UnsentMessage }

// Messages waiting for Claude to start, or that never got through. Main keeps
// them; this is the window's one copy.
let list: UnsentMessage[] = []
let started = false
const listeners = new Set<() => void>()

function set(next: UnsentMessage[]): void {
  list = next
  for (const l of listeners) l()
}

function subscribe(l: () => void): () => void {
  listeners.add(l)
  if (!started) {
    started = true
    window.api.on('unsent:changed', (all) => set(all as UnsentMessage[]))
    void window.api.invoke<UnsentMessage[]>('unsent:list').then(set)
  }
  return () => listeners.delete(l)
}

export const useUnsent = (): UnsentMessage[] => useSyncExternalStore(subscribe, () => list)

export const retryUnsent = (id: string): Promise<void> => window.api.invoke('unsent:retry', id)
export const dropUnsent = (id: string): Promise<void> => window.api.invoke('unsent:drop', id)
