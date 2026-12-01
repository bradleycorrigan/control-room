// Jira wiki markup <-> the HTML the description editor shows and edits.
//
// Wiki → blocks → HTML to open the editor; HTML → blocks → wiki to save.
// Pure text in, text out: nothing here touches the DOM, so
// scripts/verify-pure-logic.ts checks the round trip in plain node.
//
// What it understands: headings, paragraphs, bullet and numbered lists (nested
// by marker, "**" and "*#"), {code}/{noformat} blocks, bq. quotes, rules, and
// inline bold, italic, {{mono}} and links. Everything else (tables, {quote}
// blocks, @-mentions, images, file links) is carried through byte for byte: a
// table or {quote} shows as a read-only block, a mention or image as a small
// chip, and both save back exactly as they came.

export type Inline =
  | { t: 'text'; v: string }
  | { t: 'b' | 'i'; c: Inline[] }
  | { t: 'code'; v: string }
  /** `f` is how the link was written: bare URL, [url], or [label|url]. */
  | { t: 'link'; url: string; label: string; f: 'b' | 'o' | 'l' }
  | { t: 'atom'; raw: string }

export type Block =
  | { k: 'p'; c: Inline[] }
  | { k: 'h'; level: number; c: Inline[] }
  | { k: 'list'; items: { marker: string; c: Inline[] }[] }
  | { k: 'code'; tag: 'code' | 'noformat'; param: string; text: string }
  | { k: 'bq'; c: Inline[] }
  | { k: 'hr' }
  | { k: 'raw'; text: string }

// ---------------------------------------------------------------------------
// Inline tokens

type TokenKind = 'atom' | 'link' | 'code' | 'b' | 'i' | 'url'
interface Token {
  kind: TokenKind
  index: number
  text: string
}

const TOKEN =
  /(\[~[^\]\n]+\]|\[\^[^\]\n]+\]|![^!\s][^!\n]*!)|(\[[^\]\n|]+\|https?:\/\/[^\]\n|]+\]|\[https?:\/\/[^\]\n|]+\])|(\{\{[^}\n]+\}\})|(\*(?!\s)[^*\n]*?[^\s*]\*)|(_(?!\s)[^_\n]*?[^\s_]_)|(https?:\/\/[^\s|\]]+)/g

/** Where styled or linked text starts in `text`; a backslash before one switches it off. */
function findTokens(text: string): Token[] {
  const out: Token[] = []
  for (const m of text.matchAll(TOKEN)) {
    const index = m.index ?? 0
    const t = m[0]
    if (text[index - 1] === '\\') continue
    const kind: TokenKind = m[1]
      ? 'atom'
      : m[2]
        ? 'link'
        : m[3]
          ? 'code'
          : m[4]
            ? 'b'
            : m[5]
              ? 'i'
              : 'url'
    // * and _ only style at word edges: "a*b*c" and snake_case_names stay as typed.
    if (kind === 'b' || kind === 'i') {
      const before = text[index - 1]
      const after = text[index + t.length]
      if ((before && /\w/.test(before)) || (after && /\w/.test(after))) continue
    }
    out.push({ kind, index, text: t })
  }
  return out
}

function pushText(out: Inline[], v: string): void {
  if (!v) return
  const last = out[out.length - 1]
  if (last?.t === 'text') last.v += v
  else out.push({ t: 'text', v })
}

export function parseInline(text: string): Inline[] {
  const out: Inline[] = []
  let at = 0
  for (const tok of findTokens(text)) {
    if (tok.index < at) continue
    pushText(out, text.slice(at, tok.index))
    at = tok.index + tok.text.length
    const t = tok.text
    switch (tok.kind) {
      case 'atom':
        out.push({ t: 'atom', raw: t })
        break
      case 'link': {
        const body = t.slice(1, -1)
        const bar = body.indexOf('|')
        if (bar === -1) out.push({ t: 'link', url: body, label: body, f: 'o' })
        else out.push({ t: 'link', url: body.slice(bar + 1), label: body.slice(0, bar), f: 'l' })
        break
      }
      case 'code':
        out.push({ t: 'code', v: t.slice(2, -2) })
        break
      case 'b':
        out.push({ t: 'b', c: parseInline(t.slice(1, -1)) })
        break
      case 'i':
        out.push({ t: 'i', c: parseInline(t.slice(1, -1)) })
        break
      default:
        out.push({ t: 'link', url: t, label: t, f: 'b' })
    }
  }
  pushText(out, text.slice(at))
  return out
}

