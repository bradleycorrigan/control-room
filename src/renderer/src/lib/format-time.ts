const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

/**
 * How old something is, the one way the app writes it on its own: "now", "5m",
 * "3h", "12d", then the date ("15 Sep", with the year once it isn't this year's).
 */
export function age(ts: number | null, now = Date.now()): string {
  if (ts === null) return 'never'
  if (!Number.isFinite(ts)) return ''
  const ms = now - ts
  if (ms < MINUTE) return 'now'
  if (ms < HOUR) return `${Math.floor(ms / MINUTE)}m`
  if (ms < DAY) return `${Math.floor(ms / HOUR)}h`
  if (ms < 30 * DAY) return `${Math.floor(ms / DAY)}d`
  const date = new Date(ts)
  return date.toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
    ...(date.getFullYear() !== new Date(now).getFullYear() ? { year: 'numeric' } : {})
  })
}

/** The same inside a sentence: "just now", "5m ago", "on 15 Sep". */
export function relativeTime(ts: number | null): string {
  const short = age(ts)
  if (short === 'now') return 'just now'
  return /\d[mhd]$/.test(short) ? `${short} ago` : /\d/.test(short) ? `on ${short}` : short
}
