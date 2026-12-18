import { closeSync, fstatSync, openSync, readSync } from 'node:fs'
import { findSessionTranscriptPath } from './transcripts'

/** One thing an app note says happened, with the session it is about. */
export interface AppNoteLine {
  text: string
  sessionId: string | null
  /** You asked for it (the chief did it on your word). */
  asked: boolean
  /** The chief is watching the session and will report back. */
  watching: boolean
}

const APP_PREFIX = '[Control Room]'

/** A "[Control Room]" note, read into lines; null for anything else. */
export function appNote(text: string): { lines: AppNoteLine[]; more: string } | null {
  const t = text.trim()
  if (!t.startsWith(APP_PREFIX)) return null
  const body = t.slice(APP_PREFIX.length).trim()
  const rows = body.split('\n')
  const listed = rows.filter((r) => /^\s*- /.test(r)).map((r) => r.replace(/^\s*- /, ''))
  const read = (raw: string): AppNoteLine => {
    let s = raw.trim()
    const asked = /\s*\[asked by the user\]\s*$/.test(s)
    s = s.replace(/\s*\[asked by the user\]\s*$/, '')
    const id = s.match(/\s*\(session id ([0-9a-zA-Z-]{6,})(, and I am watching it for you)?\)/)
    if (id) s = s.replace(id[0], '')
    return { text: s.trim(), sessionId: id?.[1] ?? null, asked, watching: Boolean(id?.[2]) }
  }
  if (listed.length > 0) return { lines: listed.map(read), more: '' }
  // A note with no list (a new day, a handover request): its first line, the rest folded.
  const [first, ...rest] = rows
  return { lines: [read(first ?? '')], more: rest.join('\n').trim() }
}

/**
 * A session's conversation for the chat view, read from Claude Code's own
 * transcript: what you said, what Claude said, and each tool call as one
 * line. Read-only, and every field is untrusted text the renderer escapes.
 */

export type ChatEntry =
  | {
      kind: 'user'
      id: string
      text: string
      at: string | null
      /** Keys of images you pasted, fetched one by one with readChatImage. */
      images: string[]
    }
  | { kind: 'assistant'; id: string; text: string; at: string | null }
  /**
   * A new turn that no message of yours started: a background task finishing
   * wakes Claude up. Not shown; it stops the previous reply being folded into
   * the new turn's work.
   */
  | { kind: 'turn'; id: string; at: string | null }
  /**
   * Claude Code ran out of room and summarised the conversation so far. The
   * summary is stored as a message from you, so without this it showed as a
   * long message you never wrote. Shown as a divider.
   */
  | { kind: 'compacted'; id: string; at: string | null }
  /**
   * A note Control Room sent the chief ("[Control Room] Something happened:
   * …"). Stored as a message from you, so it showed as a bubble you never
   * wrote, raw session ids and all. Shown as event lines instead.
   */
  | {
      kind: 'app'
      id: string
      at: string | null
      /** The note as sent, so a sender can still find its own message. */
      text: string
      lines: AppNoteLine[]
      /** The rest of a long note (a new day's carry-over), shown on request. */
      more: string
    }
  /**
   * A command you ran yourself with `!` in the terminal. Claude Code stores
   * it as two messages from you, the command and then its output, both in
   * tags, so it used to vanish, and the reply before it folded into the next
   * turn's work as if no turn had ended.
   */
  | {
      kind: 'shell'
      id: string
      command: string
      /** What it printed; empty until the output line arrives. */
      output: string
      /** What it printed to its error output. */
      errors: string
      /** It printed to its error output. */
      failed: boolean
      at: string | null
    }
  | {
      kind: 'tool'
      id: string
      name: string
      label: string
      /** What it did, in a few words: a command's own description where it gave one. */
      detail: string
      /** The whole command or path, shown when the row is opened. Empty when detail says it all. */
      full: string
      at: string | null
      added: number | null
      removed: number | null
      failed: boolean
      /** The file a Read, Edit or Write is on, as the tool was given it. */
      file: string | null
      /** The line to open it at: a Read's offset. Null when the input has none. */
      line: number | null
      /** What an edit changed: old and new text, one pair per edit. A Write is one pair with no old text. */
      edits: { old: string; new: string }[] | null
      /** True when the text of an edit was cut to keep the transcript small. */
      cut: boolean
    }

/** A message waiting in Claude Code's queue: sent mid-turn, not yet taken in. */
export interface QueuedMessage {
  text: string
  at: string | null
}

