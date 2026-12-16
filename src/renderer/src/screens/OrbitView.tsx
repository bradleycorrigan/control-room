import { useEffect, useMemo, useRef, useState } from 'react'
import type { LiveSession, Project } from '../../../main/store/types'
import { getSessionActivity, getSessionTicketLinks } from '../api'
import { Badge, Button, EmptyState } from '../components/primitives'
import KeyChips from '../components/primitives/KeyChips'
import { isLiveStatus } from '../lib/gridLayout'
import { relativeTime } from '../lib/format-time'
import {
  LABEL_CHAR,
  LABEL_MAX_CHARS,
  LABEL_RADIUS,
  RADIUS,
  RING_EDGES,
  RING_WORDS,
  VIEW,
  layoutOrbit,
  neighbour,
  relatedTo,
  ringOf,
  type Direction,
  type OrbitInput,
  type Placed
} from '../lib/orbit'
import { sessionTitle } from '../lib/session-title'
import { statusWord } from '../lib/statusWords'
import { useProjects } from '../state/useProjects'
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

const pct = (units: number): string => `${((units + VIEW) / (2 * VIEW)) * 100}%`
const cq = (units: number): string => `${(units / (2 * VIEW)) * 100}cqmin`

function projectLabel(projects: Project[], id: string): string {
  if (id === NO_PROJECT) return 'Other'
  return projects.find((p) => p.id === id)?.name ?? 'Other'
}

export default function OrbitView({ sessions, onOpenSession }: Props): React.JSX.Element {
  const { projects } = useProjects()
  const [events, setEvents] = useState<Record<string, number>>({})
  const [links, setLinks] = useState<Record<string, string>>({})
  const [hoverKey, setHoverKey] = useState<string | null>(null)
  const [focusKey, setFocusKey] = useState<string | null>(null)
  const stageRef = useRef<HTMLDivElement>(null)

  const live = useMemo(() => sessions.filter((s) => isLiveStatus(s.status)), [sessions])

  // One batched read of the last hour, plus the ticket links, every 30 seconds.
  const idsKey = live.flatMap((s) => (s.claudeSessionId ? [s.claudeSessionId] : [])).join('|')
  useEffect(() => {
    let cancelled = false
    const load = (): void => {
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
        ticketKey: s.record ? (links[s.record.id] ?? null) : null,
        // A session in the shared checkout has no branch of its own to share.
        branch: s.record && !s.record.investigation ? s.record.branch : null
      })),
    [live, events, links]
  )
  const layout = useMemo(() => layoutOrbit(inputs), [inputs])

  const activeKey = hoverKey ?? focusKey
  const related = useMemo(
    () => (activeKey ? relatedTo(inputs, activeKey) : []),
    [inputs, activeKey]
  )
  const placedBy = useMemo(() => new Map(layout.placed.map((p) => [p.key, p])), [layout])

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
    <div className="orbit-view" data-orbit>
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
          {RING_EDGES.map((edge) => (
            <circle key={edge} className="orbit-ring" cx={0} cy={0} r={edge * RADIUS} />
          ))}
          {layout.wedges.length > 1 &&
            layout.wedges.map((w) => {
              const a = ((w.start - 90 - 1.5) * Math.PI) / 180
              return (
                <line
                  key={w.projectId}
                  className="orbit-spoke"
                  x1={0.08 * RADIUS * Math.cos(a)}
                  y1={0.08 * RADIUS * Math.sin(a)}
                  x2={RADIUS * Math.cos(a)}
                  y2={RADIUS * Math.sin(a)}
                />
              )
            })}
          {activeKey &&
            related.map((k) => {
              const a = placedBy.get(activeKey)
              const b = placedBy.get(k)
              return a && b ? (
                <line
                  key={k}
                  className="orbit-link"
                  x1={a.x}
                  y1={a.y}
                  x2={b.x}
                  y2={b.y}
                  data-orbit-link={k}
                />
              ) : null
            })}
        </svg>

        {layout.wedges.map((w) => {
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
                maxWidth: align === 'middle' ? cq(320) : cq(Math.max(60, VIEW - Math.abs(x) - 10))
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
            onHover={(on) => setHoverKey((cur) => (on ? p.key : cur === p.key ? null : cur))}
            onFocusChange={(on) => setFocusKey((cur) => (on ? p.key : cur === p.key ? null : cur))}
            onOpen={() => onOpenSession?.(p.key)}
          />
        ))}
      </div>

      <div className="orbit-legend">
        <div className="orbit-legend-title">How to read it</div>
        <ul>
          <li>
            <b>Slice</b> = project
          </li>
          <li>
            <b>Distance</b> = how much it needs you
          </li>
          <li>
            <b>Glow</b> = waiting on you
          </li>
        </ul>
        <div className="orbit-legend-rings">
          {(['needs', 'working', 'quiet'] as const).map((r, i) => (
            <span key={r}>
              {['Inner', 'Middle', 'Outer'][i]}: {RING_WORDS[r].toLowerCase()}
            </span>
          ))}
        </div>
      </div>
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
  onHover,
  onFocusChange,
  onOpen
}: NodeProps): React.JSX.Element {
  const title = sessionTitle(session)
  const word = statusWord(session.status)
  const ring = ringOf(session.status)
  const cardSide = placed.x >= 0 ? 'left' : 'right'
  const cardRow = placed.y < -220 ? 'top' : placed.y > 220 ? 'bottom' : 'middle'
  return (
    <div
      className="orbit-node"
      data-orbit-session={placed.key}
      data-status={session.status}
      data-ring={ring}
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
      {placed.label && (
        <span
          className="orbit-label"
          data-side={placed.side}
          style={{ maxWidth: cq(LABEL_MAX_CHARS * LABEL_CHAR) }}
        >
          {title}
        </span>
      )}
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