/** Plain text that would read back as formatting gets a backslash at its start. */
function escapeText(text: string): string {
  const hits = findTokens(text).filter((t) => t.kind !== 'url')
  if (!hits.length) return text
  let out = ''
  let at = 0
  for (const h of hits) {
    out += text.slice(at, h.index) + '\\'
    at = h.index
  }
  return out + text.slice(at)
}

export function serializeInline(nodes: Inline[]): string {
  let out = ''
  for (const n of nodes) {
    switch (n.t) {
      case 'text':
        out += escapeText(n.v)
        break
      case 'code':
        out += n.v ? `{{${n.v}}}` : ''
        break
      case 'atom':
        out += n.raw
        break
      case 'link':
        out +=
          n.f === 'b' && n.label === n.url
            ? n.url
            : n.f === 'o' && n.label === n.url
              ? `[${n.url}]`
              : n.label === n.url && n.label === ''
                ? ''
                : `[${n.label}|${n.url}]`
        break
      default: {
        // Styles hug their text: "*bold *" isn't bold, so the spaces move out.
        const inner = serializeInline(n.c)
        const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(inner)!
        const mark = n.t === 'b' ? '*' : '_'
        out += m[2] ? `${m[1]}${mark}${m[2]}${mark}${m[3]}` : inner
      }
    }
  }
  return out
}

// ---------------------------------------------------------------------------
// Blocks

