import type { AppSettings } from '../../../main/store/types'
import { quickCommandsOf, terminalLook } from '../state/terminalLook'
import { ActiveBackdrop } from './Backdrop'
import { MarksStrip, QuickKeysBar } from './TerminalFrame'
import './terminal-preview.css'

// Settings › Appearance › Terminal: a few lines of a Claude Code session in
// the chosen font, size, spacing, padding and cursor, with the extras that
// are on, so a choice shows before you open a session. The strip and keys
// bar are the terminal's own, given sample values; the preview takes no
// clicks (it's a picture of the terminal, not one).

type Row = { pre?: string; preColour?: string; text: string; colour?: string; added?: boolean }

const ROWS: Row[] = [
  { pre: '> ', text: 'fix the light theme terminal' },
  { pre: '⏺ ', preColour: 'var(--term-ansi-2)', text: 'Read(src/main/exec/tmux-control.ts)' },
  {
    pre: '  ⎿  ',
    preColour: 'var(--term-ansi-8)',
    text: 'Read 212 lines',
    colour: 'var(--term-ansi-8)'
  },
  { pre: '⏺ ', text: 'Found it: tmux answers the colour question itself.' },
  { pre: '⏺ ', preColour: 'var(--term-ansi-2)', text: 'Update(Terminal.tsx)' },
  {
    pre: '     318 ',
    preColour: 'var(--term-ansi-8)',
    text: '+  const rgb = cssColourToTmuxRgb(bg)',
    colour: 'var(--term-ansi-2)',
    added: true
  },
  { pre: '> ', text: 'works now, thanks' }
]

const SAMPLE_MARKS = {
  marks: [
    { line: 0, text: 'fix the light theme terminal' },
    { line: 6, text: 'works now, thanks' }
  ],
  top: 0,
  rows: 12,
  length: 12,
  mode: 'accept edits'
}

export default function TerminalPreview({
  settings
}: {
  settings: Partial<AppSettings>
}): React.JSX.Element {
  const look = terminalLook(settings)
  const size = settings.terminalFontSize ?? 13
  const style = {
    '--tp-font': `${look.blocks}, ${look.family ? `${look.family}, ` : ''}var(--font-mono)`,
    '--tp-size': `${size}px`,
    '--tp-line': String(look.lineHeight),
    '--tp-pad': `${look.padding}px`
  } as React.CSSProperties
  return (
    <div className="terminal-preview" aria-hidden="true" inert data-terminal-preview style={style}>
      {settings.terminalMarks && <MarksStrip marks={SAMPLE_MARKS} onJump={() => {}} />}
      <div
        className="terminal-preview-body"
        data-term-backdrop={settings.terminalBackdrop || undefined}
      >
        {settings.terminalBackdrop && <ActiveBackdrop />}
        <div className="terminal-preview-text">
          {ROWS.map((r, i) => (
            <div
              key={i}
              className={
                r.added ? 'terminal-preview-row terminal-preview-added' : 'terminal-preview-row'
              }
            >
              {r.pre && <span style={{ color: r.preColour }}>{r.pre}</span>}
              <span style={{ color: r.colour }}>{r.text}</span>
            </div>
          ))}
          <div className="terminal-preview-row">╭──────────────────────────────╮</div>
          <div className="terminal-preview-row">
            │ &gt; <span className="terminal-preview-cursor" data-cursor={look.cursor} />
            {'                          '}│
          </div>
          <div className="terminal-preview-row">╰──────────────────────────────╯</div>
          <div className="terminal-preview-row" style={{ color: 'var(--term-ansi-8)' }}>
            {'  ⏵⏵ accept edits on (shift+tab to cycle)'}
          </div>
        </div>
        {settings.terminalMarks && (
          <div className="terminal-marks-gutter">
            <span className="terminal-marks-view" style={{ top: '0%', height: '100%' }} />
            <span className="terminal-marks-tick" style={{ top: '4%' }} />
            <span className="terminal-marks-tick" style={{ top: '58%' }} />
          </div>
        )}
      </div>
      {settings.terminalQuickKeys && (
        <QuickKeysBar mode="accept edits" commands={quickCommandsOf(settings)} onKeys={() => {}} />
      )}
    </div>
  )
}
