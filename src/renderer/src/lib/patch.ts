// Reading a unified git patch into rows with line numbers on both sides.

/**
 * One row of a rendered patch: the text, and where it sits in each side.
 *
 * "Which line?" is the first question anyone asks of a diff, and a bare patch
 * cannot answer it — the numbers only exist in the `@@` headers, as a starting
 * point you are expected to count on from.
 */
export interface PatchLine {
  text: string
  /** Line number in the base file, or null on an added line and a hunk header. */
  before: number | null
  /** Line number in the new file, or null on a removed line and a hunk header. */
  after: number | null
}

/** One file's slice of the unified patch, keyed by the path it belongs to. */
export function splitPatchByFile(patch: string): Map<string, PatchLine[]> {
  const byPath = new Map<string, PatchLine[]>()
  let current: PatchLine[] | null = null
  let before = 0
  let after = 0
  for (const line of patch.split('\n')) {
    if (line.startsWith('diff --git ')) {
      // `diff --git a/x b/x` — take the b-side, which is the path after any
      // rename and the one the file list is keyed by.
      const match = /^diff --git a\/.* b\/(.*)$/.exec(line)
      current = []
      byPath.set(match ? match[1] : line, current)
      continue
    }
    // Everything before the first header, and the per-file index/--- /+++
    // preamble, is noise once the file already has a heading of its own.
    if (!current) continue
    if (
      line.startsWith('index ') ||
      line.startsWith('--- ') ||
      line.startsWith('+++ ') ||
      line.startsWith('new file mode ') ||
      line.startsWith('deleted file mode ') ||
      line.startsWith('similarity index ') ||
      line.startsWith('rename from ') ||
      line.startsWith('rename to ')
    ) {
      continue
    }
    // `@@ -12,7 +12,9 @@` resets both counters. The counts after the commas
    // are hunk lengths, not needed — walking the lines gives the same answer.
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line)
    if (hunk) {
      before = Number(hunk[1])
      after = Number(hunk[2])
      current.push({ text: line, before: null, after: null })
      continue
    }
    if (line.startsWith('+')) {
      current.push({ text: line, before: null, after: after++ })
    } else if (line.startsWith('-')) {
      current.push({ text: line, before: before++, after: null })
    } else if (line.startsWith('\\')) {
      // "\ No newline at end of file" belongs to neither side.
      current.push({ text: line, before: null, after: null })
    } else {
      current.push({ text: line, before: before++, after: after++ })
    }
  }
  // A patch ends with a newline, so the last file always picked up a blank
  // line and its box drew an empty row under the final hunk.
  for (const lines of byPath.values()) {
    while (lines.length > 0 && lines[lines.length - 1].text.trim() === '') lines.pop()
  }
  return byPath
}

export function lineClass(line: string): string {
  if (line.startsWith('@@')) return 'diff-line diff-hunk'
  if (line.startsWith('+')) return 'diff-line diff-add'
  if (line.startsWith('-')) return 'diff-line diff-remove'
  return 'diff-line'
}
