// Checks the chief's day rules (src/main/engine/chiefDay.ts): the day turns at
// 4am local, and a new day's first prompt carries the handover, notes and watches.
//
// Run: npm run verify:chief-day

import { chiefDayKey, firstPromptFor, handoverFromState } from '../src/main/engine/chiefDay'

let failures = 0
function check(name: string, ok: boolean, detail = ''): void {
  if (!ok) failures++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : ` ${detail}`}`)
}

const at = (h: number, m = 0): number => new Date(2026, 11, 17, h, m).getTime()
check(
  '3:59am is still the day before',
  chiefDayKey(at(3, 59)) === '2026-12-16',
  chiefDayKey(at(3, 59))
)
check('4:00am starts the new day', chiefDayKey(at(4)) === '2026-12-17', chiefDayKey(at(4)))
check('11pm belongs to its own day', chiefDayKey(at(23)) === '2026-12-17')

const empty = handoverFromState({ threads: [], watches: [], proposals: [] })
check('an empty state says nothing was open', /Nothing was open/.test(empty), empty)
const built = handoverFromState({
  threads: [{ title: 'Fix login', text: 'Try the retry', state: 'waiting for a reply' }],
  watches: [{ title: 'Deploy', event: 'finished' }],
  proposals: [{ title: 'Merge #12', what: 'two PRs' }]
})
check(
  'a built handover lists threads, watches and proposals',
  /Open threads:[\s\S]*Fix login/.test(built) &&
    /Watching:[\s\S]*Deploy/.test(built) &&
    /Proposals waiting[\s\S]*Merge #12/.test(built),
  built
)

const prompt = firstPromptFor({
  day: '2026-12-17',
  handover: 'H-OVER',
  notes: '- note one\n- note two\n',
  watches: [{ title: 'Deploy', event: 'finished' }]
})
check(
  'the first prompt has the handover, the notes and the watches',
  prompt.includes('H-OVER') &&
    prompt.includes('- note two') &&
    prompt.includes('"Deploy" (finished)') &&
    prompt.includes('2026-12-17'),
  prompt
)
check(
  'with no notes it says so',
  /\(none yet\)/.test(firstPromptFor({ day: 'd', handover: 'h', notes: '  ', watches: [] }))
)

if (failures > 0) {
  console.error(`${failures} failed`)
  process.exit(1)
}
