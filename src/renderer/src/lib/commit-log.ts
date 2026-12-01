// Pure helpers for the Git tab's commit log: reading a conventional-commit
// subject, grouping commits under day headings, and the author avatar.
// No DOM and no IPC, so scripts/verify-pure-logic.ts can run them in node.

const PREFIXES = ['feat', 'fix', 'chore', 'docs', 'refactor', 'test', 'ci', 'build', 'perf']

export interface ParsedSubject {
  /** "feat", "fix" and so on, or null when the subject has no prefix. */
  type: string | null
  /** "v2" from "feat(v2): …". */
  scope: string | null
  /** The subject without the prefix and without a trailing "(#123)". */
  message: string
  /** The pull request number from a trailing "(#123)". */
  pr: number | null
}

const PREFIX_RE = new RegExp(`^(${PREFIXES.join('|')})(?:\\(([^)]*)\\))?!?:\\s+(.*)$`, 'i')
const PR_RE = /\s*\(#(\d+)\)\s*$/

export function parseCommitSubject(subject: string): ParsedSubject {
  let rest = subject.trim()
  let type: string | null = null
  let scope: string | null = null
  const p = PREFIX_RE.exec(rest)
  if (p) {
    type = p[1].toLowerCase()
    scope = p[2]?.trim() || null
    rest = p[3]
  }
  let pr: number | null = null
  const n = PR_RE.exec(rest)
  if (n) {
    pr = Number(n[1])
    rest = rest.slice(0, n.index)
  }
  return { type, scope, message: rest.trim() || subject.trim(), pr }
}

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December'
]

/** Whole calendar days from `ts` to `now`, in local time (DST-safe). */
function daysAgo(ts: number, now: number): number {
  const a = new Date(ts)
  const b = new Date(now)
  const da = Date.UTC(a.getFullYear(), a.getMonth(), a.getDate())
  const db = Date.UTC(b.getFullYear(), b.getMonth(), b.getDate())
  return Math.round((db - da) / 86_400_000)
}

/**
 * The heading a commit sits under: Today, Yesterday, a weekday for the rest of
 * the last week, "Last week", "Earlier this month", then month names (with the
 * year once it isn't this one).
 */
export function dayHeading(ts: number, now: number = Date.now()): string {
  const d = daysAgo(ts, now)
  if (d <= 0) return 'Today'
  if (d === 1) return 'Yesterday'
  if (d <= 6) return WEEKDAYS[new Date(ts).getDay()]
  if (d <= 13) return 'Last week'
  const t = new Date(ts)
  const n = new Date(now)
  if (t.getFullYear() === n.getFullYear() && t.getMonth() === n.getMonth()) {
    return 'Earlier this month'
  }
  return t.getFullYear() === n.getFullYear()
    ? MONTHS[t.getMonth()]
    : `${MONTHS[t.getMonth()]} ${t.getFullYear()}`
}

export interface DayGroup<T> {
  heading: string
  items: T[]
}

/** Groups commits (newest first) by heading, keeping their order. */
export function groupByDay<T extends { authoredAt: number }>(
  commits: T[],
  now: number = Date.now()
): DayGroup<T>[] {
  const groups: DayGroup<T>[] = []
  for (const c of commits) {
    const heading = dayHeading(c.authoredAt, now)
    const last = groups[groups.length - 1]
    if (last && last.heading === heading) last.items.push(c)
    else groups.push({ heading, items: [c] })
  }
  return groups
}

/** "Ada Lovelace" -> "AL"; one word -> its first letter; nothing -> "?". */
export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean)
  if (words.length === 0) return '?'
  const first = Array.from(words[0])[0] ?? '?'
  const last = words.length > 1 ? (Array.from(words[words.length - 1])[0] ?? '') : ''
  return (first + last).toUpperCase()
}

const LABELS = ['red', 'orange', 'yellow', 'green', 'cyan', 'blue', 'purple', 'pink']

/** The same author always gets the same theme label token, e.g. "var(--label-cyan)". */
export function avatarColour(name: string): string {
  let h = 0
  for (const ch of name.trim().toLowerCase()) h = (h * 31 + ch.codePointAt(0)!) >>> 0
  return `var(--label-${LABELS[h % LABELS.length]})`
}
