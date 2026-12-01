import { headlessHaikuArgs } from './ticketDraft'

// "Suggest rules": Haiku reads what the user typed to this project's recent
// sessions and proposes short, lasting rules they kept repeating as
// corrections. Pure helpers only; the run itself lives in ipc-sessions.ts.

export interface RuleSuggestion {
  text: string
  reason: string
  /** How many sessions it came from. */
  sessions: number
}

export type RuleSuggestResult =
  { ok: true; suggestions: RuleSuggestion[]; sessionsRead: number } | { ok: false; error: string }

export const MAX_SUGGESTIONS = 5
const MAX_PROMPT_CHARS = 600
const MAX_SESSION_CHARS = 2_500
const MAX_PROMPTS_TOTAL_CHARS = 40_000
const MAX_RULES_CHARS = 8_000

const clip = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n)}…` : s)

export const RULE_SUGGEST_SYSTEM_PROMPT = `You read what a developer typed to their coding agent across several sessions, and spot rules they had to repeat.
A good rule is a correction or standing instruction that will still hold next month: "always X", "never Y", "don't use Z". Skip one-off tasks, questions, and anything about a single file or ticket.
Only suggest a rule that came up in at least two sessions, unless the wording is a clear standing instruction ("always", "never", "from now on").
Write each rule as one short imperative sentence in plain British English. Give a one-line reason. Count the sessions it came from.
Leave out anything the existing rules already say. If nothing qualifies, return an empty list. Reply only through the structured output.`

/** One session's prompts, clipped; sessions with nothing typed are dropped. */
export function buildRuleSuggestPrompt(input: {
  projectName: string | null
  /** Each session's prompts, oldest first. */
  sessions: string[][]
  existingRules: string
}): string {
  const lines: string[] = []
  if (input.projectName) lines.push(`Project: ${input.projectName}`)
  lines.push(
    '',
    `Rules this project already has (do not repeat these):`,
    clip(input.existingRules.trim(), MAX_RULES_CHARS) || '(none)',
    '',
    `Sessions (${MAX_SUGGESTIONS} rules at most):`
  )
  let used = 0
  let n = 0
  for (const prompts of input.sessions) {
    if (prompts.length === 0) continue
    let body = prompts.map((p) => `- ${clip(p.replace(/\s+/g, ' '), MAX_PROMPT_CHARS)}`).join('\n')
    body = clip(body, MAX_SESSION_CHARS)
    if (used + body.length > MAX_PROMPTS_TOTAL_CHARS) break
    used += body.length
    n++
    lines.push(`--- session ${n} ---`, body)
  }
  if (n === 0) lines.push('(nothing typed)')
  lines.push('', 'The rules to add:')
  return lines.join('\n')
}

export function ruleSuggestSchema(): string {
  return JSON.stringify({
    type: 'object',
    properties: {
      rules: {
        type: 'array',
        maxItems: MAX_SUGGESTIONS,
        items: {
          type: 'object',
          properties: {
            text: { type: 'string' },
            reason: { type: 'string' },
            sessions: { type: 'integer' }
          },
          required: ['text', 'reason', 'sessions']
        }
      }
    },
    required: ['rules']
  })
}

export function ruleSuggestArgs(prompt: string): string[] {
  return headlessHaikuArgs(prompt, RULE_SUGGEST_SYSTEM_PROMPT, ruleSuggestSchema())
}

const normal = (s: string): string =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()

/**
 * `claude -p --output-format json` output to suggestions: at most five, each
 * one line, with a session count held between 1 and the sessions actually
 * read, and anything the existing rules already contain dropped.
 */
export function parseRuleSuggestions(
  stdout: string,
  sessionsRead: number,
  existingRules: string
): RuleSuggestResult {
  let outer: { is_error?: boolean; result?: string; structured_output?: unknown }
  try {
    outer = JSON.parse(stdout.trim())
  } catch {
    return { ok: false, error: 'Claude gave an answer that could not be read.' }
  }
  if (outer.is_error)
    return { ok: false, error: clip(String(outer.result ?? 'Claude failed.'), 200) }
  const raw = (outer.structured_output as { rules?: unknown } | undefined)?.rules
  if (!Array.isArray(raw)) return { ok: false, error: 'Claude gave no rules.' }
  const have = normal(existingRules)
  const seen = new Set<string>()
  const suggestions: RuleSuggestion[] = []
  for (const item of raw) {
    const r = item as Partial<Record<keyof RuleSuggestion, unknown>>
    if (typeof r?.text !== 'string') continue
    const text = r.text
      .split('\n')[0]
      .replace(/^[-*\s]+/, '')
      .trim()
    const key = normal(text)
    if (!key || seen.has(key) || have.includes(key)) continue
    seen.add(key)
    const count = typeof r.sessions === 'number' ? Math.round(r.sessions) : 1
    suggestions.push({
      text: clip(text, 200),
      reason: typeof r.reason === 'string' ? clip(r.reason.split('\n')[0].trim(), 200) : '',
      sessions: Math.min(Math.max(count, 1), Math.max(sessionsRead, 1))
    })
    if (suggestions.length >= MAX_SUGGESTIONS) break
  }
  return { ok: true, suggestions, sessionsRead }
}
