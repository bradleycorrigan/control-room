// Your own chat messages: ``` blocks split out as code, everything else kept
// exactly as typed. Typed fences are looser than a markdown file's.
import { splitCodeFences } from '../src/renderer/src/lib/codeFences'

let failed = 0
const check = (name: string, ok: boolean, detail = ''): void => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  (${detail})`}`)
  if (!ok) failed++
}
const show = (v: unknown): string => JSON.stringify(v)

// No fences: one text part, untouched (a * or _ stays as typed).
const plain = splitCodeFences('fix *this* please\n  and_that')
check(
  'plain text stays one part, as typed',
  show(plain) === show([{ kind: 'text', text: 'fix *this* please\n  and_that' }]),
  show(plain)
)

// A language right after the fence.
const sql = splitCodeFences('before\n```sql\nselect 1\n```\nafter')
check(
  '```sql names the language',
  show(sql) ===
    show([
      { kind: 'text', text: 'before' },
      { kind: 'code', text: 'select 1', lang: 'sql' },
      { kind: 'text', text: 'after' }
    ]),
  show(sql)
)

// Code pasted on the fence's own line, indented: the shape from the chat.
const pasted = splitCodeFences(
  "```   case\n      when a then 'x'\n   end as y,\n```\ni feel like this should be simpler"
)
check(
  'code on the opening fence line is code, shared indent removed',
  show(pasted) ===
    show([
      { kind: 'code', text: "case\n   when a then 'x'\nend as y," },
      { kind: 'text', text: 'i feel like this should be simpler' }
    ]),
  show(pasted)
)

// A fence never closed runs to the end.
const open = splitCodeFences('look:\n```\nline one\nline two')
check(
  'an unclosed fence runs to the end',
  show(open) ===
    show([
      { kind: 'text', text: 'look:' },
      { kind: 'code', text: 'line one\nline two' }
    ]),
  show(open)
)

if (failed) {
  console.log(`\n${failed} check(s) failed`)
  process.exit(1)
}
console.log('\nall code-fence checks passed')
