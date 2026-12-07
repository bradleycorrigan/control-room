// How the session tabs are laid out beyond their order: which are pinned,
// which colour each has, and which sit together in a group. Pure functions
// over plain data, so scripts/verify-pure-logic.ts can check them without
// the app.

import { LABEL_IDS, type LabelId } from '../theme/themes'

export interface TabGroup {
  id: string
  /** Can be empty: a group shows its colour alone until you name it. */
  name: string
  colour: LabelId
  collapsed: boolean
}

export interface TabLayout {
  /** Session keys, in the order they were pinned. */
  pinned: string[]
  /** A tab's own colour. Kept after the tab closes, so reopening it keeps it. */
  colour: Record<string, LabelId>
  groups: TabGroup[]
  /** Session key → group id. */
  groupOf: Record<string, string>
}

/** Where a new session's tab goes: a group that exists, or a new one by this name. */
export type GroupChoice = { id: string } | { name: string }

export const EMPTY_LAYOUT: TabLayout = { pinned: [], colour: {}, groups: [], groupOf: {} }

/** A stored layout from an older or hand-edited copy: anything missing is empty. */
export function readLayout(raw: Partial<TabLayout> | null | undefined): TabLayout {
  const groups = Array.isArray(raw?.groups)
    ? raw.groups.filter((g) => g && typeof g.id === 'string' && LABEL_IDS.includes(g.colour))
    : []
  return {
    pinned: Array.isArray(raw?.pinned) ? raw.pinned : [],
    colour: raw?.colour && typeof raw.colour === 'object' ? raw.colour : {},
    groups,
    groupOf: raw?.groupOf && typeof raw.groupOf === 'object' ? raw.groupOf : {}
  }
}

/**
 * The order the strip shows: pinned tabs first, then the groups, each one's
 * tabs together in the order the groups first appear, then the tabs in no
 * group. Every key in `order` comes back exactly once.
 */
export function arrangeTabs(order: string[], layout: TabLayout): string[] {
  const pinned = order.filter((k) => layout.pinned.includes(k))
  const rest = order.filter((k) => !layout.pinned.includes(k))
  const grouped: string[] = []
  const placed = new Set<string>()
  for (const key of rest) {
    const group = layout.groupOf[key]
    if (!group || placed.has(key)) continue
    for (const m of rest.filter((k) => layout.groupOf[k] === group)) {
      grouped.push(m)
      placed.add(m)
    }
  }
  const loose = rest.filter((k) => !layout.groupOf[k])
  return [...pinned, ...grouped, ...loose]
}

/**
 * Drops what no longer applies once `open` are the only open tabs: pins and
 * group places of closed tabs, and groups left with no tabs. A pinned tab
 * can't be in a group. Colours stay.
 */
export function pruneLayout(layout: TabLayout, open: string[]): TabLayout {
  const pinned = layout.pinned.filter((k) => open.includes(k))
  const groupOf = Object.fromEntries(
    Object.entries(layout.groupOf).filter(
      ([k, g]) => open.includes(k) && !pinned.includes(k) && layout.groups.some((x) => x.id === g)
    )
  )
  const used = new Set(Object.values(groupOf))
  const groups = layout.groups.filter((g) => used.has(g.id))
  const same =
    pinned.length === layout.pinned.length &&
    groups.length === layout.groups.length &&
    Object.keys(groupOf).length === Object.keys(layout.groupOf).length
  return same ? layout : { ...layout, pinned, groupOf, groups }
}

/** The next colour for a new group: the first no group has yet, else round again. */
export function nextGroupColour(layout: TabLayout): LabelId {
  const taken = layout.groups.map((g) => g.colour)
  return (
    LABEL_IDS.find((c) => !taken.includes(c)) ?? LABEL_IDS[layout.groups.length % LABEL_IDS.length]
  )
}

/**
 * The tab to show once `closing` go, as a browser does: the nearest one to
 * the right of where they sat, else the nearest to the left. Only tabs
 * `canOpen` allows count (a live session, not folded away). Null: none left.
 */
export function neighbourTab(
  order: string[],
  closing: string[],
  canOpen: (key: string) => boolean
): string | null {
  const at = order.findIndex((k) => closing.includes(k))
  if (at < 0) return null
  const ok = (k: string): boolean => !closing.includes(k) && canOpen(k)
  return order.slice(at + 1).find(ok) ?? order.slice(0, at).reverse().find(ok) ?? null
}

/**
 * Tabs the strip hides: every tab in a collapsed group, the one you're on
 * included, so you can fold a group away from inside it. The group's pill
 * then says it holds the session on screen.
 */
export function hiddenTabs(order: string[], layout: TabLayout): Set<string> {
  const collapsed = new Set(layout.groups.filter((g) => g.collapsed).map((g) => g.id))
  return new Set(order.filter((k) => collapsed.has(layout.groupOf[k] ?? '')))
}

/** The colour a tab shows: its group's, else its own. */
export function tabColour(key: string, layout: TabLayout): LabelId | null {
  const group = layout.groups.find((g) => g.id === layout.groupOf[key])
  return group?.colour ?? layout.colour[key] ?? null
}

export const LABEL_NAMES: Record<LabelId, string> = {
  red: 'Red',
  orange: 'Orange',
  yellow: 'Yellow',
  green: 'Green',
  cyan: 'Cyan',
  blue: 'Blue',
  purple: 'Purple',
  pink: 'Pink'
}

/** A group's name, or its colour when it has none: "Red group". */
export function groupLabel(group: TabGroup): string {
  return group.name.trim() || `${LABEL_NAMES[group.colour]} group`
}

/**
 * The tabs in order, cut into runs: a group's tabs together under it, and a
 * run of one for each tab outside a group. The strip and the sidebar's Open
 * page both draw from this.
 */
export function tabRuns<T extends { key: string }>(
  tabs: T[],
  layout: TabLayout
): { group: TabGroup | null; items: { session: T; index: number }[] }[] {
  const runs: { group: TabGroup | null; items: { session: T; index: number }[] }[] = []
  tabs.forEach((session, index) => {
    const group = layout.groups.find((g) => g.id === layout.groupOf[session.key]) ?? null
    const last = runs[runs.length - 1]
    if (group && last?.group?.id === group.id) last.items.push({ session, index })
    else runs.push({ group, items: [{ session, index }] })
  })
  return runs
}
