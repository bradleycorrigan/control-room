// Checks for the one voice of pop-up messages (src/renderer/src/lib/tidyMessage.ts).
import { plainPreview } from '../src/renderer/src/lib/firstLine'
import { tidyMessage } from '../src/renderer/src/lib/tidyMessage'

let failed = 0
function eq(from: string, want: string): void {
  const got = tidyMessage(from)
  if (got === want) return
  failed++
  console.error(
    `FAIL ${JSON.stringify(from)} gave ${JSON.stringify(got)}, want ${JSON.stringify(want)}`
  )
}

eq('Could not save the note.', 'Couldn’t save the note')
eq('failed to install hooks', 'Couldn’t install hooks')
eq('Cannot open PROJ-101 here.', 'Couldn’t open PROJ-101 here')
eq('this session is already archived', 'This session is already archived')
eq('Wrapped up #4. Worktree deleted.', 'Wrapped up #4. Worktree deleted.')
eq('Forking Refund totals…', 'Forking Refund totals…')
eq('main is 3 behind', 'main is 3 behind')

const plain = plainPreview(
  '## Done\n\nReads **orders** via `npm test`, see [docs](https://example.com).\n\n- one'
)
if (plain !== 'Done\nReads orders via npm test, see docs.\n• one') {
  failed++
  console.error('FAIL plainPreview gave', JSON.stringify(plain))
}

if (failed > 0) process.exit(1)
console.log('tidy-message: all checks passed')
