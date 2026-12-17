import { useEffect, useState } from 'react'
import type { HandledRecord } from '../../../main/days'

/** What was handled on a day, newest first. Reads again whenever a card changes. */
export function useHandled(day: string): HandledRecord[] {
  const [rows, setRows] = useState<{ day: string; list: HandledRecord[] }>({ day, list: [] })
  useEffect(() => {
    let alive = true
    const load = (): void => {
      void window.api.invoke<HandledRecord[]>('days:handled', day).then((list) => {
        if (alive) setRows({ day, list })
      })
    }
    load()
    const off = window.api.on('proposals:changed', load)
    return () => {
      alive = false
      off()
    }
  }, [day])
  return rows.day === day ? [...rows.list].reverse() : []
}
