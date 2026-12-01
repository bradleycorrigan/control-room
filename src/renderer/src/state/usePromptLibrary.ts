import { useCallback, useEffect, useState } from 'react'
import type { PromptEntry } from '../../../main/store/types'
import { getAppSettings, onSettingsChanged, setAppSettings } from '../api'

/**
 * The saved snippets and templates. Lives in the app's settings, so every
 * place that shows them (both composers, Settings) stays in step through the
 * settings broadcast.
 */
export function usePromptLibrary(): {
  entries: PromptEntry[]
  save: (entry: PromptEntry) => Promise<void>
  remove: (id: string) => Promise<void>
} {
  const [entries, setEntries] = useState<PromptEntry[]>([])
  useEffect(() => {
    let live = true
    void getAppSettings().then((s) => {
      if (live) setEntries(s.promptLibrary ?? [])
    })
    const off = onSettingsChanged((s) => setEntries(s.promptLibrary ?? []))
    return () => {
      live = false
      off()
    }
  }, [])
  // Read the stored list first: another window or a stale copy here must not
  // overwrite what is saved.
  const write = useCallback(async (change: (list: PromptEntry[]) => PromptEntry[]) => {
    const current = (await getAppSettings()).promptLibrary ?? []
    const next = await setAppSettings({ promptLibrary: change(current) })
    setEntries(next.promptLibrary ?? [])
  }, [])
  const save = useCallback(
    (entry: PromptEntry) =>
      write((list) =>
        list.some((e) => e.id === entry.id)
          ? list.map((e) => (e.id === entry.id ? entry : e))
          : [...list, entry]
      ),
    [write]
  )
  const remove = useCallback(
    (id: string) => write((list) => list.filter((e) => e.id !== id)),
    [write]
  )
  return { entries, save, remove }
}
