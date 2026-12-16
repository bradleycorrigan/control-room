// Home's "Build your own" layout: widgets on a grid of 4 columns and as many
// rows as they need. Pure functions, so scripts/verify-home-phase2.ts can check
// placement and collisions and the renderer shares the same rules.

export const GRID_COLS = 4

export type WidgetKind = 'today' | 'notes' | 'chief' | 'needs' | 'working' | 'cycle' | 'saved'

export interface HomeWidget {
  id: string
  kind: WidgetKind
  /** Column (0-3) and row, counted from the top left. */
  x: number
  y: number
  /** Width in columns, height in rows. */
  w: number
  h: number
}

export interface WidgetDef {
  label: string
  /** What it starts at when you add it. */
  w: number
  h: number
  minW: number
  minH: number
}

export const WIDGETS: Record<WidgetKind, WidgetDef> = {
  today: { label: 'Today’s list', w: 2, h: 5, minW: 1, minH: 2 },
  notes: { label: 'Notes', w: 2, h: 3, minW: 1, minH: 2 },
  chief: { label: 'Chief', w: 2, h: 7, minW: 2, minH: 4 },
  needs: { label: 'Needs you', w: 2, h: 3, minW: 1, minH: 2 },
  working: { label: 'Working now', w: 2, h: 3, minW: 1, minH: 2 },
  cycle: { label: 'This cycle', w: 2, h: 4, minW: 1, minH: 2 },
  saved: { label: 'Saved messages', w: 2, h: 3, minW: 1, minH: 2 }
}

export const WIDGET_KINDS = Object.keys(WIDGETS) as WidgetKind[]

export function overlaps(a: HomeWidget, b: HomeWidget): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
}

/** Pushes every widget that overlaps `movedId` down below it, and so on down the column. */
function pushDown(widgets: HomeWidget[], movedId: string, depth = 0): HomeWidget[] {
  if (depth > 40) return widgets
  let out = widgets
  const moved = out.find((w) => w.id === movedId)
  if (!moved) return out
  for (const other of out.filter((w) => w.id !== movedId && overlaps(moved, w))) {
    out = out.map((w) => (w.id === other.id ? { ...w, y: moved.y + moved.h } : w))
    out = pushDown(out, other.id, depth + 1)
  }
  return out
}

/** The first free spot for a widget of this size, reading left to right, top to bottom. */
export function freeSpot(widgets: HomeWidget[], w: number, h: number): { x: number; y: number } {
  for (let y = 0; y < 200; y++) {
    for (let x = 0; x + w <= GRID_COLS; x++) {
      const probe: HomeWidget = { id: '', kind: 'notes', x, y, w, h }
      if (!widgets.some((o) => overlaps(probe, o))) return { x, y }
    }
  }
  return { x: 0, y: widgets.reduce((m, o) => Math.max(m, o.y + o.h), 0) }
}

export function addWidget(widgets: HomeWidget[], kind: WidgetKind, id: string): HomeWidget[] {
  const def = WIDGETS[kind]
  return [...widgets, { id, kind, ...freeSpot(widgets, def.w, def.h), w: def.w, h: def.h }]
}

export function removeWidget(widgets: HomeWidget[], id: string): HomeWidget[] {
  return widgets.filter((w) => w.id !== id)
}

const clamp = (n: number, lo: number, hi: number): number => Math.min(Math.max(n, lo), hi)

/** Moves a widget to a cell, keeping it inside the grid; what it lands on moves down. */
export function moveWidget(widgets: HomeWidget[], id: string, x: number, y: number): HomeWidget[] {
  const w = widgets.find((o) => o.id === id)
  if (!w) return widgets
  const moved = widgets.map((o) =>
    o.id === id
      ? { ...o, x: clamp(Math.round(x), 0, GRID_COLS - o.w), y: Math.max(0, Math.round(y)) }
      : o
  )
  return pushDown(moved, id)
}

/** Resizes from the bottom right corner, within the widget's minimum and the grid's edge. */
export function resizeWidget(
  widgets: HomeWidget[],
  id: string,
  width: number,
  height: number
): HomeWidget[] {
  const w = widgets.find((o) => o.id === id)
  if (!w) return widgets
  const def = WIDGETS[w.kind]
  const sized = widgets.map((o) =>
    o.id === id
      ? {
          ...o,
          w: clamp(Math.round(width), def.minW, GRID_COLS - o.x),
          h: clamp(Math.round(height), def.minH, 30)
        }
      : o
  )
  return pushDown(sized, id)
}

export interface Preset {
  id: string
  label: string
  note: string
  widgets: Omit<HomeWidget, 'id'>[]
}

export const PRESETS: Preset[] = [
  {
    id: 'planner',
    label: 'Planner',
    note: 'Today’s list, notes and the chief',
    widgets: [
      { kind: 'today', x: 0, y: 0, w: 2, h: 5 },
      { kind: 'notes', x: 0, y: 5, w: 2, h: 3 },
      { kind: 'chief', x: 2, y: 0, w: 2, h: 8 }
    ]
  },
  {
    id: 'triage',
    label: 'Triage',
    note: 'What needs you, what is running, and the chief',
    widgets: [
      { kind: 'needs', x: 0, y: 0, w: 2, h: 4 },
      { kind: 'working', x: 0, y: 4, w: 2, h: 3 },
      { kind: 'chief', x: 2, y: 0, w: 2, h: 7 }
    ]
  }
]

export function applyPreset(preset: Preset): HomeWidget[] {
  return preset.widgets.map((w, i) => ({ ...w, id: `${preset.id}-${i}` }))
}

/** Settings are read from disk, so anything unexpected is dropped rather than trusted. */
export function normalizeGrid(raw: unknown, available: (k: WidgetKind) => boolean): HomeWidget[] {
  if (!Array.isArray(raw)) return []
  const out: HomeWidget[] = []
  for (const r of raw as Partial<HomeWidget>[]) {
    if (!r || typeof r.id !== 'string' || !r.kind || !(r.kind in WIDGETS) || !available(r.kind))
      continue
    const def = WIDGETS[r.kind]
    const w = clamp(Number(r.w) || def.w, def.minW, GRID_COLS)
    const x = clamp(Number(r.x) || 0, 0, GRID_COLS - w)
    out.push({
      id: r.id,
      kind: r.kind,
      x,
      y: Math.max(0, Number(r.y) || 0),
      w,
      h: clamp(Number(r.h) || def.h, def.minH, 30)
    })
  }
  return out
}
