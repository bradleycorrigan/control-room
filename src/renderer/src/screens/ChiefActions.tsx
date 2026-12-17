import { useLayoutEffect, useRef, useState } from 'react'
import { Button } from '../components/primitives'
import { OverflowMenu } from './SessionsScreen'

export interface ChiefAction {
  label: string
  onClick: () => void
  disabled?: boolean
  /** The accent button. */
  primary?: boolean
  /** Outlined instead of filled, for a lower-confidence primary. */
  outlined?: boolean
  /** Goes into the ⋯ menu when the row is too narrow for it. */
  extra?: boolean
  attrs?: Record<`data-${string}`, string | boolean | undefined>
}

/**
 * One row of buttons at the foot of a card: the primary, then quiet ones. The
 * actions marked `extra` stay in the row while they fit and move into a ⋯ at
 * its end when they do not. Nothing wraps and nothing overlaps.
 */
export default function ChiefActions({
  actions,
  menuLabel,
  fold = true
}: {
  actions: ChiefAction[]
  menuLabel: string
  /** False lets the buttons wrap onto more lines instead of folding into a ⋯. */
  fold?: boolean
}): React.JSX.Element {
  const row = useRef<HTMLDivElement>(null)
  const full = useRef(0)
  const sig = actions.map((a) => a.label).join('|')
  // Folded only for the set of buttons it was measured with.
  const [foldedFor, setFoldedFor] = useState<string | null>(null)
  const folded = foldedFor === sig
  const setFolded = (v: boolean): void => setFoldedFor(v ? sig : null)
  const extras = actions.filter((a) => a.extra)
  useLayoutEffect(() => {
    const el = row.current
    if (!el) return
    const fit = (): void => {
      if (!folded) {
        full.current = el.scrollWidth
        if (fold && extras.length > 0 && el.scrollWidth > el.clientWidth + 1) setFolded(true)
      } else if (full.current > 0 && el.clientWidth >= full.current) {
        setFolded(false)
      }
    }
    fit()
    const ro = new ResizeObserver(fit)
    ro.observe(el)
    return () => ro.disconnect()
  })
  const shown = folded ? actions.filter((a) => !a.extra) : actions
  return (
    <div className={fold ? 'chief-actions' : 'chief-actions chief-actions--wrap'} ref={row}>
      {shown.map((a) => (
        <Button
          key={a.label}
          variant={a.primary ? (a.outlined ? 'outlined' : 'filled') : 'ghost'}
          size="compact"
          disabled={a.disabled}
          onClick={a.onClick}
          {...a.attrs}
        >
          {a.label}
        </Button>
      ))}
      {folded && (
        <OverflowMenu
          label={menuLabel}
          actions={extras.map((a) => ({
            label: a.label,
            disabled: a.disabled ? 'Working' : undefined,
            onClick: a.onClick
          }))}
        />
      )}
    </div>
  )
}
