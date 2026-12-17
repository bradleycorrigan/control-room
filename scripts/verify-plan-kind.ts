// Checks for what kind a Today line in the chief's plan is (src/main/engine/planKind.ts).
// Run: npx tsx scripts/verify-plan-kind.ts

import { planKind, type PlanKind } from '../src/main/engine/planKind'

let failures = 0
function check(text: string, want: PlanKind, linked = false): void {
  const got = planKind(text, linked)
  if (got !== want) {
    failures++
    console.error(`FAIL "${text}"${linked ? ' (linked)' : ''}: wanted ${want}, got ${got}`)
  }
}

// The user's own lines.
check('fix sendgrid emails erroring everyday', 'session')
check('look into further gaps raised by outsourced people', 'session')
check('has anything come back re the redwood custom reports?', 'ask')
check('training session for payops', 'note')

// Questions.
check('what is blocking the Redwood rollout', 'ask')
check('Who owns the payroll export?', 'ask')
check('redwood reports back yet?', 'ask')
check('check whether the invoices went out', 'ask')
check('find out when PROJ-820 ships', 'ask')
check('how many partners use the sandbox', 'ask')
check('Is PROJ-820 merged', 'ask')
check('anything from legal', 'ask')

// Work.
check('PROJ-820 retry on 500', 'session')
check('Build the weekly export', 'session')
check('set up the staging bucket', 'session')
check('- migrate the old dashboards', 'session')
check('refactor the ledger view', 'session')
check('weekly sync notes', 'session', true)

// Notes: nothing that points at code or a question.
check('1:1 with Sam', 'note')
check('book flights', 'note')
check('lunch', 'note')
// A word that only starts like a question or a verb.
check('hostile takeover prep', 'note')
check('anywhere but the office', 'note')
check('address the board', 'note')
check('', 'note')

if (failures > 0) {
  console.error(`${failures} failed`)
  process.exit(1)
}
console.log('plan kind: all passed')
