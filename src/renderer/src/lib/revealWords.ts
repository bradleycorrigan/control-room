/**
 * Claude's new reply phases in word by word, as it does in Claude's own apps,
 * instead of landing as a finished block.
 *
 * The transcript gives us each reply whole, so this is a reveal, not a stream.
 * It is cheap on purpose (an earlier send animation read as slow and laggy):
 * - one CSS opacity animation per word, with a staggered delay, set once;
 *   nothing runs per frame and React never re-renders for it;
 * - the whole reveal finishes within REVEAL_MS however long the reply is;
 * - code blocks and tables fade in as one piece, never split;
 * - a very long reply fades in a block at a time instead of a word at a time.
 */

/** The whole reveal finishes within this, however long the reply. */
export const REVEAL_MS = 900
/** The fastest a word follows the one before it. */
const STEP_MS = 22
/** Above this many words, reveal block by block. */
const MAX_WORDS = 350

/**
 * Fade in whole, never split: code and tables read badly in pieces, and links
 * and buttons are React components whose own text nodes must stay theirs.
 */
const WHOLE =
  'pre, table, img, svg, hr, a, button, .md-code-wrap, .md-table-wrap, .md-link, .md-wikilink, [data-reveal-whole]'

/** The delay for the n-th of `count` pieces, so the last starts by REVEAL_MS. */
export function revealDelay(n: number, count: number): number {
  if (count <= 1) return 0
  const step = Math.min(STEP_MS, REVEAL_MS / count)
  return Math.round(n * step)
}

/** Splits text into words with the spaces kept, so joining gives the text back. */
export function splitWords(text: string): string[] {
  return text.match(/\s+|[^\s]+/g) ?? []
}

function mark(el: HTMLElement, delay: number): void {
  el.classList.add('cr-reveal')
  el.style.animationDelay = `${delay}ms`
}

/** Runs the reveal on a rendered reply. Call once, right after it mounts. */
export function revealWords(root: HTMLElement): void {
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return

  // The text that will become words: every text node outside whole blocks.
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) =>
      n.parentElement?.closest(WHOLE) || !n.textContent?.trim()
        ? NodeFilter.FILTER_REJECT
        : NodeFilter.FILTER_ACCEPT
  })
  const texts: Text[] = []
  for (let n = walker.nextNode(); n; n = walker.nextNode()) texts.push(n as Text)
  const wholes = [...root.querySelectorAll<HTMLElement>(WHOLE)].filter(
    (el) => !el.parentElement?.closest(WHOLE)
  )
  const words = texts.reduce((sum, t) => sum + splitWords(t.data).filter((w) => w.trim()).length, 0)

  // Long reply: each top-level block fades in on its turn.
  if (words > MAX_WORDS) {
    const blocks = [...root.children].filter((c): c is HTMLElement => c instanceof HTMLElement)
    blocks.forEach((b, i) => mark(b, revealDelay(i, blocks.length)))
    return
  }

  // Word by word, in reading order, with whole blocks taking a slot each.
  const pieces: HTMLElement[] = []
  const order = [...texts, ...wholes].sort((a, b) =>
    a === b ? 0 : a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1
  )
  for (const node of order) {
    if (node instanceof HTMLElement) {
      pieces.push(node)
      continue
    }
    const frag = document.createDocumentFragment()
    for (const w of splitWords(node.data)) {
      if (!w.trim()) {
        frag.append(w)
        continue
      }
      const span = document.createElement('span')
      span.textContent = w
      frag.append(span)
      pieces.push(span)
    }
    node.replaceWith(frag)
  }
  pieces.forEach((p, i) => mark(p, revealDelay(i, pieces.length)))
}
