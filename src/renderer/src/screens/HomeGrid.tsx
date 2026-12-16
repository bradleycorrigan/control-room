import { createPortal } from 'react-dom'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Button, Icon, IconButton, Popover } from '../components/primitives'
import {
  addWidget,
  applyPreset,
  GRID_COLS,
  moveWidget,
  PRESETS,
  removeWidget,
  resizeWidget,
  WIDGET_KINDS,
  WIDGETS,
  type HomeWidget,
  type WidgetKind
} from '../../../main/homeGrid'

interface Drag {
  id: string
  mode: 'move' | 'resize'
  startX: number
  startY: number
  from: HomeWidget[]
  colW: number
  rowH: number
  /** Where the widget sat, in pixels inside the grid, when the drag began. */
  left: number
  top: number
}

/** The widget being dragged, and how far the pointer has taken it from where it sat. */
interface Held {
  id: string
  mode: 'move' | 'resize'
  left: number
  top: number
  dx: number
  dy: number
}

/**
 * Home as a grid of widgets you arrange. Each widget draws the real component
 * (`render`); this file only places them, and handles Edit layout: drag a
 * widget by its grip (it follows the pointer while a dashed ghost shows the
 * cell it will land in and the others slide aside), drag the corner to resize,
 * remove it, add another. Escape drops a drag where it started.
 */
/** A widget's cell, as variables the stylesheet turns into a position (so moves can animate). */
function box(w: HomeWidget): React.CSSProperties {
  return { '--x': w.x, '--y': w.y, '--w': w.w, '--h': w.h } as React.CSSProperties
}

/**
 * Reports how tall its children want to be, in pixels, including the widget's
 * bottom padding and border. A widget's saved height is only a ceiling: outside
 * Edit layout it is as tall as this, or the ceiling if that is smaller.
 */
function Measured({
  id,
  onSize,
  children
}: {
  id: string
  onSize: (id: string, px: number) => void
  children: React.ReactNode
}): React.JSX.Element {
  const inner = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = inner.current
    const content = el?.parentElement
    const widget = content?.parentElement
    if (!el || !content || !widget) return
    const read = (): void => {
      const pad = parseFloat(getComputedStyle(content).paddingBottom) || 0
      const border = parseFloat(getComputedStyle(widget).borderTopWidth) || 0
      onSize(id, Math.ceil(el.offsetHeight + pad + 2 * border))
    }
    read()
    const ro = new ResizeObserver(read)
    ro.observe(el)
    return () => ro.disconnect()
  }, [id, onSize])
  return (
    <div ref={inner} className="day-widget-inner">
      {children}
    </div>
  )
}

