import { readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

/**
 * The Projects heat map's data: every prompt you typed to Claude Code, from
 * its own history file, by project and time. Control Room's session records
 * only start when the app first saw a project, so a heat map built from them
 * showed weeks of empty squares that were really "no data", and a total that
 * counted every session ever.
 *
 * `~/.claude/history.jsonl` has one line per prompt: { display, timestamp,
 * project } where `project` is the folder Claude ran in (a repo or one of its
 * worktrees).
 */

// The fixture points Claude's projects folder at its own copy; its history
// file sits beside it, so checks never read your real prompts.
const HISTORY = process.env.CR_CLAUDE_PROJECTS_DIR
  ? join(dirname(process.env.CR_CLAUDE_PROJECTS_DIR), 'claude-history.jsonl')
  : join(homedir(), '.claude', 'history.jsonl')

export interface ProjectRoots {
  id: string
  repoPath: string
  worktreeRoot: string
}

export interface PromptActivity {
  /** Prompt times by project id, newest last. */
  byProject: Record<string, number[]>
  /** The oldest prompt in the history file: before it, there's no data at all. */
  since: number | null
}

/** The project a folder belongs to: the most specific repo or worktree root that contains it. */
export function projectFor(folder: string, projects: ProjectRoots[]): string | null {
  let best: { id: string; len: number } | null = null
  for (const p of projects) {
    for (const root of [p.repoPath, p.worktreeRoot]) {
      if (!root) continue
      if (folder === root || folder.startsWith(`${root}/`)) {
        if (!best || root.length > best.len) best = { id: p.id, len: root.length }
      }
    }
  }
  return best?.id ?? null
}

/** Parses history lines into per-project prompt times. Pure, for the checks. */
export function promptActivityFrom(text: string, projects: ProjectRoots[]): PromptActivity {
  const byProject: Record<string, number[]> = {}
  let since: number | null = null
  for (const line of text.split('\n')) {
    if (!line.trim()) continue
    let row: { timestamp?: unknown; project?: unknown }
    try {
      row = JSON.parse(line)
    } catch {
      continue
    }
    if (typeof row.timestamp !== 'number') continue
    if (since === null || row.timestamp < since) since = row.timestamp
    if (typeof row.project !== 'string') continue
    const id = projectFor(row.project, projects)
    if (id) (byProject[id] ??= []).push(row.timestamp)
  }
  return { byProject, since }
}

let cache: { mtimeMs: number; size: number; key: string; value: PromptActivity } | null = null

/** Reads the history file, cached until it changes or the projects do. */
export function readPromptActivity(projects: ProjectRoots[], path = HISTORY): PromptActivity {
  try {
    const st = statSync(path)
    const key = projects.map((p) => `${p.id}:${p.repoPath}`).join('|')
    if (cache && cache.mtimeMs === st.mtimeMs && cache.size === st.size && cache.key === key) {
      return cache.value
    }
    const value = promptActivityFrom(readFileSync(path, 'utf8'), projects)
    cache = { mtimeMs: st.mtimeMs, size: st.size, key, value }
    return value
  } catch {
    return { byProject: {}, since: null }
  }
}
