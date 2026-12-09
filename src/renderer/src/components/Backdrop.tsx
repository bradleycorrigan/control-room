import { useMemo } from 'react'
import {
  PETS,
  presetScene,
  type BackdropScene,
  type Sprite,
  type SceneLayer,
  type ScenePresetId,
  type SessionBackdrop
} from '../../../main/store/scene'
import { useActiveBackdrop, useActiveThemeId } from '../theme/ThemeProvider'
import { themePalette } from '../theme/scenePalette'
import './backdrop.css'

// A moving scene behind the chat, from a theme you made. Every layer is drawn
// here from data (store/scene.ts has the kinds and their limits): shapes are
// SVG tiles this file writes, and all movement is CSS transforms, so it runs
// on the compositor and never repaints the conversation. Still when the theme
// says so or macOS has Reduce motion on.

/** A small seeded random, so a scene looks the same every time it's drawn. */
function seeded(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const svgUrl = (svg: string): string => `url("data:image/svg+xml,${encodeURIComponent(svg)}")`

/** A square tile of dots (stars, snow) or streaks (rain), in one colour. */
function particleTile(
  kind: 'stars' | 'snow' | 'rain',
  colour: string,
  amount: number,
  size: number,
  seed: number
): string {
  const rand = seeded(seed)
  const per = { stars: 10, snow: 7, rain: 9 }[kind] * amount
  const marks: string[] = []
  for (let i = 0; i < per; i++) {
    const x = (rand() * size).toFixed(1)
    const y = (rand() * size).toFixed(1)
    if (kind === 'rain') {
      const len = (10 + rand() * 18).toFixed(1)
      marks.push(
        `<line x1="${x}" y1="${y}" x2="${x}" y2="${(Number(y) + Number(len)).toFixed(1)}" stroke="${colour}" stroke-width="1" stroke-linecap="round" opacity="${(0.4 + rand() * 0.6).toFixed(2)}"/>`
      )
    } else {
      const r = kind === 'stars' ? 0.4 + rand() * 1.1 : 1 + rand() * 2.2
      marks.push(
        `<circle cx="${x}" cy="${y}" r="${r.toFixed(2)}" fill="${colour}" opacity="${(0.5 + rand() * 0.5).toFixed(2)}"/>`
      )
    }
  }
  return svgUrl(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}">${marks.join('')}</svg>`
  )
}

const WAVE_W = 1200
function waveTile(colour: string, row: number): string {
  const h = 160
  const amp = 14 + row * 6
  const mid = 60 + row * 18
  // Two whole swells per tile, so the tile repeats without a seam.
  const d = `M0 ${mid} C ${WAVE_W * 0.125} ${mid - amp}, ${WAVE_W * 0.375} ${mid + amp}, ${WAVE_W / 2} ${mid} S ${WAVE_W * 0.875} ${mid - amp}, ${WAVE_W} ${mid} V ${h} H 0 Z`
  return svgUrl(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${WAVE_W}" height="${h}"><path d="${d}" fill="${colour}"/></svg>`
  )
}

const GRAIN = svgUrl(
  `<svg xmlns="http://www.w3.org/2000/svg" width="240" height="240"><filter id="n"><feTurbulence type="fractalNoise" baseFrequency="0.85" numOctaves="2" stitchTiles="stitch"/><feColorMatrix values="0 0 0 0 0.5 0 0 0 0 0.5 0 0 0 0 0.5 0 0 0 0.6 0"/></filter><rect width="100%" height="100%" filter="url(#n)"/></svg>`
)

type Vars = React.CSSProperties & Record<`--${string}`, string>

/** Screen pixels per sprite pixel: a 12×8 pet is 48×32. */
const SPRITE_PX = 4

/** One frame of a sprite as an SVG of squares: '1' body, '2' ink. */
function spriteFrame(rows: string[], body: string, ink: string): string {
  const w = Math.max(...rows.map((r) => r.length))
  const rects: string[] = []
  rows.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      const ch = row[x]
      if (ch === '1' || ch === '2')
        rects.push(
          `<rect x="${x}" y="${y}" width="1" height="1" fill="${ch === '1' ? body : ink}"/>`
        )
    }
  })
  return svgUrl(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${rows.length}" width="${w * SPRITE_PX}" height="${rows.length * SPRITE_PX}" shape-rendering="crispEdges">${rects.join('')}</svg>`
  )
}

/**
 * Movement goes in steps, this many a second, not at the display's own rate
 * (120 on a ProMotion screen). Each step makes the compositor redraw the
 * window; ambient movement reads the same at a fifth of the work.
 */
