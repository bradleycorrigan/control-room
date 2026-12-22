import { useEffect, useMemo, useState } from 'react'
import type { JiraIssue, PullRequestInfo } from '../../api'
import { loadRecentlyFinished } from '../../api-backlog'
import { usePullRequestsNeedingYou } from '../../state/usePullRequest'
import { statusKind } from '../backlogStatus'
import { statusPeriods } from './cycleTimeline'
import {
  CYCLE_GROUPS,
  cycleGroupOf,
  daysWorked,
  heldPlaces,
  usualDays,
  workStretches,
  type CycleGroupId,
  type CyclePlace,
  type WorkStretch
} from './cycleWork'
import type { SessionEntry } from './ticketSessions'
import { useStatusHistory } from './useStatusHistory'

export interface CycleTicket {
  issue: JiraIssue
  stretches: WorkStretch[]
  /** Working days since work began. */
  days: number
  /** Working days in the status it's in now. */
  daysHere: number
  /** Its session's open pull request. */
  pr: PullRequestInfo | null
  prNeedsYou: boolean
}

export interface CyclePlaces {
  groups: { id: CycleGroupId; title: string; tickets: CycleTicket[] }[]
  /** Working days a ticket usually takes; null until enough have finished. */
  usual: number | null
  historyError: string | null
}

/**
 * The cycle's tickets by whose move it is, longest-running first. While a
 * ticket is open they all keep their places, so changing its status never
 * moves the row you're working from; they settle when it closes.
 */
export function useCyclePlaces({
  issues,
  open,
  sessionsFor,
  prFor,
  categoryOf,
  now
}: {
  issues: JiraIssue[]
  /** A ticket is open beside the view. */
  open: boolean
  sessionsFor: (issue: JiraIssue) => SessionEntry[]
  prFor: (recordId: string) => PullRequestInfo | null
  categoryOf: (status: string) => string
  now: number
}): CyclePlaces {
  const history = useStatusHistory(issues)
  const usual = useUsualDays(issues.length > 0, categoryOf)

  const withPr = issues.map((issue) => {
    const record = sessionsFor(issue).find(
      (e) => e.session.record?.branch && !e.session.record.investigation
    )?.session.record
    const pr = record ? prFor(record.id) : null
    return { issue, recordId: record?.id ?? '', pr: pr?.state === 'OPEN' ? pr : null }
  })
  const needing = usePullRequestsNeedingYou(
    withPr.flatMap((t) => (t.pr ? [{ sessionId: t.recordId, number: t.pr.number }] : []))
  )

  const tickets = new Map<string, CycleTicket>()
  const live: CyclePlace[] = CYCLE_GROUPS.map(([id]) => ({ id, keys: [] }))
  for (const { issue, recordId, pr } of withPr) {
    const periods = statusPeriods(issue, history.movesFor(issue.key), now)
    const stretches = workStretches(periods, categoryOf, now)
    const here = workStretches(periods.slice(-1), categoryOf, now)
    const prNeedsYou = pr !== null && needing.has(recordId)
    tickets.set(issue.key, {
      issue,
      stretches,
      days: daysWorked(stretches),
      daysHere: daysWorked(here),
      pr,
      prNeedsYou
    })
    const id = cycleGroupOf({
      kind: statusKind(issue.status, issue.statusCategory),
      session: sessionsFor(issue)[0]?.session.status ?? null,
      prNeedsYou
    })
    live.find((g) => g.id === id)!.keys.push(issue.key)
  }
  for (const g of live)
    g.keys.sort(
      (a, b) =>
        tickets.get(b)!.days - tickets.get(a)!.days ||
        a.localeCompare(b, undefined, { numeric: true })
    )

  const [held, setHeld] = useState<CyclePlace[] | null>(null)
  const ready = issues.length > 0 && (history.error !== null || !history.first)
  // Set during render, React's pattern for state that follows an input.
  if (open && !held && ready) setHeld(live)
  if (!open && held) setHeld(null)
  const places = open && held ? heldPlaces(held, live) : live

  return {
    groups: CYCLE_GROUPS.map(([id, title], n) => ({
      id,
      title,
      tickets: places[n].keys.map((k) => tickets.get(k)!)
    })),
    usual,
    historyError: history.error
  }
}

/** How long the team's finished tickets took, in the middle. Asked for once a visit. */
function useUsualDays(wanted: boolean, categoryOf: (status: string) => string): number | null {
  const [finished, setFinished] = useState<
    Extract<Awaited<ReturnType<typeof loadRecentlyFinished>>, { ok: true }>['value']
  >([])
  useEffect(() => {
    if (!wanted) return
    let on = true
    void loadRecentlyFinished().then((r) => {
      if (on && r.ok) setFinished(r.value)
    })
    return () => {
      on = false
    }
  }, [wanted])
  return useMemo(
    () =>
      usualDays(
        finished
          .filter((t) => statusKind(t.status, 'done') !== 'cancelled')
          .map((t) =>
            daysWorked(
              workStretches(
                statusPeriods({ ...t, statusCategory: 'done' }, t.moves, Date.parse(t.updated)),
                categoryOf,
                Date.parse(t.updated)
              )
            )
          )
      ),
    [finished, categoryOf]
  )
}
