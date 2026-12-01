import type { ToolKind } from '../lib/chatTools'

/**
 * One small glyph per kind of tool call, drawn on a 16px grid in the same
 * 1.5px round stroke as the Working mark. currentColor, so a row's colour
 * (muted, or error on a failure) carries through.
 */
const PATHS: Record<ToolKind, React.ReactNode> = {
  // A page with lines of text.
  read: <path d="M4 2.5h5.5L12.5 5.5v8h-8.5zM9.5 2.5v3h3M6 8.5h4.5M6 11h3" />,
  // A pencil.
  edit: <path d="M10.5 2.5l3 3-7.8 7.8-3.2.4.4-3.2zM9 4l3 3" />,
  // A prompt: chevron and cursor.
  run: <path d="M3 4.5L6.5 8 3 11.5M8 12h5" />,
  // A magnifier.
  search: (
    <>
      <circle cx="7" cy="7" r="4" />
      <path d="M10 10l3.5 3.5" />
    </>
  ),
  // A globe.
  web: (
    <>
      <circle cx="8" cy="8" r="5.5" />
      <ellipse cx="8" cy="8" rx="2.4" ry="5.5" />
      <path d="M2.5 8h11" />
    </>
  ),
  // One thing handing work to two.
  agent: (
    <>
      <circle cx="8" cy="3.5" r="1.5" />
      <circle cx="4" cy="12.5" r="1.5" />
      <circle cx="12" cy="12.5" r="1.5" />
      <path d="M8 5v2.5M8 7.5L4.5 11M8 7.5L11.5 11" />
    </>
  ),
  // Three dots.
  other: <path d="M3.5 8h.01M8 8h.01M12.5 8h.01" />
}

export default function ToolGlyph({
  kind,
  size = 14
}: {
  kind: ToolKind
  size?: number
}): React.JSX.Element {
  return (
    <svg
      className="cr-tool-glyph"
      data-tool-glyph={kind}
      viewBox="0 0 16 16"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {PATHS[kind]}
    </svg>
  )
}
