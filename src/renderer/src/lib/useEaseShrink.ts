import { useEffect, useRef } from 'react'

const EASE_MS = 220

/**
 * Stops a followed log from jumping when its content gets shorter. In the
 * chat, Claude's note "I'll check X" shows as a reply until its next tool
 * call folds it into the work line: 40 to 80 pixels gone in one frame, and
 * at the bottom everything above dropped by that much at once. A new reply
 * also settles a line shorter once its words are laid out.
 *
 * Returns a ref for an empty element at the end of the scroller. When the
 * content above it shrinks while you're at the bottom, the spacer takes the
 * lost height before the frame is drawn (sizes are watched, so this catches
 * a shrink from any cause, not just a re-render), then eases to nothing, so
 * the conversation glides down instead of jumping.
 */
export function useEaseShrink(
  scrollRef: React.RefObject<HTMLElement | null>,
  atBottom: boolean
): React.RefObject<HTMLDivElement | null> {
  const spacerRef = useRef<HTMLDivElement>(null)
  const atBottomRef = useRef(atBottom)
  useEffect(() => {
    atBottomRef.current = atBottom
  }, [atBottom])

  useEffect(() => {
    const el = scrollRef.current
    const spacer = spacerRef.current
    if (!el || !spacer) return
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
    const held = (): number => spacer.getBoundingClientRect().height
    let last = el.scrollHeight - held()
    const measure = (): void => {
      const now = held()
      const content = el.scrollHeight - now
      const lost = last - content
      last = content
      if (lost < 1 || !atBottomRef.current || reduced.matches) return
      // Hold the height that went, then let it go.
      spacer.style.transition = 'none'
      spacer.style.height = `${now + lost}px`
      void spacer.offsetHeight
      // The follow (useStickToBottom) may have seen the shrink first and
      // scrolled up to the new end; with the height back, go back to it.
      el.scrollTop = el.scrollHeight - el.clientHeight
      spacer.style.transition = `height ${EASE_MS}ms ease-out`
      spacer.style.height = '0px'
    }
    const sizes = new ResizeObserver(measure)
    const watch = (): void => {
      sizes.disconnect()
      for (const child of el.children) if (child !== spacer) sizes.observe(child)
    }
    watch()
    // Rows come and go; watch each new one, and measure the change itself.
    const rows = new MutationObserver(() => {
      watch()
      measure()
    })
    rows.observe(el, { childList: true })
    return () => {
      sizes.disconnect()
      rows.disconnect()
    }
  }, [scrollRef])
  return spacerRef
}
