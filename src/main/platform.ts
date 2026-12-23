// Everything that differs between macOS and Linux in the main process lives
// here. Nothing else in src/main may ask which system it's on or run a command
// only one of them has: the gate's one-platform-file check fails if it does.
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { app, Menu, safeStorage, type BrowserWindowConstructorOptions } from 'electron'
import { run } from './exec/run'

export const isMac = process.platform === 'darwin'

/**
 * Whose keys and window frame to use. CR_UI_PLATFORM=linux lets the checks run
 * the Linux keyboard on a Mac; the installed app ignores it.
 */
export const uiPlatform = (!app.isPackaged && process.env.CR_UI_PLATFORM) || process.platform
const macUi = uiPlatform === 'darwin'

/** Reaches the preload, which gives it to the page as api.platform. */
export const platformArg = `--cr-platform=${uiPlatform}`

/** Only macOS keeps drawing a window that was never shown. Linux's check runs show theirs. */
export const paintsHidden = isMac

export const computer = isMac ? 'this Mac' : 'this computer'

/** Room the title bar leaves for the system's own window buttons. */
export function frameOptions(icon: string): BrowserWindowConstructorOptions {
  return {
    // macOS insets its traffic lights in our title bar; Linux draws its
    // buttons over the right-hand end of it, in the theme's colours.
    ...(isMac
      ? { titleBarStyle: 'hiddenInset' as const }
      : {
          titleBarStyle: 'hidden' as const,
          titleBarOverlay: { color: '#1f1e1d', symbolColor: '#b8b5a9', height: 55 },
          icon
        })
  }
}

/** Paints Linux's window buttons to match the theme. macOS has nothing to paint. */
export function paintFrame(win: Electron.BrowserWindow, color: string, symbolColor: string): void {
  if (!isMac) win.setTitleBarOverlay({ color, symbolColor, height: 55 })
}

/**
 * macOS needs its menu bar for copy, paste and quit. On Linux the hidden
 * default menu would take Ctrl+W and others from the terminal, so it goes.
 */
export function setUpMenu(): void {
  if (!macUi) Menu.setApplicationMenu(null)
}

/**
 * The press that closes a tab, when main has to catch it. macOS's app menu
 * claims ⌘W before the page sees it. On Linux the page gets it first, and knows
 * whether you're in the terminal, where Ctrl+W deletes a word.
 */
export function isCloseTabPress(input: Electron.Input): boolean {
  return (
    macUi &&
    (input.meta || input.control) &&
    !input.shift &&
    !input.alt &&
    input.key.toLowerCase() === 'w'
  )
}

/** Closing the last window quits, except on a Mac, where apps stay in the Dock. */
export const quitsWithLastWindow = !isMac

/** The .app an editor is installed as. Linux editors are found by their command instead. */
export function installedApp(names: string[]): string | null {
  if (!isMac) return null
  for (const dir of ['/Applications', join(homedir(), 'Applications')])
    for (const name of names) if (existsSync(join(dir, `${name}.app`))) return name
  return null
}

/** Opens a path in a macOS app, or just brings the app to the front. */
export function openWithApp(
  name: string,
  path?: string
): Promise<{ code: number; stderr: string }> {
  return run('open', path ? ['-a', name, path] : ['-a', name])
}

/**
 * Whether a token can be kept safely. Without a keyring, Linux's Electron
 * "encrypts" with a password anyone can read, so that counts as no.
 */
export function canEncrypt(): boolean {
  if (!safeStorage.isEncryptionAvailable()) return false
  return isMac || safeStorage.getSelectedStorageBackend() !== 'basic_text'
}

export const cannotEncrypt = isMac
  ? "this Mac won't let Control Room encrypt the token, so it can't be saved"
  : "there's no unlocked keyring to encrypt the token with, so it can't be saved. Set up GNOME Keyring or KWallet, then try again"
