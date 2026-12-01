import { readdir, readFile, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'

// How many Claude Code sessions used each skill in the last 30 days, counted
// from the Skill tool calls in ~/.claude/projects/<slug>/<session>.jsonl.
// Read only. A transcript can be tens of MB, so a line is parsed only when it
// names the Skill tool, and the answer is kept for ten minutes.

export const USAGE_DAYS = 30
const CACHE_MS = 10 * 60_000
const NEEDLE = '"name":"Skill"'

export type SkillUsage = Record<string, number>

let cached: { at: number; usage: SkillUsage } | null = null

function projectsDir(): string {
  return process.env.CR_CLAUDE_PROJECTS_DIR ?? join(homedir(), '.claude', 'projects')
}

interface TranscriptLine {
  timestamp?: string
  message?: {
    content?: Array<{ type?: string; name?: string; input?: Record<string, unknown> }>
  }
}

/** The skill names that one transcript's text calls through the Skill tool. */
export function skillsUsedIn(text: string, since: number): Set<string> {
  const used = new Set<string>()
  if (!text.includes(NEEDLE)) return used
  for (const line of text.split('\n')) {
    if (!line.includes(NEEDLE)) continue
    let entry: TranscriptLine
    try {
      entry = JSON.parse(line)
    } catch {
      continue
    }
    if (entry.timestamp) {
      const at = Date.parse(entry.timestamp)
      if (Number.isFinite(at) && at < since) continue
    }
    const content = entry.message?.content
    if (!Array.isArray(content)) continue
    for (const block of content) {
      if (block?.type !== 'tool_use' || block.name !== 'Skill') continue
      const raw = block.input?.skill ?? block.input?.command
      if (typeof raw === 'string' && raw.trim()) used.add(raw.trim().replace(/^\//, ''))
    }
  }
  return used
}

async function scan(): Promise<SkillUsage> {
  const root = projectsDir()
  const since = Date.now() - USAGE_DAYS * 86_400_000
  const usage: SkillUsage = {}
  let dirs: string[]
  try {
    dirs = (await readdir(root, { withFileTypes: true }))
      .filter((e) => e.isDirectory())
      .map((e) => e.name)
  } catch {
    return usage
  }
  for (const dir of dirs) {
    let files: string[]
    try {
      files = (await readdir(join(root, dir))).filter((f) => f.endsWith('.jsonl'))
    } catch {
      continue
    }
    for (const file of files) {
      const full = join(root, dir, file)
      try {
        if ((await stat(full)).mtimeMs < since) continue
        for (const name of skillsUsedIn(await readFile(full, 'utf8'), since)) {
          usage[name] = (usage[name] ?? 0) + 1 // one per session, however often it ran
        }
      } catch {
        // an unreadable transcript counts for nothing
      }
    }
  }
  return usage
}

export async function getSkillUsage(): Promise<SkillUsage> {
  if (cached && Date.now() - cached.at < CACHE_MS) return cached.usage
  const usage = await scan()
  cached = { at: Date.now(), usage }
  return usage
}
