import { BrowserWindow, ipcMain } from 'electron'
import { getState, mutate } from './store/store'
import {
  emptyDay,
  isDayKey,
  latestBefore,
  pruned,
  writtenDays,
  type DayDoc,
  type DayLine
} from './days'
import { isPlanKind } from './engine/planKind'
import { moveLineInBriefs, syncLineProposals } from './ipc-proposals'

function clean(raw: unknown): DayDoc | null {
  const d = raw as Partial<DayDoc> | null
  if (!d || !Array.isArray(d.lines) || typeof d.notes !== 'string') return null
  const lines: DayLine[] = []
  for (const l of d.lines as Partial<DayLine>[]) {
    if (!l || typeof l.id !== 'string' || typeof l.text !== 'string') continue
    lines.push({
      id: l.id,
      text: l.text.slice(0, 2000),
      done: l.done === true,
      doneAt: typeof l.doneAt === 'number' ? l.doneAt : undefined,
      sessionIds: Array.isArray(l.sessionIds)
        ? l.sessionIds.filter((s): s is string => typeof s === 'string')
        : [],
      ticketKey: typeof l.ticketKey === 'string' ? l.ticketKey : undefined,
      groupId: typeof l.groupId === 'string' ? l.groupId : undefined,
      kind: isPlanKind(l.kind) ? l.kind : undefined,
      createdAt: typeof l.createdAt === 'number' ? l.createdAt : Date.now()
    })
  }
  const strings = (v: unknown): string[] | undefined =>
    Array.isArray(v) ? v.filter((s): s is string => typeof s === 'string') : undefined
  return {
    lines,
    notes: d.notes.slice(0, 100_000),
    wrapUpDone: d.wrapUpDone === true ? true : undefined,
    tomorrow: strings(d.tomorrow),
    carryHandled: strings(d.carryHandled)
  }
}

/**
 * What the chief does to a line without opening the day: link a session to it
 * (a start), or tick every line a session is linked to (a merge).
 */
export function markDay(date: unknown, change: unknown): boolean {
  const c = change as {
    link?: { lineId?: unknown; sessionId?: unknown }
    tick?: unknown
    done?: { lineId?: unknown; done?: unknown }
  } | null
  if (!isDayKey(date) || !c) return false
  const day = getState().days?.[date]
  if (!day) return false
  const now = Date.now()
  let touched = false
  const lines = day.lines.map((l) => {
    let next = l
    const link = c.link
    if (
      link &&
      typeof link.lineId === 'string' &&
      typeof link.sessionId === 'string' &&
      l.id === link.lineId &&
      !l.sessionIds.includes(link.sessionId)
    ) {
      next = { ...next, sessionIds: [...next.sessionIds, link.sessionId] }
    }
    if (
      Array.isArray(c.tick) &&
      !l.done &&
      next.sessionIds.some((id) => (c.tick as unknown[]).includes(id))
    ) {
      next = { ...next, done: true, doneAt: now }
    }
    // A note in the plan ticked on or off, the same as on the Today page.
    if (c.done && c.done.lineId === l.id && typeof c.done.done === 'boolean') {
      if (c.done.done !== l.done)
        next = { ...next, done: c.done.done, doneAt: c.done.done ? now : undefined }
    }
    if (next !== l) touched = true
    return next
  })
  if (!touched) return false
  mutate((d) => {
    d.days = { ...(d.days ?? {}), [date]: { ...day, lines } }
  })
  for (const win of BrowserWindow.getAllWindows()) win.webContents.send('days:changed', date)
  if (c.done && typeof c.done.lineId === 'string' && typeof c.done.done === 'boolean')
    moveLineInBriefs(date, c.done.lineId, c.done.done)
  syncLineProposals(date)
  return true
}

/** IPC for the Home day document. Dates are local YYYY-MM-DD. */
export function registerDaysIpc(): void {
  ipcMain.handle('days:get', (_evt, date: unknown): DayDoc => {
    if (!isDayKey(date)) return emptyDay()
    return getState().days?.[date] ?? emptyDay()
  })
  ipcMain.handle('days:save', (_evt, date: unknown, day: unknown): boolean => {
    const doc = clean(day)
    if (!isDayKey(date) || !doc) return false
    mutate((d) => {
      // Home never sees the chief's history, so it must not wipe it.
      const handled = d.days?.[date]?.handled
      d.days = pruned({ ...(d.days ?? {}), [date]: handled ? { ...doc, handled } : doc })
    })
    syncLineProposals(date)
    return true
  })
  // What the chief does to a line without opening the day: link a session to it
  // (a start), or tick every line a session is linked to (a merge). The page
  // listens for 'days:changed' and reloads when it has nothing unsaved.
  ipcMain.handle('days:mark', (_evt, date: unknown, change: unknown): boolean =>
    markDay(date, change)
  )
  ipcMain.handle('days:written', (): string[] => writtenDays(getState().days ?? {}))
  ipcMain.handle('days:latestBefore', (_evt, date: unknown) => {
    if (!isDayKey(date)) return null
    return latestBefore(getState().days ?? {}, date)
  })
}
