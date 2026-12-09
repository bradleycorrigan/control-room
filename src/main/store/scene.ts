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
  'grain'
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
  grain: { seconds: [1, 1, 1], amount: [1, 1, 1] }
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
    layers.push({
      kind: k,
      colours,
      seconds: clamp(l?.seconds, lim.seconds[0], lim.seconds[1], lim.seconds[2]),
      amount: Math.round(clamp(l?.amount, lim.amount[0], lim.amount[1], lim.amount[2])),
      opacity: clamp(l?.opacity, 0.05, 1, 0.6),
      angle: clamp(l?.angle, -180, 360, k === 'rain' ? 12 : 135)
    })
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

export type DescribeThemeResult = { ok: true; theme: DescribedTheme } | { ok: false; error: string }
