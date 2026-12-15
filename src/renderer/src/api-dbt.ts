// Renderer wrappers for dbt sessions (src/main/ipc-dbt.ts). Session ids only.

import type { DbtLineage, DbtStatus } from '../../main/exec/dbtLineage'

export type { DbtLineage, DbtStatus }
export type { DbtGraph, DbtNode, DbtModelState, DbtJob } from '../../main/exec/dbtLineage'

/** The worktree's lineage, or null when it isn't a dbt project. */
export function getDbtLineage(sessionId: string): Promise<DbtLineage | null> {
  return window.api.invoke<DbtLineage | null>('dbt:lineage', sessionId)
}

/** Packages and the current or last run. Starts `dbt deps` when packages are missing. */
export function getDbtStatus(sessionId: string): Promise<DbtStatus | null> {
  return window.api.invoke<DbtStatus | null>('dbt:status', sessionId)
}

export function runDbtCommand(
  sessionId: string,
  command: string,
  model: string
): Promise<{ ok: boolean; error: string | null }> {
  return window.api.invoke('dbt:run', sessionId, command, model)
}

export function installDbtPackages(
  sessionId: string
): Promise<{ ok: boolean; error: string | null }> {
  return window.api.invoke('dbt:deps', sessionId)
}

export function stopDbtRun(sessionId: string): Promise<boolean> {
  return window.api.invoke<boolean>('dbt:stop', sessionId)
}

/** Saves the project's run command; {select} and {model} are filled in per model. */
export function setDbtRunCommand(sessionId: string, template: string): Promise<{ ok: boolean }> {
  return window.api.invoke('dbt:setRunCommand', sessionId, template)
}
