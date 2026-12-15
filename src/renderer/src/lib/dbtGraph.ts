// Picking the part of a dbt graph to draw, and placing it. Pure, so the
// verify script can run it under node.

import type { DbtGraph, DbtNode } from '../../../main/exec/dbtLineage'

export type Depth = number | 'all'

export interface Neighbourhood {
  /** Every node drawn, by id. */
  nodes: Map<string, DbtNode>
  /** Steps from the focus: negative upstream, positive downstream. Missing for expanded extras. */
  dist: Map<string, number>
  /** Column: the longest path from a root within what's drawn, so every line runs left to right. */
  layer: Map<string, number>
  edges: Array<[string, string]>
  /** Parents (left) and children (right) a drawn node has that aren't drawn. */
  hiddenUp: Map<string, number>
  hiddenDown: Map<string, number>
}

export interface Adjacency {
  parents: Map<string, string[]>
  children: Map<string, string[]>
}

export function adjacency(graph: DbtGraph): Adjacency {
  const parents = new Map<string, string[]>()
  const children = new Map<string, string[]>()
  for (const [p, c] of graph.edges) {
    if (!children.has(p)) children.set(p, [])
    if (!parents.has(c)) parents.set(c, [])
    if (!children.get(p)!.includes(c)) children.get(p)!.push(c)
    if (!parents.get(c)!.includes(p)) parents.get(c)!.push(p)
  }
  return { parents, children }
}

/** Ids within `steps` of `from`, following `next`, with how far each is. */
function reach(from: string, next: Map<string, string[]>, steps: Depth): Map<string, number> {
  const seen = new Map<string, number>([[from, 0]])
  let frontier = [from]
  for (let d = 1; frontier.length && (steps === 'all' || d <= steps); d++) {
    const out: string[] = []
    for (const id of frontier)
      for (const n of next.get(id) ?? [])
        if (!seen.has(n)) {
          seen.set(n, d)
          out.push(n)
        }
    frontier = out
  }
  return seen
}

/**
 * The focus model with `up` levels of parents and `down` levels of children,
 * plus the parents (`expandedUp`) or children (`expandedDown`) of any model
 * someone opened out with its +N.
 */
export function neighbourhood(
  graph: DbtGraph,
  adj: Adjacency,
  focus: string,
  up: Depth,
  down: Depth,
  expandedUp: ReadonlySet<string> = new Set(),
  expandedDown: ReadonlySet<string> = new Set()
): Neighbourhood {
  const byId = new Map(graph.nodes.map((n) => [n.id, n]))
  const ups = reach(focus, adj.parents, up)
  const downs = reach(focus, adj.children, down)
  const dist = new Map<string, number>()
  for (const [id, d] of ups) dist.set(id, -d)
  for (const [id, d] of downs) if (!dist.has(id) || d > 0) dist.set(id, d)
  const ids = new Set<string>([...ups.keys(), ...downs.keys()])
  // Opened-out models can open more, so keep going until nothing is added.
  for (let grew = true; grew;) {
    grew = false
    for (const id of [...ids]) {
      const more = [
        ...(expandedUp.has(id) ? (adj.parents.get(id) ?? []) : []),
        ...(expandedDown.has(id) ? (adj.children.get(id) ?? []) : [])
      ]
      for (const m of more)
        if (!ids.has(m)) {
          ids.add(m)
          grew = true
        }
    }
  }
  const nodes = new Map<string, DbtNode>()
  for (const id of ids) {
    const n = byId.get(id)
    if (n) nodes.set(id, n)
  }
  const edges = graph.edges.filter(([p, c]) => nodes.has(p) && nodes.has(c))
  const parentsIn = new Map<string, string[]>()
  for (const [p, c] of edges) {
    if (!parentsIn.has(c)) parentsIn.set(c, [])
    parentsIn.get(c)!.push(p)
  }
  // A cycle (dbt refuses them, but a half-edited file can draw one) counts
  // as no further step.
  const layer = new Map<string, number>()
  const onPath = new Set<string>()
  const layerOf = (id: string): number => {
    const known = layer.get(id)
    if (known !== undefined) return known
    if (onPath.has(id)) return 0
    onPath.add(id)
    let l = 0
    for (const p of parentsIn.get(id) ?? []) l = Math.max(l, layerOf(p) + 1)
    onPath.delete(id)
    layer.set(id, l)
    return l
  }
  for (const id of nodes.keys()) layerOf(id)
  const hiddenUp = new Map<string, number>()
  const hiddenDown = new Map<string, number>()
  for (const id of nodes.keys()) {
    const u = (adj.parents.get(id) ?? []).filter((p) => !nodes.has(p)).length
    if (u) hiddenUp.set(id, u)
    const d = (adj.children.get(id) ?? []).filter((c) => !nodes.has(c)).length
    if (d) hiddenDown.set(id, d)
  }
  return { nodes, dist, layer, edges, hiddenUp, hiddenDown }
}

