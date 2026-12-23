import { keyName } from './platform'
// Pure matching for the command palette: how well a query fits a label, and
// which characters of the label to emphasise. No React, so
// scripts/verify-pure-logic.ts can check it.

/** [start, end) character ranges in the label, in order, never touching. */
export type MatchRange = [number, number]

/**
 * Where `query` matches inside `target`, ignoring case. A contiguous
 * substring is one range; otherwise every query character must appear in
 * order and each lands in its own range (neighbours merge). Null when it
 * does not match; an empty query matches with no ranges.
 */
export function matchRanges(query: string, target: string): MatchRange[] | null {
  if (query === '') return []
  const q = query.toLowerCase()
  const t = target.toLowerCase()
  const at = t.indexOf(q)
  if (at !== -1) return [[at, at + q.length]]
  const ranges: MatchRange[] = []
  let qi = 0
  for (let ti = 0; ti < t.length && qi < q.length; ti++) {
    if (t[ti] !== q[qi]) continue
    qi++
    const last = ranges[ranges.length - 1]
    if (last && last[1] === ti) last[1] = ti + 1
    else ranges.push([ti, ti + 1])
  }
  return qi === q.length ? ranges : null
}

/**
 * Lower ranks first. A substring hit ranks by where it starts; a
 * subsequence hit ranks after every substring hit; no match is null.
 */
export function matchScore(query: string, target: string): number | null {
  if (query === '') return 0
  const idx = target.toLowerCase().indexOf(query.toLowerCase())
  if (idx !== -1) return idx
  return matchRanges(query, target) ? 1000 : null
}

/** A label cut into pieces, each marked as matched or not. */
export function splitByRanges(
  label: string,
  ranges: MatchRange[]
): Array<{ text: string; match: boolean }> {
  const parts: Array<{ text: string; match: boolean }> = []
  let pos = 0
  for (const [s, e] of ranges) {
    if (s >= label.length) break
    const end = Math.min(e, label.length)
    if (s > pos) parts.push({ text: label.slice(pos, s), match: false })
    parts.push({ text: label.slice(s, end), match: true })
    pos = end
  }
  if (pos < label.length) parts.push({ text: label.slice(pos), match: false })
  return parts
}

/** "⌘⇧1" becomes ["⌘", "⇧", "1"]: one chip per modifier, then the key. */
export function shortcutKeys(combo: string): string[] {
  const keys: string[] = []
  let rest = combo
  while (rest.length > 0 && '⌘⇧⌥⌃'.includes(rest[0])) {
    keys.push(keyName(rest[0]))
    rest = rest.slice(1)
  }
  if (rest) keys.push(rest)
  return keys
}
