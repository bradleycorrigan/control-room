import { useMemo } from 'react'
import type { BackdropScene, SceneLayer } from '../../../main/store/scene'
import { useActiveBackdrop } from '../theme/ThemeProvider'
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

function Layer({ layer, index }: { layer: SceneLayer; index: number }): React.JSX.Element {
  const { kind, colours, seconds, amount, opacity, angle } = layer
  const first = colours[0]
  const base: Vars = { opacity, '--scene-seconds': `${seconds}s` }

  if (kind === 'gradient') {
    const stops = [...colours, colours[0]].join(', ')
    return (
      <div
        className="cr-scene-gradient"
        style={{ ...base, backgroundImage: `linear-gradient(${angle}deg, ${stops})` }}
      />
    )
  }

  if (kind === 'blobs') {
    const rand = seeded(1000 + index)
    return (
      <div className="cr-scene-layer" style={{ opacity }}>
        {Array.from({ length: amount }, (_, i) => {
          const c = colours[i % colours.length]
          const style: Vars = {
            left: `${(rand() * 80 - 10).toFixed(1)}%`,
            top: `${(rand() * 70 - 10).toFixed(1)}%`,
            width: `${(35 + rand() * 25).toFixed(0)}vmax`,
            height: `${(35 + rand() * 25).toFixed(0)}vmax`,
            backgroundImage: `radial-gradient(closest-side, ${c}, transparent)`,
            '--scene-dx': `${(rand() * 30 - 15).toFixed(0)}vmax`,
            '--scene-dy': `${(rand() * 24 - 12).toFixed(0)}vmax`,
            animationDuration: `${(seconds * (0.75 + rand() * 0.5)).toFixed(1)}s`,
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
            style={{
              backgroundImage: particleTile('stars', first, amount, 360, 2000 + index * 7 + i),
              animationDelay: `${(-seconds * i) / 2}s`
            }}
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
                backgroundImage: `linear-gradient(${first} 1px, transparent 1px), linear-gradient(90deg, ${first} 1px, transparent 1px)`
              } as Vars
            }
          />
        </div>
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

/** The current theme's scene, if it has one, for the chat view. */
export function ActiveBackdrop(): React.JSX.Element | null {
  const active = useActiveBackdrop()
  if (!active?.scene) return null
  return <Backdrop scene={active.scene} dim={active.dim} motion={active.motion} />
}
