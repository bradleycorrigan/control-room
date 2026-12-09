// Generates the per-theme `:root[data-theme="..."]` blocks in
// theme/tokens.css from theme/themes.ts, the single source of truth for
// hex values (including the contrast-fix nudges contrast-check.ts
// verifies). Run with `npm run generate-tokens-css` after changing
// themes.ts. Pure JS/TS, no native modules — safe to run in CI.
import { readFileSync, writeFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { themes } from '../src/renderer/src/theme/themes'
import { themeBlock } from '../src/renderer/src/theme/themeCss'

const __dirname = dirname(fileURLToPath(import.meta.url))
const tokensPath = join(__dirname, '..', 'src', 'renderer', 'src', 'theme', 'tokens.css')

const START = '/* generated:themes:start */'
const END = '/* generated:themes:end */'

const generated = themes.map(themeBlock).join('\n\n')
const block = `${START}\n${generated}\n${END}`

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

const current = readFileSync(tokensPath, 'utf8')
const pattern = new RegExp(`${escapeRegExp(START)}[\\s\\S]*${escapeRegExp(END)}`)
if (!pattern.test(current)) {
  throw new Error(`tokens.css is missing the ${START} / ${END} markers`)
}
writeFileSync(tokensPath, current.replace(pattern, block))
console.log(`generate-tokens-css: wrote ${themes.length} theme blocks to ${tokensPath}`)
