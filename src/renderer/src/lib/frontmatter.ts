/**
 * The YAML block at the top of a SKILL.md, as a list of properties, plus the
 * Markdown after it. Reads the flat `key: value` shapes skills use (plain,
 * quoted, `>` and `|` blocks, and `- item` lists); anything it can't read is
 * left out of the list, never guessed at. The text is untrusted.
 */
export interface Frontmatter {
  props: { key: string; value: string }[]
  body: string
}

export function parseFrontmatter(text: string): Frontmatter {
  const m = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(text)
  if (!m) return { props: [], body: text }
  const props: { key: string; value: string }[] = []
  const lines = m[1].split(/\r?\n/)
  for (let i = 0; i < lines.length; i++) {
    const kv = /^([A-Za-z0-9_-][\w .-]*?):[ \t]*(.*)$/.exec(lines[i])
    if (!kv) continue
    const key = kv[1].trim()
    let value = kv[2].trim()
    const block = /^[>|][+-]?$/.test(value)
    if (block || value === '') {
      // Indented lines (or "- item" lines) that follow belong to this key.
      const parts: string[] = []
      while (i + 1 < lines.length && /^(?:[ \t]+\S|[ \t]*-[ \t])/.test(lines[i + 1])) {
        parts.push(lines[++i].trim().replace(/^-[ \t]+/, ''))
      }
      value = parts.join(block && value.startsWith('|') ? '\n' : ' ').trim()
    }
    value = value.replace(/^(["'])([\s\S]*)\1$/, '$2')
    if (value) props.push({ key, value })
  }
  return { props, body: text.slice(m[0].length) }
}
