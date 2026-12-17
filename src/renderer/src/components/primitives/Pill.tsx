export interface PillProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  /** CSS variable like var(--accent) or var(--status-working) — defaults to accent */
  tone?: string
  /** If true, fills with tone at 15% opacity */
  active?: boolean
  children: React.ReactNode
}

/**
 * Pill component (plan 7, stage A2).
 *
 * A clickable filter chip: fully round (radius 999), 24px tall, 12px/500.
 * Not clickable? Use Tag (20px, radius 6) instead.
 * Can be in an active state that fills with its tone at 15%.
 * Used for toggleable options and actions (e.g., "Add Project").
 *
 * Example:
 * ```tsx
 * <Pill tone="var(--accent)" active={isActive} onClick={…}>
 *   + Project
 * </Pill>
 * ```
 */
export default function Pill({
  tone = 'var(--accent)',
  active = false,
  className = '',
  style = {},
  children,
  ...rest
}: PillProps): React.JSX.Element {
  return (
    <button
      className={`cr-pill ${active ? 'cr-pill--active' : ''} ${className}`}
      style={
        {
          ...style,
          '--pill-tone': tone
        } as React.CSSProperties
      }
      {...rest}
    >
      {children}
    </button>
  )
}
