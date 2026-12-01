import { useEffect, useId, useRef, useState } from 'react'
import type { SessionStatus } from '../../../../main/store/types'

export type StatusDotSize = 8 | 10

export interface StatusDotProps extends React.SVGAttributes<SVGSVGElement> {
  status: SessionStatus
  size?: StatusDotSize
  /**
   * Has the person seen this session's latest turn? Only changes how a
   * "your turn" status (ready, idle, done) is drawn: unread is a filled disc
   * with a tick, read is an outlined circle with an outlined tick in the quiet
   * "seen" colour. An errored dot does the same in red: filled cross when
   * unread, outlined cross once seen. Needs-attention is always filled and
   * working is always the spinner. Defaults to unread, so a dot with no
   * session at hand stays loud.
   *
   * This dot is the only unread mark a session gets. Pass `aria-label="unread"`
   * when the session is unread, so screen readers keep what the dot shows.
   */
  read?: boolean
}

/** Which shape a dot draws. Checks read this from `data-shape`, not the paths. */
export type StatusDotShape =
  | 'spinner'
  | 'bang'
  | 'tick-filled'
  | 'tick-outline'
  | 'cross'
  | 'cross-outline'
  | 'circle'
  | 'dashed'

// Dot colour comes from the theme's status tokens: never a hex literal.
// Statuses with no dedicated token borrow the closest one in meaning: `shell`
// is an active-but-quiet state like idle; `stopped`, `missing` and `unknown`
// are all "nothing is happening here" states and read as faint/neutral.
const DOT_CLASS: Record<SessionStatus, string> = {
  working: 'status-dot-working',
  needs_attention: 'status-dot-attention',
  ready: 'status-dot-done',
  done: 'status-dot-done',
  // Reads "your turn", same as `ready`, so the same green.
  idle: 'status-dot-done',
  shell: 'status-dot-idle',
  errored: 'status-dot-error',
  stopped: 'status-dot-faint',
  missing: 'status-dot-faint',
  unknown: 'status-dot-faint',
  external: 'status-dot-faint'
}

/** A turn just ended: the statuses a working session finishes into. */
const FINISHED: SessionStatus[] = ['ready', 'done', 'idle']

// Bigger than the first draw (30 Nov): at 8–10px the tick read as a smudge.
const TICK = 'M3.5 6.2l1.7 1.7L8.6 4.5'
const BANG_BAR = { x: 5.2, y: 2.7, width: 1.6, height: 3.9, rx: 0.8 }
const CROSS = 'M4.2 4.2l3.6 3.6M7.8 4.2l-3.6 3.6'

function shapeFor(status: SessionStatus, read: boolean): StatusDotShape {
  switch (status) {
    case 'working':
      return 'spinner'
    case 'needs_attention':
      return 'bang'
    case 'ready':
    case 'idle':
    case 'done':
      return read ? 'tick-outline' : 'tick-filled'
    case 'errored':
      return read ? 'cross-outline' : 'cross'
    case 'shell':
      return 'circle'
    default:
      return 'dashed'
  }
}

/**
 * Status dot: one shape per meaning, drawn in a 12x12 box and scaled to 8 or
 * 10 pixels, so shape carries the meaning as well as colour.
 *
 * - working: faint ring with a quarter arc that spins
 * - needs_attention: filled disc, "!" cut out (pulses)
 * - ready / idle / done: filled disc with a tick; once read, an outlined
 *   circle with an outlined tick in the "seen" colour
 * - errored: filled disc, cross cut out; once read, an outlined circle with
 *   an outlined cross, same red
 * - shell: plain outline circle
 * - stopped / missing / unknown / external: dashed outline circle
 *
 * Cut-outs are an SVG mask, so the knocked-out shape is transparent and the
 * dot works on any background.
 */
