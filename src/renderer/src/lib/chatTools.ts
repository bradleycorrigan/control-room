// Pure helpers for the chat view's tool rows: what kind a tool is, the tally
// line over a turn's work, the line diff of an edit, and where a file opens.

export type ToolKind = 'read' | 'edit' | 'run' | 'search' | 'web' | 'agent' | 'other'

export function toolKind(name: string): ToolKind {
  switch (name) {
    case 'Read':
    case 'NotebookRead':
      return 'read'
    case 'Edit':
    case 'MultiEdit':
    case 'Write':
    case 'NotebookEdit':
      return 'edit'
    case 'Bash':
    case 'BashOutput':
      return 'run'
    case 'Grep':
    case 'Glob':
      return 'search'
    case 'WebFetch':
    case 'WebSearch':
      return 'web'
    case 'Task':
    case 'Agent':
      return 'agent'
    default:
      return 'other'
  }
}

const TALLY_WORD: Record<ToolKind, string> = {
  read: 'read',
  edit: 'edited',
  run: 'ran',
  search: 'searched',
  web: 'fetched',
  agent: 'delegated',
  other: 'other'
}
const TALLY_ORDER: ToolKind[] = ['read', 'search', 'edit', 'run', 'web', 'agent', 'other']

/** "3 read · 2 edited · 1 ran": the kinds in a fixed order, so a tally never reshuffles. */
export function tallyCounts(names: string[]): { kind: ToolKind; count: number; word: string }[] {
  const counts = new Map<ToolKind, number>()
  for (const n of names) counts.set(toolKind(n), (counts.get(toolKind(n)) ?? 0) + 1)
  return TALLY_ORDER.filter((k) => counts.has(k)).map((k) => ({
    kind: k,
    count: counts.get(k) ?? 0,
    word: TALLY_WORD[k]
  }))
}

export function tallyLine(names: string[]): string {
  return tallyCounts(names)
    .map((t) => `${t.count} ${t.word}`)
    .join(' · ')
}

export interface DiffRow {
  kind: 'add' | 'del' | 'same'
  text: string
}

/** Longest-common-subsequence line diff of two texts; common head and tail are peeled first. */
export function lineDiff(oldText: string, newText: string): DiffRow[] {
  const a = oldText === '' ? [] : oldText.split('\n')
  const b = newText === '' ? [] : newText.split('\n')
  let head = 0
  while (head < a.length && head < b.length && a[head] === b[head]) head++
  let tail = 0
  while (
    tail < a.length - head &&
    tail < b.length - head &&
    a[a.length - 1 - tail] === b[b.length - 1 - tail]
  )
    tail++
  const ma = a.slice(head, a.length - tail)
  const mb = b.slice(head, b.length - tail)
  const out: DiffRow[] = a.slice(0, head).map((text) => ({ kind: 'same', text }))
  if (ma.length * mb.length > 4_000_000) {
    // Too big to align: show it as all removed, then all added.
    for (const text of ma) out.push({ kind: 'del', text })
    for (const text of mb) out.push({ kind: 'add', text })
  } else {
    const w = mb.length + 1
    const t = new Uint32Array((ma.length + 1) * w)
    for (let i = ma.length - 1; i >= 0; i--)
      for (let j = mb.length - 1; j >= 0; j--)
        t[i * w + j] =
          ma[i] === mb[j]
            ? t[(i + 1) * w + j + 1] + 1
            : Math.max(t[(i + 1) * w + j], t[i * w + j + 1])
    let i = 0
    let j = 0
    while (i < ma.length && j < mb.length) {
      if (ma[i] === mb[j]) {
        out.push({ kind: 'same', text: ma[i] })
        i++
        j++
      } else if (t[(i + 1) * w + j] >= t[i * w + j + 1]) out.push({ kind: 'del', text: ma[i++] })
      else out.push({ kind: 'add', text: mb[j++] })
    }
    while (i < ma.length) out.push({ kind: 'del', text: ma[i++] })
    while (j < mb.length) out.push({ kind: 'add', text: mb[j++] })
  }
  for (const text of a.slice(a.length - tail)) out.push({ kind: 'same', text })
  return out
}

const CONTEXT = 2

/**
 * An edit as rows to show: the changed lines with two lines of context around
 * them. A multi-edit is one run per edit, in order.
 */
export function editRows(edits: { old: string; new: string }[]): DiffRow[] {
  const out: DiffRow[] = []
  for (const e of edits) {
    const rows = lineDiff(e.old, e.new)
    const keep = rows.map(() => false)
    rows.forEach((r, i) => {
      if (r.kind === 'same') return
      for (let k = Math.max(0, i - CONTEXT); k <= Math.min(rows.length - 1, i + CONTEXT); k++)
        keep[k] = true
    })
    out.push(...rows.filter((_, i) => keep[i]))
  }
  return out
}

/** The 1-based line where `snippet` begins in `content`, or null if it isn't there. */
export function lineOfSnippet(content: string, snippet: string): number | null {
  if (!snippet.trim()) return null
  const at = content.indexOf(snippet)
  if (at === -1) return null
  return content.slice(0, at).split('\n').length
}

/** `abs` relative to `root`, or null when it lies outside it. */
export function relativeTo(root: string, abs: string): string | null {
  const r = root.endsWith('/') ? root : `${root}/`
  return abs.startsWith(r) && abs.length > r.length ? abs.slice(r.length) : null
}
