import type { SessionStatus } from '../../../main/store/types'

// The maths behind Orbit. Pure, so scripts/verify-orbit.ts can run it as it is.
//
// The map is a circle in a square of side 2 * VIEW. Three rings run out from
// the centre: the inner one holds sessions that need you, the middle one
// sessions that are working, the outer one the quiet ones. Each project owns a
// wedge. A session sits in the cell where its ring meets its project's wedge.

/** Half the side of the map's square, in map units. */
export const VIEW = 680
/** The outer edge of the outermost ring. */
export const RADIUS = 500
/** Where the project names sit, just outside the rim. */
export const LABEL_RADIUS = 530

export type Ring = 'needs' | 'working' | 'quiet'
export const RINGS: Ring[] = ['needs', 'working', 'quiet']

export const RING_WORDS: Record<Ring, string> = {
  needs: 'Needs you',
  working: 'Working',
  quiet: 'Quiet'
}

/** Each ring's band, from its inner to its outer edge, as a share of RADIUS. */
const BANDS: Record<Ring, [number, number]> = {
  needs: [0.13, 0.4],
  working: [0.44, 0.7],
  quiet: [0.74, 0.97]
}

/** The edge between two rings, for drawing: the gap's middle, as a share of RADIUS. */
export const RING_EDGES = [0.42, 0.72, 0.99]

export const DOT_MIN = 9
export const DOT_MAX = 19
/** Events in the last hour at which a dot reaches its full size. */
export const BUSY_AT = 40

/** How much a session needs you: asking or failed is the inner ring. */
export function ringOf(status: SessionStatus): Ring {
  if (status === 'needs_attention' || status === 'errored') return 'needs'
  if (status === 'working' || status === 'shell') return 'working'
  return 'quiet'
}

/** Dot radius from the events in the last hour: more events, bigger, within a range. */
export function dotRadius(events: number): number {
  const share = Math.min(1, Math.log2(1 + Math.max(0, events)) / Math.log2(1 + BUSY_AT))
  return DOT_MIN + (DOT_MAX - DOT_MIN) * share
}

export interface OrbitInput {
  key: string
  projectId: string
  status: SessionStatus
  title: string
  /** Events in the last hour. */
  events: number
  /** Linked ticket, when there is one. */
  ticketKey?: string | null
  /** The session's own branch. Left out for sessions that run in the shared checkout. */
  branch?: string | null
}

export interface Wedge {
  projectId: string
  /** Degrees, 0 at the top, running clockwise. */
  start: number
  end: number
}

export interface Placed {
  key: string
  projectId: string
  ring: Ring
  /** Map units from the centre. */
  x: number
  y: number
  r: number
  /** Whether the title fits beside the dot without touching another dot or title. */
  label: boolean
  /** Which side of the dot the title sits on. */
  side: 'left' | 'right'
}

export interface OrbitLayout {
  wedges: Wedge[]
  placed: Placed[]
}

const WEDGE_GAP_DEG = 3
const CELL_PAD_DEG = 2.5
/** Space a dot needs on every side, so two never touch. */
const DOT_ROOM = DOT_MAX * 2 + 4
const MAX_TRACKS = 4

function point(angleDeg: number, radius: number): { x: number; y: number } {
  const a = ((angleDeg - 90) * Math.PI) / 180
  return { x: radius * Math.cos(a), y: radius * Math.sin(a) }
}

/** The angle a point sits at, in the same terms as a wedge. */
export function angleOf(x: number, y: number): number {
  const deg = (Math.atan2(y, x) * 180) / Math.PI + 90
  return (deg + 360) % 360
}

/**
 * One wedge per project, widest where there are most sessions. Projects run in
 * id order, so a session changing status never moves a wedge: only a session
 * arriving or leaving does.
 */
export function layoutWedges(counts: Map<string, number>): Wedge[] {
  const ids = [...counts.keys()].sort()
  if (ids.length === 0) return []
  const weights = ids.map((id) => Math.max(1, counts.get(id) ?? 0))
  const total = weights.reduce((a, b) => a + b, 0)
  const gap = ids.length > 1 ? WEDGE_GAP_DEG : 0
  const usable = 360 - gap * ids.length
  let at = 0
  return ids.map((projectId, i) => {
    const span = (weights[i]! / total) * usable
    const wedge = { projectId, start: at + gap / 2, end: at + gap / 2 + span }
    at += span + gap
    return wedge
  })
}

/**
 * Spread n sessions across one cell. Sessions sort by key, then fill tracks
 * (arcs at different distances) in turn, each track spaced evenly along its
 * arc, so the same sessions always land in the same places.
 */
