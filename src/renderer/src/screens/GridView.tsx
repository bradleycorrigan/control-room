import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { LiveSession, Project } from '../../../main/store/types'
import { Button, EmptyState, SegmentedControl } from '../components/primitives'
import { orderForGrid, tileKind } from '../lib/gridLayout'
import { useStoredState } from '../state/useStoredState'
import ActivityLanes from './ActivityLanes'
import GridTile from './GridTile'
import './grid-view.css'

// At most this many tiles poll their pane preview at once (plan 2.5); the
// rest sit idle until they scroll into view and a slot frees up.
const MAX_ACTIVE_PREVIEWS = 8

export type GridLayout = 'urgency' | 'activity'

interface Props {
  sessions: LiveSession[]
  projects: Project[]
  onFocusSession?: (liveKey: string) => void
  onOpenSession: (liveKey: string, background?: boolean) => void
  onExitGrid: () => void
}

function projectNameFor(session: LiveSession, projects: Project[]): string | null {
  if (!session.record) return null
  return projects.find((p) => p.id === session.record!.projectId)?.name ?? null
}

interface Box {
  left: number
  top: number
  width: number
  height: number
}

/** The length of the layout transition, from the motion token. 0 under reduced motion. */
function layoutMotionMs(): number {
  const raw = getComputedStyle(document.documentElement).getPropertyValue('--motion-medium').trim()
  const ms = raw.endsWith('ms') ? parseFloat(raw) : raw.endsWith('s') ? parseFloat(raw) * 1000 : 0
  return Number.isFinite(ms) ? Math.min(ms, 200) : 0
}

export default function GridView({
  sessions,
  projects,
  onFocusSession,
  onOpenSession,
  onExitGrid
}: Props): React.JSX.Element {
  const [layout, setLayout] = useStoredState<GridLayout>('grid-layout', 'urgency')
  const [visibleKeys, setVisibleKeys] = useState<Set<string>>(new Set())
  const gridRef = useRef<HTMLDivElement>(null)
  const lastRects = useRef<Map<string, Box> | null>(null)

  const handleVisibilityChange = useCallback((key: string, visible: boolean): void => {
    setVisibleKeys((prev) => {
      if (prev.has(key) === visible) return prev
      const next = new Set(prev)
      if (visible) next.add(key)
      else next.delete(key)
      return next
    })
  }, [])

  // "Your turn" lasts 30 minutes for a finished session, so the clock ticks.
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 15_000)
    return () => clearInterval(timer)
  }, [])

  // Only what is running. A stopped or missing session was killed long ago and
  // has nothing to show here.
  const ordered = useMemo(() => orderForGrid(sessions, now), [sessions, now])

  // Cap live polling at MAX_ACTIVE_PREVIEWS, preferring tiles earlier in the
  // urgency order among those currently on screen.
  const activeKeys = useMemo(() => {
    const active = new Set<string>()
    for (const session of ordered) {
      if (active.size >= MAX_ACTIVE_PREVIEWS) break
      if (visibleKeys.has(session.key)) active.add(session.key)
    }
    return active
  }, [ordered, visibleKeys])

  // FLIP: after every render, compare each tile's box with where it was last
  // time and play the difference as a short transform. The first render has
  // nothing to compare, so tiles just appear. Reduced motion makes the token 0.
  useLayoutEffect(() => {
    const grid = gridRef.current
    if (layout !== 'urgency' || !grid) {
      lastRects.current = null
      return
    }
    const now = new Map<string, Box>()
    // Measured inside the grid, so scrolling between renders is not a move.
    const origin = grid.getBoundingClientRect()
    const duration = layoutMotionMs()
    for (const el of grid.querySelectorAll<HTMLElement>('[data-session-key]')) {
      const key = el.dataset.sessionKey!
      const r = el.getBoundingClientRect()
      const rect: Box = {
        left: r.left - origin.left,
        top: r.top - origin.top + grid.scrollTop,
        width: r.width,
        height: r.height
      }
      now.set(key, rect)
      const before = lastRects.current?.get(key)
      if (!before || duration <= 0 || typeof el.animate !== 'function') continue
      const dx = before.left - rect.left
      const dy = before.top - rect.top
      const sx = before.width / rect.width
      const sy = before.height / rect.height
      if (
        Math.abs(dx) < 1 &&
        Math.abs(dy) < 1 &&
        Math.abs(sx - 1) < 0.01 &&
        Math.abs(sy - 1) < 0.01
      ) {
        continue
      }
      el.animate(
        [
          {
            transformOrigin: 'top left',
            transform: `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})`
          },
          { transformOrigin: 'top left', transform: 'none' }
        ],
        { duration, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' }
      )
    }
    lastRects.current = now
  })

  if (ordered.length === 0) {
    return (
      <div className="cr-grid-view cr-grid-empty">
        <EmptyState
          icon="Grid"
          art="nothing-running"
          title="Nothing is running"
          body="Sessions that are working or waiting for you show up here."
          action={
            <Button variant="outlined" onClick={onExitGrid}>
              Back to the list
            </Button>
          }
        />
      </div>
    )
  }

  return (
    <div className="cr-grid-view">
      <div className="cr-grid-topbar">
        <span className="cr-grid-topbar-count">{ordered.length} running</span>
        <SegmentedControl<GridLayout>
          aria-label="Grid layout"
          value={layout}
          onChange={setLayout}
          options={[
            { value: 'urgency', label: 'Urgency' },
            { value: 'activity', label: 'Activity' }
          ]}
        />
        <Button variant="outlined" size="compact" onClick={onExitGrid}>
          Exit grid
        </Button>
      </div>
      {layout === 'urgency' ? (
        <div className="cr-grid" ref={gridRef}>
          {ordered.map((session) => (
            <GridTile
              key={session.key}
              session={session}
              projectName={projectNameFor(session, projects)}
              kind={tileKind(session.status, session.activityAt, now)}
              active={activeKeys.has(session.key)}
              unread={session.unread}
              onVisibilityChange={handleVisibilityChange}
              onFocus={() => onFocusSession?.(session.key)}
              onOpen={(background) => onOpenSession(session.key, background)}
            />
          ))}
        </div>
      ) : (
        <ActivityLanes
          sessions={ordered}
          projectNameFor={(s) => projectNameFor(s, projects)}
          onFocusSession={onFocusSession}
          onOpenSession={onOpenSession}
        />
      )}
    </div>
  )
}
