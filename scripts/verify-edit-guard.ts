// An investigate session's first edit in the shared checkout moves it to a
// worktree of its own (editGuard.ts, moveInvestigationToWorktree). Drives the
// real modules against a throwaway git repo with a local origin, stubbing only
// 'electron', like verify-status-key-stability.ts.
//
// Run: npx tsx scripts/verify-edit-guard.ts

import Module from 'node:module'
import { existsSync, mkdtempSync, mkdirSync, writeFileSync, rmSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import type { SessionRecord } from '../src/main/store/types'

let failures = 0
function check(name: string, condition: boolean): void {
  if (condition) {
    console.log(`  ok — ${name}`)
  } else {
    console.error(`  FAIL — ${name}`)
    failures++
  }
}

// realpath: macOS's tmpdir is a symlink, and git reports the real path.
const root = realpathSync(mkdtempSync(join(tmpdir(), 'cr-edit-guard-fixture-')))
const userDataDir = join(root, 'userData')
mkdirSync(userDataDir, { recursive: true })

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const originalLoad = (Module as any)._load
// eslint-disable-next-line @typescript-eslint/no-explicit-any
;(Module as any)._load = function (request: string, parent: unknown, isMain: boolean) {
  if (request === 'electron') {
    return { app: { getPath: () => userDataDir, isPackaged: false } }
  }
  return originalLoad.call(this, request, parent, isMain)
}
process.env.CR_SESSIONS_DIR = join(root, 'sessions')

function git(cwd: string, ...args: string[]): string {
  const res = spawnSync('git', args, { cwd, encoding: 'utf8' })
  if (res.status !== 0) throw new Error(`git ${args.join(' ')}: ${res.stderr}`)
  return res.stdout.trim()
}

async function main(): Promise<void> {
  // origin, and the project's own checkout cloned from it.
  const origin = join(root, 'origin.git')
  const seed = join(root, 'seed')
  mkdirSync(seed)
  git(seed, 'init', '-q', '-b', 'main')
  writeFileSync(join(seed, 'model.sql'), 'select 1\n')
  git(seed, 'add', '.')
  git(seed, '-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '-m', 'seed')
  git(root, 'clone', '-q', '--bare', seed, origin)
  const repoPath = join(root, 'repo')
  git(root, 'clone', '-q', origin, repoPath)
  const worktreeRoot = join(root, 'repo.worktrees')

  const { load: loadStore, addProject, mutate, getState } = await import('../src/main/store/store')
  const { guardEdit } = await import('../src/main/engine/editGuard')
  loadStore()
  const project = addProject({
    name: 'repo',
    repoPath,
    worktreeRoot,
    workspacesDir: join(worktreeRoot, '.workspaces'),
    baseRef: 'origin/main',
    tmuxSession: 'cr-verify-edit-guard',
    agentCommand: 'claude'
  })
  mutate((draft) => {
    draft.sessions.push({
      id: 'inv',
      projectId: project.id,
      title: 'Model out activity checks',
      branch: 'main',
      dirName: 'investigate-abcd',
      worktreePath: repoPath,
      investigation: true,
      workspaceFile: null,
      tmuxSessionName: 'cr-verify-edit-guard',
      tmuxWindowName: 'w',
      tmuxWindowId: null,
      tmuxPaneId: null,
      claudeSessionId: 'claude-inv',
      origin: 'app',
      createdAt: Date.now(),
      archivedAt: null,
      lastPrompt: null
    } as SessionRecord)
  })

  const edit = (sessionId: string, file: string, tool = 'Edit'): Promise<string> =>
    guardEdit({
      session_id: sessionId,
      cwd: repoPath,
      tool_name: tool,
      tool_input: { file_path: file }
    })
  const decision = (reply: string): string | undefined =>
    JSON.parse(reply).hookSpecificOutput?.permissionDecision

  check('a read is let through', (await edit('claude-inv', join(repoPath, 'x'), 'Read')) === '{}')
  check(
    'an unknown session is let through',
    (await edit('someone-else', join(repoPath, 'x'))) === '{}'
  )
  check(
    'an edit outside the checkout is let through',
    (await edit('claude-inv', join(root, 'elsewhere.md'))) === '{}'
  )

  // Two edits at once, as Claude sends them: one worktree, not two.
  const [first, second] = await Promise.all([
    edit('claude-inv', join(repoPath, 'model.sql')),
    edit('claude-inv', join(repoPath, 'other.sql'), 'Write')
  ])
  const wt = join(worktreeRoot, 'model-out-activity-checks')
  check('the first edit is turned back', decision(first) === 'deny')
  check('so is the one sent with it', decision(second) === 'deny')
  check(
    'the reason names EnterWorktree and the path',
    first.includes(`EnterWorktree with path \\"${wt}\\"`)
  )
  check('the reason maps the file into the worktree', first.includes(join(wt, 'model.sql')))
  check('the worktree exists', existsSync(join(wt, 'model.sql')))
  check(
    'on a new branch named after the title',
    git(wt, 'branch', '--show-current') === 'model-out-activity-checks'
  )
  check(
    'from origin/main',
    git(wt, 'rev-parse', 'HEAD') === git(repoPath, 'rev-parse', 'origin/main')
  )
  check('one worktree only', git(repoPath, 'worktree', 'list').split('\n').length === 2)

  const record = getState().sessions.find((s) => s.id === 'inv')!
  check('the record is a worktree session now', record.investigation === false)
  check('pointing at the worktree', record.worktreePath === wt)
  check('remembering where it came from', record.movedFromCheckout === repoPath)

  check(
    'an edit in the worktree is let through',
    (await edit('claude-inv', join(wt, 'model.sql'))) === '{}'
  )
  const again = await edit('claude-inv', join(repoPath, 'model.sql'))
  check('a later edit in the shared checkout is turned back again', decision(again) === 'deny')
  check('with the same worktree', again.includes(wt))

  rmSync(root, { recursive: true, force: true })
  console.log(failures === 0 ? '\nAll checks passed.' : `\n${failures} check(s) FAILED.`)
  process.exit(failures === 0 ? 0 : 1)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
