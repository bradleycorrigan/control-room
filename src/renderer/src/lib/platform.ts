// Everything that differs between macOS and Linux on the page lives here and in
// keyboard.ts. The gate's one-platform-file check fails on a bare ⌘ or a
// metaKey test anywhere else, so a Mac-only shortcut can't slip in.

/** Node-only checks import files that use this, with no window: they get the Mac's. */
const platform = typeof window === 'undefined' ? 'darwin' : (window.api?.platform ?? 'darwin')

export const isMac = platform === 'darwin'

/** "on {computer}" */
export const computer = isMac ? 'this Mac' : 'this computer'
export const fileManager = isMac ? 'Finder' : 'Files'
export const keyStore = isMac ? 'your Mac’s Keychain' : 'your computer’s keyring'

/** The command that gets a missing tool. Linux's is Fedora's. */
export function installCommand(tool: 'tmux' | 'git'): string {
  if (!isMac) return `sudo dnf install ${tool}`
  return tool === 'git' ? 'xcode-select --install' : `brew install ${tool}`
}

const LINUX_KEYS: Record<string, string> = { '⌘': 'Ctrl', '⌃': 'Ctrl', '⌥': 'Alt', '⇧': 'Shift' }

/** A modifier as its key is labelled: ⌘ on a Mac, Ctrl on Linux. */
export const keyName = (glyph: string): string => (isMac ? glyph : (LINUX_KEYS[glyph] ?? glyph))

/**
 * Text that names shortcuts, in this computer's keys. Write it the Mac way:
 * "Find a file ⌘P" reads "Find a file Ctrl+P" on Linux.
 */
export function keyText(text: string, mac = isMac): string {
  if (mac) return text
  return text.replace(/([⌘⌃⌥⇧]+)(?=(.?))/g, (_all, mods: string, next: string) => {
    const names = [...'⌘⌃⌥⇧'].filter((g) => mods.includes(g)).map((g) => LINUX_KEYS[g])
    // "⌘-click" keeps its dash; "⌘ is held" keeps its space.
    return names.join('+') + (next && !/[\s\-.)]/.test(next) ? '+' : '')
  })
}
