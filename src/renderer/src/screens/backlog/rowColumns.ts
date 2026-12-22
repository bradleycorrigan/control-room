/**
 * The aligned columns on a list row, in the order they sit. The title runs on
 * across any empty ones to its right and stops at the first one with something
 * in it (backlog.css has the grid; IssueRow sets each title's end).
 */
export const ROW_COLS = [
  'session',
  'pr',
  'status',
  'epic',
  'cycle',
  'estimate',
  'age',
  'avatar'
] as const

export type RowCol = (typeof ROW_COLS)[number]

/** The grid column the title starts in: after pick, priority, status mark and "carries over". */
export const TITLE_COL = 5

/**
 * Where a title's grid column ends: just before the first shown column that
 * this row has a value in. A row with nothing in any shown column gets the
 * whole width.
 */
export function titleColumnEnd(shown: ReadonlySet<RowCol>, has: (c: RowCol) => boolean): number {
  const first = ROW_COLS.findIndex((c) => shown.has(c) && has(c))
  return first < 0 ? TITLE_COL + ROW_COLS.length + 1 : TITLE_COL + 1 + first
}
