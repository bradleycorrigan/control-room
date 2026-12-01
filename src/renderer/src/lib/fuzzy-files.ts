// Finds files by typing part of a name or path. Pure: no OS, no React.
//
// Rank, best first: the query is inside the file name in one piece, then its
// letters appear in order in the file name, then in one piece in the whole
// path, then in order in the path. Inside a tier a name that starts with the
// query wins, then shorter paths. Case is ignored.

export interface FileMatch {
  path: string
  /** Where the file name starts in `path`. */
  nameStart: number
  /** Indexes into `path` of the characters that matched, for emphasis. */
  positions: number[]
  score: number
}

const TIER = 1000

function contiguous(haystack: string, needle: string): number[] | null {
  const at = haystack.indexOf(needle)
  if (at < 0) return null
  return Array.from({ length: needle.length }, (_, i) => at + i)
}

function scattered(haystack: string, needle: string): number[] | null {
  const out: number[] = []
  let from = 0
  for (const ch of needle) {
    const at = haystack.indexOf(ch, from)
    if (at < 0) return null
    out.push(at)
    from = at + 1
  }
  return out
}

/** How spread out an in-order match is: tighter reads as better. */
function spread(positions: number[], length: number): number {
  return Math.min(150, positions[positions.length - 1] - positions[0] + 1 - length)
}

export function matchFile(path: string, rawQuery: string): FileMatch | null {
  const query = rawQuery.replace(/\s+/g, '').toLowerCase()
  if (!query) return null
  const lower = path.toLowerCase()
  const nameStart = path.lastIndexOf('/') + 1
  const name = lower.slice(nameStart)

  let tier: number
  let positions: number[]
  let bonus = 0
  const inName = contiguous(name, query)
  const scatteredName = inName ? null : scattered(name, query)
  const inPath = inName || scatteredName ? null : contiguous(lower, query)
  const scatteredPath = inName || scatteredName || inPath ? null : scattered(lower, query)
  if (inName) {
    tier = 4
    positions = inName.map((i) => i + nameStart)
    if (inName[0] === 0) bonus = 200
    if (name === query) bonus = 400
  } else if (scatteredName) {
    tier = 3
    positions = scatteredName.map((i) => i + nameStart)
    bonus = -spread(positions, query.length)
  } else if (inPath) {
    tier = 2
    positions = inPath
  } else if (scatteredPath) {
    tier = 1
    positions = scatteredPath
    bonus = -spread(positions, query.length)
  } else return null

  return { path, nameStart, positions, score: tier * TIER + bonus - Math.min(path.length, 400) }
}

/** The best `limit` matches for `query`, best first. An empty query matches nothing. */
export function rankFiles(paths: readonly string[], query: string, limit = 50): FileMatch[] {
  const found: FileMatch[] = []
  for (const p of paths) {
    const m = matchFile(p, query)
    if (m) found.push(m)
  }
  found.sort((a, b) => b.score - a.score || a.path.localeCompare(b.path))
  return found.slice(0, limit)
}
