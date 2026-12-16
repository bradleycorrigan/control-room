import { ipcMain } from 'electron'
import {
  clearAllRows,
  clearRows,
  dismissDigest,
  inboxView,
  markRead,
  refreshInbox,
  setViewedSession,
  type InboxView
} from './engine/inbox'

const strings = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []

/** The Inbox's handlers. Registered from registerIpcHandlers (ipc.ts). */
export function registerInboxIpc(): void {
  ipcMain.handle('inbox:get', (): InboxView => inboxView())
  // Opening the Inbox looks at pull requests and tickets first, so what you
  // see is current, not up to three minutes old.
  ipcMain.handle('inbox:refresh', async (): Promise<InboxView> => {
    await refreshInbox()
    return inboxView()
  })
  ipcMain.handle('inbox:read', (_evt, ids: unknown) => markRead(strings(ids)))
  ipcMain.handle('inbox:clear', (_evt, ids: unknown) => clearRows(strings(ids)))
  ipcMain.handle('inbox:clearAll', () => clearAllRows())
  ipcMain.handle('inbox:viewing', (_evt, key: unknown) =>
    setViewedSession(typeof key === 'string' ? key : null)
  )
  ipcMain.handle('inbox:dismissDigest', () => dismissDigest())
}
