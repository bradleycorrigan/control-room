import type {
  AppSettings,
  TerminalCursor,
  TerminalFont,
  TerminalPadding
} from '../../../main/store/types'

// The terminal's look (Settings › Appearance › Terminal): font, line
// spacing, padding and cursor, applied to the running terminal without
// reattaching it (Terminal.tsx).

/**
 * Each font with its own block-glyph font: box drawing and blocks built on
 * that font's grid (scripts/fonts/build-terminal-blocks.py), so Claude
 * Code's tables and banner join up row to row whatever font is chosen. With
 * Menlo's one, Fira's taller rows left a gap between every row of a table.
 */
export const TERMINAL_FONTS: Array<{
  value: TerminalFont
  label: string
  family: string | null
  blocks: string
}> = [
  // null: the app's own mono stack (--font-mono), as before these settings.
  { value: 'system', label: 'System', family: null, blocks: "'CR Terminal Blocks'" },
  {
    value: 'jetbrains',
    label: 'JetBrains',
    family: "'JetBrains Mono Variable'",
    blocks: "'CR Terminal Blocks jetbrains'"
  },
  {
    value: 'plex',
    label: 'Plex',
    family: "'IBM Plex Mono'",
    blocks: "'CR Terminal Blocks plex'"
  },
  {
    value: 'fira',
    label: 'Fira',
    family: "'Fira Code Variable'",
    blocks: "'CR Terminal Blocks fira'"
  }
]

/**
 * Line spacing. Claude Code draws boxes and its banner from block glyphs
 * that fill their cell, so each spacing has its own block-glyph font, taller
 * to match (blocksFamily below).
 */
export const TERMINAL_LINE_HEIGHTS = [
  { value: 1, label: 'Tight' },
  { value: 1.1, label: 'Normal' },
  { value: 1.2, label: 'Loose' }
] as const

export const TERMINAL_PADDINGS: Array<{ value: TerminalPadding; label: string; px: number }> = [
  { value: 'none', label: 'None', px: 2 },
  { value: 'some', label: 'Some', px: 10 },
  { value: 'roomy', label: 'Roomy', px: 20 }
]

export const TERMINAL_CURSORS: Array<{ value: TerminalCursor; label: string }> = [
  { value: 'block', label: 'Block' },
  { value: 'bar', label: 'Bar' },
  { value: 'underline', label: 'Underline' }
]

export interface TerminalLook {
  /** The font stack after the block-glyph font, or null for --font-mono. */
  family: string | null
  /** The block-glyph font made for that font's grid. */
  blocks: string
  lineHeight: number
  padding: number
  cursor: TerminalCursor
}

/** The block-glyph font for a line spacing: 'CR Terminal Blocks fira 120' at 1.2. */
function blocksFamily(family: string, lineHeight: number): string {
  return lineHeight === 1 ? family : family.replace(/'$/, ` ${Math.round(lineHeight * 100)}'`)
}

export function terminalLook(s: Partial<AppSettings>): TerminalLook {
  const line = TERMINAL_LINE_HEIGHTS.find((l) => l.value === s.terminalLineHeight)
  return {
    family: TERMINAL_FONTS.find((f) => f.value === s.terminalFont)?.family ?? null,
    blocks: blocksFamily(
      (TERMINAL_FONTS.find((f) => f.value === s.terminalFont) ?? TERMINAL_FONTS[0]).blocks,
      line ? line.value : 1
    ),
    lineHeight: line ? line.value : 1,
    padding: TERMINAL_PADDINGS.find((p) => p.value === s.terminalPadding)?.px ?? 2,
    cursor: TERMINAL_CURSORS.some((c) => c.value === s.terminalCursor)
      ? (s.terminalCursor as TerminalCursor)
      : 'block'
  }
}

/** The commands on the quick keys bar until you choose your own. */
export const DEFAULT_QUICK_COMMANDS = ['/model', '/compact', '/clear']
export const MAX_QUICK_COMMANDS = 8

/** A command you can put on the bar: one line, starting with /, short. */
export function cleanQuickCommand(raw: string): string | null {
  const t = raw.trim().replace(/\s+/g, ' ')
  if (!t) return null
  const withSlash = t.startsWith('/') ? t : `/${t}`
  return withSlash.length > 1 && withSlash.length <= 60 ? withSlash : null
}

export function quickCommandsOf(s: Partial<AppSettings>): string[] {
  if (!Array.isArray(s.terminalQuickCommands)) return DEFAULT_QUICK_COMMANDS
  const list = s.terminalQuickCommands
    .map((c) => (typeof c === 'string' ? cleanQuickCommand(c) : null))
    .filter((c): c is string => c !== null)
  return [...new Set(list)].slice(0, MAX_QUICK_COMMANDS)
}

export const DEFAULT_TERMINAL_FONT_SIZE = 13
export const TERMINAL_FONT_SIZES = [11, 13, 15, 17] as const