export default function StatusDot({
  status,
  size = 10,
  read = false,
  className = '',
  ...rest
}: StatusDotProps): React.JSX.Element {
  // `ready` deliberately does not pulse. A session can sit finished for hours,
  // and a pulse that never stops is just something to learn to ignore.
  const shouldPulse = status === 'needs_attention'
  const shape = shapeFor(status, read)
  const seen = shape === 'tick-outline'
  const dotClass = seen ? 'status-dot-seen' : DOT_CLASS[status]
  const animClass = shouldPulse ? 'status-dot-animate' : ''
  const maskId = `sd${useId().replace(/[^a-zA-Z0-9]/g, '')}`

  // Finishing a turn (working, then your turn or done) draws a tick in the
  // dot for a moment before it settles. Only on the change itself: a dot
  // that mounts already finished stays a dot.
  const previous = useRef(status)
  const [finished, setFinished] = useState(false)
  useEffect(() => {
    const was = previous.current
    previous.current = status
    if (was === 'working' && FINISHED.includes(status)) {
      setFinished(true)
      const t = window.setTimeout(() => setFinished(false), 1400)
      // A new status inside that moment (Claude starts again) ends it too:
      // clearing only the timer left the tick up for good, drawn in
      // working's blue beside the word "working".
      return () => {
        window.clearTimeout(t)
        setFinished(false)
      }
    }
    return undefined
  }, [status])

  const common = {
    viewBox: '0 0 12 12',
    // A smidge bigger than the nominal size (8 → 10, 10 → 12), so the
    // shapes inside read; the box around them is unchanged.
    width: size + 2,
    height: size + 2,
    'data-status': status,
    'data-read': read ? 'true' : 'false',
    // A label with no role is ignored by screen readers; the label is the point.
    role: rest['aria-label'] ? 'img' : undefined,
    ...rest
  }

  // Only ever over a finished status: a tick never stands for "working".
  if (finished && FINISHED.includes(status))
    return (
      <svg
        {...common}
        data-shape="tick-filled"
        className={`status-dot ${dotClass} status-dot-finished ${className}`}
        data-finished
      >
        <circle cx="6" cy="6" r="5.2" className="status-dot-finished-disc" />
        <path d={TICK} className="status-dot-finished-tick" />
      </svg>
    )

  let body: React.JSX.Element
  switch (shape) {
    case 'spinner':
      body = (
        <>
          <circle cx="6" cy="6" r="4.6" className="status-dot-track" />
          <path d="M6 1.4a4.6 4.6 0 0 1 4.6 4.6" className="status-dot-arc" />
        </>
      )
      break
    case 'bang':
    case 'tick-filled':
    case 'cross':
      body = (
        <>
          <mask id={maskId} maskUnits="userSpaceOnUse" x="0" y="0" width="12" height="12">
            <rect width="12" height="12" fill="white" />
            {shape === 'bang' && (
              <>
                <rect {...BANG_BAR} fill="black" />
                <circle cx="6" cy="8.5" r="0.9" fill="black" />
              </>
            )}
            {shape === 'tick-filled' && <path d={TICK} className="status-dot-cut" />}
            {shape === 'cross' && <path d={CROSS} className="status-dot-cut" />}
          </mask>
          <circle cx="6" cy="6" r="5.2" fill="currentColor" mask={`url(#${maskId})`} />
        </>
      )
      break
    case 'tick-outline':
      body = (
        <>
          <circle cx="6" cy="6" r="4.6" className="status-dot-line" />
          <path d={TICK} className="status-dot-line" />
        </>
      )
      break
    case 'cross-outline':
      body = (
        <>
          <circle cx="6" cy="6" r="4.6" className="status-dot-line" />
          <path d={CROSS} className="status-dot-line" />
        </>
      )
      break
    case 'circle':
      body = <circle cx="6" cy="6" r="4.4" className="status-dot-line" />
      break
    default:
      body = <circle cx="6" cy="6" r="4.4" className="status-dot-line status-dot-dashed" />
  }

  return (
    <svg
      {...common}
      data-shape={shape}
      className={`status-dot ${dotClass} ${animClass} ${className}`}
    >
      {body}
    </svg>
  )
}