export default function HomeGrid({
  widgets,
  onChange,
  render,
  available,
  toolbarHost
}: {
  widgets: HomeWidget[]
  onChange: (next: HomeWidget[]) => void
  render: (kind: WidgetKind) => React.ReactNode
  /** Kinds that can be added right now (This cycle needs Jira). */
  available: (kind: WidgetKind) => boolean
  /** The header row to put Edit layout in; without one it sits above the grid. */
  toolbarHost?: HTMLElement | null
}): React.JSX.Element {
  const [editing, setEditing] = useState(false)
  const [preview, setPreview] = useState<HomeWidget[] | null>(null)
  const [adding, setAdding] = useState(false)
  const [held, setHeld] = useState<Held | null>(null)
  const grid = useRef<HTMLDivElement>(null)
  const addAnchor = useRef<HTMLDivElement>(null)
  const drag = useRef<Drag | null>(null)
  // The arrangement the pointer is currently over, saved when it lets go.
  const latest = useRef<HomeWidget[] | null>(null)
  const shown = preview ?? widgets
  const probe = useRef<HTMLDivElement>(null)
  // Content heights by widget id, and the grid's row height and gap in pixels.
  const [sizes, setSizes] = useState<Record<string, number>>({})
  const [metrics, setMetrics] = useState({ row: 0, gap: 0 })
  const onSize = useCallback((id: string, px: number) => {
    setSizes((prev) => (prev[id] === px ? prev : { ...prev, [id]: px }))
  }, [])
  useLayoutEffect(() => {
    const el = probe.current
    if (!el) return
    const read = (): void => {
      const box = el.getBoundingClientRect()
      setMetrics((m) =>
        m.row === box.height && m.gap === box.width ? m : { row: box.height, gap: box.width }
      )
    }
    read()
    const ro = new ResizeObserver(read)
    ro.observe(el)
    return () => ro.disconnect()
  }, [widgets.length])
  const auto = !editing && metrics.row > 0
  // Outside Edit layout each widget is as tall as its content, up to its saved size;
  // the ones below slide up into the space.
  const placed = useMemo(() => {
    const out: Record<string, { top: number; height: number }> = {}
    if (!auto) return { out, total: 0 }
    const { row, gap } = metrics
    const order = [...widgets].sort((a, b) => a.y - b.y || a.x - b.x)
    // Each widget's own height first, then widgets starting on the same row take
    // the tallest of them, so Today lines up with Notes. The chief keeps its own.
    const own: Record<string, number> = {}
    for (const w of order) {
      const max = w.h * row + (w.h - 1) * gap
      const want = w.kind === 'chief' ? max : sizes[w.id]
      own[w.id] = want === undefined ? max : Math.min(max, want)
    }
    const tallest: Record<number, number> = {}
    for (const w of order) {
      if (w.kind === 'chief') continue
      tallest[w.y] = Math.max(tallest[w.y] ?? 0, own[w.id])
    }
    let total = 0
    for (const w of order) {
      const height = w.kind === 'chief' ? own[w.id] : (tallest[w.y] ?? own[w.id])
      let top = 0
      for (const o of order) {
        const p = out[o.id]
        if (!p || o.y >= w.y || o.x >= w.x + w.w || w.x >= o.x + o.w) continue
        top = Math.max(top, p.top + p.height + gap)
      }
      out[w.id] = { top, height }
      total = Math.max(total, top + height)
    }
    return { out, total }
  }, [auto, metrics, widgets, sizes])
  // Rows in use, plus one while editing so there is room to drag below the last widget.
  const rows = shown.reduce((m, w) => Math.max(m, w.y + w.h), 1) + (editing ? 1 : 0)

  const begin = (e: React.PointerEvent, w: HomeWidget, mode: 'move' | 'resize'): void => {
    const el = grid.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    const gap = parseFloat(getComputedStyle(el).columnGap) || 0
    const node = (e.currentTarget as HTMLElement).closest<HTMLElement>('[data-widget]')
    const nodeH = node?.getBoundingClientRect().height ?? 0
    e.preventDefault()
    const left = node?.offsetLeft ?? 0
    const top = node?.offsetTop ?? 0
    setHeld({ id: w.id, mode, left, top, dx: 0, dy: 0 })
    drag.current = {
      left,
      top,
      id: w.id,
      mode,
      startX: e.clientX,
      startY: e.clientY,
      from: widgets,
      colW: (rect.width + gap) / GRID_COLS,
      rowH: nodeH > 0 ? (nodeH + gap) / w.h : 100
    }
  }

  useEffect(() => {
    const onMove = (e: PointerEvent): void => {
      const d = drag.current
      if (!d) return
      const w = d.from.find((o) => o.id === d.id)
      if (!w) return
      const dx = (e.clientX - d.startX) / d.colW
      const dy = (e.clientY - d.startY) / d.rowH
      const next =
        d.mode === 'move'
          ? moveWidget(d.from, d.id, w.x + dx, w.y + dy)
          : resizeWidget(d.from, d.id, w.w + dx, w.h + dy)
      latest.current = next
      setPreview(next)
      setHeld((h) => (h ? { ...h, dx: e.clientX - d.startX, dy: e.clientY - d.startY } : h))
    }
    const finish = (save: boolean): void => {
      if (!drag.current) return
      drag.current = null
      const done = latest.current
      latest.current = null
      setPreview(null)
      setHeld(null)
      if (save && done) onChange(done)
    }
    const onUp = (): void => finish(true)
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || !drag.current) return
      e.preventDefault()
      e.stopPropagation()
      finish(false)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
      window.removeEventListener('keydown', onKey, true)
    }
  }, [onChange])

  const add = useCallback(
    (kind: WidgetKind) => {
      setAdding(false)
      onChange(addWidget(widgets, kind, crypto.randomUUID().slice(0, 8)))
    },
    [widgets, onChange]
  )
  const choices = WIDGET_KINDS.filter((k) => available(k) && !widgets.some((w) => w.kind === k))

  const toolbar = (
    <div className="day-grid-toolbar">
      {editing && (
        <span className="day-grid-hint" data-grid-hint>
          Editing layout · drag the grip to move, the corner to resize
        </span>
      )}
      {editing && choices.length > 0 && (
        <div ref={addAnchor}>
          <Button
            variant="outlined"
            size="compact"
            data-grid-add
            onClick={() => setAdding((v) => !v)}
          >
            <Icon name="Plus" size={14} />
            Add widget
          </Button>
          <Popover
            open={adding}
            onClose={() => setAdding(false)}
            anchorRef={addAnchor}
            placement="bottom-start"
            role="menu"
            className="day-menu"
            aria-label="Add a widget"
          >
            {choices.map((k) => (
              <button
                key={k}
                type="button"
                role="menuitem"
                className="cr-popover-item"
                data-grid-add-kind={k}
                onClick={() => add(k)}
              >
                {WIDGETS[k].label}
              </button>
            ))}
          </Popover>
        </div>
      )}
      <Button
        variant={editing ? 'filled' : 'outlined'}
        size="compact"
        data-grid-edit
        onClick={() => {
          setEditing((v) => !v)
          setAdding(false)
        }}
      >
        {editing ? 'Done' : 'Edit layout'}
      </Button>
    </div>
  )

  if (widgets.length === 0) {
    return (
      <div className="day-grid-wrap">
        {toolbarHost ? createPortal(toolbar, toolbarHost) : toolbar}
        <div className="day-presets" data-grid-presets>
          <p className="day-presets-title">Start from a layout</p>
          <div className="day-presets-row">
            {PRESETS.map((p) => (
              <button
                key={p.id}
                type="button"
                className="day-preset"
                data-grid-preset={p.id}
                onClick={() => onChange(applyPreset(p))}
              >
                <span className="day-preset-name">{p.label}</span>
                <span className="day-preset-note">{p.note}</span>
              </button>
            ))}
          </div>
          <p className="day-presets-note">Or press Edit layout and add widgets one at a time.</p>
        </div>
      </div>
    )
  }

  return (
    <div className="day-grid-wrap">
      {toolbarHost ? createPortal(toolbar, toolbarHost) : toolbar}
      <div
        ref={grid}
        className={`day-grid${editing ? ' day-grid--editing' : ''}${held ? ' day-grid--dragging' : ''}`}
        data-home-grid
        data-editing={editing || undefined}
        data-auto={auto || undefined}
        style={
          {
            '--rows': rows,
            ...(auto ? { '--grid-h': `${placed.total}px` } : {})
          } as React.CSSProperties
        }
      >
        <div ref={probe} className="day-grid-probe" aria-hidden />
        {held?.mode === 'move' &&
          shown
            .filter((w) => w.id === held.id)
            .map((w) => (
              <div key="ghost" className="day-widget-ghost" data-widget-ghost style={box(w)} />
            ))}
        {shown.map((w) => {
          const lifted = held?.id === w.id && held.mode === 'move'
          const at = auto ? placed.out[w.id] : undefined
          return (
            <div
              key={w.id}
              className={`day-widget${held?.id === w.id ? ' day-widget--held' : ''}${at ? ' day-widget--auto' : ''}`}
              data-widget={w.kind}
              data-widget-id={w.id}
              data-widget-box={`${w.x},${w.y},${w.w},${w.h}`}
              style={
                lifted
                  ? { ...box(w), left: held.left + held.dx, top: held.top + held.dy }
                  : at
                    ? ({
                        ...box(w),
                        '--top': `${at.top}px`,
                        '--hpx': `${at.height}px`
                      } as React.CSSProperties)
                    : box(w)
              }
            >
              {editing && (
                <div className="day-widget-bar">
                  <button
                    type="button"
                    className="day-widget-handle"
                    data-widget-handle
                    aria-label={`Move ${WIDGETS[w.kind].label}`}
                    onPointerDown={(e) => begin(e, w, 'move')}
                    onKeyDown={(e) => {
                      const step: Record<string, [number, number]> = {
                        ArrowLeft: [-1, 0],
                        ArrowRight: [1, 0],
                        ArrowUp: [0, -1],
                        ArrowDown: [0, 1]
                      }
                      const s = step[e.key]
                      if (!s) return
                      e.preventDefault()
                      onChange(moveWidget(widgets, w.id, w.x + s[0], w.y + s[1]))
                    }}
                  >
                    <Icon name="GripVertical" size={14} />
                    <span>{WIDGETS[w.kind].label}</span>
                  </button>
                  <IconButton
                    icon="X"
                    label={`Remove ${WIDGETS[w.kind].label}`}
                    size={28}
                    variant="ghost"
                    data-widget-remove
                    onClick={() => onChange(removeWidget(widgets, w.id))}
                  />
                </div>
              )}
              <div className="day-widget-content">
                {w.kind === 'chief' ? (
                  render(w.kind)
                ) : (
                  <Measured id={w.id} onSize={onSize}>
                    {render(w.kind)}
                  </Measured>
                )}
              </div>
              {editing && (
                <span
                  className="day-widget-resize"
                  data-widget-resize
                  aria-hidden
                  onPointerDown={(e) => begin(e, w, 'resize')}
                />
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}