/** Everything upstream and downstream of `id` within what's drawn, itself included. */
export function lineOf(n: Neighbourhood, id: string): Set<string> {
  const out = new Set<string>([id])
  const walk = (from: string, forward: boolean): void => {
    for (const [p, c] of n.edges) {
      const [a, b] = forward ? [p, c] : [c, p]
      if (a === from && !out.has(b)) {
        out.add(b)
        walk(b, forward)
      }
    }
  }
  walk(id, true)
  walk(id, false)
  return out
}

export interface Placed {
  id: string
  col: number
  row: number
}

export interface Layout {
  placed: Placed[]
  /** For each edge, keyed `parent>child`, the bends a long line passes through on the way. */
  bends: Map<string, Array<{ col: number; row: number }>>
  cols: number
  rows: number
}

/** A line that skips columns gets a bend point in each column it crosses, a fraction of a row tall. */
const BEND_H = 0.3
const SWEEPS = 12
/** Past this many lines, counting crossings costs more than it saves. */
const COUNT_LIMIT = 3000

/**
 * Columns left to right, laid out so lines cross as little as possible:
 * - Each model sits one column left of its nearest child, so a source that
 *   feeds the focus directly sits next to it, not out at the far left.
 * - A line that skips columns bends through a gap in each one it crosses,
 *   instead of running behind the models in between.
 * - Within a column, models are ordered by where their neighbours are
 *   (several sweeps, keeping the order with the fewest crossings), then
 *   nudged up or down to line up with them.
 */
