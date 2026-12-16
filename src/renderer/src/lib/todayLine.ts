import { getDay, saveDay } from '../api'

const pad = (n: number): string => String(n).padStart(2, '0')

/** Today's date as the day document names it: local YYYY-MM-DD. */
export function todayKey(d = new Date()): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/**
 * Ticks the lines on today's list that are linked to this session, after its
 * pull request merged. Returns the text of the first line it ticked, or null
 * when no open line was linked.
 */
export async function tickTodayLinesFor(sessionId: string): Promise<string | null> {
  const date = todayKey()
  const day = await getDay(date).catch(() => null)
  if (!day) return null
  const hits = day.lines.filter((l) => !l.done && l.sessionIds.includes(sessionId))
  if (hits.length === 0) return null
  const ids = new Set(hits.map((l) => l.id))
  const now = Date.now()
  await saveDay(date, {
    ...day,
    lines: day.lines.map((l) => (ids.has(l.id) ? { ...l, done: true, doneAt: now } : l))
  })
  return hits[0].text
}
