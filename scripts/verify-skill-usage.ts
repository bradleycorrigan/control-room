// How many sessions used each skill in the last 30 days, counted from Skill
// tool calls in Claude Code transcripts. Node only; no app needed.
import { mkdtempSync, mkdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

let failed = 0
const check = (name: string, ok: boolean, detail = ''): void => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  (${detail})`}`)
  if (!ok) failed++
}

const root = mkdtempSync(join(tmpdir(), 'cr-skill-usage-'))
mkdirSync(join(root, '-proj-a'))
mkdirSync(join(root, '-proj-b'))
const day = 86_400_000
const call = (skill: string, ageDays = 1, key: 'skill' | 'command' = 'skill'): object => ({
  type: 'assistant',
  timestamp: new Date(Date.now() - ageDays * day).toISOString(),
  message: {
    content: [{ type: 'tool_use', id: 't', name: 'Skill', input: { [key]: skill } }]
  }
})
const write = (dir: string, file: string, lines: object[], ageDays = 1): void => {
  const path = join(root, dir, file)
  writeFileSync(path, lines.map((l) => JSON.stringify(l)).join('\n') + '\n')
  const when = new Date(Date.now() - ageDays * day)
  utimesSync(path, when, when)
}

async function main(): Promise<void> {
  process.env.CR_CLAUDE_PROJECTS_DIR = root
  // Two calls in one session count once; a second session counts again.
  write('-proj-a', 's1.jsonl', [call('alpha'), call('alpha'), call('beta', 1, 'command')])
  write('-proj-b', 's2.jsonl', [call('alpha'), { type: 'user', message: { content: 'hi' } }])
  // Too old, by file date and by line date.
  write('-proj-a', 's3.jsonl', [call('alpha', 40)], 40)
  write('-proj-b', 's4.jsonl', [call('gamma', 40)], 2)
  // A different tool that mentions a skill in its input is not a Skill call.
  write('-proj-b', 's5.jsonl', [
    {
      type: 'assistant',
      message: { content: [{ type: 'tool_use', name: 'Read', input: { skill: 'delta' } }] }
    }
  ])
  const { getSkillUsage } = await import('../src/main/exec/skillUsage')
  const usage = await getSkillUsage()
  check(
    'counts distinct sessions per skill, in the last 30 days only',
    usage.alpha === 2 && usage.beta === 1 && usage.gamma === undefined && usage.delta === undefined,
    JSON.stringify(usage)
  )
  rmSync(root, { recursive: true, force: true })
  const again = await getSkillUsage()
  check('a second call inside ten minutes comes from the cache', again.alpha === 2)
  if (failed) process.exit(1)
}

void main()