export function placeColumns(n: Neighbourhood): Layout {
  const ids = [...n.nodes.keys()]
  const childrenOf = new Map<string, string[]>()
  for (const [p, c] of n.edges) {
    if (!childrenOf.has(p)) childrenOf.set(p, [])
    childrenOf.get(p)!.push(c)
  }
  // Pull each model right, up against its nearest child.
  const layer = new Map(ids.map((id) => [id, n.layer.get(id) ?? 0]))
  const byLayerDesc = [...ids].sort((a, b) => layer.get(b)! - layer.get(a)!)
  for (const id of byLayerDesc) {
    const kids = (childrenOf.get(id) ?? [])
      .map((c) => layer.get(c)!)
      .filter((l) => l > layer.get(id)!)
    if (kids.length) layer.set(id, Math.max(layer.get(id)!, Math.min(...kids) - 1))
  }
  const ranks = [...new Set(layer.values())].sort((a, b) => a - b)
  const colOf = new Map(ranks.map((r, i) => [r, i]))
  const col = new Map(ids.map((id) => [id, colOf.get(layer.get(id)!)!]))

  // Split long lines into one step per column, through bend points.
  const height = new Map<string, number>(ids.map((id) => [id, 1]))
  const steps: Array<[string, string]> = []
  const chains = new Map<string, string[]>()
  for (const [p, c] of n.edges) {
    const from = col.get(p)!
    const to = col.get(c)!
    if (to <= from) continue // a cycle: drawn straight, no bends
    const chain: string[] = []
    let prev = p
    for (let k = from + 1; k < to; k++) {
      const d = `~${p}>${c}#${k}`
      col.set(d, k)
      height.set(d, BEND_H)
      chain.push(d)
      steps.push([prev, d])
      prev = d
    }
    steps.push([prev, c])
    chains.set(`${p}>${c}`, chain)
  }
  const cols = Math.max(1, ...[...col.values()].map((c) => c + 1))
  const columns: string[][] = Array.from({ length: cols }, () => [])
  for (const [id, c] of col) columns[c].push(id)
  for (const c of columns) c.sort()
  const ups = new Map<string, string[]>()
  const downs = new Map<string, string[]>()
  for (const [p, c] of steps) {
    if (!downs.has(p)) downs.set(p, [])
    if (!ups.has(c)) ups.set(c, [])
    downs.get(p)!.push(c)
    ups.get(c)!.push(p)
  }

  // Order within columns.
  const index = new Map<string, number>()
  const reindex = (): void => columns.forEach((c) => c.forEach((id, i) => index.set(id, i)))
  reindex()
  const crossings = (): number => {
    let total = 0
    for (let k = 0; k + 1 < cols; k++) {
      const pairs: Array<[number, number]> = []
      for (const id of columns[k])
        for (const d of downs.get(id) ?? [])
          if (col.get(d) === k + 1) pairs.push([index.get(id)!, index.get(d)!])
      for (let i = 0; i < pairs.length; i++)
        for (let j = i + 1; j < pairs.length; j++)
          if ((pairs[i][0] - pairs[j][0]) * (pairs[i][1] - pairs[j][1]) < 0) total++
    }
    return total
  }
  const counting = steps.length <= COUNT_LIMIT
  let best = columns.map((c) => [...c])
  let bestCount = counting ? crossings() : Infinity
  for (let sweep = 0; sweep < SWEEPS; sweep++) {
    const down = sweep % 2 === 0
    const order = down ? columns.slice(1) : columns.slice(0, -1).reverse()
    for (const c of order) {
      const score = new Map<string, number>()
      for (const id of c) {
        const ns = ((down ? ups : downs).get(id) ?? [])
          .map((x) => index.get(x)!)
          .sort((a, b) => a - b)
        // The median, not the mean: one far-off neighbour doesn't drag a model away.
        score.set(
          id,
          ns.length ? (ns[(ns.length - 1) >> 1] + ns[ns.length >> 1]) / 2 : index.get(id)!
        )
      }
      c.sort((a, b) => score.get(a)! - score.get(b)! || index.get(a)! - index.get(b)!)
      c.forEach((id, i) => index.set(id, i))
    }
    if (counting) {
      const now = crossings()
      if (now < bestCount) {
        bestCount = now
        best = columns.map((c) => [...c])
      }
    }
  }
  if (counting) {
    best.forEach((c, i) => (columns[i] = c))
    reindex()
  }

  // Rows: stack each column, then nudge every model towards its neighbours
  // without letting two overlap or swap.
  const y = new Map<string, number>()
  for (const c of columns) {
    let at = 0
    for (const id of c) {
      const h = height.get(id)!
      y.set(id, at + h / 2)
      at += h
    }
    const shift = at / 2
    for (const id of c) y.set(id, y.get(id)! - shift)
  }
  const gap = (a: string, b: string): number => (height.get(a)! + height.get(b)!) / 2
  for (let pass = 0; pass < 8; pass++) {
    const down = pass % 2 === 0
    const order = down ? columns : [...columns].reverse()
    for (const c of order) {
      const want = c.map((id) => {
        const ns = [...(ups.get(id) ?? []), ...(downs.get(id) ?? [])].map((x) => y.get(x)!)
        return ns.length ? ns.reduce((a, b) => a + b, 0) / ns.length : y.get(id)!
      })
      // Pack downwards from the top, then upwards from the bottom, and meet halfway.
      const fwd = [...want]
      for (let i = 1; i < c.length; i++) fwd[i] = Math.max(fwd[i], fwd[i - 1] + gap(c[i - 1], c[i]))
      const back = [...want]
      for (let i = c.length - 2; i >= 0; i--)
        back[i] = Math.min(back[i], back[i + 1] - gap(c[i], c[i + 1]))
      const mid = c.map((_, i) => (fwd[i] + back[i]) / 2)
      for (let i = 1; i < c.length; i++) mid[i] = Math.max(mid[i], mid[i - 1] + gap(c[i - 1], c[i]))
      c.forEach((id, i) => y.set(id, mid[i]))
    }
  }
  let top = Infinity
  let bottom = -Infinity
  for (const [id, v] of y) {
    const h = height.get(id)!
    top = Math.min(top, v - h / 2)
    bottom = Math.max(bottom, v + h / 2)
  }
  if (!Number.isFinite(top)) top = bottom = 0
  // row is the top of the model's slot, in rows from the top of the picture.
  const placed: Placed[] = ids.map((id) => ({ id, col: col.get(id)!, row: y.get(id)! - 0.5 - top }))
  const bends = new Map<string, Array<{ col: number; row: number }>>()
  for (const [key, chain] of chains)
    bends.set(
      key,
      chain.map((d) => ({ col: col.get(d)!, row: y.get(d)! - 0.5 - top }))
    )
  return { placed, bends, cols, rows: Math.max(1, bottom - top) }
}

