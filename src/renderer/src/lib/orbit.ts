import type { SessionStatus } from '../../../main/store/types'
import { DONE_STAYS_YOURS_MS } from './gridLayout'

// The maths behind Orbit. Pure, so scripts/verify-orbit.ts can run it as it is.
//
// The map is a circle in a square of side 2 * VIEW. Three rings run out from
// the centre: the inner one holds sessions that need you, the middle one
// sessions that are working, the outer one the quiet ones. Each project owns a
// wedge. A session sits in the cell where its ring meets its project's wedge.

/** Half the side of the map's square, in map units. */
export const VIEW = 600
/** The outer edge of the outermost ring. */
export const RADIUS = 500
/** Where the project names sit, just outside the rim. */
export const LABEL_RADIUS = 522

export type Ring = 'needs' | 'working' | 'quiet'
export const RINGS: Ring[] = ['needs', 'working', 'quiet']

export const RING_WORDS: Record<Ring, string> = {
  needs: 'Needs you',
  working: 'Working',
  quiet: 'Quiet'
}

/** Each ring's band, from its inner to its outer edge, as a share of RADIUS. */
export const BANDS: Record<Ring, [number, number]> = {
  needs: [0.08, 0.26],
  working: [0.34, 0.6],
  quiet: [0.68, 0.95]
}

/** The edge between two rings, for drawing: the gap's middle, as a share of RADIUS. */
export const RING_EDGES = [0.29, 0.64, 1]

// Radii in map units. On a map about 800px across (0.65px a unit) that is a
// dot from 10px to 30px wide.
export const DOT_MIN = 8
export const DOT_MAX = 23
/** Events in the last hour at which a dot reaches its full size. */
export const BUSY_AT = 30

/**
 * How much a session needs you. Asking or failed is the inner ring. So is a
 * session at "your turn" (ready, idle, done) until it has sat for half an hour;
 * after that it is quiet. Working is the middle ring. Anything else is quiet.
 */
export function ringOf(
  status: SessionStatus,
  activityAt: number | null = null,
  now: number = Date.now()
): Ring {
  if (status === 'needs_attention' || status === 'errored') return 'needs'
  if (status === 'working' || status === 'shell') return 'working'
  if (status === 'ready' || status === 'idle' || status === 'done') {
    return activityAt === null || now - activityAt <= DONE_STAYS_YOURS_MS ? 'needs' : 'quiet'
  }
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
  /** When the session last did something; null when unknown. */
  activityAt?: number | null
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
  /** Which side of the dot its title prefers: away from the centre. */
  side: 'left' | 'right'
}

export interface OrbitLayout {
  wedges: Wedge[]
  placed: Placed[]
}

export const WEDGE_GAP_DEG = 3
const CELL_PAD_DEG = 2.5
/** Space a dot needs on every side, so two never touch. */
const MAX_TRACKS = 6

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
  const biggest = Math.max(...sorted.map((i) => radiusFor(i)))
  const trackRadius = (t: number, tracks: number): number => lo + ((t + 0.5) / tracks) * (hi - lo)

  // The fewest tracks (arcs at different distances) that hold everyone with
  // room for the biggest dot between them. Too crowded even at the most
  // tracks: every dot in the cell shrinks a little and we try again.
  let scale = 1
  let tracks = 1
  for (;;) {
    const room = biggest * scale * 2 + 4
    const arcRoom = (radius: number): number =>
      Math.max(1, Math.floor((((span * Math.PI) / 180) * radius) / room))
    const fits = (k: number): boolean =>
      (hi - lo) / k >= room && Math.ceil(n / k) <= arcRoom(trackRadius(0, k))
    tracks = 1
    while (tracks < MAX_TRACKS && !fits(tracks)) tracks++
    if (fits(tracks) || scale <= 0.3) break
    scale *= 0.9
  }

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
        r: radiusFor(item) * scale,
        side: p.x >= 0 ? 'right' : 'left'
      })
    })
  })
  return out
}

/** The angle of the line between a wedge and the one before it, from the top, clockwise. */
export function spokeAngle(w: Wedge): number {
  return w.start - WEDGE_GAP_DEG / 2
}

/** The whole map: wedges by project, cells by ring, every session placed. */
export function layoutOrbit(items: OrbitInput[], now: number = Date.now()): OrbitLayout {
  const counts = new Map<string, number>()
  for (const it of items) counts.set(it.projectId, (counts.get(it.projectId) ?? 0) + 1)
  const wedges = layoutWedges(counts)
  const placed: Placed[] = []
  const events = new Map(items.map((i) => [i.key, i.events]))
  for (const wedge of wedges) {
    for (const ring of RINGS) {
      const cell = items.filter(
        (i) =>
          i.projectId === wedge.projectId && ringOf(i.status, i.activityAt ?? null, now) === ring
      )
      if (cell.length === 0) continue
      placed.push(...placeCell(cell, wedge, ring, (i) => dotRadius(events.get(i.key) ?? 0)))
    }
  }
  return { wedges, placed }
}

/**
 * Sessions to draw a line to from `key`: they share its ticket, or its branch.
 * Files are not compared; that would mean a git read per session on every hover.
 */
export function relatedTo(items: OrbitInput[], key: string): string[] {
  return relatedWhy(items, key).map((r) => r.key)
}

export interface Relation {
  key: string
  /** Short caption for the line: "shares PROJ-101" or "same branch". */
  why: string
}

/** The same sessions as relatedTo, each with the reason, for the line's caption. */
export function relatedWhy(items: OrbitInput[], key: string): Relation[] {
  const me = items.find((i) => i.key === key)
  if (!me) return []
  const out: Relation[] = []
  for (const i of items) {
    if (i.key === key) continue
    if (me.ticketKey && i.ticketKey === me.ticketKey)
      out.push({ key: i.key, why: `shares ${me.ticketKey}` })
    else if (me.branch && i.branch === me.branch) out.push({ key: i.key, why: 'same branch' })
  }
  return out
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