const MAX_BYTES = 3_000_000
const MAX_ENTRIES = 400
/**
 * How far past MAX_ENTRIES the window grows before its oldest entries go. In
 * steps, not one at a time: every entry dropped off the top moves everything
 * under it, and a session at work adds several a second.
 */
const TRIM_STEP = 200

interface Block {
  type?: string
  text?: string
  id?: string
  name?: string
  input?: Record<string, unknown>
  tool_use_id?: string
  is_error?: boolean
  source?: { type?: string; media_type?: string; data?: string }
}

interface Line {
  type?: string
  uuid?: string
  timestamp?: string
  isMeta?: boolean
  isSidechain?: boolean
  isCompactSummary?: boolean
  message?: { role?: string; content?: string | Block[] }
  attachment?: { type?: string; prompt?: unknown; commandMode?: string }
  operation?: string
  content?: unknown
}

/** The words of a queued prompt: a string, or text blocks when it carried images. */
function promptText(prompt: unknown): string {
  if (typeof prompt === 'string') return prompt
  if (!Array.isArray(prompt)) return ''
  return (prompt as Block[])
    .filter((b) => b?.type === 'text')
    .map((b) => str(b.text))
    .join('\n\n')
}

const MAX_EDIT_CHARS = 20_000

/** The file, line and edited text of a Read, Edit or Write, for the chat view's diff and links. */
export function toolPayload(
  name: string,
  input: Record<string, unknown>
): {
  file: string | null
  line: number | null
  edits: { old: string; new: string }[] | null
  cut: boolean
} {
  const file = str(input.file_path) || str(input.notebook_path) || null
  if (!['Read', 'Edit', 'MultiEdit', 'Write'].includes(name))
    return { file: null, line: null, edits: null, cut: false }
  let cut = false
  const clip = (v: unknown): string => {
    const s = str(v)
    if (s.length <= MAX_EDIT_CHARS) return s
    cut = true
    return s.slice(0, MAX_EDIT_CHARS)
  }
  let edits: { old: string; new: string }[] | null = null
  if (name === 'Write') edits = [{ old: '', new: clip(input.content) }]
  else if (name === 'Edit') edits = [{ old: clip(input.old_string), new: clip(input.new_string) }]
  else if (name === 'MultiEdit' && Array.isArray(input.edits))
    edits = (input.edits as Record<string, unknown>[])
      .slice(0, 50)
      .map((e) => ({ old: clip(e.old_string), new: clip(e.new_string) }))
  const offset =
    typeof input.offset === 'number' && input.offset > 0 ? Math.floor(input.offset) : null
  return { file, line: name === 'Read' ? offset : null, edits, cut }
}

function str(v: unknown): string {
  return typeof v === 'string' ? v : ''
}

function lineCount(s: string): number {
  return s ? s.split('\n').length : 0
}

/**
 * A command without the `cd <folder> &&` it starts with: agents put one on
 * nearly every command, so every row began with the same long path and the
 * part that differed was cut off.
 */
export function withoutCd(command: string): string {
  let c = command.trim()
  const lead = /^cd\s+(?:'[^']*'|"[^"]*"|\S+)\s*(?:&&|;)\s*/
  while (lead.test(c)) c = c.replace(lead, '')
  return c
}

/** "Edit", "src/main/poller.ts", +12 −3: the words a tool row shows. */
export function describeTool(
  name: string,
  input: Record<string, unknown>
): { label: string; detail: string; full: string; added: number | null; removed: number | null } {
  const shown = describe(name, input)
  const file = str(input.file_path) || str(input.notebook_path) || str(input.path)
  const full = name === 'Bash' ? str(input.command).trim() : file
  return { ...shown, full: full && full !== shown.detail ? full : '' }
}

