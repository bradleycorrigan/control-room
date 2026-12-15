// What the dbt lineage pieces share with the session screen around them.

import { createContext, useContext } from 'react'
import type { DbtJob } from '../api-dbt'
import type { DbtSession } from '../state/useDbt'
import { changedModels } from '../lib/dbtGraph'

/** What the lineage pieces need from the session screen around them. */
export interface DbtUi {
  dbt: DbtSession
  /** Opens the full-screen graph on a model (or the current focus). */
  openLineage: (model?: string) => void
  /** Opens a model's SQL: in the diff when the branch changed it, read-only otherwise. */
  openFile: (path: string) => void
}

export const DbtUiContext = createContext<DbtUi | null>(null)
export const useDbtUi = (): DbtUi | null => useContext(DbtUiContext)

/** The run whose results the graph shows: the one going now, else the last. */
export function shownRun(dbt: DbtSession): DbtJob | null {
  const job = dbt.status?.job
  return job?.kind === 'run' ? job : (dbt.status?.lastRun ?? null)
}

/** The changed model to start on: the first one, by name. */
export function defaultFocus(dbt: DbtSession): string | null {
  return changedModels(dbt.lineage.graph)[0]?.name ?? null
}
