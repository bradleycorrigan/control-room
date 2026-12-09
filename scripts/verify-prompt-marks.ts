// Checks how the terminal's marks find your messages in tmux's text
// (src/main/exec/promptMarks.ts): Claude Code's "> " echo, not its input box,
// its mode line, and where copy mode goes to show a row at the top.
//
// Run: npx tsx scripts/verify-prompt-marks.ts

import { findMode, findPromptMarks, scrollPositionFor } from '../src/main/exec/promptMarks'

let failures = 0
function check(name: string, ok: boolean, detail = ''): void {
  if (ok) console.log(`ok   ${name}`)
  else {
    failures++
    console.error(`FAIL ${name}${detail ? ` — ${detail}` : ''}`)
  }
}

const rows = [
  '> fix the light theme terminal',
  '⏺ Read(src/main/exec/tmux-control.ts)',
  '  > not a message: indented',
  '>no space, not a message',
  '> works now, thanks   ',
  '────────────────────────────────',
  '> half-typed in the input box',
  '────────────────────────────────',
  '  ⏵⏵ accept edits on (shift+tab to cycle)'
]
const marks = findPromptMarks(rows, 100)
check(
  'your messages are rows starting "> ", numbered from the offset, not the input box',
  JSON.stringify(marks) ===
    JSON.stringify([
      { line: 100, text: 'fix the light theme terminal' },
      { line: 104, text: 'works now, thanks' }
    ]),
  JSON.stringify(marks)
)
check("Claude Code's mode comes from its status line", findMode(rows) === 'accept edits')
check(
  'plan mode reads as plan mode',
  findMode(['  ⏸ plan mode on (shift+tab to cycle)']) === 'plan mode'
)
check('no status line, no mode', findMode(['hello']) === null)
check(
  'copy mode goes up from the bottom by history size less the row',
  scrollPositionFor(10, 500) === 490 && scrollPositionFor(0, 500) === 500,
  `${scrollPositionFor(10, 500)}`
)
check('a row past the history is held at the bottom', scrollPositionFor(900, 500) === 0)

if (failures) {
  console.error(`${failures} check(s) failed`)
  process.exit(1)
}
console.log('All checks passed')