/** The models a branch changed or added, sources and packages never. */
export function changedModels(graph: DbtGraph): DbtNode[] {
  return graph.nodes
    .filter((n) => n.change && n.kind !== 'source' && n.kind !== 'package')
    .sort((a, b) => a.name.localeCompare(b.name))
}

/** The model a worktree-relative path is, if it is one. */
export function modelForPath(graph: DbtGraph, path: string): DbtNode | null {
  return graph.nodes.find((n) => n.path === path && n.kind !== 'source') ?? null
}

export type Selector = 'up' | 'only' | 'down' | 'both'

export const SELECTORS: Array<{ value: Selector; label: string }> = [
  { value: 'up', label: '+model' },
  { value: 'only', label: 'model' },
  { value: 'down', label: 'model+' },
  { value: 'both', label: '+model+' }
]

export function selectorFor(model: string, s: Selector): string {
  return s === 'up' ? `+${model}` : s === 'down' ? `${model}+` : s === 'both' ? `+${model}+` : model
}

/**
 * The text to run for one model: the template with `{select}` (the selector,
 * such as `+orders`) and `{model}` (the bare name) filled in.
 */
export function fillRunCommand(template: string, model: string, select: string): string {
  return template.split('{select}').join(select).split('{model}').join(model)
}

/**
 * The reverse, for "Make default": a command typed for one model becomes a
 * template again, so the next model gets the same flags. The selector goes
 * back first, then the bare name.
 */
export function toRunTemplate(command: string, model: string, select: string): string {
  if (select && command.includes(select)) return command.split(select).join('{select}')
  if (model && command.includes(model)) return command.split(model).join('{model}')
  return command
}

/** How many levels of parents and children `id` has in the whole project. */
export function levelsAway(adj: Adjacency, id: string): { up: number; down: number } {
  const far = (m: Map<string, number>): number => Math.max(0, ...m.values())
  return { up: far(reach(id, adj.parents, 'all')), down: far(reach(id, adj.children, 'all')) }
}

/** One step further than `d`: 1, 2, 3, then everything. */
export function deeper(d: Depth): Depth {
  return d === 'all' || d >= 3 ? 'all' : d + 1
}

/** The level choices both lineage views offer, as segmented-control options. */
export const DEPTHS: Array<{ value: string; label: string }> = [
  { value: '1', label: '1' },
  { value: '2', label: '2' },
  { value: '3', label: '3' },
  { value: 'all', label: 'All' }
]
export const toDepth = (v: string): Depth => (v === 'all' ? 'all' : Number(v))
