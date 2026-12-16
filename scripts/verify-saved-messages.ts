// Checks for the saved-messages rules (src/main/savedMessages.ts).
// Run: npx tsx scripts/verify-saved-messages.ts

import {
  MAX_SAVED_TEXT,
  ordered,
  removed,
  renamed,
  savedId,
  toggled,
  type SavedMessage
} from '../src/main/savedMessages'

let failures = 0
function check(name: string, ok: boolean, detail = ''): void {
  if (!ok) failures++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : ` - ${detail}`}`)
}

const msg = (entryId: string, over: Partial<SavedMessage> = {}): SavedMessage => ({
  id: savedId('s1', entryId),
  claudeSessionId: 's1',
  entryId,
  role: 'assistant',
  text: 'hello',
  at: null,
  savedAt: 1,
  sessionId: 'r1',
  sessionTitle: 'A session',
  projectId: 'p1',
  projectName: 'Project',
  ...over
})

const one = toggled([], msg('a'))
check('toggle adds a message', one.length === 1 && one[0].entryId === 'a')
check('toggle again removes it', toggled(one, msg('a')).length === 0)
check('two messages stay two', toggled(one, msg('b')).length === 2)
check(
  'a long text is cut to the cap',
  toggled([], msg('c', { text: 'x'.repeat(MAX_SAVED_TEXT + 50) }))[0].text.length === MAX_SAVED_TEXT
)
check('remove drops one by id', removed(toggled(one, msg('b')), savedId('s1', 'a')).length === 1)

const named = renamed(one, savedId('s1', 'a'), '  Plan  ')
check('rename trims and sets', named[0].name === 'Plan')
check(
  'rename to empty clears the name',
  renamed(named, savedId('s1', 'a'), ' ')[0].name === undefined
)
check(
  'rename leaves the others alone',
  renamed(toggled(one, msg('b')), savedId('s1', 'b'), 'B')[0].name === undefined
)

const list = [
  msg('old', { at: '2026-01-01T10:00:00Z', savedAt: 9 }),
  msg('new', { at: '2026-03-01T10:00:00Z', savedAt: 1 }),
  msg('none', { at: null, savedAt: Date.parse('2026-02-01T00:00:00Z') })
]
check(
  'newest first, by when it was said, else when saved',
  ordered(list)
    .map((m) => m.entryId)
    .join() === 'new,none,old'
)

if (failures) {
  console.log(`\n${failures} failed`)
  process.exit(1)
}
console.log('\nall passed')