const STEPS_PER_SECOND = 24
const steps = (seconds: number, perSecond = STEPS_PER_SECOND): string =>
  String(Math.max(2, Math.round(seconds * perSecond)))

function Layer({ layer, index }: { layer: SceneLayer; index: number }): React.JSX.Element {
  const { kind, colours, seconds, amount, opacity, angle } = layer
  const first = colours[0]
  const base: Vars = {
    opacity,
    '--scene-seconds': `${seconds}s`,
    '--scene-steps': steps(seconds)
  }

  if (kind === 'gradient') {
    const stops = [...colours, colours[0]].join(', ')
    return (
      <div
        className="cr-scene-gradient"
        style={
          {
            ...base,
            '--scene-steps': steps(seconds, 12),
            backgroundImage: `linear-gradient(${angle}deg, ${stops})`
          } as Vars
        }
      />
    )
  }

  if (kind === 'blobs') {
    const rand = seeded(1000 + index)
    return (
      <div className="cr-scene-layer" style={{ opacity }}>
        {Array.from({ length: amount }, (_, i) => {
          const c = colours[i % colours.length]
          // Drawn at a quarter of its size and scaled up four times: a soft
          // glow looks the same, and the compositor moves a sixteenth of the
          // pixels. The box sits so its centre is where the full one's was.
          const left = rand() * 80 - 10
          const top = rand() * 70 - 10
          const w = 35 + rand() * 25
          const h = 35 + rand() * 25
          const duration = seconds * (0.75 + rand() * 0.5)
          const style: Vars = {
            left: `calc(${left.toFixed(1)}% + ${((w * 3) / 8).toFixed(1)}vmax)`,
            top: `calc(${top.toFixed(1)}% + ${((h * 3) / 8).toFixed(1)}vmax)`,
            width: `${(w / 4).toFixed(1)}vmax`,
            height: `${(h / 4).toFixed(1)}vmax`,
            backgroundImage: `radial-gradient(closest-side, ${c}, transparent)`,
            '--scene-dx': `${(rand() * 30 - 15).toFixed(0)}vmax`,
            '--scene-dy': `${(rand() * 24 - 12).toFixed(0)}vmax`,
            '--scene-steps': steps(duration, 12),
            animationDuration: `${duration.toFixed(1)}s`,
            animationDelay: `${(-rand() * seconds).toFixed(1)}s`
          }
          return <div key={i} className="cr-scene-blob" style={style} />
        })}
      </div>
    )
  }

  if (kind === 'stars') {
    return (
      <div className="cr-scene-layer" style={base}>
        {[0, 1].map((i) => (
          <div
            key={i}
            className="cr-scene-tile cr-scene-twinkle"
            style={
              {
                backgroundImage: particleTile('stars', first, amount, 360, 2000 + index * 7 + i),
                '--scene-steps': steps(seconds, 8),
                animationDelay: `${(-seconds * i) / 2}s`
              } as Vars
            }
          />
        ))}
      </div>
    )
  }

  if (kind === 'snow' || kind === 'rain') {
    // Two sheets at different speeds and sizes read as depth.
    return (
      <div
        className="cr-scene-layer cr-scene-slant"
        style={{ ...base, '--scene-angle': `${kind === 'rain' ? angle : 0}deg` } as Vars}
      >
        {[
          { size: 320, speed: 1 },
          { size: 220, speed: 1.6 }
        ].map(({ size, speed }, i) => {
          const style: Vars = {
            backgroundImage: particleTile(kind, first, amount, size, 3000 + index * 7 + i),
            '--scene-tile': `${size}px`,
            '--scene-steps': steps(seconds * speed),
            animationDuration: `${(seconds * speed).toFixed(2)}s`,
            opacity: i === 0 ? 1 : 0.6
          }
          return <div key={i} className="cr-scene-fall" style={style} />
        })}
      </div>
    )
  }

  if (kind === 'waves') {
    return (
      <div className="cr-scene-layer" style={{ opacity }}>
        {Array.from({ length: amount }, (_, row) => {
          const style: Vars = {
            backgroundImage: waveTile(colours[row % colours.length], row),
            bottom: `${-row * 24}px`,
            '--scene-wave': `${WAVE_W}px`,
            '--scene-steps': steps(seconds * (1 + row * 0.35)),
            animationDuration: `${(seconds * (1 + row * 0.35)).toFixed(1)}s`,
            opacity: (0.5 + 0.5 / (row + 1)).toFixed(2)
          }
          return <div key={row} className="cr-scene-wave" style={style} />
        })}
      </div>
    )
  }

  if (kind === 'grid') {
    return (
      <div className="cr-scene-grid-wrap" style={{ opacity }}>
        <div className="cr-scene-grid-plane">
          <div
            className="cr-scene-grid"
            style={
              {
                '--scene-seconds': `${seconds}s`,
                '--scene-steps': steps(seconds),
                backgroundImage: `linear-gradient(${first} 1px, transparent 1px), linear-gradient(90deg, ${first} 1px, transparent 1px)`
              } as Vars
            }
          />
        </div>
      </div>
    )
  }

  if (kind === 'sprites') {
    // Walkers cross one by one, each a pet in turn, a body colour in turn,
    // every other one walking the other way.
    const rand = seeded(5000 + index)
    const kinds: Sprite[] = [
      ...(layer.sprites ?? []),
      ...(layer.pets ?? []).map((id) => PETS[id] as Sprite)
    ]
    // store/scene.ts always sets ink on a sprites layer; black only if it's missing.
    const ink = layer.ink ?? 'black'
    return (
      <div className="cr-scene-layer" style={{ opacity }}>
        {Array.from({ length: amount }, (_, i) => {
          const sprite = kinds[i % kinds.length]
          const body = colours[i % colours.length]
          const w = Math.max(...sprite.a.map((r) => r.length)) * SPRITE_PX
          const h = sprite.a.length * SPRITE_PX
          const crossing = seconds * (0.8 + rand() * 0.5)
          const style: Vars = {
            '--walker-w': `${w}px`,
            '--walker-h': `${h}px`,
            '--walk-row': `${Math.round(rand() * 3) * 10}px`,
            '--scene-steps': steps(crossing, 12),
            animationDuration: `${crossing.toFixed(1)}s`,
            animationDelay: `${(-rand() * crossing).toFixed(1)}s`,
            animationDirection: i % 2 ? 'reverse' : 'normal'
          }
          return (
            <div key={i} className="cr-scene-walk" style={style}>
              <div className="cr-scene-walker" data-flip={i % 2 ? true : undefined}>
                <div
                  className="cr-scene-frame cr-scene-frame--a"
                  style={{ backgroundImage: spriteFrame(sprite.a, body, ink) }}
                />
                <div
                  className="cr-scene-frame cr-scene-frame--b"
                  style={{ backgroundImage: spriteFrame(sprite.b, body, ink) }}
                />
              </div>
            </div>
          )
        })}
      </div>
    )
  }

  return <div className="cr-scene-tile" style={{ opacity, backgroundImage: GRAIN }} />
}

