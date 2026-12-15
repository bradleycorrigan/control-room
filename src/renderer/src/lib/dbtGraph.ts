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

/**
 * Columns by rank, and within a column an order that keeps lines short: each
 * node sits near the average row of the neighbours already placed (two sweeps).
 */
export function placeColumns(n: Neighbourhood): { placed: Placed[]; cols: number; rows: number } {
  const ranks = [...new Set(n.layer.values())].sort((a, b) => a - b)
  const colOf = new Map(ranks.map((r, i) => [r, i]))
  const columns: string[][] = ranks.map(() => [])
  for (const id of n.nodes.keys()) columns[colOf.get(n.layer.get(id) ?? 0)!].push(id)
  for (const c of columns) c.sort()
  const neighbours = new Map<string, string[]>()
  for (const [p, c] of n.edges) {
    if (!neighbours.has(p)) neighbours.set(p, [])
    if (!neighbours.has(c)) neighbours.set(c, [])
    neighbours.get(p)!.push(c)
    neighbours.get(c)!.push(p)
  }
  const rowOf = new Map<string, number>()
  const assign = (): void => columns.forEach((c) => c.forEach((id, i) => rowOf.set(id, i)))
  assign()
  for (let sweep = 0; sweep < 4; sweep++) {
    const order = sweep % 2 === 0 ? columns : [...columns].reverse()
    for (const col of order) {
      const score = (id: string): number => {
        const ns = (neighbours.get(id) ?? []).map((x) => rowOf.get(x) ?? 0)
        return ns.length ? ns.reduce((a, b) => a + b, 0) / ns.length : (rowOf.get(id) ?? 0)
      }
      col.sort((a, b) => score(a) - score(b) || a.localeCompare(b))
      col.forEach((id, i) => rowOf.set(id, i))
    }
  }
  const rows = Math.max(1, ...columns.map((c) => c.length))
  const placed: Placed[] = []
  columns.forEach((c, ci) => {
    // Centre short columns against the tallest.
    const offset = (rows - c.length) / 2
    c.forEach((id, i) => placed.push({ id, col: ci, row: i + offset }))
  })
  return { placed, cols: columns.length, rows }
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
