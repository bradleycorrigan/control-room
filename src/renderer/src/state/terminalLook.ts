import type {
  AppSettings,
  TerminalCursor,
  TerminalFont,
  TerminalPadding
} from '../../../main/store/types'

// The terminal's look (Settings › Appearance › Terminal): font, line
// spacing, padding and cursor, applied to the running terminal without
// reattaching it (Terminal.tsx).

export const TERMINAL_FONTS: Array<{ value: TerminalFont; label: string; family: string | null }> =
  [
    // null: the app's own mono stack (--font-mono), as before these settings.
    { value: 'system', label: 'System', family: null },
    { value: 'jetbrains', label: 'JetBrains', family: "'JetBrains Mono Variable'" },
    { value: 'plex', label: 'Plex', family: "'IBM Plex Mono'" },
    { value: 'fira', label: 'Fira', family: "'Fira Code Variable'" }
  ]

/**
 * Line spacing. Claude Code draws boxes and its banner from block glyphs
 * that fill their cell; extra spacing leaves a thin gap between rows of
 * them, which is why Tight (1) is the default.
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
  lineHeight: number
  padding: number
  cursor: TerminalCursor
}

export function terminalLook(s: Partial<AppSettings>): TerminalLook {
  const line = TERMINAL_LINE_HEIGHTS.find((l) => l.value === s.terminalLineHeight)
  return {
    family: TERMINAL_FONTS.find((f) => f.value === s.terminalFont)?.family ?? null,
    lineHeight: line ? line.value : 1,
    padding: TERMINAL_PADDINGS.find((p) => p.value === s.terminalPadding)?.px ?? 2,
    cursor: TERMINAL_CURSORS.some((c) => c.value === s.terminalCursor)
      ? (s.terminalCursor as TerminalCursor)
      : 'block'
  }
}
