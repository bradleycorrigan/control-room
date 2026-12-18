import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { LiveSession, Project } from '../../../main/store/types'
import { getSessionActivity, getSessionTicketLinks } from '../api'
import { Badge, Button, EmptyState } from '../components/primitives'
import KeyChips from '../components/primitives/KeyChips'
import { isLiveStatus } from '../lib/gridLayout'
import { relativeTime } from '../lib/format-time'
import {
  LABEL_RADIUS,
  RADIUS,
  RING_EDGES,
  RING_WORDS,
  VIEW,
  layoutOrbit,
  neighbour,
  relatedWhy,
  ringOf,
  spokeAngle,
  type Direction,
  type OrbitInput,
  type Placed,
  type Wedge
} from '../lib/orbit'
import { sessionTitle } from '../lib/session-title'
import { statusWord } from '../lib/statusWords'
import { useProjects } from '../state/useProjects'
import { useNeedCount } from '../state/useQueue'
import { useChiefUi } from '../state/useChief'
import './orbit.css'

// Dot sizes come from the last hour of activity, refreshed while Orbit is open.
const ACTIVITY_WINDOW_MS = 60 * 60_000
const REFRESH_MS = 30_000
const NO_PROJECT = '(none)'

const ARROWS: Record<string, Direction> = {
  ArrowLeft: 'left',
  ArrowRight: 'right',
  ArrowUp: 'up',
  ArrowDown: 'down'
}

interface Props {
  sessions: LiveSession[]
  onOpenSession?: (liveKey: string, background?: boolean) => void
}

// Room kept between a title and the dot or title next to it, in pixels.
const LABEL_GAP = 6
const LABEL_NUDGE = 14
/** The short state word a title carries; quiet sessions carry none. */
const STATE_WORDS: Partial<Record<LiveSession['status'], string>> = {
  needs_attention: 'asking',
  errored: 'errored',
  working: 'working',
  shell: 'working',
  ready: 'your turn',
  idle: 'your turn',
  done: 'done'
}
const RING_NAME_ORDER = ['needs', 'working', 'quiet'] as const
/** The status colour a dot wears: the app's own tokens, so colour matches the badge. */
function toneOf(status: LiveSession['status'], ring: string): string {
  if (status === 'needs_attention') return 'attention'
  if (status === 'errored') return 'error'
  if (status === 'working') return 'working'
  if (ring === 'needs') return 'done'
  return 'idle'
}

const RING_RANK: Record<string, number> = { needs: 0, working: 1, quiet: 2 }

interface LabelSpot {
  side: 'left' | 'right'
  /** Pixels the title is nudged up (negative) or down along the arc. */
  dy: number
}

interface Rect {
  left: number
  right: number
  top: number
  bottom: number
}

const touches = (a: Rect, b: Rect): boolean =>
  a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom

const grow = (r: DOMRect, by: number): Rect => ({
  left: r.left - by,
  right: r.right + by,
  top: r.top - by,
  bottom: r.bottom + by
})

/** A pie slice of the outer ring between two angles (degrees from the top, clockwise). */
function sector(from: number, to: number): string {
  const at = (deg: number): string => {
    const a = ((deg - 90) * Math.PI) / 180
    return `${RADIUS * Math.cos(a)} ${RADIUS * Math.sin(a)}`
  }
  return `M0 0 L${at(from)} A${RADIUS} ${RADIUS} 0 ${to - from > 180 ? 1 : 0} 1 ${at(to)} Z`
}

/** Where the wedge after index i begins; the last one wraps to the first. */
function nextSpoke(wedges: Wedge[], i: number): number {
  const next = wedges[i + 1]
  return next ? spokeAngle(next) : spokeAngle(wedges[0]!) + 360
}

const pct = (units: number): string => `${((units + VIEW) / (2 * VIEW)) * 100}%`
const cq = (units: number): string => `${(units / (2 * VIEW)) * 100}cqmin`

