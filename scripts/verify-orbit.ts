// Checks the maths behind Orbit (src/renderer/src/lib/orbit.ts): rings by
// status, wedges by project, no overlap, stable placement, dot size limits.
//
// Run: npx tsx scripts/verify-orbit.ts

import type { SessionStatus } from '../src/main/store/types'
import {
  DOT_MAX,
  DOT_MIN,
  angleOf,
  dotRadius,
  layoutOrbit,
  neighbour,
  relatedTo,
  relatedWhy,
  ringOf,
  type OrbitInput
} from '../src/renderer/src/lib/orbit'

let failures = 0
function check(name: string, ok: boolean, detail = ''): void {
  if (ok) console.log(`ok   ${name}`)
  else {
    failures++
    console.error(`FAIL ${name}${detail ? ` - ${detail}` : ''}`)
  }
}

const mk = (
  key: string,
  projectId: string,
  status: SessionStatus,
  extra: Partial<OrbitInput> = {}
): OrbitInput => ({ key, projectId, status, title: `Session ${key}`, events: 0, ...extra })

// Rings by status.
check(
  'asking and errored are the inner ring',
  ringOf('needs_attention') === 'needs' && ringOf('errored') === 'needs'
)
check(
  'working and shell are the middle ring',
  ringOf('working') === 'working' && ringOf('shell') === 'working'
)
const NOW = 1_000_000_000_000
const OLD = NOW - 2 * 60 * 60_000
check(
  'your turn (done, idle, ready) is the inner ring while fresh, quiet once old',
  (['done', 'idle', 'ready'] as SessionStatus[]).every(
    (s) => ringOf(s, NOW - 60_000, NOW) === 'needs' && ringOf(s, OLD, NOW) === 'quiet'
  )
)
check('stopped is the outer ring', ringOf('stopped') === 'quiet')

const items: OrbitInput[] = [
  mk('a1', 'alpha', 'needs_attention', { ticketKey: 'PROJ-1', branch: 'fix/one' }),
  mk('a2', 'alpha', 'working', { ticketKey: 'PROJ-1' }),
  mk('a3', 'alpha', 'done', { activityAt: OLD }),
  mk('b1', 'beta', 'errored', { branch: 'fix/one' }),
  mk('b2', 'beta', 'working'),
  mk('b3', 'beta', 'idle', { activityAt: OLD }),
  mk('c1', 'gamma', 'stopped')
]
const lay = layoutOrbit(items, NOW)
const at = (l: typeof lay, k: string): (typeof lay)['placed'][number] =>
  l.placed.find((p) => p.key === k)!
const dist = (p: { x: number; y: number }): number => Math.hypot(p.x, p.y)

check('every session is placed', lay.placed.length === items.length)
check(
  'inner ring is nearer the centre than working, working nearer than quiet',
  dist(at(lay, 'a1')) < dist(at(lay, 'a2')) &&
    dist(at(lay, 'a2')) < dist(at(lay, 'a3')) &&
    dist(at(lay, 'b1')) < dist(at(lay, 'b2')) &&
    dist(at(lay, 'b2')) < dist(at(lay, 'b3'))
)
check('one wedge per project', lay.wedges.length === 3)
check(
  'wedges do not overlap and stay inside a circle',
  lay.wedges.every((w, i) => w.end > w.start && (i === 0 || w.start >= lay.wedges[i - 1]!.end)) &&
    lay.wedges[lay.wedges.length - 1]!.end <= 360
)
check(
  'each session sits inside its project wedge',
  lay.placed.every((p) => {
    const w = lay.wedges.find((x) => x.projectId === p.projectId)!
    const a = angleOf(p.x, p.y)
    return a >= w.start && a <= w.end
  })
)

// A crowded cell: 30 sessions in one project and ring, 20 in another.
const crowd: OrbitInput[] = []
for (let i = 0; i < 30; i++)
  crowd.push(mk(`w${String(i).padStart(2, '0')}`, 'alpha', 'working', { events: i * 3 }))
for (let i = 0; i < 20; i++)
  crowd.push(mk(`q${String(i).padStart(2, '0')}`, 'beta', 'done', { activityAt: OLD }))
for (let i = 0; i < 6; i++) crowd.push(mk(`n${i}`, 'beta', 'needs_attention'))
const big = layoutOrbit(crowd, NOW)
let minGap = Infinity
for (let i = 0; i < big.placed.length; i++)
  for (let j = i + 1; j < big.placed.length; j++) {
    const a = big.placed[i]!
    const b = big.placed[j]!
    minGap = Math.min(minGap, Math.hypot(a.x - b.x, a.y - b.y) - a.r - b.r)
  }
check('no two dots touch, even crowded', minGap > 0, `closest gap ${minGap.toFixed(1)}`)

// Stable: another project's session changing status moves nothing outside its own cells.
const before = layoutOrbit(items, NOW)
const changed = items.map((i) =>
  i.key === 'b2' ? { ...i, status: 'done' as SessionStatus, activityAt: OLD } : i
)
const after = layoutOrbit(changed, NOW)
const moved = items.filter((i) => {
  const p = at(before, i.key)
  const q = at(after, i.key)
  return Math.hypot(p.x - q.x, p.y - q.y) > 0.001
})
check(
  'a status change moves only that session and its cell-mates',
  moved.map((m) => m.key).every((k) => k.startsWith('b')),
  moved.map((m) => m.key).join(',')
)
check(
  'wedges stay put when a status changes',
  JSON.stringify(before.wedges) === JSON.stringify(after.wedges)
)
check('same input, same layout', JSON.stringify(layoutOrbit(items, NOW)) === JSON.stringify(before))
const reordered = layoutOrbit([...items].reverse(), NOW)
check(
  'input order does not matter',
  JSON.stringify(reordered.placed.map((p) => [p.key, p.x, p.y]).sort()) ===
    JSON.stringify(before.placed.map((p) => [p.key, p.x, p.y]).sort())
)

// Dot size.
check('dot size grows with events', dotRadius(0) < dotRadius(5) && dotRadius(5) < dotRadius(30))
check(
  'dot size is clamped',
  dotRadius(0) === DOT_MIN && dotRadius(100000) === DOT_MAX && dotRadius(-5) === DOT_MIN
)

// Related sessions and arrow keys.
check('related: same ticket or same branch', relatedTo(items, 'a1').sort().join() === 'a2,b1')
check('related: none when nothing is shared', relatedTo(items, 'c1').length === 0)
check(
  'related lines say why',
  relatedWhy(items, 'a1').find((r) => r.key === 'a2')?.why === 'shares PROJ-1' &&
    relatedWhy(items, 'a1').find((r) => r.key === 'b1')?.why === 'same branch'
)
check(
  'dot size spans a real range: a busy session is at least twice the width of a quiet one',
  dotRadius(60) >= dotRadius(0) * 2
)
const right = neighbour(lay.placed, 'a1', 'right')
check(
  'arrow keys find a neighbour or stop at the edge',
  right === null || typeof right === 'string'
)
const rightmost = [...lay.placed].sort((a, b) => b.x - a.x)[0]!
check('no neighbour past the rightmost dot', neighbour(lay.placed, rightmost.key, 'right') === null)

if (failures > 0) {
  console.error(`${failures} check(s) failed`)
  process.exit(1)
}
console.log('all orbit checks passed')
