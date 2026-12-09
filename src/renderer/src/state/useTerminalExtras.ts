import { useEffect, useState } from 'react'
import { getAppSettings, onSettingsChanged } from '../api'
import type { AppSettings } from '../../../main/store/types'
import { DEFAULT_QUICK_COMMANDS, quickCommandsOf } from './terminalLook'

// The terminal's extras (Settings › Appearance › Terminal), kept in step
// with the saved settings for TerminalFrame.

export interface TerminalExtras {
  marks: boolean
  quickKeys: boolean
  sideBySide: boolean
  backdrop: boolean
  /** The commands on the quick keys bar. */
  commands: string[]
}

const OFF: TerminalExtras = {
  marks: false,
  quickKeys: false,
  sideBySide: false,
  backdrop: false,
  commands: DEFAULT_QUICK_COMMANDS
}

function extrasOf(s: Partial<AppSettings>): TerminalExtras {
  return {
    marks: s.terminalMarks === true,
    quickKeys: s.terminalQuickKeys === true,
    sideBySide: s.terminalSideBySide === true,
    backdrop: s.terminalBackdrop === true,
    commands: quickCommandsOf(s)
  }
}

export function useTerminalExtras(): TerminalExtras {
  const [extras, setExtras] = useState<TerminalExtras>(OFF)
  useEffect(() => {
    let cancelled = false
    const apply = (s: Partial<AppSettings>): void => {
      const next = extrasOf(s)
      setExtras((was) => (JSON.stringify(was) === JSON.stringify(next) ? was : next))
    }
    void getAppSettings().then((s) => {
      if (!cancelled) apply(s)
    })
    const off = onSettingsChanged(apply)
    return () => {
      cancelled = true
      off()
    }
  }, [])
  return extras
}
