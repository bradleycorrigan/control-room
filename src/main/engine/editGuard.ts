// The PreToolUse hook for file edits (hooks-settings.ts). An investigate
// session runs in the project's own checkout, which every other investigate
// session in that project shares. Its first edit there gives it a worktree of
// its own (moveInvestigationToWorktree), and the edit is turned back with
// the new path, so Claude moves there with EnterWorktree and edits again.
//
// Every other edit, from any Claude session on the machine, is let through
// untouched: '{}' tells Claude Code nothing.

import { isAbsolute, relative, resolve } from 'node:path'
import { getState } from '../store/store'
import { moveInvestigationToWorktree } from './sessions'
import { log } from '../log'

const EDIT_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit'])
const ALLOW = '{}'

function inside(path: string, root: string): boolean {
  const r = root.replace(/\/+$/, '')
  return path === r || path.startsWith(`${r}/`)
}

function deny(reason: string): string {
  return JSON.stringify({
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: reason
    }
  })
}

/** What Claude is told: where its worktree is, and where this edit belongs in it. */
export function moveReason(
  from: string,
  worktreePath: string,
  branch: string,
  file: string
): string {
  const there = inside(file, from) ? resolve(worktreePath, relative(from, file)) : worktreePath
  return [
    `Control Room: this session was started in ${from}, a checkout other sessions share, so its changes now go in a worktree of its own: ${worktreePath} (new branch ${branch}).`,
    `Call EnterWorktree with path "${worktreePath}", then make this edit there, at ${there}.`,
    `Make every later change in that worktree, never in ${from}.`
  ].join(' ')
}

interface PreToolInput {
  sessionId: string | null
  cwd: string | null
  tool: string | null
  file: string | null
}

function parse(raw: unknown): PreToolInput {
  const o = (raw ?? {}) as Record<string, unknown>
  const input = (o.tool_input ?? {}) as Record<string, unknown>
  const file = input.file_path ?? input.notebook_path
  return {
    sessionId: typeof o.session_id === 'string' ? o.session_id : null,
    cwd: typeof o.cwd === 'string' ? o.cwd : null,
    tool: typeof o.tool_name === 'string' ? o.tool_name : null,
    file: typeof file === 'string' ? file : null
  }
}

/** The hook's reply: '{}' to let the edit through, or a deny with the worktree's path. */
export async function guardEdit(raw: unknown): Promise<string> {
  const { sessionId, cwd, tool, file } = parse(raw)
  if (!tool || !EDIT_TOOLS.has(tool) || !file || !sessionId) return ALLOW
  const path = isAbsolute(file) ? file : resolve(cwd ?? '/', file)

  const state = getState()
  const record = state.sessions.find((s) => s.claudeSessionId === sessionId)
  if (!record || record.archivedAt || record.deletedAt || record.devContainer) return ALLOW
  const project = state.projects.find((p) => p.id === record.projectId)
  // General's checkout is the home folder: everything is inside it.
  if (!project || project.id === 'general') return ALLOW

  if (record.investigation) {
    if (!inside(path, record.worktreePath)) return ALLOW
    if (project.worktreeRoot && inside(path, project.worktreeRoot)) return ALLOW
    const from = record.worktreePath
    const moved = await moveInvestigationToWorktree(record.id)
    if (!moved.ok) {
      // The edit goes ahead in the shared checkout, as it always did.
      log.warn('editGuard: could not move the session to a worktree', { error: moved.error })
      return ALLOW
    }
    return deny(moveReason(from, moved.worktreePath, moved.branch, path))
  }

  // Already moved, but this edit still aims at the shared checkout.
  const from = record.movedFromCheckout
  if (from && inside(path, from) && !inside(path, record.worktreePath)) {
    return deny(moveReason(from, record.worktreePath, record.branch, path))
  }
  return ALLOW
}
