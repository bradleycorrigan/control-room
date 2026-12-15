import { createContext, useCallback, useContext, useEffect, useState } from 'react'
import {
  getDbtLineage,
  getDbtStatus,
  installDbtPackages,
  runDbtCommand,
  setDbtRunCommand,
  stopDbtRun,
  type DbtLineage,
  type DbtStatus
} from '../api-dbt'

export interface DbtSession {
  sessionId: string
  lineage: DbtLineage
  status: DbtStatus | null
  run: (command: string, model: string) => Promise<string | null>
  stop: () => void
  installPackages: () => void
  /** Saves a run command for the project; {select}/{model} already put back. */
  saveRunCommand: (template: string) => Promise<void>
}

const LINEAGE_POLL_MS = 6000
const STATUS_POLL_MS = 5000
const STATUS_POLL_RUNNING_MS = 1500

/**
 * A session's dbt state, or null when its worktree isn't a dbt project.
 * Lineage is re-read every few seconds so it follows the agent's edits; dbt's
 * status is polled faster while something runs. Opening a dbt session is
 * what starts `dbt deps` when the worktree has no packages.
 */
export function useDbt(sessionId: string | null): DbtSession | null {
  const [lineage, setLineage] = useState<DbtLineage | null>(null)
  const [status, setStatus] = useState<DbtStatus | null>(null)
  const [statusTick, setStatusTick] = useState(0)

  // Another session: start from nothing rather than showing the last one's.
  const [syncedId, setSyncedId] = useState(sessionId)
  if (sessionId !== syncedId) {
    setSyncedId(sessionId)
    setLineage(null)
    setStatus(null)
  }

  useEffect(() => {
    if (!sessionId) return
    let alive = true
    let timer: ReturnType<typeof setTimeout> | null = null
    const load = (): void => {
      void getDbtLineage(sessionId)
        .then((l) => {
          if (!alive) return
          setLineage(l)
          // Not a dbt project: one look is enough.
          if (l) timer = setTimeout(load, LINEAGE_POLL_MS)
        })
        .catch(() => undefined)
    }
    load()
    return () => {
      alive = false
      if (timer) clearTimeout(timer)
    }
  }, [sessionId])

  const isDbt = lineage !== null
  const running = status?.job?.outcome === 'running'
  useEffect(() => {
    if (!sessionId || !isDbt) return
    let alive = true
    const t = setTimeout(
      () => {
        void getDbtStatus(sessionId)
          .then((s) => {
            if (alive) setStatus(s)
          })
          .catch(() => undefined)
          .finally(() => {
            if (alive) setStatusTick((n) => n + 1)
          })
      },
      statusTick === 0 ? 0 : running ? STATUS_POLL_RUNNING_MS : STATUS_POLL_MS
    )
    return () => {
      alive = false
      clearTimeout(t)
    }
  }, [sessionId, isDbt, running, statusTick])

  const poke = useCallback(() => {
    if (!sessionId) return
    void getDbtStatus(sessionId).then(setStatus)
  }, [sessionId])

  const run = useCallback(
    async (command: string, model: string): Promise<string | null> => {
      if (!sessionId) return 'no session'
      const r = await runDbtCommand(sessionId, command, model)
      poke()
      return r.ok ? null : (r.error ?? 'dbt did not start')
    },
    [sessionId, poke]
  )
  const stop = useCallback(() => {
    if (sessionId) void stopDbtRun(sessionId).then(poke)
  }, [sessionId, poke])
  const installPackages = useCallback(() => {
    if (sessionId) void installDbtPackages(sessionId).then(poke)
  }, [sessionId, poke])
  const saveRunCommand = useCallback(
    async (template: string) => {
      if (!sessionId) return
      await setDbtRunCommand(sessionId, template)
      const l = await getDbtLineage(sessionId)
      setLineage(l)
    },
    [sessionId]
  )

  if (!sessionId || !lineage) return null
  return { sessionId, lineage, status, run, stop, installPackages, saveRunCommand }
}

/** The open session's dbt state, for the chat's hover cards. */
export const DbtContext = createContext<DbtSession | null>(null)
export const useDbtContext = (): DbtSession | null => useContext(DbtContext)
