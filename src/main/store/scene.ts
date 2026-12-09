// A moving scene behind the chat, for a theme you made. It's data, not code:
// Claude (or you) picks layers from a fixed set and the app draws them
// (components/Backdrop.tsx), so nothing a model writes ever runs. Pure, no
// Node imports: the renderer and main both use it.

export const SCENE_LAYER_KINDS = [
  'gradient',
  'blobs',
  'stars',
  'snow',
  'rain',
  'waves',
  'grid',
  'grain',
  'sprites'
] as const
export type SceneLayerKind = (typeof SCENE_LAYER_KINDS)[number]

/** One layer. Fields a kind doesn't use are ignored. */
export interface SceneLayer {
  kind: SceneLayerKind
  /** #rrggbb. gradient and blobs use several; the others use the first. */
  colours: string[]
  /** Seconds for one loop of its movement. Lower is faster. */
  seconds: number
  /** How much of it: blobs and waves, a count; stars, snow, rain, a density. */
  amount: number
  /** 0–1. How strongly it shows. */
  opacity: number
  /** Degrees: the gradient's direction, or rain's slant. */
  angle: number
  /** sprites: ready-made pets by name. */
  pets?: PetId[]
  /** sprites: pixel art drawn by Claude or you. */
  sprites?: Sprite[]
  /** sprites: the colour of eyes and other details ('2' in a sprite). */
  ink?: string
}

/**
 * A little pixel-art creature, as rows of characters: '.' is empty, '1' is
 * its body colour (the layer's colours, one per walker), '2' is the ink
 * (eyes, mouth). Two frames make a walking step; drawn facing right.
 */
export interface Sprite {
  a: string[]
  b: string[]
}

export const MAX_SPRITE_SIZE = 16
const SPRITE_ROW = /^[.12]{1,16}$/

/** Original pets, 12 wide and 8 tall, facing right. */
export const PETS = {
  cat: {
    a: [
      '1........1.1',
      '1........111',
      '.1......1121',
      '..111111111.',
      '..111111111.',
      '..111111111.',
      '..1.1...1.1.',
      '..1.1...1.1.'
    ],
    b: [
      '.1.......1.1',
      '.1.......111',
      '..1.....1121',
      '..111111111.',
      '..111111111.',
      '..111111111.',
      '...1.1...1.1',
      '..1...1.1...'
    ]
  },
  crab: {
    a: [
      '1..........1',
      '11........11',
      '.1.1....1.1.',
      '..11111111..',
      '.1121111211.',
      '.1111111111.',
      '..1.1..1.1..',
      '.1..1..1..1.'
    ],
    b: [
      '11........11',
      '1..........1',
      '.1.1....1.1.',
      '..11111111..',
      '.1121111211.',
      '.1111111111.',
      '.1.1....1.1.',
      '1...1..1...1'
    ]
  },
  ghost: {
    a: [
      '...111111...',
      '..11111111..',
      '.1121111211.',
      '.1111111111.',
      '.1111221111.',
      '.1111111111.',
      '.1111111111.',
      '.1.11.11.11.'
    ],
    b: [
      '............',
      '...111111...',
      '..11111111..',
      '.1121111211.',
      '.1111111111.',
      '.1111221111.',
      '.1111111111.',
      '..11.11.11.1'
    ]
  },
  slime: {
    a: [
      '............',
      '....1111....',
      '..11111111..',
      '.1121111211.',
      '.1111111111.',
      '111111111111',
      '111111111111',
      '............'
    ],
    b: [
      '............',
      '............',
      '...111111...',
      '.1111111111.',
      '112111111211',
      '111111111111',
      '111111111111',
      '............'
    ]
  }
} as const satisfies Record<string, Sprite>
export type PetId = keyof typeof PETS
export const PET_IDS = Object.keys(PETS) as PetId[]

/** A sprite that's safe to draw: rows of '.', '1' and '2', at most 16 by 16. */
function sanitizeSprite(raw: unknown): Sprite | null {
  const r = raw as { a?: unknown; b?: unknown } | null
  const rows = (x: unknown): string[] | null =>
    Array.isArray(x) &&
    x.length > 0 &&
    x.length <= MAX_SPRITE_SIZE &&
    x.every((row) => typeof row === 'string' && SPRITE_ROW.test(row))
      ? (x as string[])
      : null
  const a = rows(r?.a)
  if (!a) return null
  return { a, b: rows(r?.b) ?? a }
}

