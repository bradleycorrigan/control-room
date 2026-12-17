import { app, BrowserWindow, ipcMain } from 'electron'
import { appendEvent, configureEventLog, onEvent, readDay, type LogEvent } from './engine/eventLog'
import { getState, mutate } from './store/store'

/** Snoozes still in the future, by row key. */
function liveSnoozes(now = Date.now()): Record<string, number> {
  const out: Record<string, number> = {}
  for (const [k, until] of Object.entries(getState().snoozed ?? {})) if (until > now) out[k] = until
  return out
}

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

  // The queue's snoozes: a row put aside until a time. A null time puts it back.
  ipcMain.handle('queue:snoozed', (): Record<string, number> => liveSnoozes())
  ipcMain.handle(
    'queue:snooze',
    (_evt, key: unknown, until: unknown, title: unknown, sessionId: unknown): boolean => {
      if (typeof key !== 'string' || !key) return false
      const at = typeof until === 'number' && until > Date.now() ? until : null
      mutate((d) => {
        const next = { ...liveSnoozes() }
        if (at) next[key] = at
        else delete next[key]
        d.snoozed = next
      })
      appendEvent({
        type: at ? 'you.snoozed' : 'you.unsnoozed',
        actor: 'you',
        ...(typeof sessionId === 'string' && sessionId ? { sessionId } : {}),
        ...(typeof title === 'string' ? { title } : {}),
        data: { key, ...(at ? { until: at } : {}) }
      })
      for (const win of BrowserWindow.getAllWindows())
        win.webContents.send('queue:changed', liveSnoozes())
      return true
    }
  )
}