export function Backdrop({
  scene,
  dim,
  motion
}: {
  scene: BackdropScene
  /** 0–0.95: how much of the theme's background lies over the scene. */
  dim: number
  motion: boolean
}): React.JSX.Element {
  const layers = useMemo(
    () =>
      scene.layers.map((layer, i) => <Layer key={`${i}-${layer.kind}`} layer={layer} index={i} />),
    [scene]
  )
  return (
    <div className="cr-backdrop" aria-hidden="true" data-backdrop data-still={!motion || undefined}>
      {layers}
      <div className="cr-backdrop-fade" style={{ opacity: dim }} />
    </div>
  )
}

/** A ready-made scene in the colours of the theme on screen. */
function usePresetScene(id: ScenePresetId): BackdropScene {
  const themeId = useActiveThemeId()
  return useMemo(() => presetScene(id, themePalette(themeId)), [id, themeId])
}

const SESSION_DIM = 0.6

function PresetBackdrop({ id, dim }: { id: ScenePresetId; dim: number }): React.JSX.Element {
  const scene = usePresetScene(id)
  return <Backdrop scene={scene} dim={dim} motion />
}

/**
 * The scene behind a chat: the session's own background when it has one
 * (None shows nothing), else the current theme's, if it has one.
 */
export function ActiveBackdrop({
  session
}: {
  session?: SessionBackdrop | null
}): React.JSX.Element | null {
  const active = useActiveBackdrop()
  if (session) {
    const dim = session.dim ?? SESSION_DIM
    if (session.kind === 'none') return null
    if (session.kind === 'preset') return <PresetBackdrop id={session.id} dim={dim} />
    return <Backdrop scene={session.scene} dim={dim} motion />
  }
  if (!active?.scene) return null
  return <Backdrop scene={active.scene} dim={active.dim} motion={active.motion} />
}
