// Checks the moving-scene data (src/main/store/scene.ts) and the reading of
// Claude's answer to "Describe a theme" (src/main/exec/themeDescribe.ts):
// only known layer kinds and exact colours get through, numbers stay in range.
//
// Run: npx tsx scripts/verify-theme-scene.ts

import {
  PETS,
  SCENE_PRESETS,
  presetScene,
  sanitizeScene,
  sanitizeSessionBackdrop
} from '../src/main/store/scene'
import {
  describeSceneSchema,
  describeThemeSchema,
  parseDescribedScene,
  parseDescribedTheme
} from '../src/main/exec/themeDescribe'

let failures = 0
function check(name: string, ok: boolean, detail = ''): void {
  if (ok) console.log(`ok   ${name}`)
  else {
    failures++
    console.error(`FAIL ${name}${detail ? ` — ${detail}` : ''}`)
  }
}

check('nothing usable is no scene', sanitizeScene(null) === null && sanitizeScene({}) === null)
check(
  'an unknown kind is dropped',
  sanitizeScene({ layers: [{ kind: 'script', colours: ['#ffffff'] }] }) === null
)
let scene = sanitizeScene({
  layers: [
    { kind: 'rain', colours: ['#AABBCC', 'red', 'url(x)'], seconds: 999, amount: -4, opacity: 9 },
    { kind: 'grain' },
    { kind: 'stars', colours: ['#ffffff'] },
    { kind: 'snow', colours: ['#ffffff'] },
    { kind: 'waves', colours: ['#ffffff'] }
  ]
})
const rain = scene?.layers[0]
check(
  'colours must be exact #rrggbb, lower-cased',
  JSON.stringify(rain?.colours) === JSON.stringify(['#aabbcc']),
  JSON.stringify(rain?.colours)
)
check(
  "numbers are held to the kind's range",
  rain?.seconds === 6 && rain?.amount === 1 && rain?.opacity === 1,
  JSON.stringify(rain)
)
check('grain needs no colour', scene?.layers[1]?.kind === 'grain')
check('at most four layers', scene?.layers.length === 4, String(scene?.layers.length))
scene = sanitizeScene({ layers: [{ kind: 'blobs', colours: ['#000000'], seconds: 'fast' }] })
check('a missing number gets the default', scene?.layers[0]?.seconds === 24)

const answer = (structured: unknown): string =>
  JSON.stringify({ type: 'result', is_error: false, structured_output: structured })
const good = {
  name: '"Rainy Night"',
  isDark: true,
  bg: '#101828',
  surface: '#1A2438',
  text: '#e6ecf5',
  accent: '#5ee0b0',
  scene: { layers: [{ kind: 'rain', colours: ['#8899aa'], seconds: 1, opacity: 0.5 }] }
}
let parsed = parseDescribedTheme(answer(good))
check(
  'a good answer becomes a theme, quotes out of its name, colours lower-cased',
  parsed.ok &&
    parsed.theme.name === 'Rainy Night' &&
    parsed.theme.surface === '#1a2438' &&
    parsed.theme.scene?.layers[0]?.kind === 'rain',
  JSON.stringify(parsed)
)
parsed = parseDescribedTheme(answer({ ...good, accent: 'teal' }))
check('a colour that is not #rrggbb is refused', !parsed.ok)
parsed = parseDescribedTheme(answer({ ...good, scene: { layers: [{ kind: 'video' }] } }))
check(
  'a theme with no usable scene still comes back, without one',
  parsed.ok && !parsed.theme.scene
)
check('unreadable output is an error', !parseDescribedTheme('not json').ok)
check(
  'an error from Claude is passed on',
  (() => {
    const r = parseDescribedTheme(JSON.stringify({ is_error: true, result: 'Rate limited' }))
    return !r.ok && r.error === 'Rate limited'
  })()
)
check('the schema is JSON', Boolean(JSON.parse(describeThemeSchema()).properties.scene))

const palette = {
  accent: '#7aa2f7',
  second: '#7dcfff',
  third: '#9ece6a',
  fourth: '#e0af68',
  text: '#c0caf5',
  bg: '#0c0c11'
}
check(
  'every ready-made scene survives the same checks as a described one',
  SCENE_PRESETS.every((p) => {
    const scene = presetScene(p.id, palette)
    return JSON.stringify(sanitizeScene(scene)) === JSON.stringify(scene)
  })
)
check(
  'a session background keeps only what the app can draw',
  sanitizeSessionBackdrop({ kind: 'preset', id: 'rain', dim: 3 })?.dim === 0.95 &&
    sanitizeSessionBackdrop({ kind: 'preset', id: 'lava' }) === null &&
    sanitizeSessionBackdrop({ kind: 'none' })?.kind === 'none' &&
    sanitizeSessionBackdrop({ kind: 'scene', scene: { layers: [] } }) === null &&
    sanitizeSessionBackdrop('anything') === null
)
const sceneOnly = parseDescribedScene(
  answer({ layers: [{ kind: 'snow', colours: ['#ffffff'], seconds: 20, opacity: 0.6 }] })
)
check(
  'a background described alone comes back as a scene',
  sceneOnly.ok && sceneOnly.scene.layers[0]?.kind === 'snow',
  JSON.stringify(sceneOnly)
)
check(
  'a background with nothing drawable is an error, not an empty scene',
  !parseDescribedScene(answer({ layers: [{ kind: 'video' }] })).ok
)
check(
  'the background-only schema asks for layers and no colours of its own',
  (() => {
    const props = JSON.parse(describeSceneSchema()).properties
    return Boolean(props.layers) && !props.bg
  })()
)

check(
  'every ready-made pet is a valid sprite, both frames the same size',
  Object.values(PETS).every(
    (p) => p.a.length === p.b.length && [...p.a, ...p.b].every((r) => /^[.12]{12}$/.test(r))
  )
)
{
  const sprites = sanitizeScene({
    layers: [
      {
        kind: 'sprites',
        colours: ['#ff8800'],
        pets: ['cat', 'dragon'],
        sprites: [{ a: ['.11.', '1221'] }, { a: ['<svg>'] }, { a: Array(17).fill('1') }],
        ink: 'black',
        seconds: 40,
        opacity: 0.9
      }
    ]
  })?.layers[0]
  check(
    'sprites keep known pets and safe pixel rows only; a missing step frame repeats the first',
    JSON.stringify(sprites?.pets) === '["cat"]' &&
      sprites?.sprites?.length === 1 &&
      JSON.stringify(sprites?.sprites?.[0].b) === '[".11.","1221"]' &&
      sprites?.ink === '#101010',
    JSON.stringify(sprites)
  )
  const empty = sanitizeScene({ layers: [{ kind: 'sprites', colours: ['#ff8800'] }] })?.layers[0]
  check(
    'a sprites layer with nothing to draw walks the ready-made pets',
    (empty?.pets?.length ?? 0) === 4
  )
}
const noted = parseDescribedScene(
  answer({
    layers: [{ kind: 'snow', colours: ['#ffffff'], seconds: 20, opacity: 0.6 }],
    note: '  No   dragons. '
  })
)
check(
  "Claude's note on what it left out comes back, tidied",
  noted.ok && noted.note === 'No dragons.',
  JSON.stringify(noted)
)

if (failures) {
  console.error(`${failures} check(s) failed`)
  process.exit(1)
}
console.log('All checks passed')