function projectLabel(projects: Project[], id: string): string {
  if (id === NO_PROJECT) return 'Other'
  return projects.find((p) => p.id === id)?.name ?? 'Other'
}

export default function OrbitView({ sessions, onOpenSession }: Props): React.JSX.Element {
  const { projects } = useProjects()
  // The same count as the title bar and Home: what needs you.
  const needYou = useNeedCount(useChiefUi().chief.waiting)
  const [events, setEvents] = useState<Record<string, number>>({})
  const [links, setLinks] = useState<Record<string, string>>({})
  const [hoverKey, setHoverKey] = useState<string | null>(null)
  const [focusKey, setFocusKey] = useState<string | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const [spots, setSpots] = useState<Record<string, LabelSpot | null>>({})
  const viewRef = useRef<HTMLDivElement>(null)
  const stageRef = useRef<HTMLDivElement>(null)

  const live = useMemo(() => sessions.filter((s) => isLiveStatus(s.status)), [sessions])

  // One batched read of the last hour, plus the ticket links, every 30 seconds.
  const idsKey = live.flatMap((s) => (s.claudeSessionId ? [s.claudeSessionId] : [])).join('|')
  useEffect(() => {
    let cancelled = false
    const load = (): void => {
      setNow(Date.now())
      void getSessionActivity(idsKey ? idsKey.split('|') : [], ACTIVITY_WINDOW_MS)
        .then((all) => {
          if (cancelled) return
          const counts: Record<string, number> = {}
          for (const [id, list] of Object.entries(all)) counts[id] = list.length
          setEvents(counts)
        })
        .catch(() => undefined)
      void getSessionTicketLinks()
        .then((l) => !cancelled && setLinks(l))
        .catch(() => undefined)
    }
    load()
    const timer = setInterval(load, REFRESH_MS)
    return () => {
      cancelled = true
      clearInterval(timer)
    }
  }, [idsKey])

  const bySession = useMemo(() => new Map(live.map((s) => [s.key, s])), [live])
  const inputs = useMemo<OrbitInput[]>(
    () =>
      live.map((s) => ({
        key: s.key,
        projectId: s.record?.projectId ?? NO_PROJECT,
        status: s.status,
        title: sessionTitle(s),
        events: s.claudeSessionId ? (events[s.claudeSessionId] ?? 0) : 0,
        activityAt: s.activityAt,
        ticketKey: s.record ? (links[s.record.id] ?? null) : null,
        // A session in the shared checkout has no branch of its own to share.
        branch: s.record && !s.record.investigation ? s.record.branch : null
      })),
    [live, events, links]
  )
  const layout = useMemo(() => layoutOrbit(inputs, now), [inputs, now])

  const activeKey = hoverKey ?? focusKey
  const relations = useMemo(
    () => (activeKey ? relatedWhy(inputs, activeKey) : []),
    [inputs, activeKey]
  )
  const related = useMemo(() => relations.map((r) => r.key), [relations])
  const placedBy = useMemo(() => new Map(layout.placed.map((p) => [p.key, p])), [layout])

  // Where each title goes. Titles are measured as drawn, then placed one at a
  // time, the sessions that need you first: beside the dot on its outer side,
  // else the other side, else nudged up or down. A title that fits nowhere
  // stays hidden; hovering its dot still shows the full name.
  const placeLabels = useCallback((): void => {
    const view = viewRef.current
    const stage = stageRef.current
    if (!view || !stage) return
    const bounds = view.getBoundingClientRect()
    const room: Rect = {
      left: bounds.left + 8,
      right: bounds.right - 8,
      top: bounds.top + 8,
      bottom: bounds.bottom - 8
    }
    const blocked: Rect[] = []
    stage.querySelectorAll<HTMLElement>('.orbit-dot').forEach((d) => {
      blocked.push(grow(d.getBoundingClientRect(), LABEL_GAP / 2))
    })
    stage.querySelectorAll<HTMLElement>('.orbit-wedge-label, .orbit-ring-name').forEach((w) => {
      blocked.push(grow(w.getBoundingClientRect(), LABEL_GAP / 2))
    })
    const nodes = [...stage.querySelectorAll<HTMLElement>('.orbit-node')]
      .map((node) => ({
        node,
        label: node.querySelector<HTMLElement>('.orbit-label'),
        dot: node.querySelector<HTMLElement>('.orbit-dot')
      }))
      .filter((n): n is { node: HTMLElement; label: HTMLElement; dot: HTMLElement } =>
        Boolean(n.label && n.dot)
      )
      .sort(
        (a, b) =>
          (RING_RANK[a.node.dataset.ring ?? 'quiet'] ?? 2) -
            (RING_RANK[b.node.dataset.ring ?? 'quiet'] ?? 2) ||
          ((a.node.dataset.orbitSession ?? '') < (b.node.dataset.orbitSession ?? '') ? -1 : 1)
      )
    const next: Record<string, LabelSpot | null> = {}
    const taken: Rect[] = []
    for (const { node, label, dot } of nodes) {
      const key = node.dataset.orbitSession ?? ''
      const placed = layout.placed.find((p) => p.key === key)
      const d = dot.getBoundingClientRect()
      const cy = d.top + d.height / 2
      const w = label.offsetWidth
      const h = label.offsetHeight
      const prefer = placed?.side ?? 'right'
      const other = prefer === 'right' ? 'left' : 'right'
      const tries: LabelSpot[] = [
        { side: prefer, dy: 0 },
        { side: other, dy: 0 },
        { side: prefer, dy: -LABEL_NUDGE },
        { side: prefer, dy: LABEL_NUDGE },
        { side: other, dy: -LABEL_NUDGE },
        { side: other, dy: LABEL_NUDGE }
      ]
      next[key] = null
      for (const t of tries) {
        const x0 = t.side === 'right' ? d.right + LABEL_GAP : d.left - LABEL_GAP - w
        const box: Rect = {
          left: x0,
          right: x0 + w,
          top: cy + t.dy - h / 2,
          bottom: cy + t.dy + h / 2
        }
        const inside =
          box.left >= room.left &&
          box.right <= room.right &&
          box.top >= room.top &&
          box.bottom <= room.bottom
        if (!inside || blocked.some((b) => touches(box, b)) || taken.some((b) => touches(box, b)))
          continue
        // The dot's own box is in `blocked`; a title beside it never reaches it.
        next[key] = t
        taken.push(grow(new DOMRect(box.left, box.top, w, h), 2))
        break
      }
    }
    setSpots((cur) => (JSON.stringify(cur) === JSON.stringify(next) ? cur : next))
  }, [layout])

  useLayoutEffect(() => {
    placeLabels()
    const view = viewRef.current
    if (!view) return
    const observer = new ResizeObserver(() => placeLabels())
    observer.observe(view)
    return () => observer.disconnect()
  }, [placeLabels, projects])

  const onStageKeyDown = (e: React.KeyboardEvent): void => {
    const dir = ARROWS[e.key]
    if (!dir || e.metaKey || e.ctrlKey || e.altKey) return
    const from = (e.target as HTMLElement).closest<HTMLElement>('[data-orbit-key]')?.dataset
      .orbitKey
    if (!from) return
    e.preventDefault()
    const next = neighbour(layout.placed, from, dir)
    if (!next) return
    stageRef.current
      ?.querySelectorAll<HTMLElement>('button[data-orbit-key]')
      .forEach((el) => el.dataset.orbitKey === next && el.focus())
  }

  const hint = (
    <div className="orbit-hint">
      <KeyChips keys="M" /> <span>to flip back</span>
    </div>
  )

  if (layout.placed.length === 0) {
    return (
      <div className="orbit-view orbit-view--empty" data-orbit>
        <EmptyState
          icon="Grid"
          art="nothing-running"
          title="Nothing is running"
          body="Sessions that are working, waiting or finished show up here, by project."
        />
        {hint}
      </div>
    )
  }

  return (
    <div
      className="orbit-view"
      data-orbit
      data-hovering={activeKey ? 'true' : undefined}
      ref={viewRef}
    >
      <div
        className="orbit-stage"
        ref={stageRef}
        role="group"
        aria-label="Orbit: every session by project, nearer the centre the more it needs you"
        onKeyDown={onStageKeyDown}
      >
        <svg
          className="orbit-rings"
          viewBox={`${-VIEW} ${-VIEW} ${2 * VIEW} ${2 * VIEW}`}
          aria-hidden="true"
        >
          {layout.wedges.length > 1 &&
            layout.wedges.map((w, i) =>
              i % 2 === 0 ? (
                <path
                  key={w.projectId}
                  className="orbit-tint"
                  d={sector(spokeAngle(w), nextSpoke(layout.wedges, i))}
                />
              ) : null
            )}
          {RING_EDGES.map((edge, i) => (
            <circle
              key={edge}
              className={i === 0 ? 'orbit-ring orbit-ring--inner' : 'orbit-ring'}
              cx={0}
              cy={0}
              r={edge * RADIUS}
            />
          ))}
          {layout.wedges.length > 1 &&
            layout.wedges.map((w) => {
              const a = ((spokeAngle(w) - 90) * Math.PI) / 180
              return (
                <line
                  key={w.projectId}
                  className="orbit-spoke"
                  x1={0}
                  y1={0}
                  x2={RADIUS * Math.cos(a)}
                  y2={RADIUS * Math.sin(a)}
                />
              )
            })}
          {activeKey &&
            relations.map((r) => {
              const a = placedBy.get(activeKey)
              const b = placedBy.get(r.key)
              if (!a || !b) return null
              // The line bows toward the centre, so it reads as a link and not a spoke.
              const cx = ((a.x + b.x) / 2) * 0.45
              const cy = ((a.y + b.y) / 2) * 0.45
              const tx = 0.25 * a.x + 0.5 * cx + 0.25 * b.x
              const ty = 0.25 * a.y + 0.5 * cy + 0.25 * b.y
              return (
                <g key={r.key}>
                  <path
                    className="orbit-link"
                    d={`M${a.x} ${a.y} Q${cx} ${cy} ${b.x} ${b.y}`}
                    data-orbit-link={r.key}
                  />
                  <text className="orbit-link-caption" x={tx} y={ty} textAnchor="middle">
                    {r.why}
                  </text>
                </g>
              )
            })}
        </svg>
        <div
          className="orbit-centre"
          data-orbit-centre
          data-count={needYou}
          data-needs={needYou > 0 || undefined}
        >
          <b>{needYou}</b>
          <span>{needYou === 0 ? 'all clear' : 'need you'}</span>
        </div>

        {RING_EDGES.map((edge, i) => (
          <div
            key={RING_NAME_ORDER[i]}
            className="orbit-ring-name"
            data-orbit-ring-name={RING_NAME_ORDER[i]}
            style={{ left: pct(0), top: pct(-edge * RADIUS) }}
          >
            {RING_WORDS[RING_NAME_ORDER[i]!].toLowerCase()}
          </div>
        ))}

        {layout.wedges
          .filter((w) => layout.placed.some((p) => p.projectId === w.projectId))
          .map((w) => {
            const mid = (((w.start + w.end) / 2 - 90) * Math.PI) / 180
            const x = LABEL_RADIUS * Math.cos(mid)
            const y = LABEL_RADIUS * Math.sin(mid)
            const align = x > 90 ? 'start' : x < -90 ? 'end' : 'middle'
            return (
              <div
                key={w.projectId}
                className="orbit-wedge-label"
                data-orbit-wedge={w.projectId}
                data-align={align}
                style={{
                  left: pct(x),
                  top: pct(y),
                  // As wide as the room to the edge allows; a middle label may use 24% of the map.
                  maxWidth: align === 'middle' ? cq(320) : cq(Math.max(120, VIEW - Math.abs(x) - 4))
                }}
                title={projectLabel(projects, w.projectId)}
              >
                {projectLabel(projects, w.projectId)}
              </div>
            )
          })}

        {layout.placed.map((p) => (
          <OrbitNode
            key={p.key}
            placed={p}
            session={bySession.get(p.key)!}
            project={projectLabel(projects, p.projectId)}
            active={activeKey === p.key}
            linked={related.includes(p.key)}
            now={now}
            spot={spots[p.key]}
            onHover={(on) => setHoverKey((cur) => (on ? p.key : cur === p.key ? null : cur))}
            onFocusChange={(on) => setFocusKey((cur) => (on ? p.key : cur === p.key ? null : cur))}
            onOpen={() => onOpenSession?.(p.key)}
          />
        ))}
      </div>

      <p className="orbit-key">
        Nearer the middle = needs you · bigger = busier · glow = waiting on you · hover to see
        what&apos;s related
      </p>
      {hint}
    </div>
  )
}

