import { ipcMain } from 'electron'
import { getState, mutate } from './store/store'
import type { SessionRecord } from './store/types'
import { mergeBase, untrackedFiles } from './exec/git'
import { run } from './exec/run'
import {
  DEFAULT_DBT_RUN_COMMAND,
  isDbtProject,
  scanDbtGraph,
  type DbtLineage
} from './exec/dbtLineage'
import { dbtStatus, installDbtPackages, runDbt, stopDbt } from './exec/dbtRun'

const liveRecord = (id: unknown): SessionRecord | null => {
  if (typeof id !== 'string') return null
  const r = getState().sessions.find((s) => s.id === id)
  return r && !r.deletedAt ? r : null
}

/** How the branch changed each file, against the same base the diff uses. */
async function branchChanges(record: SessionRecord): Promise<Map<string, 'modified' | 'added'>> {
  const changes = new Map<string, 'modified' | 'added'>()
  if (record.investigation) return changes
  const project = getState().projects.find((p) => p.id === record.projectId)
  const base = await mergeBase(record.worktreePath, project?.baseRef ?? 'origin/main')
  if (!base) return changes
  const res = await run('git', ['-C', record.worktreePath, 'diff', '--name-status', '-z', base])
  if (res.code === 0) {
    const parts = res.stdout.split('\0')
    for (let i = 0; i < parts.length - 1;) {
      const status = parts[i]
      if (!status) break
      // A rename or copy names two paths; the second is the file now.
      const two = status.startsWith('R') || status.startsWith('C')
      const path = parts[i + (two ? 2 : 1)]
      i += two ? 3 : 2
      if (status.startsWith('D') || !path) continue
      changes.set(path, status.startsWith('A') ? 'added' : 'modified')
    }
  }
  for (const f of await untrackedFiles(record.worktreePath)) changes.set(f, 'added')
  return changes
}

/**
 * IPC for dbt sessions: lineage read from the worktree, and running dbt in
 * the session's own dbt window. Every handler takes a session id; main finds
 * the worktree itself.
 */
export function registerDbtIpc(): void {
  // Null when the worktree isn't a dbt project: nothing dbt shows.
  ipcMain.handle('dbt:lineage', async (_evt, id: unknown): Promise<DbtLineage | null> => {
    const record = liveRecord(id)
    if (!record || !(await isDbtProject(record.worktreePath))) return null
    const project = getState().projects.find((p) => p.id === record.projectId)
    const graph = await scanDbtGraph(record.worktreePath, await branchChanges(record))
    return { graph, runCommand: project?.dbtRunCommand?.trim() || DEFAULT_DBT_RUN_COMMAND }
  })

  ipcMain.handle('dbt:status', async (_evt, id: unknown) => {
    const record = liveRecord(id)
    if (!record || !(await isDbtProject(record.worktreePath))) return null
    return dbtStatus(record.id, record.tmuxSessionName, record.worktreePath)
  })

  ipcMain.handle('dbt:run', async (_evt, id: unknown, command: unknown, model: unknown) => {
    const record = liveRecord(id)
    if (!record) return { ok: false, error: 'session not found' }
    if (typeof command !== 'string' || !command.trim() || typeof model !== 'string') {
      return { ok: false, error: 'nothing to run' }
    }
    return runDbt(record.id, record.tmuxSessionName, record.worktreePath, command.trim(), model)
  })

  ipcMain.handle('dbt:deps', async (_evt, id: unknown) => {
    const record = liveRecord(id)
    if (!record) return { ok: false, error: 'session not found' }
    return installDbtPackages(record.id, record.tmuxSessionName, record.worktreePath)
  })

  ipcMain.handle('dbt:stop', (_evt, id: unknown) => (typeof id === 'string' ? stopDbt(id) : false))

  // "Make default": the command typed for one model, saved for the project
  // with {select}/{model} put back. Empty goes back to the default.
  ipcMain.handle('dbt:setRunCommand', (_evt, id: unknown, template: unknown) => {
    const record = liveRecord(id)
    if (!record || typeof template !== 'string') return { ok: false }
    mutate((s) => {
      const p = s.projects.find((x) => x.id === record.projectId)
      if (p) p.dbtRunCommand = template.trim() || undefined
    })
    return { ok: true }
  })
}
