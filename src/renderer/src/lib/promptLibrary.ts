import type { PromptEntry } from '../../../main/store/types'

/** A ";name" being typed: where its ";" is, and the letters after it. */
export interface SnippetTrigger {
  start: number
  query: string
}

/**
 * Whether the caret sits at the end of a ";word" that starts the text or
 * follows whitespace. A ";" inside code or after a letter ("a;b") is not one.
 * Anything but a space can follow it, so a name like "v2.1" still works.
 */
export function snippetTrigger(text: string, caret: number): SnippetTrigger | null {
  const m = /(^|\s);([^\s;]*)$/.exec(text.slice(0, caret))
  if (!m) return null
  return { start: caret - m[2].length - 1, query: m[2] }
}

/** Snippets whose name matches, names that start with the query first. */
export function matchSnippets(entries: PromptEntry[], query: string): PromptEntry[] {
  const q = query.toLowerCase()
  const all = entries.filter((e) => e.kind === 'snippet')
  const starts = all.filter((e) => e.name.toLowerCase().startsWith(q))
  const rest = all.filter((e) => !e.name.toLowerCase().startsWith(q))
  return [...starts, ...rest.filter((e) => e.name.toLowerCase().includes(q))]
}

/** Puts a snippet's text where ";query" was. Returns the new text and caret. */
export function insertSnippet(
  text: string,
  trigger: SnippetTrigger,
  caret: number,
  snippet: string
): { text: string; caret: number } {
  return {
    text: text.slice(0, trigger.start) + snippet + text.slice(caret),
    caret: trigger.start + snippet.length
  }
}

/** Puts a snippet's text at the caret (the menu's route, with no ";"). */
export function insertAtCaret(
  text: string,
  caret: number,
  snippet: string
): { text: string; caret: number } {
  return insertSnippet(text, { start: caret, query: '' }, caret, snippet)
}