interface NodeProps {
  placed: Placed
  session: LiveSession
  project: string
  active: boolean
  linked: boolean
  now: number
  spot: LabelSpot | null | undefined
  onHover: (on: boolean) => void
  onFocusChange: (on: boolean) => void
  onOpen: () => void
}

function OrbitNode({
  placed,
  session,
  project,
  active,
  linked,
  now,
  spot,
  onHover,
  onFocusChange,
  onOpen
}: NodeProps): React.JSX.Element {
  const title = sessionTitle(session)
  const word = statusWord(session.status)
  const ring = ringOf(session.status, session.activityAt, now)
  const stateWord = STATE_WORDS[session.status]
  const cardSide = placed.x >= 0 ? 'left' : 'right'
  const cardRow = placed.y < -220 ? 'top' : placed.y > 220 ? 'bottom' : 'middle'
  return (
    <div
      className={
        ring === 'needs'
          ? `orbit-node orbit-glow${session.status === 'needs_attention' ? ' orbit-asking' : ''}`
          : 'orbit-node'
      }
      data-orbit-session={placed.key}
      data-orbit-project={placed.projectId}
      data-status={session.status}
      data-ring={ring}
      data-tone={toneOf(session.status, ring)}
      data-active={active ? 'true' : undefined}
      data-linked={linked ? 'true' : undefined}
      style={{ left: pct(placed.x), top: pct(placed.y), ['--orbit-d' as string]: cq(placed.r * 2) }}
      onMouseEnter={() => onHover(true)}
      onMouseLeave={() => onHover(false)}
      onFocus={() => onFocusChange(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) onFocusChange(false)
      }}
    >
      <button
        type="button"
        className="orbit-dot"
        data-orbit-key={placed.key}
        aria-label={`${title}, ${project}, ${word}`}
        onClick={onOpen}
      />
      <span
        className="orbit-label"
        data-orbit-label
        data-shown={spot ? 'true' : 'false'}
        data-side={spot?.side ?? placed.side}
        style={{ ['--orbit-dy' as string]: `${spot?.dy ?? 0}px`, maxWidth: cq(420) }}
      >
        <span className="orbit-name">{title}</span>
        {stateWord && ring !== 'quiet' && <span className="orbit-state"> · {stateWord}</span>}
      </span>
      {active && (
        <div className="orbit-card-hold" data-side={cardSide} data-row={cardRow}>
          <div className="orbit-card" role="group" aria-label={`${title}, details`}>
            <div className="orbit-card-title">{title}</div>
            <div className="orbit-card-meta">
              {project}
              <span aria-hidden="true"> · </span>
              <span>{relativeTime(session.activityAt)}</span>
            </div>
            <div className="orbit-card-foot">
              <Badge status={session.status} variant="bare" />
              <Button variant="outlined" size="compact" onClick={onOpen}>
                Open
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
