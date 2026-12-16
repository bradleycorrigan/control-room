import { ipcMain } from 'electron'
import { getState, mutate } from './store/store'
import {
  MAX_SAVED_TEXT,
  ordered,
  removed,
  renamed,
  savedId,
  toggled,
  type SavedMessage
} from './savedMessages'

const list = (): SavedMessage[] => ordered(getState().savedMessages ?? [])

/** IPC for starred chat messages. The renderer sends session and entry ids only. */
export function registerSavedIpc(): void {
  ipcMain.handle('saved:list', (): SavedMessage[] => list())

  ipcMain.handle(
    'saved:toggle',
    (_evt, claudeSessionId: unknown, entry: unknown): SavedMessage[] => {
      const e = entry as { id?: unknown; role?: unknown; text?: unknown; at?: unknown } | null
      if (
        typeof claudeSessionId !== 'string' ||
        !e ||
        typeof e.id !== 'string' ||
        (e.role !== 'user' && e.role !== 'assistant') ||
        typeof e.text !== 'string'
      )
        return list()
      const state = getState()
      const record = state.sessions.find(
        (s) =>
          s.claudeSessionId === claudeSessionId || s.originalClaudeSessionId === claudeSessionId
      )
      const project = record ? state.projects.find((p) => p.id === record.projectId) : undefined
      const message: SavedMessage = {
        id: savedId(claudeSessionId, e.id),
        claudeSessionId,
        entryId: e.id,
        role: e.role,
        text: e.text.slice(0, MAX_SAVED_TEXT),
        at: typeof e.at === 'string' ? e.at : null,
        savedAt: Date.now(),
        sessionId: record?.id ?? null,
        sessionTitle: record?.title ?? 'Session',
        projectId: record?.projectId ?? null,
        projectName: project?.name ?? ''
      }
      mutate((d) => {
        d.savedMessages = toggled(d.savedMessages ?? [], message)
      })
      return list()
    }
  )

  ipcMain.handle('saved:remove', (_evt, id: unknown): SavedMessage[] => {
    if (typeof id === 'string')
      mutate((d) => {
        d.savedMessages = removed(d.savedMessages ?? [], id)
      })
    return list()
  })

  ipcMain.handle('saved:rename', (_evt, id: unknown, name: unknown): SavedMessage[] => {
    if (typeof id === 'string' && typeof name === 'string')
      mutate((d) => {
        d.savedMessages = renamed(d.savedMessages ?? [], id, name)
      })
    return list()
  })
}
