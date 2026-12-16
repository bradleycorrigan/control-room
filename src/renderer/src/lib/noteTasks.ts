// "- [ ]" and "- [x]" lines in a note: flip the nth one. Lines inside a code
// fence are not check boxes, the same rule MarkdownText uses to draw them.

const TASK = /^(\s*(?:[-*+]|\d+[.)])\s+)\[( |x|X)\](\s+.*)$/

/** `text` with the `index`th check box flipped; unchanged when there is no such box. */
export function toggleTask(text: string, index: number): string {
  const lines = text.split('\n')
  let n = 0
  let fenced = false
  for (let i = 0; i < lines.length; i++) {
    if (/^\s*```/.test(lines[i])) {
      fenced = !fenced
      continue
    }
    if (fenced) continue
    const m = TASK.exec(lines[i])
    if (!m) continue
    if (n++ === index) {
      lines[i] = `${m[1]}[${m[2] === ' ' ? 'x' : ' '}]${m[3]}`
      break
    }
  }
  return lines.join('\n')
}
