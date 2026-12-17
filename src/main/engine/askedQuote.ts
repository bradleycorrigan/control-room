// "Did the user really ask for this?" The chief passes the user's own words
// with a write tool; the app runs the action straight away only when those
// words are in the user's latest message. Pure, so scripts/verify-asked-quote.ts
// runs it as it is.

const squash = (s: string): string => s.replace(/\s+/g, ' ').trim().toLowerCase()

/** The shortest quote that counts, in words. A shorter message must be quoted whole. */
export const MIN_QUOTE_WORDS = 3

/**
 * Whether `quote` is the user's own words from `message`: ignoring case and
 * spacing, at least three words that appear in it, or the whole message when
 * it is shorter than that.
 */
export function quoteMatches(quote: unknown, message: string | null): boolean {
  if (typeof quote !== 'string' || !message) return false
  const q = squash(quote)
  const m = squash(message)
  if (!q || !m) return false
  if (q === m) return true
  const words = q.split(' ').length
  if (words < MIN_QUOTE_WORDS) return false
  return m.includes(q)
}

/** Whether a user message in the chief's conversation is one the person typed, not an app note. */
export const isTypedByUser = (text: string): boolean =>
  !text.trimStart().startsWith('[Control Room]')
