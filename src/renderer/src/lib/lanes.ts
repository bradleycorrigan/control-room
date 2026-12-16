// Pure helpers for the grid's Activity lanes: merge tool calls into stretches,
// pick the moments that get a mark, say in words what a session is doing right
// now, and lay out the axis. No React and no file access, so
// scripts/verify-lanes.ts runs them as they are.

import type { ActivityEvent } from '../../../main/exec/activityEvents'
import type { SessionStatus } from '../../../main/store/types'

// ---------------------------------------------------------------------------
// The window

export type LaneWindow = '15m' | '1h' | '4h' | 'today'

export const LANE_WINDOWS: Array<{ value: LaneWindow; label: string }> = [
  { value: '15m', label: '15 min' },
  { value: '1h', label: '1 hour' },
  { value: '4h', label: '4 hours' },
  { value: 'today', label: 'Today' }
]

const MIN = 60_000

/** How far back a window reaches. Today runs from local midnight, but never less than an hour. */
export function windowSpanMs(window: LaneWindow, now: number): number {
  if (window === '15m') return 15 * MIN
  if (window === '1h') return 60 * MIN
  if (window === '4h') return 240 * MIN
  const midnight = new Date(now)
  midnight.setHours(0, 0, 0, 0)
  return Math.max(60 * MIN, now - midnight.getTime())
}

/** A pause longer than this ends a stretch: a minute on the one-hour window, scaled to the others. */
export function stretchGapMs(spanMs: number): number {
  return Math.max(10_000, Math.round(spanMs / 60))
}

// ---------------------------------------------------------------------------
// Stretches

export type StretchKind = 'read' | 'edit' | 'run'

export const STRETCH_LABEL: Record<StretchKind, string> = {
  read: 'Reading',
  edit: 'Editing',
  run: 'Running commands'
}

export interface Stretch {
  kind: StretchKind
  start: number
  end: number
  /** How many tool calls it holds. */
  count: number
  /** The first few distinct files or commands, up to ITEMS_SHOWN. */
  items: string[]
  /** Distinct files or commands past the ones listed. */
  more: number
}

export const ITEMS_SHOWN = 4

const RUN_TOOLS = new Set(['Bash', 'BashOutput', 'KillShell', 'KillBash'])

/** Bash and its kin run commands, the edit tools edit, everything else looks things up. */
export function stretchKindOf(ev: ActivityEvent): StretchKind {
  if (ev.kind === 'edit') return 'edit'
  return ev.tool && RUN_TOOLS.has(ev.tool) ? 'run' : 'read'
}

interface StretchOptions {
  spanMs: number
  now: number
  /** The session is working: its newest call, with no result yet, is still going. */
  working?: boolean
}

/**
 * Merge consecutive tool calls of the same kind into stretches. A different
 * kind in between, or a pause longer than the window's gap, starts a new one.
 * A call lasts until its result came back, so a five-minute build is a
 * five-minute bar.
 */
export function buildStretches(events: ActivityEvent[], opts: StretchOptions): Stretch[] {
  const gap = stretchGapMs(opts.spanMs)
  const calls = events
    .filter((e) => e.kind === 'tool' || e.kind === 'edit')
    .sort((a, b) => a.at - b.at)
  const out: Stretch[] = []
  const seen = new Map<Stretch, Set<string>>()
  calls.forEach((ev, i) => {
    const kind = stretchKindOf(ev)
    let end = Math.max(ev.at, ev.resultAt ?? ev.at)
    if (opts.working && i === calls.length - 1 && ev.resultAt === undefined) {
      end = Math.max(end, opts.now)
    }
    let cur = out[out.length - 1]
    if (!cur || cur.kind !== kind || ev.at - cur.end > gap) {
      cur = { kind, start: ev.at, end, count: 0, items: [], more: 0 }
      out.push(cur)
      seen.set(cur, new Set())
    }
    cur.end = Math.max(cur.end, end)
    cur.count++
    const names = seen.get(cur)!
    if (ev.detail && !names.has(ev.detail)) {
      names.add(ev.detail)
      if (cur.items.length < ITEMS_SHOWN) cur.items.push(ev.detail)
      else cur.more++
    }
  })
  return out
}

// ---------------------------------------------------------------------------
// Marks

export type MarkKind = 'prompt' | 'failed' | 'passed' | 'commit' | 'ask'

export const MARK_LABEL: Record<MarkKind, string> = {
  prompt: 'Your message',
  failed: 'Command failed',
  passed: 'Command passed',
  commit: 'Git commit',
  ask: 'Claude asked you'
}

export interface LaneMark {
  kind: MarkKind
  at: number
  label: string
}

/** `git commit`, with or without options in front of the verb. */
export function isCommitCommand(command: string): boolean {
  return /\bgit\s+(?:(?:-C\s+\S+|-c\s+\S+|--[\w-]+(?:=\S+)?)\s+)*commit\b/.test(command)
}

/**
 * A command whose passing is worth a mark: tests, builds, linters, type checks
 * and the like. A plain `ls` that works is not a moment.
 */
export function isCheckCommand(command: string): boolean {
  return /\b(test|tests|pytest|vitest|jest|build|lint|typecheck|tsc|gate|check|verify)\b/i.test(
    command
  )
}

/**
 * The moments that matter: your messages, Claude's questions, commands that
 * failed, checks that passed and commits. Only a command whose result was read
 * gets a pass or fail mark.
 */
