import { useEffect, useState } from 'react'
import { getAppSettings, onSettingsChanged } from '../api'
import type { AppSettings } from '../../../main/store/types'

export type TabsPlace = AppSettings['sessionTabsPlace']

/**
 * Where open sessions' tabs go (Settings › Views): 'top', a strip over the
 * session, or 'sidebar', the sidebar's Open page with no strip. Follows
 * Settings as it changes.
 */
export function useTabsPlace(): TabsPlace {
  const [place, setPlace] = useState<TabsPlace>('top')
  useEffect(() => {
    let live = true
    void getAppSettings().then((s) => {
      if (live) setPlace(s.sessionTabsPlace ?? 'top')
    })
    const off = onSettingsChanged((s) => setPlace(s.sessionTabsPlace ?? 'top'))
    return () => {
      live = false
      off()
    }
  }, [])
  return place
}
