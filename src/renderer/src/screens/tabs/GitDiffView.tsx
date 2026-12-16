import { lineClass, type PatchLine } from '../../lib/patch'

/** One file's diff as numbered rows. The Changes list and an open commit both draw it. */
export default function GitDiffView({
  lines,
  truncated,
  emptyWords = 'No line changes to show (a binary file, or only its mode changed).'
}: {
  /** null while it loads. */
  lines: PatchLine[] | null
  truncated?: boolean
  emptyWords?: string
}): React.JSX.Element {
  if (lines === null) return <div className="git-tab-muted git-checkout-pad">Loading the diff…</div>
  if (lines.length === 0) return <div className="git-tab-muted git-checkout-pad">{emptyWords}</div>
  return (
    <pre className="git-diff">
      {lines.map((line, i) => (
        <div key={i} className={lineClass(line.text)}>
          <span className="git-diff-num" aria-hidden="true">
            {line.after ?? line.before ?? ''}
          </span>
          <span className="git-diff-text">{line.text || ' '}</span>
        </div>
      ))}
      {truncated && (
        <div className="git-tab-muted">
          The diff is too long to show in full. Open it in your editor.
        </div>
      )}
    </pre>
  )
}
