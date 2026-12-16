import { useEffect, useSyncExternalStore } from 'react'
import {
  getPullRequestDetails,
  getPullRequestStatus,
  type PrDetails,
  type PrStatusResult
} from '../api-sessions'

/**
 * What GitHub says about one pull request, read once and shared: the branch
 * view's card, the session header's chip and its popover all show the same
 * numbers from one read, kept fresh every 30 seconds while any of them is on
 * screen. Keyed by session and PR, which together name the repo.
 */

export interface PrSnapshot {
  /** False until the first read ends. */
  loaded: boolean
  status: Extract<PrStatusResult, { ok: true }>['value'] | null
  details: PrDetails | null
  /** A plain line when gh could not answer (not installed, not signed in, offline). */
  error: string | null
  /** Set here after a merge or close, until a fresh read agrees. */
  finished: 'MERGED' | 'CLOSED' | null
}

const EMPTY: PrSnapshot = {
  loaded: false,
  status: null,
  details: null,
  error: null,
  finished: null
}

interface Entry {
  snap: PrSnapshot
  listeners: Set<() => void>
  timer: ReturnType<typeof setInterval> | null
  busy: boolean
}

const entries = new Map<string, Entry>()
const keyOf = (sessionId: string, pr: number | string): string => `${sessionId}|${pr}`

function entryFor(key: string): Entry {
  let e = entries.get(key)
  if (!e) {
    e = { snap: EMPTY, listeners: new Set(), timer: null, busy: false }
    entries.set(key, e)
  }
  return e
}

const publish = (e: Entry, snap: PrSnapshot): void => {
  e.snap = snap
  e.listeners.forEach((l) => l())
}

async function read(sessionId: string, pr: number | string): Promise<void> {
  const e = entryFor(keyOf(sessionId, pr))
  if (e.busy) return
  e.busy = true
  try {
    const [status, details] = await Promise.all([
      getPullRequestStatus(sessionId, pr).catch(() => null),
      getPullRequestDetails(sessionId, pr).catch(() => null)
    ])
    publish(e, {
      loaded: true,
      status: status?.ok ? status.value : e.snap.status,
      details: details?.ok ? details.value : e.snap.details,
      error:
        status?.ok || details?.ok
          ? null
          : ((details && !details.ok ? details.error : null) ??
            (status && !status.ok ? status.error : null) ??
            'GitHub did not answer.'),
      finished: e.snap.finished
    })
  } finally {
    e.busy = false
  }
}

/** Reads the PR again now, for after something changed it. */
export function refreshPullRequest(sessionId: string, pr: number | string): void {
  void read(sessionId, pr)
}

/** Records that the PR was merged or closed from here, so every card says so at once. */
export function markPullRequestFinished(
  sessionId: string,
  pr: number | string,
  finished: 'MERGED' | 'CLOSED'
): void {
  const e = entryFor(keyOf(sessionId, pr))
  publish(e, { ...e.snap, finished })
}

/** The PR's shared snapshot. `ref` is the number for the branch's own PR, the address for another repo's. */
export function usePullRequest(sessionId: string, ref: number | string, active = true): PrSnapshot {
  const key = keyOf(sessionId, ref)
  const snap = useSyncExternalStore(
    (listener) => {
      const e = entryFor(key)
      e.listeners.add(listener)
      return () => {
        e.listeners.delete(listener)
        if (e.listeners.size === 0 && e.timer) {
          clearInterval(e.timer)
          e.timer = null
        }
      }
    },
    () => entryFor(key).snap
  )
  useEffect(() => {
    if (!active) return undefined
    const e = entryFor(key)
    void read(sessionId, ref)
    if (!e.timer) e.timer = setInterval(() => void read(sessionId, ref), 30_000)
    return undefined
  }, [key, sessionId, ref, active])
  return snap
}

/** The one line for the header chip: "#641 · 1 check failed". */
export function prChipWords(number: number, snap: PrSnapshot): string {
  if (snap.finished === 'MERGED') return `#${number} · merged`
  if (snap.finished === 'CLOSED') return `#${number} · closed`
  const checks = snap.status?.chips.checks ?? []
  const worst = checks[0]?.label
  const failed = snap.status?.chips.failed ?? 0
  if (failed > 0) return `#${number} · ${failed} check${failed === 1 ? '' : 's'} failed`
  const review = snap.status?.chips.review?.label
  if (worst && /running/.test(worst)) return `#${number} · checks running`
  if (review) return `#${number} · ${review.toLowerCase()}`
  return `#${number}`
}