function describe(
  name: string,
  input: Record<string, unknown>
): { label: string; detail: string; added: number | null; removed: number | null } {
  const file = str(input.file_path) || str(input.notebook_path) || str(input.path)
  const short = file ? file.split('/').slice(-3).join('/') : ''
  switch (name) {
    case 'Bash': {
      // Claude Code asks for a plain description of every command ("List
      // the worktrees"); it reads as a sentence on its own, so no "Ran".
      const said = str(input.description).trim()
      return said
        ? { label: '', detail: said, added: null, removed: null }
        : { label: 'Ran', detail: withoutCd(str(input.command)), added: null, removed: null }
    }
    case 'Read':
      return { label: 'Read', detail: short, added: null, removed: null }
    case 'Write':
      return {
        label: 'Wrote',
        detail: short,
        added: lineCount(str(input.content)),
        removed: null
      }
    case 'Edit':
    case 'MultiEdit': {
      const edits = Array.isArray(input.edits)
        ? (input.edits as Record<string, unknown>[])
        : [input]
      let added = 0
      let removed = 0
      for (const e of edits) {
        added += lineCount(str(e.new_string))
        removed += lineCount(str(e.old_string))
      }
      return { label: 'Edited', detail: short, added, removed }
    }
    case 'Grep':
    case 'Glob':
      return { label: 'Searched', detail: str(input.pattern), added: null, removed: null }
    case 'WebFetch':
      return { label: 'Fetched', detail: str(input.url), added: null, removed: null }
    case 'WebSearch':
      return { label: 'Searched the web', detail: str(input.query), added: null, removed: null }
    case 'Task':
    case 'Agent':
      return { label: 'Agent', detail: str(input.description), added: null, removed: null }
    case 'TodoWrite':
      return { label: 'Updated the to-do list', detail: '', added: null, removed: null }
    case 'AskUserQuestion':
      return { label: 'Asked you', detail: '', added: null, removed: null }
    case 'ExitPlanMode':
      return { label: 'Presented a plan', detail: '', added: null, removed: null }
    default:
      return {
        label: name.replace(/^mcp__/, '').replace(/__/g, ' · '),
        detail: short || str(input.description),
        added: null,
        removed: null
      }
  }
}

/**
 * A message pasted into the terminal (how Control Room sends a long one)
 * arrives wrapped in `<pasted_content id="…">` tags. Take the words out of
 * the wrapper: they are what you sent.
 */
function unwrapPaste(raw: string): string {
  return raw.replace(
    /<pasted_content id="[^"]*">\n?([\s\S]*?)\n?<\/pasted_content id="[^"]*">/g,
    (_, inner: string) => inner
  )
}

const SHELL_INPUT = /^\s*<bash-input>([\s\S]*?)<\/bash-input>\s*$/
const SHELL_OUTPUT =
  /^\s*<bash-stdout>([\s\S]*?)<\/bash-stdout>\s*<bash-stderr>([\s\S]*?)<\/bash-stderr>\s*$/
const MAX_SHELL_OUTPUT = 40_000

/** A typed slash command arrives as tags; show it as you typed it. Other tagged text is Claude Code's own. */
export function userText(raw: string): string | null {
  const t = unwrapPaste(raw).trim()
  if (!t) return null
  const cmd = t.match(/<command-name>([^<]*)<\/command-name>/)
  if (cmd) {
    const args = t.match(/<command-args>([^<]*)<\/command-args>/)?.[1]?.trim()
    return `${cmd[1].trim()}${args ? ` ${args}` : ''}`
  }
  if (t.startsWith('<')) return null
  return t
}

/**
 * Reads a transcript a piece at a time: feed it text as the file grows and it
 * keeps what it has already made, so a session that's working (and so
 * writing every second) costs only its new lines, never the whole file again.
 */
export class ChatParser {
  private out: ChatEntry[] = []
  private tools = new Map<string, Extract<ChatEntry, { kind: 'tool' }>>()
  private n = 0
  /** A line cut off at the end of the last piece, finished by the next. */
  private partial = ''
  /** Where the window starts in `out`; moves only in TRIM_STEP jumps. */
  private start = 0
  /** Pasted images, by key: a data: URL each. */
  readonly images = new Map<string, string>()
  /**
   * Claude Code's queue as the transcript tells it. Kept whole, Claude Code's
   * own notices too, so a bare "dequeue" takes the right one off the front.
   */
  private queue: { raw: string; text: string | null; at: string | null }[] = []

  /** Your messages still waiting in the queue, oldest first. */
  queued(): QueuedMessage[] {
    return this.queue.flatMap((q) => (q.text ? [{ text: q.text, at: q.at }] : []))
  }

  push(text: string): void {
    const lines = (this.partial + text).split('\n')
    this.partial = lines.pop() ?? ''
    for (const raw of lines) this.line(raw)
  }

