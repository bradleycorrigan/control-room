import { useLayoutEffect, useRef, useState } from 'react'
import { openExternal } from '../api'

const URL_RE = /https?:\/\/[^\s)>\]]+/g

/** A link's short text: the host and the start of the path. */
function shortLink(url: string): string {
  try {
    const u = new URL(url)
    const path = `${u.pathname}${u.search}`.replace(/\/$/, '')
    const head = path.length > 14 ? `${path.slice(0, 14)}…` : path
    return `${u.host.replace(/^www\./, '')}${head}`
  } catch {
    return url.length > 28 ? `${url.slice(0, 28)}…` : url
  }
}

function withLinks(text: string): React.ReactNode[] {
  const out: React.ReactNode[] = []
  let last = 0
  for (const m of text.matchAll(URL_RE)) {
    const at = m.index ?? 0
    if (at > last) out.push(text.slice(last, at))
    // Trailing punctuation belongs to the sentence, not the link.
    const url = m[0].replace(/[.,;:!?]+$/, '')
    out.push(
      <a
        key={at}
        href={url}
        className="chief-quote-link"
        title={url}
        data-chief-quote-link
        onClick={(e) => {
          e.preventDefault()
          void openExternal(url)
        }}
      >
        {shortLink(url)}
      </a>
    )
    last = at + url.length
  }
  if (last < text.length) out.push(text.slice(last))
  return out
}

/**
 * The drafted words in a quote block: up to four lines, then "…more" to open
 * the rest. Web addresses show as short link text.
 */
export default function ChiefQuote({
  text,
  ...rest
}: { text: string } & Record<`data-${string}`, string | undefined>): React.JSX.Element {
  const ref = useRef<HTMLSpanElement>(null)
  const [open, setOpen] = useState(false)
  const [clipped, setClipped] = useState(false)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const look = (): void => {
      if (!open) setClipped(el.scrollHeight > el.clientHeight + 1)
    }
    look()
    const ro = new ResizeObserver(look)
    ro.observe(el)
    return () => ro.disconnect()
  }, [text, open])
  return (
    <div className="chief-quote-wrap">
      <blockquote className="chief-quote" {...rest}>
        <span
          ref={ref}
          className={open ? 'chief-quote-text' : 'chief-quote-text chief-quote-text--clamp'}
        >
          {withLinks(text)}
        </span>
      </blockquote>
      {(clipped || open) && (
        <button
          type="button"
          className="chief-quote-more"
          data-chief-quote-more
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
        >
          {open ? 'less' : '…more'}
        </button>
      )}
    </div>
  )
}
