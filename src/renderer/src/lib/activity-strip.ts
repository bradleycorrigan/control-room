const DAY_MS = 24 * 60 * 60 * 1000

/**
 * Sessions started per day over the last `days` days, oldest first, so the
 * last number is today. Days are local calendar days. A timestamp in the
 * future or older than the window counts nowhere.
 */
export function bucketByDay(timestamps: number[], now: number, days = 14): number[] {
  const startOfToday = new Date(now)
  startOfToday.setHours(0, 0, 0, 0)
  const counts = new Array<number>(days).fill(0)
  for (const ts of timestamps) {
    if (ts > now) continue
    // Calendar days between the timestamp's day and today, DST-safe.
    const day = new Date(ts)
    day.setHours(0, 0, 0, 0)
    const ago = Math.round((startOfToday.getTime() - day.getTime()) / DAY_MS)
    if (ago >= 0 && ago < days) counts[days - 1 - ago] += 1
  }
  return counts
}

/** The most weeks a project card's heat map can show (a year). */
export const HEATMAP_WEEKS = 53
/** One square and the gap after it, in px; matches projects-list.css. */
export const HEATMAP_CELL = 10
export const HEATMAP_GAP = 3

/** Whole week columns that fit a width, at least 4, at most a year. */
export function weeksThatFit(width: number): number {
  const n = Math.floor((width + HEATMAP_GAP) / (HEATMAP_CELL + HEATMAP_GAP))
  return Math.min(HEATMAP_WEEKS, Math.max(4, n))
}

/**
 * Days the heat map covers: whole weeks back to a Monday, then this week up
 * to today, so each column is one Monday-to-Sunday week (as on GitHub).
 */
export function heatmapDays(now: number, weeks = HEATMAP_WEEKS): number {
  const mondayIndex = (new Date(now).getDay() + 6) % 7
  return 7 * (weeks - 1) + mondayIndex + 1
}

/** A day's shade, 0 (none) to 4 (the busiest day shown), as GitHub does. */
export function heatLevel(count: number, max: number): 0 | 1 | 2 | 3 | 4 {
  if (count <= 0 || max <= 0) return 0
  return Math.min(4, Math.max(1, Math.ceil((count / max) * 4))) as 1 | 2 | 3 | 4
}