  /** Everything so far, including a last line with no newline after it yet. */
  entries(whole = false): ChatEntry[] {
    if (this.partial.trim()) {
      const before = this.out.length
      const saved = this.partial
      this.line(saved)
      // A complete line just lacking its newline: keep it, and don't parse it twice.
      if (this.out.length !== before) this.partial = ''
    }
    // `whole` is for message search, which wants every message, not the chat's window.
    if (whole) return this.out.slice()
    if (this.out.length - this.start > MAX_ENTRIES + TRIM_STEP)
      this.start = this.out.length - MAX_ENTRIES
    return this.out.slice(this.start)
  }

  private line(raw: string): void {
    if (!raw.trim()) return
    let line: Line
    try {
      line = JSON.parse(raw) as Line
    } catch {
      return // a partial line at the start of the window
    }
    if (line.isSidechain || line.isMeta) return
    // A message sent while Claude works waits in a queue, for a minute or
    // more, before Claude takes it in. Until then the transcript has only
    // these lines, so without them the message showed nowhere.
    if (line.type === 'queue-operation') {
      this.queueOp(line)
      return
    }
    const content = line.message?.content
    const id = line.uuid ?? `l${this.n++}`
    const at = typeof line.timestamp === 'string' ? line.timestamp : null
    // A message you sent while Claude was mid-turn. Claude Code takes it into
    // the running turn and records it as a queued_command attachment, not as
    // a user line, so without this it never showed: it looked dropped.
    if (line.type === 'attachment') {
      const a = line.attachment
      if (a?.type === 'queued_command' && a.commandMode === 'task-notification') {
        this.out.push({ kind: 'turn', id, at })
        return
      }
      if (a?.type !== 'queued_command' || (a.commandMode && a.commandMode !== 'prompt')) return
      const t = userText(promptText(a.prompt))
      if (t) this.pushUser(id, t, at, [])
      return
    }
    if (line.type === 'user' && line.isCompactSummary) {
      this.out.push({ kind: 'compacted', id, at })
      return
    }
    if (line.type === 'user') {
      const plain =
        typeof content === 'string'
          ? content
          : Array.isArray(content)
            ? content
                .filter((b) => b.type === 'text')
                .map((b) => str(b.text))
                .join('')
            : ''
      if (this.shell(plain, id, at)) return
      if (typeof content === 'string') {
        const t = userText(content)
        if (t) this.pushUser(id, t, at, [])
        return
      }
      if (!Array.isArray(content)) return
      const words = content
        .filter((b) => b.type === 'text')
        .map((b) => userText(str(b.text)))
        .filter((t): t is string => !!t)
        .join('\n\n')
      const images: string[] = []
      content.forEach((b, i) => {
        const src = b.source
        if (
          b.type === 'image' &&
          src?.type === 'base64' &&
          typeof src.data === 'string' &&
          /^image\/(png|jpeg|gif|webp)$/.test(src.media_type ?? '')
        ) {
          const key = `${id}:${i}`
          this.images.set(key, `data:${src.media_type};base64,${src.data}`)
          images.push(key)
        }
      })
      if (words || images.length) this.pushUser(id, words, at, images)
      for (const b of content) {
        if (b.type === 'tool_result' && b.is_error && b.tool_use_id) {
          const tool = this.tools.get(b.tool_use_id)
          if (tool) tool.failed = true
        }
      }
    } else if (line.type === 'assistant') {
      if (typeof content === 'string') {
        if (content.trim()) this.out.push({ kind: 'assistant', id, text: content.trim(), at })
        return
      }
      if (!Array.isArray(content)) return
      content.forEach((b, i) => {
        if (b.type === 'text' && str(b.text).trim()) {
          this.out.push({ kind: 'assistant', id: `${id}:${i}`, text: str(b.text).trim(), at })
        } else if (b.type === 'tool_use' && b.name) {
          const entry = {
            kind: 'tool' as const,
            id: b.id ?? `${id}:${i}`,
            name: b.name,
            ...describeTool(b.name, b.input ?? {}),
            ...toolPayload(b.name, b.input ?? {}),
            at,
            failed: false
          }
          this.tools.set(entry.id, entry)
          this.out.push(entry)
        }
      })
    }
  }

  /** A `!` command, or its output: true when the text was one of them. */
  /** A message from you, or a note the app sent the chief (shown as event lines). */
  private pushUser(id: string, text: string, at: string | null, images: string[]): void {
    const note = images.length === 0 ? appNote(text) : null
    if (note) this.out.push({ kind: 'app', id, at, text, ...note })
    else this.out.push({ kind: 'user', id, text, at, images })
  }

