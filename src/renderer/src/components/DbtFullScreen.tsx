// The full-screen lineage graph, for the models whose lineage doesn't fit a
// side panel: columns left to right, every line drawn, any model's hidden
// parents or children a click away, pan and zoom.

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { DbtModelState, DbtNode } from '../api-dbt'
import { adjacency, DEPTHS, lineOf, neighbourhood, placeColumns, toDepth } from '../lib/dbtGraph'
import { Button, IconButton, SegmentedControl } from './primitives'
import { ChangeTag, KindTile, ModelPicker, RunBar, RunState } from './DbtLineage'
import { shownRun, type DbtUi } from './dbtUi'

const NODE_W = 260
const NODE_H = 56
const COL_W = 340
const ROW_H = 84
const PAD = 48
const MIN_SCALE = 0.2
const MAX_SCALE = 1.5

export default function DbtFullScreen({
  ui,
  focus,
  onFocus,
  title,
  onClose
}: {
  ui: DbtUi
  focus: string | null
  onFocus: (model: string) => void
  /** The session's title, for the way back. */
  title: string
  onClose: () => void
}): React.JSX.Element {
  const { dbt } = ui
  const graph = dbt.lineage.graph
  const adj = useMemo(() => adjacency(graph), [graph])
  const [up, setUp] = useState('2')
  const [down, setDown] = useState('2')
  const [expandedUp, setExpandedUp] = useState<Set<string>>(new Set())
  const [expandedDown, setExpandedDown] = useState<Set<string>>(new Set())
  const focusNode = focus ? (graph.nodes.find((n) => n.name === focus) ?? null) : null
  const [selected, setSelected] = useState<string | null>(focusNode?.id ?? null)

  // A new focus starts a fresh picture.
  const [syncedFocus, setSyncedFocus] = useState(focusNode?.id ?? null)
  if ((focusNode?.id ?? null) !== syncedFocus) {
    setSyncedFocus(focusNode?.id ?? null)
    setExpandedUp(new Set())
    setExpandedDown(new Set())
    setSelected(focusNode?.id ?? null)
  }

  const nb = useMemo(
    () =>
      focusNode
        ? neighbourhood(
            graph,
            adj,
            focusNode.id,
            toDepth(up),
            toDepth(down),
            expandedUp,
            expandedDown
          )
        : null,
    [graph, adj, focusNode, up, down, expandedUp, expandedDown]
  )
  const layout = useMemo(() => (nb ? placeColumns(nb) : null), [nb])
  // Where you've dragged models to, by id, on top of where the layout put them.
  const [moved, setMoved] = useState<Map<string, { x: number; y: number }>>(new Map())
  const pos = useMemo(() => {
    const m = new Map<string, { x: number; y: number }>()
    for (const p of layout?.placed ?? []) {
      const d = moved.get(p.id)
      m.set(p.id, { x: PAD + p.col * COL_W + (d?.x ?? 0), y: PAD + p.row * ROW_H + (d?.y ?? 0) })
    }
    return m
  }, [layout, moved])
  const width = layout ? PAD * 2 + (layout.cols - 1) * COL_W + NODE_W : 0
  const height = layout ? PAD * 2 + (layout.rows - 1) * ROW_H + NODE_H : 0
  const selectedNode = selected ? (nb?.nodes.get(selected) ?? null) : null
  // Lines light up for the model under the pointer, or the one picked if it
  // isn't the focus (the focus's line is everything, so lighting it says nothing).
  const [hovered, setHovered] = useState<string | null>(null)
  const lit = hovered ?? (selected !== focusNode?.id ? selected : null)
  const line = useMemo(() => (nb && lit && nb.nodes.has(lit) ? lineOf(nb, lit) : null), [nb, lit])
  const run = shownRun(dbt)

  // Pan and zoom.
  const viewport = useRef<HTMLDivElement>(null)
  const [view, setView] = useState({ x: 0, y: 0, scale: 1 })
  const fit = useCallback(() => {
    const el = viewport.current
    if (!el || !width || !height) return
    // Fit above the detail card, so it doesn't sit on top of the picture.
    const card = el.querySelector<HTMLElement>('.dbt-full-detail')
    const room = Math.max(200, el.clientHeight - (card ? card.offsetHeight + 16 : 0))
    const scale = Math.min(1, Math.max(MIN_SCALE, Math.min(el.clientWidth / width, room / height)))
    setView({
      scale,
      x: (el.clientWidth - width * scale) / 2,
      y: Math.max(0, (room - height * scale) / 2)
    })
  }, [width, height])
  // Refit when the focus or how far you look changes, not when a +N opens.
  const fitKey = `${focusNode?.id ?? ''}|${up}|${down}`
  const fitted = useRef('')
  useLayoutEffect(() => {
    if (fitted.current === fitKey || !width) return
    fitted.current = fitKey
    fit()
  }, [fitKey, width, fit])
  // A new picture puts every model back where the layout wants it.
  const [syncedFit, setSyncedFit] = useState(fitKey)
  if (syncedFit !== fitKey) {
    setSyncedFit(fitKey)
    setMoved(new Map())
  }

  // Dragging a model: a press that moves more than a few pixels is a drag,
  // and doesn't also count as a click.
  const nodeDrag = useRef<{
    id: string
    x: number
    y: number
    ox: number
    oy: number
    on: boolean
  } | null>(null)
  const dragged = useRef(false)
  const onNodeDown = (id: string, e: React.PointerEvent): void => {
    if (e.button !== 0) return
    e.stopPropagation()
    const d = moved.get(id)
    nodeDrag.current = { id, x: e.clientX, y: e.clientY, ox: d?.x ?? 0, oy: d?.y ?? 0, on: false }
    dragged.current = false
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
  }
  const onNodeMove = (e: React.PointerEvent): void => {
    const d = nodeDrag.current
    if (!d) return
    const dx = e.clientX - d.x
    const dy = e.clientY - d.y
    if (!d.on && Math.hypot(dx, dy) < 4) return
    d.on = true
    dragged.current = true
    setMoved((m) => new Map(m).set(d.id, { x: d.ox + dx / view.scale, y: d.oy + dy / view.scale }))
  }
  const onNodeUp = (): void => {
    nodeDrag.current = null
  }

  const zoomBy = (factor: number, cx?: number, cy?: number): void => {
    const el = viewport.current
    if (!el) return
    const px = cx ?? el.clientWidth / 2
    const py = cy ?? el.clientHeight / 2
    setView((v) => {
      const scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, v.scale * factor))
      const k = scale / v.scale
      return { scale, x: px - (px - v.x) * k, y: py - (py - v.y) * k }
    })
  }
  const onWheel = (e: React.WheelEvent): void => {
    if (e.ctrlKey || e.metaKey) {
      const r = viewport.current!.getBoundingClientRect()
      zoomBy(Math.exp(-e.deltaY * 0.01), e.clientX - r.left, e.clientY - r.top)
    } else {
      setView((v) => ({ ...v, x: v.x - e.deltaX, y: v.y - e.deltaY }))
    }
  }
  const drag = useRef<{ x: number; y: number; vx: number; vy: number } | null>(null)
  const onPointerDown = (e: React.PointerEvent): void => {
    if ((e.target as HTMLElement).closest('button, a, input')) return
    drag.current = { x: e.clientX, y: e.clientY, vx: view.x, vy: view.y }
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
  }
  const onPointerMove = (e: React.PointerEvent): void => {
    const d = drag.current
    if (d) setView((v) => ({ ...v, x: d.vx + e.clientX - d.x, y: d.vy + e.clientY - d.y }))
  }
  const onPointerUp = (): void => {
    drag.current = null
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' && !(e.target as HTMLElement)?.closest?.('.dbt-picker-menu')) {
        e.preventDefault()
        onClose()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const toggle = (set: Set<string>, id: string): Set<string> => {
    const next = new Set(set)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    return next
  }

  return (
    <div className="dbt-full-backdrop" role="presentation" onClick={onClose}>
      <div
        className="dbt-full"
        role="dialog"
        aria-label="Lineage"
        data-dbt-full
        onClick={(e) => e.stopPropagation()}
      >
        <div className="dbt-full-crumbs">
          <button type="button" className="dbt-full-back" onClick={onClose}>
            <svg
              width="12"
              height="12"
              viewBox="0 0 12 12"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.4"
              aria-hidden="true"
            >
              <path d="M7.5 2.5L4 6l3.5 3.5" />
            </svg>
            {title}
          </button>
          <span className="dbt-full-sep">/</span>
          <span className="dbt-full-title">Lineage</span>
          <span className="dbt-spacer" />
          <span className="dbt-full-hint">Esc to go back</span>
          <IconButton icon="X" label="Close lineage" size={28} variant="ghost" onClick={onClose} />
        </div>
        <div className="dbt-full-toolbar">
          <span className="dbt-full-field">
            Focus
            <ModelPicker dbt={dbt} value={focusNode?.name ?? null} onChange={onFocus} />
          </span>
          <span className="dbt-full-field">
            Up
            <SegmentedControl
              aria-label="Levels upstream"
              options={DEPTHS}
              value={up}
              onChange={setUp}
            />
          </span>
          <span className="dbt-full-field">
            Down
            <SegmentedControl
              aria-label="Levels downstream"
              options={DEPTHS}
              value={down}
              onChange={setDown}
            />
          </span>
          {nb && <span className="dbt-full-count">{nb.nodes.size} models</span>}
        </div>
        <div
          className="dbt-full-canvas"
          ref={viewport}
          onWheel={onWheel}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onClick={(e) => {
            if (e.target === e.currentTarget) setSelected(null)
          }}
        >
          {!nb || !focusNode ? (
            <p className="dbt-full-empty">Pick a model to draw its lineage.</p>
          ) : (
            <div
              className="dbt-full-world"
              style={{
                width,
                height,
                transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})`
              }}
            >
              <svg className="dbt-full-edges" width={width} height={height} aria-hidden="true">
                {nb.edges.map(([p, c]) => {
                  const a = pos.get(p)
                  const b = pos.get(c)
                  if (!a || !b) return null
                  const on = line ? line.has(p) && line.has(c) : false
                  return (
                    <path
                      key={`${p}>${c}`}
                      className={'dbt-edge' + (on ? ' dbt-edge--on' : line ? ' dbt-edge--dim' : '')}
                      d={edgePath(a, b, layout?.bends.get(`${p}>${c}`) ?? [])}
                    />
                  )
                })}
              </svg>
              {[...nb.nodes.values()].map((n) => {
                const p = pos.get(n.id)
                if (!p) return null
                const hiddenUp = nb.hiddenUp.get(n.id)
                const hiddenDown = nb.hiddenDown.get(n.id)
                return (
                  <GraphNode
                    key={n.id}
                    node={n}
                    x={p.x}
                    y={p.y}
                    focus={n.id === focusNode.id}
                    selected={n.id === selected}
                    dim={line ? !line.has(n.id) : false}
                    state={run?.models[n.name]}
                    hiddenUp={expandedUp.has(n.id) ? -1 : (hiddenUp ?? 0)}
                    hiddenDown={expandedDown.has(n.id) ? -1 : (hiddenDown ?? 0)}
                    onSelect={() => {
                      if (!dragged.current) setSelected(n.id)
                    }}
                    onHover={(on) => setHovered(on ? n.id : null)}
                    onPointerDown={(e) => onNodeDown(n.id, e)}
                    onPointerMove={onNodeMove}
                    onPointerUp={onNodeUp}
                    onFocus={n.kind === 'source' ? undefined : () => onFocus(n.name)}
                    onToggleUp={() => setExpandedUp((s) => toggle(s, n.id))}
                    onToggleDown={() => setExpandedDown((s) => toggle(s, n.id))}
                  />
                )
              })}
            </div>
          )}

          {selectedNode && (
            <div className="dbt-full-detail" data-dbt-detail>
              <div className="dbt-full-detail-head">
                <div className="dbt-full-detail-title">
                  <span className="dbt-hover-name">{selectedNode.name}</span>
                  <span className="dbt-hover-meta">
                    {[
                      selectedNode.path,
                      selectedNode.change === 'added'
                        ? 'New on this branch'
                        : selectedNode.change === 'modified'
                          ? 'Changed on this branch'
                          : null,
                      selectedNode.materialized
                    ]
                      .filter(Boolean)
                      .join(', ') || selectedNode.kind}
                  </span>
                </div>
                {selectedNode.id !== focusNode?.id && selectedNode.kind !== 'source' && (
                  <Button variant="ghost" size="compact" onClick={() => onFocus(selectedNode.name)}>
                    Centre on this
                  </Button>
                )}
                {selectedNode.path && (
                  <Button
                    variant="outlined"
                    size="compact"
                    onClick={() => ui.openFile(selectedNode.path!)}
                  >
                    Open SQL
                  </Button>
                )}
              </div>
              {selectedNode.kind !== 'source' && selectedNode.kind !== 'package' && (
                <RunBar dbt={dbt} model={selectedNode.name} />
              )}
            </div>
          )}

          <div className="dbt-full-zoom">
            <IconButton
              icon="Plus"
              label="Zoom in"
              size={28}
              variant="ghost"
              onClick={() => zoomBy(1.2)}
            />
            <IconButton
              icon="Minus"
              label="Zoom out"
              size={28}
              variant="ghost"
              onClick={() => zoomBy(1 / 1.2)}
            />
            <IconButton
              icon="Expand"
              label="Fit to screen"
              size={28}
              variant="ghost"
              onClick={fit}
            />
          </div>
        </div>
      </div>
    </div>
  )
}

/** One model on the graph: a card, with +N on either side for what's hidden. */
function GraphNode({
  node,
  x,
  y,
  focus,
  selected,
  dim,
  state,
  hiddenUp,
  hiddenDown,
  onSelect,
  onHover,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  onFocus,
  onToggleUp,
  onToggleDown
}: {
  node: DbtNode
  x: number
  y: number
  focus: boolean
  selected: boolean
  dim: boolean
  state: DbtModelState | undefined
  /** Hidden neighbours on that side; -1 when they're open (shows "−"). */
  hiddenUp: number
  hiddenDown: number
  onSelect: () => void
  onHover: (on: boolean) => void
  onPointerDown: (e: React.PointerEvent) => void
  onPointerMove: (e: React.PointerEvent) => void
  onPointerUp: () => void
  onFocus?: () => void
  onToggleUp: () => void
  onToggleDown: () => void
}): React.JSX.Element {
  return (
    <div
      className="dbt-node"
      style={{ left: x, top: y, width: NODE_W, height: NODE_H }}
      data-focus={focus || undefined}
      data-selected={selected || undefined}
      data-dim={dim || undefined}
      data-dbt-node={node.name}
      onPointerEnter={() => onHover(true)}
      onPointerLeave={() => onHover(false)}
    >
      <button
        type="button"
        className="dbt-node-main"
        onClick={onSelect}
        onDoubleClick={onFocus}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        title={onFocus ? `${node.name}. Drag to move, double-click to centre on it.` : node.name}
      >
        <span className="dbt-node-top">
          <KindTile kind={node.kind} />
          <span className="dbt-node-name">{node.name}</span>
          <ChangeTag change={node.change} />
        </span>
        <span className="dbt-node-bottom">
          <span>{node.materialized ?? (node.kind === 'model' ? '' : node.kind)}</span>
          <span className="dbt-spacer" />
          <RunState state={state} />
        </span>
      </button>
      {hiddenUp !== 0 && (
        <button
          type="button"
          className="dbt-node-more dbt-node-more--up"
          aria-label={hiddenUp < 0 ? 'Hide its parents' : `Show ${hiddenUp} hidden parents`}
          onClick={onToggleUp}
        >
          {hiddenUp < 0 ? '−' : `+${hiddenUp}`}
        </button>
      )}
      {hiddenDown !== 0 && (
        <button
          type="button"
          className="dbt-node-more dbt-node-more--down"
          aria-label={hiddenDown < 0 ? 'Hide its children' : `Show ${hiddenDown} hidden children`}
          onClick={onToggleDown}
        >
          {hiddenDown < 0 ? '−' : `+${hiddenDown}`}
        </button>
      )}
    </div>
  )
}

/**
 * A line from a parent's right edge to a child's left edge. A line that skips
 * columns runs straight through the gap the layout kept for it in each one,
 * with an S-curve between columns.
 */
function edgePath(
  a: { x: number; y: number },
  b: { x: number; y: number },
  bends: Array<{ col: number; row: number }>
): string {
  const pts: Array<[number, number]> = [[a.x + NODE_W, a.y + NODE_H / 2]]
  for (const k of bends) {
    const x = PAD + k.col * COL_W
    const y = PAD + k.row * ROW_H + NODE_H / 2
    pts.push([x, y], [x + NODE_W, y])
  }
  pts.push([b.x, b.y + NODE_H / 2])
  let d = `M${pts[0][0]} ${pts[0][1]}`
  for (let i = 1; i < pts.length; i++) {
    const [x1, y1] = pts[i - 1]
    const [x2, y2] = pts[i]
    // Odd steps run through a column's gap: straight. Even steps cross between columns: curved.
    if (i % 2 === 0) d += `L${x2} ${y2}`
    else {
      const mid = (x1 + x2) / 2
      d += `C${mid} ${y1} ${mid} ${y2} ${x2} ${y2}`
    }
  }
  return d
}
