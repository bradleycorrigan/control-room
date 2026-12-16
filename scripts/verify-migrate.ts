// Loading the state file must keep every field it holds, not only the ones
// migrate() knows about. It once returned projects, sessions and settings
// alone, so starred messages, day lists, chief history and proposals were
// thrown away on every launch.
import { migrate } from '../src/main/store/migrate'

let failed = 0
const check = (name: string, ok: boolean, detail = ''): void => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : ` — ${detail}`}`)
  if (!ok) failed++
}

const raw = {
  version: 1,
  projects: [],
  sessions: [],
  settings: { theme: 'tokyo-night' },
  savedMessages: [{ id: 'a', text: 'kept' }],
  days: { '2026-12-16': { lines: [{ id: 'l1', text: 'a line' }] } },
  chief: { '2026-12-16': [{ id: 'c1' }] },
  proposals: [{ id: 'p1' }],
  someLaterField: { x: 1 }
}
const out = migrate(JSON.parse(JSON.stringify(raw))) as unknown as Record<string, unknown>

check(
  'starred messages survive a load',
  JSON.stringify(out.savedMessages) === JSON.stringify(raw.savedMessages)
)
check('day lists and notes survive a load', JSON.stringify(out.days) === JSON.stringify(raw.days))
check('chief history survives a load', JSON.stringify(out.chief) === JSON.stringify(raw.chief))
check('proposals survive a load', JSON.stringify(out.proposals) === JSON.stringify(raw.proposals))
check(
  'a field added later survives a load',
  JSON.stringify(out.someLaterField) === JSON.stringify(raw.someLaterField)
)
check(
  'settings still get their defaults',
  typeof (out.settings as Record<string, unknown>).hookPort === 'number'
)

if (failed) process.exit(1)