  private shell(text: string, id: string, at: string | null): boolean {
    const input = text.match(SHELL_INPUT)
    if (input) {
      this.out.push({
        kind: 'shell',
        id,
        command: input[1].trim(),
        output: '',
        errors: '',
        failed: false,
        at
      })
      return true
    }
    const output = text.match(SHELL_OUTPUT)
    if (!output) return false
    const last = this.out[this.out.length - 1]
    if (last?.kind === 'shell' && !last.output && !last.errors) {
      const cut = (x: string): string => {
        const t = x.trimEnd()
        return t.length > MAX_SHELL_OUTPUT ? `${t.slice(0, MAX_SHELL_OUTPUT)}\n…` : t
      }
      last.output = cut(output[1])
      last.errors = cut(output[2])
      last.failed = last.errors.trim().length > 0
    }
    return true
  }

  private queueOp(line: Line): void {
    const raw = str(line.content)
    const at = typeof line.timestamp === 'string' ? line.timestamp : null
    switch (line.operation) {
      case 'enqueue':
        this.queue.push({ raw, text: raw ? userText(raw) : null, at })
        return
      case 'dequeue':
        this.queue.shift()
        return
      case 'remove': {
        const i = this.queue.findIndex((q) => q.raw === raw)
        if (i >= 0) this.queue.splice(i, 1)
        return
      }
      case 'popAll':
        // Pulled back into the input box on Esc: not sent after all.
        this.queue = []
        return
    }
  }
}

export function parseChat(text: string): ChatEntry[] {
  const p = new ChatParser()
  p.push(text)
  return p.entries()
}

interface Cached {
  size: number
  mtimeMs: number
  /** Bytes of the file already handed to the parser. */
  offset: number
  parser: ChatParser
  entries: ChatEntry[]
  queued: QueuedMessage[]
}
const cache = new Map<string, Cached>()

function readFrom(fd: number, start: number, end: number): string {
  const len = end - start
  if (len <= 0) return ''
  const buf = Buffer.alloc(len)
  readSync(fd, buf, 0, len, start)
  return buf.toString('utf8')
}

export interface ChatRead {
  /** Changes whenever the transcript does; send it back to hear "unchanged". */
  version: string
  entries?: ChatEntry[]
  /** Messages sent mid-turn that Claude hasn't taken in yet. */
  queued?: QueuedMessage[]
}

/**
 * The conversation, read incrementally: a file seen before is read only from
 * where the last read stopped (transcripts only ever grow). When `known` is
 * the current version, no entries are sent at all.
 */
export function readChat(claudeSessionId: string | null, known?: string): ChatRead | null {
  if (!claudeSessionId) return null
  const path = findSessionTranscriptPath(claudeSessionId)
  if (!path) return null
  try {
    const fd = openSync(path, 'r')
    try {
      const st = fstatSync(fd)
      const version = `${st.size}:${st.mtimeMs}`
      let hit = cache.get(path)
      if (!hit || st.size < hit.offset) {
        // First read, or the file was replaced: start over from the window.
        // Pasted images are most of a long session's bytes, so the last 3 MB
        // of one held 39 messages and the chat couldn't scroll back further
        // than that. Reach further back, four times as far each try, until
        // the window holds a full MAX_ENTRIES or starts at the file's start.
        let window = MAX_BYTES
        let start = Math.max(0, st.size - window)
        let parser = new ChatParser()
        parser.push(readFrom(fd, start, st.size))
        while (start > 0 && parser.entries().length < MAX_ENTRIES) {
          window *= 4
          start = Math.max(0, st.size - window)
          parser = new ChatParser()
          parser.push(readFrom(fd, start, st.size))
        }
        hit = {
          size: st.size,
          mtimeMs: st.mtimeMs,
          offset: st.size,
          parser,
          entries: parser.entries(),
          queued: parser.queued()
        }
        cache.set(path, hit)
      } else if (hit.size !== st.size || hit.mtimeMs !== st.mtimeMs) {
        hit.parser.push(readFrom(fd, hit.offset, st.size))
        hit.offset = st.size
        hit.size = st.size
        hit.mtimeMs = st.mtimeMs
        hit.entries = hit.parser.entries()
        hit.queued = hit.parser.queued()
      }
      return known === version ? { version } : { version, entries: hit.entries, queued: hit.queued }
    } finally {
      closeSync(fd)
    }
  } catch {
    return null
  }
}

