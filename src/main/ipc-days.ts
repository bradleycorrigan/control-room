import { ipcMain } from 'electron'
import { getState, mutate } from './store/store'
import { emptyDay, isDayKey, latestBefore, pruned, type DayDoc, type DayLine } from './days'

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
      d.days = pruned({ ...(d.days ?? {}), [date]: doc })
    })
    return true
  })
  ipcMain.handle('days:latestBefore', (_evt, date: unknown) => {
    if (!isDayKey(date)) return null
    return latestBefore(getState().days ?? {}, date)
  })
}
