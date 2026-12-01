import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import KeyChips from './KeyChips'
import './primitives.css'

const OPEN_DELAY_MS = 400
const GAP = 8
const EDGE_MARGIN = 8
/**
 * After one tooltip closes, the next opens at once for this long: moving
 * along a row of icons reads each label without waiting on every one.
 */
const WARM_MS = 500
let warmUntil = 0

export interface TooltipProps {
  /** What the control does. Kept short — this is a label, not documentation. */
  label: string
  /** The control's shortcut, drawn as key chips after the label: "⌘W". */
  keys?: string
  children: React.ReactNode
  /** Preferred side; flips automatically when there is no room. */
  side?: 'top' | 'bottom'
}

/**
 * Hover/focus tooltip for controls that show only an icon.
 *
 * Rendered in a portal so it is never clipped by a scroll container or by a
 * parent's overflow, and positioned from the trigger's own rect rather than
 * CSS anchoring, which Electron's Chromium does not yet support everywhere.
 * Opens on hover after a delay and on keyboard focus immediately; Escape
 * dismisses it. Purely descriptive — never put an action in here.
 */
export default function Tooltip({
  label,
  keys,
  children,
  side = 'top'
}: TooltipProps): React.JSX.Element {
  const id = useId()
  const wrapRef = useRef<HTMLSpanElement>(null)
  const tipRef = useRef<HTMLSpanElement>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [pos, setPos] = useState<{
    top: number
    left: number
    placed: 'top' | 'bottom'
    instant?: boolean
    /** The trigger's top and bottom, to flip once the tooltip's height is known. */
    anchorTop: number
    anchorBottom: number
  } | null>(null)

  const clear = useCallback(() => {
    if (timer.current) {
      clearTimeout(timer.current)
      timer.current = null
    }
  }, [])

  const place = useCallback(
    (instant?: boolean): void => {
      const wrap = wrapRef.current
      if (!wrap) return
      // Measure the control itself, not the wrapper: a trigger that is
      // positioned (absolute, or shown on hover in a corner) sits somewhere
      // other than the wrapper's own inline box, and the tooltip appeared
      // far from it.
      const el = (wrap.firstElementChild as HTMLElement | null) ?? wrap
      const r = el.getBoundingClientRect()
      // Flip to the other side when the preferred one would go off-screen.
      const wantsTop = side === 'top'
      const fitsTop = r.top > 40
      const placed: 'top' | 'bottom' = wantsTop ? (fitsTop ? 'top' : 'bottom') : 'bottom'
      setPos({
        top: placed === 'top' ? r.top - GAP : r.bottom + GAP,
        left: r.left + r.width / 2,
        placed,
        instant,
        anchorTop: r.top,
        anchorBottom: r.bottom
      })
    },
    [side]
  )

  const open = useCallback(
    (immediate: boolean): void => {
      clear()
      if (immediate) place()
      else if (Date.now() < warmUntil) place(true)
      else timer.current = setTimeout(() => place(), OPEN_DELAY_MS)
    },
    [clear, place]
  )

  const close = useCallback((): void => {
    clear()
    setPos((p) => {
      if (p) warmUntil = Date.now() + WARM_MS
      return null
    })
  }, [clear])

  useEffect(() => clear, [clear])

  // Native mouseenter/mouseleave rather than React's onMouseEnter. React builds
  // its enter events from mouseover/mouseout, and skips the mouseover when the
  // pointer last left a node that has since been removed (a screen that just
  // unmounted). Since Electron 44 that left the first tooltip after a screen
  // change never opening. The native events fire either way.
  useEffect(() => {
    const el = wrapRef.current
    if (!el) return
    const onEnter = (): void => open(false)
    el.addEventListener('mouseenter', onEnter)
    el.addEventListener('mouseleave', close)
    return () => {
      el.removeEventListener('mouseenter', onEnter)
      el.removeEventListener('mouseleave', close)
    }
  }, [open, close])

  // The tooltip is centred on its trigger, so a control near either edge of
  // the window would otherwise have part of its tooltip off-screen. Clamp the
  // centre using the tooltip's real width, measured before paint. Clamping by
  // the 280px maximum instead pulled every short label near the right edge to
  // the same spot (under the + button), far from its own control.
  useLayoutEffect(() => {
    const tip = tipRef.current
    if (!pos || !tip) return
    const half = tip.offsetWidth / 2
    const minLeft = half + EDGE_MARGIN
    const maxLeft = window.innerWidth - half - EDGE_MARGIN
    if (maxLeft > minLeft) tip.style.left = `${Math.min(Math.max(pos.left, minLeft), maxLeft)}px`
    // A tall tooltip (several lines) over a control near the top of the
    // window ran off the screen: the 40px guess above only fits one line.
    // Now its real height is known, flip it below when it doesn't fit.
    if (pos.placed === 'top' && pos.anchorTop - GAP - tip.offsetHeight < EDGE_MARGIN) {
      setPos({ ...pos, placed: 'bottom', top: pos.anchorBottom + GAP })
    }
  }, [pos])

  useEffect(() => {
    if (!pos) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') close()
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('scroll', close, true)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('scroll', close, true)
    }
  }, [pos, close])

  return (
    <span
      ref={wrapRef}
      className="cr-tooltip-trigger"
      onFocusCapture={() => open(true)}
      onBlurCapture={close}
      aria-describedby={pos ? id : undefined}
    >
      {children}
      {pos &&
        createPortal(
          <span
            ref={tipRef}
            id={id}
            role="tooltip"
            className={`cr-tooltip cr-tooltip--${pos.placed}`}
            data-instant={pos.instant ? '' : undefined}
            style={{ top: pos.top, left: pos.left }}
          >
            {label}
            {keys && <KeyChips keys={keys} />}
          </span>,
          document.body
        )}
    </span>
  )
}