/** One pasted image from a transcript already read, as a data: URL. */
export function readChatImage(claudeSessionId: string | null, key: string): string | null {
  if (!claudeSessionId) return null
  const path = findSessionTranscriptPath(claudeSessionId)
  return (path && cache.get(path)?.parser.images.get(key)) ?? null
}

/**
 * Claude Code's own "working" line from the bottom of its pane, as it shows
 * it: "✻ Blanching… (1m 22s · ↓ 3.1k tokens · esc to interrupt)" becomes
 * { verb: 'Blanching…', elapsed: '1m 22s' }. Null when no such line is on
 * screen (Claude is idle, or the pane shows something else).
 */
export function parseActivity(screen: string): { verb: string; elapsed: string | null } | null {
  // Colour codes out first: the pane is captured with them.
  const ansi = new RegExp(`${String.fromCharCode(27)}\\[[0-9;?]*[A-Za-z]`, 'g')
  const lines = screen.replace(ansi, '').split('\n').slice(-30)
  for (let i = lines.length - 1; i >= 0; i--) {
    const m = lines[i].match(/^\s*\S\s+([A-Z][A-Za-z'-]{1,40}(?:…|\.\.\.))\s*(?:\(([^)]*)\))?/)
    if (!m) continue
    const first = (m[2] ?? '').split('·')[0].trim()
    const elapsed = /^\d+[hms](\s+\d+[ms])*$/.test(first) ? first : null
    return { verb: m[1].replace(/\.\.\.$/, '…'), elapsed }
  }
  return null
}

/**
 * Shells Claude Code left running after its turn ended, from the status bar
 * under its input box: "⏵⏵ auto mode on · 1 shell · ← 1 agent". (The
 * "← 1 agent" is on every session: it is the session itself, so it isn't
 * counted.) Only the
 * rows below the input box's last rule count, so Claude's own words about
 * shells higher up are never read as one. Null when nothing is running.
 */
export function parseBackground(screen: string): { shells: number } | null {
  const ansi = new RegExp(`${String.fromCharCode(27)}\\[[0-9;?]*[A-Za-z]`, 'g')
  const lines = screen.replace(ansi, '').trimEnd().split('\n').slice(-30)
  let rule = -1
  for (let i = lines.length - 1; i >= 0; i--) {
    if (/^\s*[─━]{8,}\s*$/.test(lines[i])) {
      rule = i
      break
    }
  }
  if (rule < 0) return null
  const foot = lines.slice(rule + 1).join(' ')
  const shells = Number(foot.match(/(?:^|·)\s*(\d+) shells?\b/)?.[1] ?? 0)
  return shells ? { shells } : null
}

/**
 * A choice Claude Code draws itself, with no hook to tell us (a tool's own
 * "Permanently delete …?" confirmation). Read off the foot of the pane:
 * a question, option lines with a ❯ on the selected one, then a line that
 * says "Esc to cancel". Null when the screen holds no such dialog.
 */
export function parseTerminalChoice(
  screen: string
): { question: string; options: string[]; selected: number } | null {
  const ansi = new RegExp(`${String.fromCharCode(27)}\\[[0-9;?]*[A-Za-z]`, 'g')
  const lines = screen.replace(ansi, '').trimEnd().split('\n').slice(-30)
  let at = -1
  for (let i = lines.length - 1; i >= 0; i--) {
    if (lines[i].includes('Esc to cancel')) {
      at = i
      break
    }
  }
  if (at < 0) return null
  const blank = (s: string): boolean => s.trim() === ''
  const rule = (s: string): boolean => /^\s*[─-]{3,}\s*$/.test(s)
  let i = at - 1
  while (i >= 0 && blank(lines[i])) i--
  const optionLines: string[] = []
  while (i >= 0 && !blank(lines[i])) optionLines.unshift(lines[i--])
  if (optionLines.length < 2) return null
  const marked = optionLines.filter((l) => /^\s*❯/.test(l))
  if (marked.length !== 1) return null
  while (i >= 0 && blank(lines[i])) i--
  const questionLines: string[] = []
  while (i >= 0 && !blank(lines[i]) && !rule(lines[i])) questionLines.unshift(lines[i--].trim())
  if (questionLines.length === 0) return null
  const options = optionLines.map((l) =>
    l
      .replace(/^\s*❯/, '')
      .replace(/^\s*\d+\.\s+/, '')
      .trim()
  )
  if (options.some((o) => o === '')) return null
  return {
    question: questionLines.join(' '),
    options,
    selected: optionLines.indexOf(marked[0])
  }
}