export function buildMarks(events: ActivityEvent[]): LaneMark[] {
  const out: LaneMark[] = []
  for (const ev of events) {
    if (ev.kind === 'prompt') out.push({ kind: 'prompt', at: ev.at, label: ev.text ?? '' })
    else if (ev.kind === 'question') out.push({ kind: 'ask', at: ev.at, label: ev.text ?? '' })
    else if (ev.tool === 'Bash' && ev.ok !== undefined) {
      const command = ev.detail ?? ''
      const at = ev.resultAt ?? ev.at
      if (ev.ok === false) out.push({ kind: 'failed', at, label: command })
      else if (isCommitCommand(command)) out.push({ kind: 'commit', at, label: command })
      else if (isCheckCommand(command)) out.push({ kind: 'passed', at, label: command })
    }
  }
  return out.sort((a, b) => a.at - b.at)
}

/** Failed commands since the last one that passed or the last message you sent. */
export function trailingFailures(events: ActivityEvent[]): number {
  let failed = 0
  for (let i = events.length - 1; i >= 0; i--) {
    const ev = events[i]!
    if (ev.kind === 'prompt') break
    if (ev.tool !== 'Bash' || ev.ok === undefined) continue
    if (ev.ok) break
    failed++
  }
  return failed
}

// ---------------------------------------------------------------------------
// Order and the quiet fold

/** 0 needs you, 1 is working, 2 is done or waiting on you to start the next turn. */
export function laneRank(status: SessionStatus): 0 | 1 | 2 {
  if (status === 'needs_attention' || status === 'errored') return 0
  if (status === 'working' || status === 'shell') return 1
  return 2
}

export interface LaneInput {
  key: string
  status: SessionStatus
  activityAt: number | null
  events: ActivityEvent[]
}

/** What needs you first, then working, then done; the most recent first inside each. */
export function sortLanes<T extends LaneInput>(lanes: T[]): T[] {
  const newest = (l: LaneInput): number =>
    Math.max(l.activityAt ?? 0, l.events.length ? l.events[l.events.length - 1]!.at : 0)
  return [...lanes].sort((a, b) => laneRank(a.status) - laneRank(b.status) || newest(b) - newest(a))
}

/** Nothing in the window and nothing that needs you or is running. These fold away. */
export function isQuiet(lane: LaneInput): boolean {
  return lane.events.length === 0 && laneRank(lane.status) === 2
}

// ---------------------------------------------------------------------------
// "Right now", in words

export function clock(at: number): string {
  return new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}

/** "under a minute", "12 min", "1 h 5 min". */
export function formatWait(ms: number): string {
  const min = Math.floor(Math.max(0, ms) / MIN)
  if (min < 1) return 'under a minute'
  if (min < 60) return `${min} min`
  const h = Math.floor(min / 60)
  const m = min % 60
  return m ? `${h} h ${m} min` : `${h} h`
}

interface RightNowInput {
  status: SessionStatus
  waitingFor: string | null
  activityAt: number | null
  events: ActivityEvent[]
  now: number
}

export function rightNow(input: RightNowInput): string {
  const { status, events, now } = input
  const last = events[events.length - 1]
  if (status === 'needs_attention') {
    const asked = [...events].reverse().find((e) => e.kind === 'question')
    const question = asked?.text || input.waitingFor || ''
    const since = asked?.at ?? input.activityAt
    const wait = since === null ? 'Waiting' : `Waiting ${formatWait(now - since)}`
    return question ? `${wait}: ${question}` : wait
  }
  if (status === 'errored') {
    const at = input.activityAt ?? last?.at ?? null
    const failed = trailingFailures(events)
    const when = at === null ? 'Stopped' : `Stopped at ${clock(at)}`
    if (failed === 0) return `${when} with an error`
    return `${when} after ${failed} failed ${failed === 1 ? 'run' : 'runs'}`
  }
  if (status === 'working' || status === 'shell') {
    if (status === 'shell') return 'A command is running in the background'
    const call = [...events].reverse().find((e) => e.kind === 'tool' || e.kind === 'edit')
    if (!call) return 'Working'
    const kind = stretchKindOf(call)
    if (kind === 'run') return call.detail ? `Running ${call.detail}` : 'Running a command'
    if (kind === 'edit') return call.detail ? `Editing ${call.detail}` : 'Editing a file'
    return call.detail ? `Reading ${call.detail}` : 'Looking things up'
  }
  const at = input.activityAt ?? last?.at ?? null
  if (status === 'done') return at === null ? 'Done' : `Done at ${clock(at)}`
  if (status === 'ready' || status === 'idle') {
    return at === null ? 'Your turn' : `Your turn since ${clock(at)}`
  }
  // Another terminal, unknown: no verdict on its state, so say when it last did something.
  return at === null ? '' : `Last activity at ${clock(at)}`
}

// ---------------------------------------------------------------------------
// The axis

export interface AxisTick {
  label: string
  /** 0 is the left edge, 1 is now. */
  fraction: number
}

const TICK_STEPS_MIN = [1, 5, 10, 15, 30, 60, 120, 180, 360]

/**
 * Clock labels on round local times, about four or five across, then the
 * "now" edge. Labels too close to either edge are dropped so none overlap.
 */
export function laneTicks(spanMs: number, now: number): AxisTick[] {
  const start = now - spanMs
  const stepMin = TICK_STEPS_MIN.find((m) => spanMs / (m * MIN) <= 5) ?? 360
  const step = stepMin * MIN
  const offset = -new Date(start).getTimezoneOffset() * MIN
  const out: AxisTick[] = []
  for (let t = Math.ceil((start + offset) / step) * step - offset; t < now; t += step) {
    const fraction = (t - start) / spanMs
    if (fraction > 0.04 && fraction < 0.94) out.push({ label: clock(t), fraction })
  }
  out.push({ label: 'now', fraction: 1 })
  return out
}

/** Where a time sits along a lane: 0 is the left edge, 1 is now. */
export function laneFraction(at: number, now: number, spanMs: number): number {
  return Math.min(1, Math.max(0, (at - (now - spanMs)) / spanMs))
}
