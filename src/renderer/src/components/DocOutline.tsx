import type { RefObject } from 'react'
import { markdownHeadings } from './markdownHeadings'
import './doc-outline.css'

/**
 * The second- and third-level headings of a Markdown document as links that
 * scroll to them. `bodyRef` is the scrolling element that holds the rendered
 * MarkdownText, whose headings carry `data-heading`. Shows nothing when the
 * document has no such headings.
 */
export default function DocOutline({
  text,
  bodyRef
}: {
  text: string
  bodyRef: RefObject<HTMLElement | null>
}): React.JSX.Element | null {
  const headings = markdownHeadings(text).filter((h) => h.level === 2 || h.level === 3)
  if (headings.length === 0) return null
  const jump = (index: number): void => {
    bodyRef.current
      ?.querySelector<HTMLElement>(`[data-heading="${index}"]`)
      ?.scrollIntoView({ block: 'start', behavior: 'smooth' })
  }
  return (
    <nav className="doc-outline" aria-label="Outline">
      {headings.map((h) => (
        <button
          key={h.index}
          type="button"
          className={`doc-outline-item${h.level === 3 ? ' doc-outline-item--sub' : ''}`}
          onClick={() => jump(h.index)}
        >
          {h.text}
        </button>
      ))}
    </nav>
  )
}
