/**
 * The headings of a Markdown document, in order, for an outline. `index` is the
 * heading's place among all headings: MarkdownText puts it on each heading as
 * `data-heading`, so an outline entry can find the heading it names. Follows
 * MarkdownText's own rules: front matter and fenced code are skipped.
 */
export function markdownHeadings(text: string): { index: number; level: number; text: string }[] {
  const body = text.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '')
  const out: { index: number; level: number; text: string }[] = []
  let fenced = false
  for (const line of body.replace(/\r\n/g, '\n').split('\n')) {
    if (/^\s*```/.test(line)) {
      fenced = !fenced
      continue
    }
    if (fenced) continue
    const m = /^(#{1,6})\s+(.*)$/.exec(line)
    if (m) out.push({ index: out.length, level: m[1].length, text: m[2].replace(/[`*_]/g, '') })
  }
  return out
}