export interface BackdropScene {
  layers: SceneLayer[]
}

export const MAX_SCENE_LAYERS = 4

const HEX = /^#[0-9a-f]{6}$/i

const clamp = (n: unknown, lo: number, hi: number, fallback: number): number =>
  typeof n === 'number' && Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : fallback

/** Each kind's own defaults and limits, so any input draws something sane. */
const LIMITS: Record<
  SceneLayerKind,
  { seconds: [number, number, number]; amount: [number, number, number] }
> = {
  gradient: { seconds: [6, 120, 30], amount: [1, 1, 1] },
  blobs: { seconds: [6, 120, 24], amount: [1, 6, 3] },
  stars: { seconds: [2, 20, 5], amount: [1, 10, 5] },
  snow: { seconds: [4, 60, 18], amount: [1, 10, 5] },
  rain: { seconds: [0.4, 6, 1.2], amount: [1, 10, 5] },
  waves: { seconds: [6, 60, 18], amount: [1, 4, 2] },
  grid: { seconds: [2, 30, 8], amount: [1, 1, 1] },
  grain: { seconds: [1, 1, 1], amount: [1, 1, 1] },
  sprites: { seconds: [10, 90, 40], amount: [1, 6, 3] }
}

/**
 * Any value to a scene that's safe to draw: known kinds only, colours that
 * are exact #rrggbb, every number held to its kind's range, at most four
 * layers. Null when nothing usable is left.
 */
export function sanitizeScene(raw: unknown): BackdropScene | null {
  const list = (raw as { layers?: unknown } | null)?.layers
  if (!Array.isArray(list)) return null
  const layers: SceneLayer[] = []
  for (const item of list) {
    const l = item as Record<string, unknown> | null
    const kind = l?.kind
    if (typeof kind !== 'string' || !(SCENE_LAYER_KINDS as readonly string[]).includes(kind))
      continue
    const k = kind as SceneLayerKind
    const colours = (Array.isArray(l?.colours) ? l.colours : [])
      .filter((c): c is string => typeof c === 'string' && HEX.test(c))
      .map((c) => c.toLowerCase())
      .slice(0, 5)
    if (colours.length === 0 && k !== 'grain') continue
    const lim = LIMITS[k]
    const layer: SceneLayer = {
      kind: k,
      colours,
      seconds: clamp(l?.seconds, lim.seconds[0], lim.seconds[1], lim.seconds[2]),
      amount: Math.round(clamp(l?.amount, lim.amount[0], lim.amount[1], lim.amount[2])),
      opacity: clamp(l?.opacity, 0.05, 1, 0.6),
      angle: clamp(l?.angle, -180, 360, k === 'rain' ? 12 : 135)
    }
    if (k === 'sprites') {
      const pets = (Array.isArray(l?.pets) ? l.pets : []).filter(
        (x): x is PetId => typeof x === 'string' && x in PETS
      )
      const sprites = (Array.isArray(l?.sprites) ? l.sprites : [])
        .map(sanitizeSprite)
        .filter((x): x is Sprite => x !== null)
        .slice(0, 4)
      // Nothing to walk: ready-made pets rather than an empty layer.
      if (pets.length) layer.pets = [...new Set(pets)].slice(0, 4)
      if (sprites.length) layer.sprites = sprites
      if (!pets.length && !sprites.length) layer.pets = [...PET_IDS]
      layer.ink = typeof l?.ink === 'string' && HEX.test(l.ink) ? l.ink.toLowerCase() : '#101010'
    }
    layers.push(layer)
    if (layers.length >= MAX_SCENE_LAYERS) break
  }
  return layers.length ? { layers } : null
}

/** What Claude made of a description (exec/themeDescribe.ts). */
export interface DescribedTheme {
  name: string
  isDark: boolean
  bg: string
  surface: string
  text: string
  accent: string
  scene: BackdropScene | null
}

export type DescribeThemeResult =
  { ok: true; theme: DescribedTheme; note?: string } | { ok: false; error: string }

/**
 * Ready-made scenes for a session's own background, drawn in the colours of
 * whatever theme is on, so they fit after a theme change too.
 */
