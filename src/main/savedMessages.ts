// Saved chat messages: the pure rules (add, remove, rename, order). The IPC in
// ipc-saved.ts reads and writes the store; nothing here touches it.

export interface SavedMessage {
  /** `${claudeSessionId}:${entryId}`: saving the same message twice is one row. */
  id: string
  claudeSessionId: string
  entryId: string
  role: 'user' | 'assistant'
  text: string
  /** When the message was said, from the transcript. */
  at: string | null
  savedAt: number
  /** A name you gave it. Empty means the first words of the message stand in. */
  name?: string
  /** The session's record, so Open in session can find it. Null once it is gone. */
  sessionId: string | null
  sessionTitle: string
  projectId: string | null
  projectName: string
}

export const MAX_SAVED_TEXT = 20_000
const MAX_NAME = 120

export const savedId = (claudeSessionId: string, entryId: string): string =>
  `${claudeSessionId}:${entryId}`

/** Newest first: by when the message was said, else when you saved it. */
export function ordered(list: SavedMessage[]): SavedMessage[] {
  const when = (m: SavedMessage): number => {
    const t = m.at ? Date.parse(m.at) : NaN
    return Number.isNaN(t) ? m.savedAt : t
  }
  return [...list].sort((a, b) => when(b) - when(a) || b.savedAt - a.savedAt)
}

/** Adds the message, or takes it out when it is already saved. */
export function toggled(list: SavedMessage[], m: SavedMessage): SavedMessage[] {
  const text = m.text.slice(0, MAX_SAVED_TEXT)
  return list.some((x) => x.id === m.id)
    ? list.filter((x) => x.id !== m.id)
    : [...list, { ...m, text }]
}

export function removed(list: SavedMessage[], id: string): SavedMessage[] {
  return list.filter((x) => x.id !== id)
}

/** Sets or clears a name. */
export function renamed(list: SavedMessage[], id: string, name: string): SavedMessage[] {
  const clean = name.trim().slice(0, MAX_NAME)
  return list.map((x) => {
    if (x.id !== id) return x
    const next: SavedMessage = { ...x, name: clean }
    if (!clean) delete next.name
    return next
  })
}
