import { app, BrowserWindow, ipcMain } from 'electron'
import { configureEventLog, onEvent, readDay, type LogEvent } from './engine/eventLog'

/** The event log's handlers (engine/eventLog.ts). Registered from registerIpcHandlers (ipc.ts). */
export function registerEventsIpc(): void {
  configureEventLog(() => app.getPath('userData'))
  ipcMain.handle('events:day', (_evt, date: unknown): LogEvent[] =>
    typeof date === 'string' ? readDay(date) : []
  )
  // Tells every window a line was added, and which day it landed on.
  onEvent((e) => {
    for (const win of BrowserWindow.getAllWindows()) win.webContents.send('events:changed', e.at)
  })
}
