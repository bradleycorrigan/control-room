import { useCallback, useEffect, useState } from 'react'
import {
  clearAllInboxRows,
  clearInboxRows,
  dismissInboxDigest,
  getInbox,
  onInboxChanged,
  readInboxRows,
  refreshInbox,
  type InboxView
} from '../api'

const EMPTY: InboxView = { items: [], unread: 0, awaySince: null }

export interface InboxController {
  view: InboxView
  /** Looks at pull requests and tickets, then reloads. */
  refresh: () => Promise<void>
  read: (ids: string[]) => void
  clear: (ids: string[]) => void
  clearAll: () => void
  dismissDigest: () => void
}

/**
 * The Inbox's rows and its unread count. Clearing and reading show at once and
 * the main process confirms: it sends the whole list back after every change.
 */
export function useInbox(): InboxController {
  const [view, setView] = useState<InboxView>(EMPTY)

  useEffect(() => {
    void getInbox().then(setView)
    return onInboxChanged(setView)
  }, [])

  const refresh = useCallback(async () => {
    setView(await refreshInbox())
  }, [])

  const read = useCallback((ids: string[]) => {
    const set = new Set(ids)
    setView((v) => {
      const items = v.items.map((i) => (set.has(i.id) ? { ...i, read: true } : i))
      return { ...v, items, unread: items.filter((i) => !i.read).length }
    })
    void readInboxRows(ids)
  }, [])

  const clear = useCallback((ids: string[]) => {
    const set = new Set(ids)
    setView((v) => {
      const items = v.items.filter((i) => !set.has(i.id))
      return { ...v, items, unread: items.filter((i) => !i.read).length }
    })
    void clearInboxRows(ids)
  }, [])

  const clearAll = useCallback(() => {
    setView((v) => ({ ...v, items: [], unread: 0 }))
    void clearAllInboxRows()
  }, [])

  const dismissDigest = useCallback(() => {
    setView((v) => ({ ...v, awaySince: null }))
    void dismissInboxDigest()
  }, [])

  return { view, refresh, read, clear, clearAll, dismissDigest }
}
