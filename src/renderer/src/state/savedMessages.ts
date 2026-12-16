import { useSyncExternalStore } from 'react'
import type { SavedMessage } from '../../../main/savedMessages'

export type { SavedMessage }

// Saved messages live in main. This is the one copy the window holds: read
// once, read again after every change, and shared by every star, strip and
// the Saved messages page.
let list: SavedMessage[] = []
let loaded = false
const listeners = new Set<() => void>()

function set(next: SavedMessage[]): void {
  list = next
  loaded = true
  for (const l of listeners) l()
}

function fetchAll(): void {
  void window.api.invoke<SavedMessage[]>('saved:list').then(set)
}

function subscribe(l: () => void): () => void {
  listeners.add(l)
  if (!loaded) fetchAll()
  return () => listeners.delete(l)
}

const snapshot = (): SavedMessage[] => list

export interface ChatEntryToSave {
  id: string
  role: 'user' | 'assistant'
  text: string
  at: string | null
}

export const toggleSaved = (claudeSessionId: string, entry: ChatEntryToSave): Promise<void> =>
  window.api.invoke<SavedMessage[]>('saved:toggle', claudeSessionId, entry).then(set)
export const removeSaved = (id: string): Promise<void> =>
  window.api.invoke<SavedMessage[]>('saved:remove', id).then(set)
export const renameSaved = (id: string, name: string): Promise<void> =>
  window.api.invoke<SavedMessage[]>('saved:rename', id, name).then(set)

export interface SavedMessages {
  list: SavedMessage[]
  isSaved: (claudeSessionId: string | null, entryId: string) => boolean
  toggle: typeof toggleSaved
  remove: typeof removeSaved
  rename: typeof renameSaved
}

export function useSavedMessages(): SavedMessages {
  const all = useSyncExternalStore(subscribe, snapshot)
  return {
    list: all,
    isSaved: (claudeSessionId, entryId) =>
      !!claudeSessionId &&
      all.some((m) => m.claudeSessionId === claudeSessionId && m.entryId === entryId),
    toggle: toggleSaved,
    remove: removeSaved,
    rename: renameSaved
  }
}

/** What a chip or card shows as the title: the name, else the first words. */
export function savedLabel(m: SavedMessage, max = 40): string {
  if (m.name) return m.name
  const flat = m.text.replace(/\s+/g, ' ').trim()
  return flat.length > max ? `${flat.slice(0, max).trimEnd()}…` : flat
}

// "Open in session" on the Saved messages page: the chat that opens next
// scrolls to this message once its transcript has loaded.
let pending: { claudeSessionId: string; entryId: string } | null = null

export function jumpWhenOpened(claudeSessionId: string, entryId: string): void {
  pending = { claudeSessionId, entryId }
  // The session opens in Chat, where the message is.
  try {
    ;(window.api.isShotMode ? sessionStorage : localStorage).setItem('cr-session-view', 'chat')
  } catch {
    // private storage: the session opens in whichever view it was in
  }
}

/** The jump waiting for this session, handed over once. */
export function takeJump(claudeSessionId: string): string | null {
  if (!pending || pending.claudeSessionId !== claudeSessionId) return null
  const id = pending.entryId
  pending = null
  return id
}

/** Scrolls a message to the middle of the chat and lights it for a moment. */
export function scrollToEntry(
  root: ParentNode,
  entryId: string,
  behavior: ScrollBehavior = 'smooth'
): boolean {
  const el = [...root.querySelectorAll<HTMLElement>('[data-entry-id]')].find(
    (e) => e.dataset.entryId === entryId
  )
  if (!el) return false
  el.scrollIntoView({ block: 'center', behavior })
  el.removeAttribute('data-flash')
  el.setAttribute('data-flash', '')
  window.setTimeout(() => el.removeAttribute('data-flash'), 1800)
  return true
}
