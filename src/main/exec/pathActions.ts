import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, join, normalize } from 'node:path'
import { app, shell } from 'electron'

export type PathAction = 'reveal' | 'open'

/** `~` and `~/x` to the home folder; anything else as given. */
function expand(raw: string): string {
  if (raw === '~') return homedir()
  if (raw.startsWith('~/')) return join(homedir(), raw.slice(2))
  return raw
}

/** The absolute path for a string from a reply, or null when it is not a path or does not exist. */
export function existingPath(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 4096 || raw.includes('\0')) {
    return null
  }
  const full = expand(raw)
  if (!isAbsolute(full)) return null
  const path = normalize(full)
  return existsSync(path) ? path : null
}

// While the gate runs, nothing may open Finder: the call is recorded instead,
// and a dev hook reads it back.
const stubbed = (): boolean => !app.isPackaged && process.env.CR_SHOT === '1'
let lastCall: { action: PathAction; path: string } | null = null

export function lastPathAction(): typeof lastCall {
  return lastCall
}

/** '' on success, an error message on failure (mirrors shell.openPath). */
export async function actOnPath(action: PathAction, raw: unknown): Promise<string> {
  const path = existingPath(raw)
  if (!path) return 'That path no longer exists.'
  if (stubbed()) {
    lastCall = { action, path }
    return ''
  }
  if (action === 'reveal') {
    shell.showItemInFolder(path)
    return ''
  }
  return shell.openPath(path)
}
