// Checks for Home's grid layout and text rules (src/main/homeGrid.ts, homeText.ts).
// Run: npx tsx scripts/verify-home-phase2.ts

import {
  addWidget,
  applyPreset,
  freeSpot,
  GRID_COLS,
  moveWidget,
  normalizeGrid,
  overlaps,
  PRESETS,
  removeWidget,
  resizeWidget,
  WIDGETS,
  type HomeWidget
} from '../src/main/homeGrid'
import {
  lineAt,
  parseAsk,
  slashHint,
  termHeader,
  termLeader,
  termMarker,
  termRule
} from '../src/main/homeText'

let failures = 0
function check(name: string, ok: boolean, detail = ''): void {
  if (!ok) failures++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : ` - ${detail}`}`)
}
const anyOverlap = (ws: HomeWidget[]): boolean =>
  ws.some((a, i) => ws.slice(i + 1).some((b) => overlaps(a, b)))

// Placement
{
  let ws: HomeWidget[] = []
  ws = addWidget(ws, 'today', 'a')
  check('first widget lands top left', ws[0].x === 0 && ws[0].y === 0)
  ws = addWidget(ws, 'notes', 'b')
  check('the second sits beside it', ws[1].x === 2 && ws[1].y === 0, JSON.stringify(ws[1]))
  ws = addWidget(ws, 'needs', 'c')
  check(
    'the third goes under the shorter one',
    ws[2].y === WIDGETS.notes.h && ws[2].x === 2,
    JSON.stringify(ws[2])
  )
  check('no overlaps after adding', !anyOverlap(ws))
  check('freeSpot on an empty grid is 0,0', JSON.stringify(freeSpot([], 2, 2)) === '{"x":0,"y":0}')
  check('remove drops the widget', removeWidget(ws, 'b').length === 2)
}

// Collisions
{
  const ws = applyPreset(PRESETS[0])
  const moved = moveWidget(ws, 'planner-1', 2, 0)
  check('dropping on another widget pushes it down, never overlaps', !anyOverlap(moved))
  const chief = moved.find((w) => w.kind === 'chief')!
  check('the pushed widget sits below the moved one', chief.y >= 3, JSON.stringify(chief))
  const edge = moveWidget(ws, 'planner-0', 9, -3)
  const t = edge.find((w) => w.id === 'planner-0')!
  check('a move is kept inside the grid', t.x === GRID_COLS - t.w && t.y === 0, JSON.stringify(t))
  const small = resizeWidget(ws, 'planner-2', 1, 1)
  const c = small.find((w) => w.kind === 'chief')!
  check(
    'resize stops at the widget’s minimum',
    c.w === WIDGETS.chief.minW && c.h === WIDGETS.chief.minH
  )
  const wide = resizeWidget(ws, 'planner-0', 4, 5)
  check('growing into a neighbour pushes it down', !anyOverlap(wide))
  const over = resizeWidget(ws, 'planner-2', 9, 4)
  check('resize stops at the grid edge', over.find((w) => w.kind === 'chief')!.w === 2)
}

// Presets and saved data
{
  for (const p of PRESETS) {
    const ws = applyPreset(p)
    check(
      `${p.label} preset has no overlaps and fits`,
      !anyOverlap(ws) && ws.every((w) => w.x + w.w <= GRID_COLS)
    )
  }
  check(
    'Planner is today, notes, chief',
    applyPreset(PRESETS[0])
      .map((w) => w.kind)
      .join() === 'today,notes,chief'
  )
  check(
    'Triage is needs, working, chief',
    applyPreset(PRESETS[1])
      .map((w) => w.kind)
      .join() === 'needs,working,chief'
  )
  const n = normalizeGrid(
    [
      { id: 'a', kind: 'today', x: 3, y: 0, w: 4, h: 1 },
      { id: 'b', kind: 'nope' },
      { kind: 'notes' },
      null,
      { id: 'c', kind: 'cycle', x: 0, y: 0, w: 2, h: 3 }
    ],
    (k) => k !== 'cycle'
  )
  check('bad and unavailable saved widgets are dropped', n.length === 1 && n[0].id === 'a')
  check(
    'a saved widget is clamped to the grid',
    n[0].x + n[0].w <= GRID_COLS && n[0].h >= WIDGETS.today.minH,
    JSON.stringify(n[0])
  )
  check(
    'a saved value that is not a list is an empty grid',
    normalizeGrid('x', () => true).length === 0
  )
}

// /ask
{
  check('/ask with a question parses', parseAsk('/ask what is waiting?') === 'what is waiting?')
  check(
    '/ask with nothing after it is not a question',
    parseAsk('/ask ') === null && parseAsk('/ask') === null
  )
  check(
    'a plain line is not /ask',
    parseAsk('ask the vendor') === null && parseAsk('see /ask later') === null
  )
  check('indented /ask still parses', parseAsk('  /ask tell Sam') === 'tell Sam')
  check('a bare / offers the hint', slashHint('/') === '/ask a question about your sessions')
  check('/as offers the hint', slashHint('/as') !== null)
  check(
    '/ask followed by a space no longer hints',
    slashHint('/ask ') === null && slashHint('/ask x') === null
  )
  check('other text has no hint', slashHint('hello') === null && slashHint('') === null)
  const text = 'one\n/ask what now\nthree'
  const at = lineAt(text, 'one\n/ask what now'.length)
  check(
    'lineAt finds the caret’s line',
    at.line === '/ask what now' && at.start === 4,
    JSON.stringify(at)
  )
  check('lineAt at the start', lineAt('abc\ndef', 0).line === 'abc')
}

// Terminal text
{
  const d = new Date(2026, 11, 16)
  const h = termHeader(d, 60)
  check('header names the day', h.startsWith('── wed 16 dec ─'), h)
  check('header ends with the copy hint', h.endsWith('[c] copy for standup'))
  check('header fills the width', h.length === 60, String(h.length))
  check(
    'a rule fills the width',
    termRule('NOTES', 40).length === 40 && termRule('NOTES', 40).startsWith('── NOTES ─')
  )
  check(
    'markers: open, ticked, running',
    termMarker(false, null) === '[ ]' &&
      termMarker(true, 'done') === '[x]' &&
      termMarker(false, 'working') === '[●]'
  )
  const l = termLeader('Answer the schema question', 'needs you', 50)
  check('leader ends with the word', l.endsWith(' needs you'), l)
  check('leader has dots between', /·{2,}/.test(l))
  check('leader fits the width', l.length <= 50, String(l.length))
  const long = termLeader('x'.repeat(100), 'working', 40)
  check(
    'a long line is cut with an ellipsis and keeps its word',
    long.length <= 40 && long.includes('…') && long.endsWith('working'),
    long
  )
  check('no word means no dots', termLeader('Plain', '', 30) === 'Plain')
}

console.log(failures === 0 ? '\nAll Home phase 2 checks passed.' : `\n${failures} check(s) failed.`)
process.exit(failures === 0 ? 0 : 1)
