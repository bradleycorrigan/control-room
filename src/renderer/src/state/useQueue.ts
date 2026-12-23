import { createContext, useContext, useEffect, useMemo, useState } from 'react'
import { getDay } from '../api'
import { dayKey, type DayLine } from '../../../main/days'
import type { LiveSession } from '../../../main/store/types'
import { mergeSessionCards } from '../lib/sessionCards'
import { buildQueue, type Queue, type QueueRow } from '../lib/queueRows'
import { batchProposals } from '../lib/batchProposals'
import { pendingIds, useBatchRuns, useSplitIds } from '../screens/batchRuns'
import { startsThread } from '../screens/chiefThreads'
import type { ChiefController } from './useChief'
import { useHandled } from './useHandled'
import { useStoredState } from './useStoredState'
import type { ReviewQueue } from './useReviewQueue'

export interface QueueState {
  queue: Queue
  /** Rows you marked done that have not changed since: key → the row's time then. */
  dismissed: Record<string, number>
  setDismissed: (next: Record<string, number>) => void
}

/**
 * The queue's rows, built once for the whole app. The Chief page lists them
 * and the title bar's "N need you" counts them, so the two never disagree.
 */
export function useQueueState(
  chief: ChiefController,
  sessions: LiveSession[],
  review: ReviewQueue
): QueueState {
  const today = dayKey(new Date())
  const handled = useHandled(today)
  const [lines, setLines] = useState<DayLine[]>([])
  useEffect(() => {
    let alive = true
    const load = (): void => {
      void getDay(today).then((d) => alive && setLines(d.lines))
    }
    load()
    const off = window.api.on('days:changed', load)
    return () => {
      alive = false
      off()
    }
  }, [today])
  const [dismissed, setDismissed] = useStoredState<Record<string, number>>('cr.queue.dismissed', {})
  const [snoozes, setSnoozes] = useState<Record<string, number>>({})
  useEffect(() => {
    let alive = true
    void window.api
      .invoke<Record<string, number>>('queue:snoozed')
      .then((m) => alive && setSnoozes(m))
    const off = window.api.on('queue:changed', (m) => setSnoozes(m as Record<string, number>))
    return () => {
      alive = false
      off()
    }
  }, [])

  const threads = useMemo(
    () => chief.messages.filter((m) => startsThread(chief.messages, m)).slice(-5),
    [chief.messages]
  )
  const proposals = chief.proposals.live
  const merged = useMemo(
    () => mergeSessionCards(threads, proposals, review.groups),
    [threads, proposals, review.groups]
  )
  // The same batches the Chief sidebar shows.
  const runs = useBatchRuns()
  const split = useSplitIds()
  const batches = useMemo(() => {
    const running = pendingIds(runs)
    return batchProposals(
      proposals,
      (p) => split.has(p.id) || running.has(p.id) || merged.has(p.sessionId ?? '')
    ).batches
  }, [proposals, runs, split, merged])
  const queue = useMemo(
    () =>
      buildQueue({
        batches,
        now: chief.now,
        sessions,
        proposals,
        merged,
        groups: review.groups,
        isMarked: review.isMarked,
        feed: chief.feed,
        lines,
        handled,
        snoozed: snoozes,
        dismissed
      }),
    [
      batches,
      chief.now,
      sessions,
      proposals,
      merged,
      review.groups,
      review.isMarked,
      chief.feed,
      lines,
      handled,
      snoozes,
      dismissed
    ]
  )
  return { queue, dismissed, setDismissed }
}

export const QueueContext = createContext<QueueState | null>(null)

/**
 * How many things need you: the queue's rows, the number on the title bar. The
 * fallback is for a screen drawn without the app around it (a shot screen).
 */
export function useNeedCount(fallback = 0): number {
  return useContext(QueueContext)?.queue.needs.length ?? fallback
}

/** The rows behind that number. */
export function useNeeds(): QueueRow[] {
  return useContext(QueueContext)?.queue.needs ?? []
}

export function useQueue(): QueueState {
  const q = useContext(QueueContext)
  if (!q) throw new Error('The queue needs a QueueContext above it')
  return q
}
