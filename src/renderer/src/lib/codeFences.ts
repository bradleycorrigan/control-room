/**
 * Splits a message you typed into plain text and ``` code blocks, so the chat
 * can draw the code as code and leave everything else exactly as typed.
 *
 * Typed messages are looser than markdown files: people paste code straight
 * after the opening fence (```   case …), and forget the closing one. So:
 * - ```sql (a word right after the fence) names the language.
 * - Anything else after the fence is the code's first line.
 * - A fence that never closes runs to the end of the message.
 * - The code loses the indent all its lines share, so pasted code sits left.
 */
export type MessagePart =
  { kind: 'text'; text: string } | { kind: 'code'; text: string; lang?: string }

const FENCE = /^\s*```(.*)$/

export function splitCodeFences(text: string): MessagePart[] {
  const lines = text.replace(/\r\n/g, '\n').split('\n')
  const parts: MessagePart[] = []
  let plain: string[] = []
  const flushText = (): void => {
    const t = plain.join('\n').replace(/^\n+|\n+$/g, '')
    if (t) parts.push({ kind: 'text', text: t })
    plain = []
  }
  for (let i = 0; i < lines.length; i++) {
    const open = FENCE.exec(lines[i])
    if (!open) {
      plain.push(lines[i])
      continue
    }
    flushText()
    const rest = open[1]
    const lang = /^[\w+#.-]{1,20}$/.exec(rest)?.[0]
    const code: string[] = []
    if (!lang && rest.trim()) code.push(rest)
    for (i++; i < lines.length; i++) {
      const close = /^(.*?)```\s*$/.exec(lines[i])
      if (close) {
        // Code typed on the closing fence's line still belongs to the block.
        if (close[1].trim()) code.push(close[1])
        break
      }
      code.push(lines[i])
    }
    parts.push({ kind: 'code', text: dedent(code), lang })
  }
  flushText()
  return parts
}

function dedent(lines: string[]): string {
  while (lines.length && !lines[0].trim()) lines.shift()
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop()
  const indents = lines.filter((l) => l.trim()).map((l) => /^[ \t]*/.exec(l)![0].length)
  const cut = indents.length ? Math.min(...indents) : 0
  return lines.map((l) => l.slice(cut)).join('\n')
}