export interface ScenePalette {
  accent: string
  /** Three more colours from the theme: its working, done and question colours. */
  second: string
  third: string
  fourth: string
  text: string
  /** The page colour: pets' eyes. */
  bg: string
}

export const SCENE_PRESETS = [
  { id: 'aurora', name: 'Aurora' },
  { id: 'starfield', name: 'Starfield' },
  { id: 'rain', name: 'Rain' },
  { id: 'snow', name: 'Snow' },
  { id: 'waves', name: 'Waves' },
  { id: 'synthwave', name: 'Synthwave' },
  { id: 'drift', name: 'Drift' },
  { id: 'pets', name: 'Pets' }
] as const
export type ScenePresetId = (typeof SCENE_PRESETS)[number]['id']

const layer = (
  kind: SceneLayerKind,
  colours: string[],
  seconds: number,
  amount: number,
  opacity: number,
  angle = 135
): SceneLayer => ({ kind, colours, seconds, amount, opacity, angle })

export function presetScene(id: ScenePresetId, p: ScenePalette): BackdropScene {
  const { accent: a, second: b, third: c, fourth: d, text: t } = p
  switch (id) {
    case 'aurora':
      return { layers: [layer('blobs', [a, b, c], 36, 4, 0.75), layer('stars', [t], 5, 3, 0.4)] }
    case 'starfield':
      return { layers: [layer('blobs', [a], 50, 1, 0.3), layer('stars', [t], 5, 7, 0.85)] }
    case 'rain':
      return {
        layers: [layer('gradient', [a, b], 40, 1, 0.25, 160), layer('rain', [t], 1.1, 5, 0.45, 12)]
      }
    case 'snow':
      return {
        layers: [layer('gradient', [b, a], 50, 1, 0.2, 180), layer('snow', [t], 20, 5, 0.7)]
      }
    case 'waves':
      return { layers: [layer('waves', [a, b, c], 20, 3, 0.6)] }
    case 'synthwave':
      return { layers: [layer('gradient', [d, a], 30, 1, 0.3, 180), layer('grid', [a], 6, 1, 0.7)] }
    case 'pets':
      return {
        layers: [
          layer('stars', [t], 6, 2, 0.35),
          { ...layer('sprites', [a, c, d, b], 45, 4, 0.95), pets: [...PET_IDS], ink: p.bg }
        ]
      }
    case 'drift':
      return {
        layers: [layer('gradient', [a, b, c, d], 40, 1, 0.6, 120), layer('grain', [], 1, 1, 0.25)]
      }
  }
}

/** A session's own background, instead of its theme's. Absent: the theme's. */
export type SessionBackdrop = (
  | { kind: 'none' }
  | { kind: 'preset'; id: ScenePresetId }
  | { kind: 'scene'; scene: BackdropScene; label: string }
) & {
  /** 0–0.95: how much of the theme's background lies over it. */
  dim?: number
}

/** Any value to a session background that's safe to keep, or null for "the theme's". */
export function sanitizeSessionBackdrop(raw: unknown): SessionBackdrop | null {
  const r = raw as Record<string, unknown> | null
  if (!r || typeof r !== 'object') return null
  const dim =
    typeof r.dim === 'number' && Number.isFinite(r.dim)
      ? { dim: Math.min(0.95, Math.max(0, r.dim)) }
      : {}
  if (r.kind === 'none') return { kind: 'none', ...dim }
  if (r.kind === 'preset' && SCENE_PRESETS.some((p) => p.id === r.id))
    return { kind: 'preset', id: r.id as ScenePresetId, ...dim }
  if (r.kind === 'scene') {
    const scene = sanitizeScene(r.scene)
    if (!scene) return null
    const label = typeof r.label === 'string' ? r.label.trim().slice(0, 80) : ''
    return { kind: 'scene', scene, label: label || 'Described', ...dim }
  }
  return null
}

/** What Claude made of a description of a background alone (exec/themeDescribe.ts). */
export type DescribeSceneResult =
  { ok: true; scene: BackdropScene; note?: string } | { ok: false; error: string }

/** Claude's one line on what it couldn't draw, kept short and plain. */
export function sceneNote(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined
  const t = raw.replace(/\s+/g, ' ').trim()
  return t ? t.slice(0, 200) : undefined
}
