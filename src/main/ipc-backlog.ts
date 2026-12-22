import { ipcMain } from 'electron'
import { createSubtask, recentlyFinished, statusHistory } from './exec/jira'

/**
 * IPC handlers added in the backlog round. Registered from registerIpcHandlers
 * (ipc.ts) so that file only needs the one call.
 */
export function registerBacklogIpc(): void {
  ipcMain.handle(
    'backlog:createSubtask',
    (_evt, project: string, parentKey: string, summary: string) =>
      createSubtask(project, parentKey, summary)
  )
  ipcMain.handle('backlog:recentlyFinished', () => recentlyFinished())
  ipcMain.handle('backlog:statusHistory', (_evt, items: unknown) =>
    statusHistory(
      (Array.isArray(items) ? items : []).filter(
        (i): i is { key: string; updated: string } =>
          typeof i?.key === 'string' && typeof i?.updated === 'string'
      )
    )
  )
}