const BLOCK_START = /^(h[1-6]\.|[*#-]+\s|\||\{(code|noformat|quote)|bq\. |-{4,}$)/
const ITEM = /^([*#-]+)\s+(.*)$/

export function parseWiki(source: string): Block[] {
  const lines = source.replace(/\r\n?/g, '\n').split('\n')
  const blocks: Block[] = []
  let i = 0
  while (i < lines.length) {
    const trimmed = lines[i].trim()
    const fence = trimmed.match(/^\{(code|noformat|quote)(:[^}]*)?\}(.*)$/)
    if (fence) {
      const tag = fence[1]
      const close = `{${tag}}`
      const body: string[] = []
      const raw: string[] = [lines[i]]
      let rest = fence[3]
      i++
      for (;;) {
        const at = rest.indexOf(close)
        if (at !== -1) {
          body.push(rest.slice(0, at))
          break
        }
        body.push(rest)
        if (i >= lines.length) break
        rest = lines[i]
        raw.push(lines[i])
        i++
      }
      if (tag === 'quote') blocks.push({ k: 'raw', text: raw.join('\n') })
      else {
        blocks.push({
          k: 'code',
          tag: tag as 'code' | 'noformat',
          param: fence[2] ? fence[2].slice(1) : '',
          text: body.join('\n').replace(/^\n+|\n+$/g, '')
        })
      }
      continue
    }
    if (!trimmed) {
      i++
      continue
    }
    const heading = trimmed.match(/^h([1-6])\.\s*(.*)$/)
    if (heading) {
      blocks.push({ k: 'h', level: Number(heading[1]), c: parseInline(heading[2]) })
      i++
      continue
    }
    if (/^-{4,}$/.test(trimmed)) {
      blocks.push({ k: 'hr' })
      i++
      continue
    }
    if (trimmed.startsWith('bq. ')) {
      blocks.push({ k: 'bq', c: parseInline(trimmed.slice(4)) })
      i++
      continue
    }
    if (trimmed.startsWith('|')) {
      const rows: string[] = []
      while (i < lines.length && lines[i].trim().startsWith('|')) rows.push(lines[i++].trim())
      blocks.push({ k: 'raw', text: rows.join('\n') })
      continue
    }
    if (ITEM.test(trimmed)) {
      const items: { marker: string; c: Inline[] }[] = []
      for (;;) {
        const m = i < lines.length ? lines[i].trim().match(ITEM) : null
        if (!m) break
        items.push({ marker: m[1], c: parseInline(m[2]) })
        i++
      }
      blocks.push({ k: 'list', items })
      continue
    }
    const para: string[] = []
    while (i < lines.length && lines[i].trim() && !BLOCK_START.test(lines[i].trim())) {
      para.push(lines[i].trim())
      i++
    }
    if (para.length) blocks.push({ k: 'p', c: parseInline(para.join('\n')) })
    else i++
  }
  return blocks
}

export function serializeBlocks(blocks: Block[]): string {
  const out: string[] = []
  for (const b of blocks) {
    switch (b.k) {
      case 'p': {
        const text = serializeInline(b.c)
        if (!text.trim()) break
        // A typed "* " or "h1." at a line's start would turn into a list or heading.
        out.push(
          text
            .split('\n')
            .map((l) => (BLOCK_START.test(l.trim()) ? `\\${l}` : l))
            .join('\n')
        )
        break
      }
      case 'h':
        out.push(`h${b.level}. ${serializeInline(b.c).replace(/\n+/g, ' ')}`)
        break
      case 'list':
        out.push(
          b.items
            .map((it) => `${it.marker} ${serializeInline(it.c).replace(/\n+/g, ' ')}`)
            .join('\n')
        )
        break
      case 'code':
        out.push(`{${b.tag}${b.param ? `:${b.param}` : ''}}\n${b.text}\n{${b.tag}}`)
        break
      case 'bq':
        out.push(`bq. ${serializeInline(b.c).replace(/\n+/g, ' ')}`)
        break
      case 'hr':
        out.push('----')
        break
      default:
        out.push(b.text)
    }
  }
  return out.join('\n\n')
}

/** Wiki as it is written back: blank lines between blocks, nothing else changed. */
export function canonicalWiki(source: string): string {
  return serializeBlocks(parseWiki(source))
}

// ---------------------------------------------------------------------------
// Blocks → HTML

const esc = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** What a chip shows for text the editor can't edit. */
function atomLabel(raw: string, people: Record<string, string>): string {
  if (raw.startsWith('[~')) {
    const id = raw
      .slice(2, -1)
      .replace(/^accountid:/, '')
      .split('|')[0]
    return `@${people[id] ?? raw.split('|')[1]?.replace(/\]$/, '') ?? 'someone'}`
  }
  if (raw.startsWith('[^')) return raw.slice(2, -1)
  return raw.slice(1, -1).split('|')[0]
}

function inlineHtml(nodes: Inline[], people: Record<string, string>): string {
  return nodes
    .map((n) => {
      switch (n.t) {
        case 'text':
          return esc(n.v).replace(/\n/g, '<br>')
        case 'b':
          return `<b>${inlineHtml(n.c, people)}</b>`
        case 'i':
          return `<i>${inlineHtml(n.c, people)}</i>`
        case 'code':
          return `<code>${esc(n.v)}</code>`
        case 'link':
          return `<a href="${esc(n.url)}" data-f="${n.f}">${esc(n.label)}</a>`
        default:
          return `<span class="wiki-atom" contenteditable="false" data-w="${esc(n.raw)}">${esc(atomLabel(n.raw, people))}</span>`
      }
    })
    .join('')
}

export function blocksToHtml(blocks: Block[], people: Record<string, string> = {}): string {
  return blocks
    .map((b) => {
      switch (b.k) {
        case 'p':
          return `<p>${inlineHtml(b.c, people)}</p>`
        case 'h':
          return `<h${b.level}>${inlineHtml(b.c, people)}</h${b.level}>`
        case 'list': {
          const tag = /#$/.test(b.items[0].marker) ? 'ol' : 'ul'
          const lis = b.items
            .map(
              (it) =>
                `<li data-m="${esc(it.marker)}" data-d="${it.marker.length - 1}"${/#$/.test(it.marker) ? ' data-o="1"' : ''}>${inlineHtml(it.c, people)}</li>`
            )
            .join('')
          return `<${tag}>${lis}</${tag}>`
        }
        case 'code':
          return `<pre data-t="${b.tag}" data-p="${esc(b.param)}">${esc(b.text)}</pre>`
        case 'bq':
          return `<blockquote>${inlineHtml(b.c, people)}</blockquote>`
        case 'hr':
          return '<hr>'
        default:
          return `<div class="wiki-raw" contenteditable="false" data-raw="1">${esc(b.text)}</div>`
      }
    })
    .join('')
}

export function wikiToHtml(wiki: string, people: Record<string, string> = {}): string {
  return blocksToHtml(parseWiki(wiki), people)
}

// ---------------------------------------------------------------------------
// HTML → blocks. A small tolerant reader for the HTML the editor holds (ours,
// plus what the browser adds while you type: <div>, <strong>, <br>, &nbsp;).

interface HNode {
  tag: string
  attrs: Record<string, string>
  children: HNode[]
  /** Set on text nodes. */
  text?: string
}

const VOID = new Set(['br', 'hr', 'img', 'input', 'meta', 'wbr'])
const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' '
}

function decode(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, e: string) => {
    if (e[0] === '#') {
      const n = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)
      return Number.isFinite(n) ? String.fromCodePoint(n) : all
    }
    return ENTITIES[e.toLowerCase()] ?? all
  })
}

