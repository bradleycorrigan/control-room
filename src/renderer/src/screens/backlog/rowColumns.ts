/**
 * The aligned columns on a list row, in the order they sit. The title runs on
 * across any empty ones to its right and stops at the first one with something
 * in it (backlog.css has the grid; IssueRow sets each title's end).
 */
export const ROW_COLS = [
  'status',
  'type',
  'epic',
  'cycle',
  'estimate',
  'subtasks',
  'session',
  'pr',
  'slack',
  'age',
  'updated',
  'avatar'
] as const

export type RowCol = (typeof ROW_COLS)[number]

/** The grid column the title starts in: after pick, priority, key, status mark and "carries over". */
export const TITLE_COL = 6

/**
 * Where a title's grid column ends: just before the first shown column that
 * this row has a value in. A row with nothing in any shown column gets the
 * whole width.
 */
export function titleColumnEnd(shown: ReadonlySet<RowCol>, has: (c: RowCol) => boolean): number {
  const first = ROW_COLS.findIndex((c) => shown.has(c) && has(c))
  return first < 0 ? TITLE_COL + ROW_COLS.length + 2 : TITLE_COL + 1 + first
}
