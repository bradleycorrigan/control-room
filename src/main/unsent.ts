// Messages typed for a session whose Claude had to be started first. Each is
// kept here, on disk, from the moment you send it until the terminal has taken
// it, so one that can't be delivered is shown with Try again, never dropped.
import { randomUUID } from 'crypto'
import { BrowserWindow, ipcMain } from 'electron'
import { getState, mutate } from './store/store'

export interface UnsentMessage {
  id: string
  sessionId: string
  text: string
  at: number
  state: 'waiting' | 'failed'
  /** Why, once it has failed. */
  reason?: string
}

/** Enough for any real backlog; the oldest go first. */
const KEEP = 50

const list = (): UnsentMessage[] => getState().unsent ?? []

function change(next: (all: UnsentMessage[]) => UnsentMessage[]): void {
  mutate((d) => {
    d.unsent = next(d.unsent ?? []).slice(-KEEP)
  })
  for (const win of BrowserWindow.getAllWindows()) win.webContents.send('unsent:changed', list())
}

/** Holds a message while Claude starts. Give back the id once you know how it went. */
export function holdMessage(sessionId: string, text: string, id: string = randomUUID()): string {
  change((all) => [
    ...all.filter((m) => m.id !== id),
    { id, sessionId, text, at: Date.now(), state: 'waiting' }
  ])
  return id
}

/** It went (`reason` null), or why it didn't. */
export function settleMessage(id: string, reason: string | null): void {
  change((all) =>
    reason === null
      ? all.filter((m) => m.id !== id)
      : all.map((m) => (m.id === id ? { ...m, state: 'failed', reason } : m))
  )
}

export function registerUnsentIpc(
  send: (sessionId: string, text: string, heldId: string) => Promise<void>
): void {
  // Nothing is waiting on these any more: the app closed before Claude was ready.
  if (list().some((m) => m.state === 'waiting'))
    change((all) =>
      all.map((m) =>
        m.state === 'waiting' ? { ...m, state: 'failed', reason: 'Control Room closed first' } : m
      )
    )
  ipcMain.handle('unsent:list', () => list())
  ipcMain.handle('unsent:drop', (_evt, id: unknown) => {
    if (typeof id === 'string') settleMessage(id, null)
  })
  ipcMain.handle('unsent:retry', async (_evt, id: unknown) => {
    const m = list().find((x) => x.id === id)
    if (!m || m.state === 'waiting') return
    holdMessage(m.sessionId, m.text, m.id)
    await send(m.sessionId, m.text, m.id)
  })
}