// An unquoted value can't start or hold a quote: otherwise `""` matches it two
// ways, and a run of `"" !=` backtracks exponentially (CodeQL js/redos).
const HTML_TOKEN =
  /<!--[\s\S]*?-->|<(\/?)([a-zA-Z][a-zA-Z0-9]*)((?:\s+[^\s=>/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>"']+))?)*)\s*\/?>|[^<]+|</g

function parseHtml(html: string): HNode[] {
  const root: HNode = { tag: '#root', attrs: {}, children: [] }
  const stack: HNode[] = [root]
  for (const m of html.matchAll(HTML_TOKEN)) {
    const tok = m[0]
    if (tok.startsWith('<!--')) continue
    const top = stack[stack.length - 1]
    if (m[2] === undefined) {
      top.children.push({ tag: '#text', attrs: {}, children: [], text: decode(tok) })
      continue
    }
    const tag = m[2].toLowerCase()
    if (m[1]) {
      const at = stack.map((n) => n.tag).lastIndexOf(tag)
      if (at > 0) stack.length = at
      continue
    }
    const attrs: Record<string, string> = {}
    for (const a of m[3].matchAll(/([^\s=>/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)) {
      attrs[a[1].toLowerCase()] = decode(a[2] ?? a[3] ?? a[4] ?? '')
    }
    const node: HNode = { tag, attrs, children: [] }
    top.children.push(node)
    if (!VOID.has(tag) && !tok.endsWith('/>')) stack.push(node)
  }
  return root.children
}

const BLOCK_TAGS = new Set([
  'p',
  'div',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'ul',
  'ol',
  'pre',
  'blockquote',
  'hr',
  'table',
  'li'
])

function textOf(n: HNode): string {
  if (n.tag === '#text') return n.text ?? ''
  if (n.tag === 'br') return '\n'
  return n.children.map(textOf).join('')
}

function inlineFrom(nodes: HNode[]): Inline[] {
  const out: Inline[] = []
  const walk = (list: HNode[], into: Inline[]): void => {
    for (const n of list) {
      if (n.tag === '#text') pushText(into, n.text ?? '')
      else if (n.tag === 'br') pushText(into, '\n')
      else if (n.tag === 'b' || n.tag === 'strong' || n.tag === 'i' || n.tag === 'em') {
        const c: Inline[] = []
        walk(n.children, c)
        if (c.length) into.push({ t: n.tag === 'b' || n.tag === 'strong' ? 'b' : 'i', c })
      } else if (n.tag === 'code') {
        const v = textOf(n)
        if (v) into.push({ t: 'code', v })
      } else if (n.tag === 'a' && n.attrs.href) {
        const label = textOf(n)
        const f = n.attrs['data-f']
        into.push({
          t: 'link',
          url: n.attrs.href,
          label,
          f: f === 'b' || f === 'o' ? f : 'l'
        })
      } else if (n.attrs['data-w'] !== undefined) {
        into.push({ t: 'atom', raw: n.attrs['data-w'] })
      } else walk(n.children, into)
    }
  }
  walk(nodes, out)
  // The browser's trailing <br> keeps an empty line open; it isn't text.
  const last = out[out.length - 1]
  if (last?.t === 'text') last.v = last.v.replace(/\n+$/, '')
  return out.filter((n) => !(n.t === 'text' && n.v === ''))
}

const blank = (c: Inline[]): boolean => c.every((n) => n.t === 'text' && !n.v.trim())

function listItems(list: HNode, prefix: string, out: { marker: string; c: Inline[] }[]): void {
  const ordered = list.tag === 'ol'
  // Only a list that changed kind (bullets to numbers) renames its markers; a
  // "#*" child in a numbered list is a bullet on purpose.
  const first = list.children.find((li) => li.tag === 'li')?.attrs['data-m']
  const converted = Boolean(first && /^[*#-]+$/.test(first) && first.endsWith('#') !== ordered)
  for (const li of list.children) {
    if (li.tag !== 'li') continue
    let marker = li.attrs['data-m']
    if (!marker || !/^[*#-]+$/.test(marker)) marker = prefix + (ordered ? '#' : '*')
    else {
      if (converted) marker = marker.slice(0, -1) + (ordered ? '#' : '*')
    }
    const own = li.children.filter((n) => n.tag !== 'ul' && n.tag !== 'ol')
    const c = inlineFrom(own)
    if (!blank(c)) out.push({ marker, c })
    for (const sub of li.children) {
      if (sub.tag === 'ul' || sub.tag === 'ol') listItems(sub, marker, out)
    }
  }
}

function blocksFrom(nodes: HNode[]): Block[] {
  const blocks: Block[] = []
  let run: HNode[] = []
  const flush = (): void => {
    const c = inlineFrom(run)
    run = []
    if (!blank(c)) blocks.push({ k: 'p', c })
  }
  for (const n of nodes) {
    if (n.tag === '#text' || !BLOCK_TAGS.has(n.tag)) {
      run.push(n)
      continue
    }
    flush()
    const level = /^h([1-6])$/.exec(n.tag)
    if (level) {
      const c = inlineFrom(n.children)
      if (!blank(c)) blocks.push({ k: 'h', level: Number(level[1]), c })
    } else if (n.tag === 'ul' || n.tag === 'ol') {
      const items: { marker: string; c: Inline[] }[] = []
      listItems(n, '', items)
      if (items.length) blocks.push({ k: 'list', items })
    } else if (n.tag === 'pre') {
      const tag = n.attrs['data-t'] === 'noformat' ? 'noformat' : 'code'
      blocks.push({
        k: 'code',
        tag,
        param: n.attrs['data-p'] ?? '',
        text: textOf(n).replace(/^\n+|\n+$/g, '')
      })
    } else if (n.tag === 'blockquote') {
      const c = inlineFrom(n.children)
      if (!blank(c)) blocks.push({ k: 'bq', c })
    } else if (n.tag === 'hr') blocks.push({ k: 'hr' })
    else if (n.attrs['data-raw'] !== undefined) blocks.push({ k: 'raw', text: textOf(n) })
    else if (n.children.some((ch) => BLOCK_TAGS.has(ch.tag))) blocks.push(...blocksFrom(n.children))
    else {
      const c = inlineFrom(n.children)
      if (!blank(c)) blocks.push({ k: 'p', c })
    }
  }
  flush()
  return blocks
}

export function htmlToBlocks(html: string): Block[] {
  return blocksFrom(parseHtml(html))
}

/** What the editor holds, as Jira wiki markup. */
export function htmlToWiki(html: string): string {
  return serializeBlocks(htmlToBlocks(html))
}
