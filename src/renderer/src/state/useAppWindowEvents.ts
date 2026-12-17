import { useEffect } from 'react'
import { OPEN_SETTINGS_EVENT } from '../lib/openSettings'
import type { AppView } from '../components/AppShell'

interface Deps {
  setView: (view: AppView) => void
  setChiefMode: (mode: 'closed' | 'panel' | 'max') => void
  openSessionByKey: (liveKey: string) => void
  refreshSessions: () => void
  openBranch: (sessionId: string) => boolean
  /** Opens the review sheet over the chief; false when the chief is not what is showing. */
  openReviewSheet: (sessionId: string, force?: boolean) => boolean
}

/** App-wide window events: other screens raise them, App decides what they open. */
export function useAppWindowEvents({
  setView,
  setChiefMode,
  openSessionByKey,
  refreshSessions,
  openBranch,
  openReviewSheet
}: Deps): void {
  // "Manage…" links (snippets menu, Home templates) open a Settings section.
  useEffect(() => {
    const go = (): void => setView('settings')
    window.addEventListener(OPEN_SETTINGS_EVENT, go)
    return () => window.removeEventListener(OPEN_SETTINGS_EVENT, go)
  }, [setView])

  // A session menu that made a new session (Fork) asks for it to open.
  useEffect(() => {
    const onOpen = (e: Event): void => {
      const key = (e as CustomEvent<string>).detail
      if (typeof key !== 'string') return
      refreshSessions()
      openSessionByKey(key)
    }
    window.addEventListener('cr:open-session', onOpen)
    return () => window.removeEventListener('cr:open-session', onOpen)
  }, [openSessionByKey, refreshSessions])

  // A session's own menu or header asks to see its changes.
  useEffect(() => {
    const onSee = (e: Event): void => {
      const id = (e as CustomEvent<string>).detail
      if (typeof id !== 'string') return
      // From the Chief, the review opens in a sheet over it; elsewhere, in Projects.
      if (openReviewSheet(id)) return
      setChiefMode('closed')
      openBranch(id)
    }
    const onSheet = (e: Event): void => {
      const id = (e as CustomEvent<string>).detail
      if (typeof id === 'string') openReviewSheet(id, true)
    }
    window.addEventListener('cr:see-changes', onSee)
    window.addEventListener('cr:review-sheet', onSheet)
    return () => {
      window.removeEventListener('cr:see-changes', onSee)
      window.removeEventListener('cr:review-sheet', onSheet)
    }
  }, [openBranch, openReviewSheet, setChiefMode])

  // A file dropped anywhere that doesn't take one would otherwise load that
  // file in place of the app — Electron's default for a drop. Places that do
  // take drops (the terminal, Home's composer) handle it themselves first.
  useEffect(() => {
    const stop = (e: DragEvent): void => e.preventDefault()
    window.addEventListener('dragover', stop)
    window.addEventListener('drop', stop)
    return () => {
      window.removeEventListener('dragover', stop)
      window.removeEventListener('drop', stop)
    }
  }, [])
}
