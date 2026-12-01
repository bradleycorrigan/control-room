// Dev-only. Checks every theme's text/muted/status-dot tokens against the
// surfaces they actually render on, per the plan's hard requirement (1.2/1.3):
// body text >= 4.5:1, muted text >= 3:1, status dots >= 3:1. Run via
// `npm run contrast-check`. Prints PASS/FAIL per check and exits non-zero on
// any failure — never weaken this, fix the theme instead.
import { themes, ANSI_TEXT_KEYS, ANSI_TEXT_MIN, ANSI_DIM_MIN } from './themes'
import { contrastRatio } from './color'

interface Check {
  theme: string
  label: string
  fg: string
  bg: string
  minRatio: number
}

const checks: Check[] = []

for (const theme of themes) {
  // Text renders on both the app ground and on panel/card surfaces.
  const surfaces: Array<[string, string]> = [
    ['bg', theme.bg],
    ['surface', theme.surface],
    ['surface-raised', theme.surfaceRaised],
    // The window frame: the title bar and the sidebar sit on it.
    ['bg-frame', theme.bgFrame]
  ]

  for (const [surfaceName, surfaceHex] of surfaces) {
    checks.push({
      theme: theme.name,
      label: `text on ${surfaceName}`,
      fg: theme.text,
      bg: surfaceHex,
      minRatio: 4.5
    })
    checks.push({
      theme: theme.name,
      label: `text-muted on ${surfaceName}`,
      fg: theme.textMuted,
      bg: surfaceHex,
      minRatio: 3
    })
  }

  // Status dots are small filled shapes on a panel/row surface.
  for (const [statusName, statusHex] of Object.entries(theme.status)) {
    checks.push({
      theme: theme.name,
      label: `status-${statusName} dot on surface`,
      fg: statusHex,
      bg: theme.surface,
      minRatio: 3
    })
  }

  // The read-your-turn dot also has to show on the app ground.
  checks.push({
    theme: theme.name,
    label: 'status-seen dot on bg',
    fg: theme.status.seen,
    bg: theme.bg,
    minRatio: 3
  })

  // A Switch: the on track is the accent against the card it sits on, and
  // its thumb is --accent-fg on that track. The off outline is --text-muted,
  // already held to 3:1 on each surface above.
  for (const [surfaceName, surfaceHex] of surfaces) {
    checks.push({
      theme: theme.name,
      label: `switch on-track (accent) on ${surfaceName}`,
      fg: theme.accent,
      bg: surfaceHex,
      minRatio: 3
    })
  }
  checks.push({
    theme: theme.name,
    label: 'switch thumb (accent-fg) on on-track',
    fg: theme.accentFg,
    bg: theme.accent,
    minRatio: 3
  })

  // Tab and group colours: a line under a tab, and a group's swatch, on the
  // page or a card.
  for (const [labelName, labelHex] of Object.entries(theme.labels)) {
    for (const [surfaceName, surfaceHex] of surfaces.slice(0, 2)) {
      checks.push({
        theme: theme.name,
        label: `label-${labelName} on ${surfaceName}`,
        fg: labelHex,
        bg: surfaceHex,
        minRatio: 3
      })
    }
  }

  // The accent underline/rail also needs to read against the ground.
  checks.push({
    theme: theme.name,
    label: 'accent on bg',
    fg: theme.accent,
    bg: theme.bg,
    minRatio: 3
  })
}

// Terminal colours on the terminal background: the ones Claude Code's output
// uses for diffs, accents and links, and its dim grey.
for (const theme of themes) {
  for (const key of ANSI_TEXT_KEYS) {
    checks.push({
      theme: theme.name,
      label: `terminal ${key}`,
      fg: theme.ansi[key],
      bg: theme.termBg,
      minRatio: ANSI_TEXT_MIN
    })
  }
  checks.push({
    theme: theme.name,
    label: 'terminal brightBlack (dim)',
    fg: theme.ansi.brightBlack,
    bg: theme.termBg,
    minRatio: ANSI_DIM_MIN
  })
}

let failures = 0

// Terminal text on a light theme can arrive in colours no palette controls
// (Claude Code's own 24-bit ones), so light themes must keep xterm's
// contrast floor at the body-text bar.
for (const theme of themes) {
  if (!theme.isDark && theme.termMinContrast < 4.5) {
    failures++
    console.log(
      `FAIL  ${theme.name.padEnd(18)} terminal contrast floor ${theme.termMinContrast} (need >= 4.5)`
    )
  }
}

for (const check of checks) {
  const ratio = contrastRatio(check.fg, check.bg)
  const pass = ratio >= check.minRatio
  if (!pass) {
    failures++
    console.log(
      `FAIL  ${check.theme.padEnd(18)} ${check.label.padEnd(28)} ${ratio.toFixed(2)}:1 ` +
        `(need >= ${check.minRatio}:1)  fg=${check.fg} bg=${check.bg}`
    )
  }
}

if (failures === 0) {
  console.log(`PASS  ${checks.length} contrast checks across ${themes.length} themes`)
  process.exit(0)
} else {
  console.log(`\n${failures} of ${checks.length} contrast checks FAILED`)
  process.exit(1)
}
