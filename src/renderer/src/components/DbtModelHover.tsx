import { cloneElement, useEffect, useMemo, useRef, useState } from 'react'
import { modelForPath } from '../lib/dbtGraph'
import { Popover } from './primitives'
import { ModelHoverCard } from './DbtLineage'
import { useDbtUi } from './dbtUi'

const OPEN_DELAY_MS = 400
const CLOSE_DELAY_MS = 250

/**
 * Wraps a file link in the chat. When the file is a dbt model in this
 * session's project, resting on it shows the model's parents, children and a
 * run bar. Anything else renders the link untouched.
 */
export function ModelHover({
  path,
  children
}: {
  path: string | null
  children: React.ReactElement<{ title?: string }>
}): React.JSX.Element {
  const ui = useDbtUi()
  const graph = ui?.dbt.lineage.graph ?? null
  const node = useMemo(() => (graph && path ? modelForPath(graph, path) : null), [graph, path])
  const anchor = useRef<HTMLSpanElement>(null)
  const [open, setOpen] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const clear = (): void => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
  }
  useEffect(() => clear, [])
  if (!ui || !node) return children
  const later = (to: boolean, ms: number): void => {
    clear()
    timer.current = setTimeout(() => setOpen(to), ms)
  }
  return (
    <span
      ref={anchor}
      className="dbt-hover-anchor"
      data-dbt-model-link={node.name}
      onMouseEnter={() => later(true, OPEN_DELAY_MS)}
      onMouseLeave={() => later(false, CLOSE_DELAY_MS)}
    >
      {/* The card says more than a path tooltip would, and the two overlapped. */}
      {cloneElement(children, { title: undefined })}
      <Popover
        open={open}
        onClose={() => {
          clear()
          setOpen(false)
        }}
        anchorRef={anchor}
        placement="bottom-start"
        className="dbt-hover-popover"
        role="dialog"
        aria-label={`${node.name} lineage`}
      >
        <div onMouseEnter={clear} onMouseLeave={() => later(false, CLOSE_DELAY_MS)}>
          <ModelHoverCard ui={ui} node={node} />
        </div>
      </Popover>
    </span>
  )
}
