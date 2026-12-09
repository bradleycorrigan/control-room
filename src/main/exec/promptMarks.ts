import { runTmux } from './run'

// Settings › Terminal › Mark your messages. The terminal on screen only ever
// holds what tmux draws, one screen of it; the scrollback is tmux's own. So
// your messages are found in tmux's history, and a jump scrolls tmux's view
// (copy mode), not the terminal's.

/** One of your messages: its row in the pane's history (0 = oldest), and its words. */
export interface PromptMark {
  line: number
  text: string
}

export interface PromptMarks {
  marks: PromptMark[]
  /** The first row on screen, and how many show. */
  top: number
  rows: number
  /** Every row the pane holds, history included. */
  length: number
  /** Claude Code's mode, read off its status line: "accept edits", "plan mode"… */
  mode: string | null
}

// Claude Code echoes each message you send as a row starting "❯ " (older
// versions used "> "). The input box starts the same way, under a rule of ─;
// that one is not a message yet.
const PROMPT_ROW = /^[>❯] (\S.*)$/
const RULE_ROW = /^[─━]{8,}/
const MODE_ROW = /⏵⏵ ([a-z ]+?) on\b|⏸ (plan mode) on\b/

/** Your messages among rows of text; `offset` is the first row's number. */
export function findPromptMarks(rows: string[], offset = 0): PromptMark[] {
  const marks: PromptMark[] = []
  let prev = ''
  rows.forEach((row, i) => {
    const m = row.trimEnd().match(PROMPT_ROW)
    if (m && !RULE_ROW.test(prev)) marks.push({ line: offset + i, text: m[1].trim() })
    prev = row.trim()
  })
  return marks
}

/** Claude Code's mode from its status line, if one is on screen. */
export function findMode(rows: string[]): string | null {
  for (let i = rows.length - 1; i >= 0; i--) {
    const m = rows[i].match(MODE_ROW)
    if (m) return (m[1] ?? m[2]).trim()
  }
  return null
}

/** Where to put tmux's copy mode so `line` is the top row: lines up from the bottom. */
export function scrollPositionFor(line: number, historySize: number): number {
  return Math.min(historySize, Math.max(0, historySize - line))
}

const lines = (out: string): string[] => {
  const rows = out.split('\n')
  if (rows.length && rows[rows.length - 1] === '') rows.pop()
  return rows
}

// The history's marks, per pane: read again only when the history has grown,
// or every so often (a full history drops its oldest rows as new ones come).
const historyCache = new Map<string, { size: number; at: number; marks: PromptMark[] }>()
const HISTORY_REREAD_MS = 10_000

async function paneState(
  paneId: string
): Promise<{ history: number; height: number; scroll: number; inMode: boolean } | null> {
  const res = await runTmux([
    'display-message',
    '-p',
    '-t',
    paneId,
    '#{history_size} #{pane_height} #{scroll_position} #{pane_in_mode}'
  ])
  if (res.code !== 0) return null
  const [history, height, scroll, inMode] = res.stdout.trim().split(' ')
  const n = (x: string | undefined): number => (x && /^\d+$/.test(x) ? Number(x) : 0)
  if (!height) return null
  return { history: n(history), height: n(height), scroll: n(scroll), inMode: inMode === '1' }
}

export async function readPanePromptMarks(paneId: string): Promise<PromptMarks | null> {
  const state = await paneState(paneId)
  if (!state) return null
  const now = Date.now()
  let cached = historyCache.get(paneId)
  if (!cached || cached.size !== state.history || now - cached.at > HISTORY_REREAD_MS) {
    const hist =
      state.history > 0
        ? await runTmux(['capture-pane', '-p', '-t', paneId, '-S', '-', '-E', '-1'])
        : { code: 0, stdout: '' }
    if (hist.code !== 0) return null
    cached = { size: state.history, at: now, marks: findPromptMarks(lines(hist.stdout)) }
    historyCache.set(paneId, cached)
  }
  const screen = await runTmux(['capture-pane', '-p', '-t', paneId])
  if (screen.code !== 0) return null
  const visible = lines(screen.stdout)
  return {
    marks: [...cached.marks, ...findPromptMarks(visible, state.history)],
    top: state.inMode ? state.history - state.scroll : state.history,
    rows: state.height,
    length: state.history + state.height,
    mode: findMode(visible)
  }
}

/**
 * Scrolls the pane so `line` is the top row, in tmux's copy mode (as the
 * wheel does). The last row, or past it, leaves copy mode: the live view.
 */
export async function scrollPaneToLine(paneId: string, line: number): Promise<boolean> {
  const state = await paneState(paneId)
  if (!state) return false
  if (line >= state.history) {
    if (!state.inMode) return true
    return (await runTmux(['send-keys', '-t', paneId, '-X', 'cancel'])).code === 0
  }
  if (!state.inMode && (await runTmux(['copy-mode', '-t', paneId])).code !== 0) return false
  const position = scrollPositionFor(line, state.history)
  return (
    (await runTmux(['send-keys', '-t', paneId, '-X', 'goto-line', String(position)])).code === 0
  )
}
