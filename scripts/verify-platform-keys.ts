// Checks for shortcut text on Linux (src/renderer/src/lib/platform.ts).
import { keyText } from '../src/renderer/src/lib/platform'

let failed = 0
function eq(from: string, want: string): void {
  const got = keyText(from, false)
  if (got === want) return
  failed++
  console.error(`FAIL ${from} gave ${JSON.stringify(got)}, want ${JSON.stringify(want)}`)
}

eq('Find a file  ⌘P', 'Find a file  Ctrl+P')
eq('⌘⇧K', 'Ctrl+Shift+K')
eq('⇧⌘L', 'Ctrl+Shift+L')
eq('⌘-click to add', 'Ctrl-click to add')
eq('⌘↩ to send', 'Ctrl+↩ to send')
eq('(⌥↑)', '(Alt+↑)')
eq('⌘F find · ⌘/ comment', 'Ctrl+F find · Ctrl+/ comment')
eq('⌘, for Settings', 'Ctrl+, for Settings')
eq('No keys here', 'No keys here')
if (keyText('⌘P', true) !== '⌘P') failed++

if (failed > 0) process.exit(1)
console.log('platform-keys: all checks passed')
