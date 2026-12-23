import { keyName } from '../../lib/platform'

const MODIFIERS = '⌘⇧⌥⌃'

/**
 * Splits a combo like "⌘⇧K", "⌘⏎" or "Esc Esc" into one chip per key.
 * Each modifier glyph is a key; words separated by a space are separate presses.
 */
export function splitKeys(combo: string): string[] {
  const out: string[] = []
  for (const word of combo.split(' ').filter(Boolean)) {
    let rest = word
    while (rest.length > 1 && MODIFIERS.includes(rest[0])) {
      out.push(keyName(rest[0]))
      rest = rest.slice(1)
    }
    out.push(rest)
  }
  return out
}

const ARIA_NAMES: Record<string, string> = {
  '⌘': 'Meta',
  // Linux's names, from splitKeys.
  Ctrl: 'Control',
  '⇧': 'Shift',
  '⌥': 'Alt',
  '⌃': 'Control',
  '⏎': 'Enter',
  Esc: 'Escape'
}

/** "⌘⇧K" as aria-keyshortcuts text: "Meta+Shift+K". */
export function ariaKeys(keys: string): string {
  return splitKeys(keys)
    .map((k) => ARIA_NAMES[k] ?? k)
    .join('+')
}