function placeCell(
  items: OrbitInput[],
  wedge: Wedge,
  ring: Ring,
  radiusFor: (i: OrbitInput) => number
): Placed[] {
  const sorted = [...items].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
  const [lo, hi] = BANDS[ring].map((s) => s * RADIUS) as [number, number]
  const span = Math.max(1, wedge.end - wedge.start - CELL_PAD_DEG * 2)
  const from = wedge.start + CELL_PAD_DEG
  const n = sorted.length

  // The fewest tracks whose arcs hold everyone; the radial gap shrinks as tracks are added.
  const trackRadius = (t: number, tracks: number): number => lo + ((t + 0.5) / tracks) * (hi - lo)
  const arcRoom = (radius: number): number =>
    Math.max(1, Math.floor((((span * Math.PI) / 180) * radius) / DOT_ROOM))
  let tracks = 1
  const capacity = (k: number): number => {
    let sum = 0
    for (let t = 0; t < k; t++) sum += arcRoom(trackRadius(t, k))
    return sum
  }
  while (tracks < MAX_TRACKS && capacity(tracks) < n) tracks++

  const out: Placed[] = []
  const perTrack: OrbitInput[][] = Array.from({ length: tracks }, () => [])
  sorted.forEach((item, i) => perTrack[i % tracks]!.push(item))
  perTrack.forEach((row, t) => {
    const radius = trackRadius(t, tracks)
    row.forEach((item, j) => {
      const angle = from + ((j + 0.5) / row.length) * span
      const p = point(angle, radius)
      out.push({
        key: item.key,
        projectId: item.projectId,
        ring,
        x: p.x,
        y: p.y,
        r: radiusFor(item),
        label: false,
        side: p.x >= 0 ? 'right' : 'left'
      })
    })
  })
  return out
}

export const LABEL_CHAR = 11.5
export const LABEL_MAX_CHARS = 18
const LABEL_HEIGHT = 28

interface Box {
  x0: number
  x1: number
  y0: number
  y1: number
}

function overlaps(a: Box, b: Box): boolean {
  return a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1
}

/**
 * Decide which titles show. A title shows when its box touches no dot and no
 * title already shown; the sessions that need you choose first. A dot without
 * a title still gets one on hover and focus.
 */
function chooseLabels(placed: Placed[], titles: Map<string, string>): void {
  const dots: Box[] = placed.map((p) => ({
    x0: p.x - p.r - 2,
    x1: p.x + p.r + 2,
    y0: p.y - p.r - 2,
    y1: p.y + p.r + 2
  }))
  const rank: Record<Ring, number> = { needs: 0, working: 1, quiet: 2 }
  const order = placed
    .map((p, i) => ({ p, i }))
    .sort((a, b) => rank[a.p.ring] - rank[b.p.ring] || (a.p.key < b.p.key ? -1 : 1))
  const shown: Box[] = []
  for (const { p, i } of order) {
    const chars = Math.min(LABEL_MAX_CHARS, titles.get(p.key)?.length ?? 0)
    const width = Math.max(1, chars) * LABEL_CHAR
    const near = p.x + (p.side === 'right' ? p.r + 4 : -p.r - 4 - width)
    const box: Box = {
      x0: near,
      x1: near + width,
      y0: p.y - LABEL_HEIGHT / 2,
      y1: p.y + LABEL_HEIGHT / 2
    }
    const clear =
      box.x1 < VIEW &&
      box.x0 > -VIEW &&
      dots.every((d, j) => j === i || !overlaps(box, d)) &&
      shown.every((s) => !overlaps(box, s))
    if (clear) {
      p.label = true
      shown.push(box)
    }
  }
}

/** The whole map: wedges by project, cells by ring, every session placed. */
export function layoutOrbit(items: OrbitInput[]): OrbitLayout {
  const counts = new Map<string, number>()
  for (const it of items) counts.set(it.projectId, (counts.get(it.projectId) ?? 0) + 1)
  const wedges = layoutWedges(counts)
  const placed: Placed[] = []
  const events = new Map(items.map((i) => [i.key, i.events]))
  for (const wedge of wedges) {
    for (const ring of RINGS) {
      const cell = items.filter((i) => i.projectId === wedge.projectId && ringOf(i.status) === ring)
      if (cell.length === 0) continue
      placed.push(...placeCell(cell, wedge, ring, (i) => dotRadius(events.get(i.key) ?? 0)))
    }
  }
  chooseLabels(placed, new Map(items.map((i) => [i.key, i.title])))
  return { wedges, placed }
}

/**
 * Sessions to draw a line to from `key`: they share its ticket, or its branch.
 * Files are not compared; that would mean a git read per session on every hover.
 */
export function relatedTo(items: OrbitInput[], key: string): string[] {
  const me = items.find((i) => i.key === key)
  if (!me) return []
  return items
    .filter(
      (i) =>
        i.key !== key &&
        ((me.ticketKey && i.ticketKey === me.ticketKey) || (me.branch && i.branch === me.branch))
    )
    .map((i) => i.key)
}

export type Direction = 'left' | 'right' | 'up' | 'down'

/** The dot an arrow key moves to: the nearest one in that direction, or null at the edge. */
export function neighbour(placed: Placed[], from: string, dir: Direction): string | null {
  const me = placed.find((p) => p.key === from)
  if (!me) return placed[0]?.key ?? null
  let best: { key: string; score: number } | null = null
  for (const p of placed) {
    if (p.key === from) continue
    const dx = p.x - me.x
    const dy = p.y - me.y
    const along = dir === 'right' ? dx : dir === 'left' ? -dx : dir === 'down' ? dy : -dy
    const across = dir === 'left' || dir === 'right' ? dy : dx
    if (along <= 0.5) continue
    // Off to the side counts double, so straight ahead wins over a nearer dot at an angle.
    const score = along + Math.abs(across) * 2
    if (!best || score < best.score) best = { key: p.key, score }
  }
  return best?.key ?? null
}
