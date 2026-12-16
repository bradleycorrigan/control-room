import type { PrStatusChips, StatusChip } from '../../../main/exec/prStatusChips'

const TONE_CLASS: Record<StatusChip['tone'], string> = {
  ok: 'ship-panel-chip-dot--ok',
  pending: 'ship-panel-chip-dot--pending',
  bad: 'ship-panel-chip-dot--bad',
  neutral: 'ship-panel-chip-dot--neutral'
}

/** Checks, review and mergeability as small chips: a dot and always its word. */
export default function PrStatusStrip({
  chips
}: {
  chips: PrStatusChips
}): React.JSX.Element | null {
  const all = [
    ...chips.checks,
    ...(chips.review ? [chips.review] : []),
    ...(chips.merge ? [chips.merge] : [])
  ]
  if (all.length === 0) return null
  return (
    <ul className="ship-panel-strip" aria-label="Pull request status">
      {all.map((c) => (
        <li key={c.label} className="ship-panel-chip cr-tag">
          <span className={`ship-panel-chip-dot ${TONE_CLASS[c.tone]}`} aria-hidden="true" />
          {c.label}
        </li>
      ))}
    </ul>
  )
}
