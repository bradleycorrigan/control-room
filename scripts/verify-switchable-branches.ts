// Checks the Switch branch picker's order and labels (src/renderer/src/lib/branchPicker.ts).
// Run: npx tsx scripts/verify-switchable-branches.ts

import { heldLabel, orderBranches, type PickBranch } from '../src/renderer/src/lib/branchPicker'

let failures = 0
function check(name: string, ok: boolean, detail = ''): void {
  if (!ok) failures++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : ` — ${detail}`}`)
}

const b = (name: string, date: number, over: Partial<PickBranch> = {}): PickBranch => ({
  name,
  current: false,
  date,
  heldIn: null,
  heldBy: null,
  ...over
})

const list = [
  b('old', 100),
  b('newest', 900),
  b('main', 1, { heldIn: 'main' }),
  b('here', 999, { current: true }),
  b('mid', 500)
]
const names = orderBranches(list, 'main').map((x) => x.name)
check(
  'default first, then newest, current left out',
  names.join(',') === 'main,newest,mid,old',
  names.join(',')
)
check(
  'a held branch is still listed',
  names.includes('main') && !orderBranches([b('x', 1)], 'main').some((x) => x.current)
)
check('held label names the folder', heldLabel(list[2]) === 'in main')
check(
  'held label prefers the session title',
  heldLabel(b('f', 1, { heldIn: 'feature-x', heldBy: { id: 's', title: 'Fix login' } })) ===
    'in Fix login'
)
check('free branch has no label', heldLabel(list[0]) === null)

process.exit(failures ? 1 : 0)
