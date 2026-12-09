// Regression test: tmux reuses pane ids after a restart, so an old record can
// hold the same `%N` a brand-new session's pane has today. Discovery matched a
// session file to the first record with that pane id, so an archived session
// from months ago took the new session's status file. The new session never
// got one, fell through to the pre-start check, and sat on "needs an answer"
// while Claude worked.
//
// Drives the real discovery.ts against a disposable fixture, stubbing only
// 'electron', like verify-status-key-stability.ts.
//
// Run: npx tsx scripts/verify-reused-pane-id.ts

import Module from 'node:module'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { isolateTestTmux } from './test-tmux'
import type { SessionRecord } from '../src/main/store/types'
isolateTestTmux()

let failures = 0
function check(name: string, condition: boolean): void {
  if (condition) {
    console.log(`  ok — ${name}`)
  } else {
    console.error(`  FAIL — ${name}`)
    failures++
  }
}

const root = mkdtempSync(join(tmpdir(), 'cr-reused-pane-fixture-'))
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

const sessionsDir = join(root, 'sessions')
mkdirSync(sessionsDir, { recursive: true })
process.env.CR_SESSIONS_DIR = sessionsDir

async function main(): Promise<void> {
  const { load: loadStore, addProject, mutate } = await import('../src/main/store/store')
  const { discoverLiveSessions } = await import('../src/main/engine/discovery')
  loadStore()

  const worktreeRoot = join(root, 'repo.worktrees')
  const oldPath = join(worktreeRoot, 'old-session')
  const newPath = join(worktreeRoot, 'new-session')
  mkdirSync(oldPath, { recursive: true })
  mkdirSync(newPath, { recursive: true })

  const tmuxSession = `cr-verify-reused-pane-${process.pid}`
  const made = spawnSync('tmux', ['-u', 'new-session', '-d', '-s', tmuxSession, '-c', newPath], {
    encoding: 'utf8'
  })
  if (made.status !== 0) throw new Error(`could not start tmux session: ${made.stderr}`)
  process.on('exit', () => {
    spawnSync('tmux', ['kill-session', '-t', `=${tmuxSession}`])
  })
  const paneInfo = spawnSync(
    'tmux',
    ['-u', 'list-panes', '-t', `=${tmuxSession}`, '-F', '#{window_id} #{pane_id}'],
    { encoding: 'utf8' }
  ).stdout.trim()
  const [windowId, paneId] = paneInfo.split(' ')
  if (!windowId || !paneId) throw new Error(`no pane found in ${tmuxSession}: "${paneInfo}"`)

  const project = addProject({
    name: 'repo',
    repoPath: join(root, 'repo'),
    worktreeRoot,
    workspacesDir: join(worktreeRoot, '.workspaces'),
    baseRef: 'origin/main',
    tmuxSession,
    agentCommand: 'claude'
  })

  const now = Date.now()
  const record = (over: Partial<SessionRecord>): SessionRecord =>
    ({
      projectId: project.id,
      branch: 'b',
      dirName: 'd',
      workspaceFile: null,
      tmuxSessionName: tmuxSession,
      tmuxWindowName: 'w',
      claudeSessionId: null,
      origin: 'app',
      lastPrompt: null,
      ...over
    }) as SessionRecord

  // The old one comes first, as it does in a real state file.
  mutate((draft) => {
    draft.sessions.push(
      record({
        id: 'old-archived',
        title: 'Old archived session',
        worktreePath: oldPath,
        tmuxWindowId: '@99999',
        tmuxPaneId: paneId,
        claudeSessionId: 'old-claude-id',
        createdAt: now - 90 * 24 * 3600 * 1000,
        archivedAt: now - 80 * 24 * 3600 * 1000
      }),
      record({
        id: 'new-session',
        title: 'New session',
        worktreePath: newPath,
        tmuxWindowId: windowId,
        tmuxPaneId: paneId,
        createdAt: now - 60_000,
        archivedAt: null
      })
    )
  })

  writeFileSync(
    join(sessionsDir, 'new.json'),
    JSON.stringify({
      pid: 1, // launchd — always "alive" via kill(pid, 0)
      sessionId: 'new-claude-id',
      tmux: `${tmuxSession}:${windowId}.${paneId}`,
      cwd: newPath,
      startedAt: now - 60_000,
      status: 'busy',
      statusUpdatedAt: now
    })
  )

  const live = await discoverLiveSessions()
  const forNew = live.filter((s) => s.record?.id === 'new-session')
  const forOld = live.filter((s) => s.record?.id === 'old-archived')
  console.log(
    'live',
    live.map((s) => ({ record: s.record?.id, status: s.status, claude: s.claudeSessionId }))
  )
  check('the new session gets the status file', forNew[0]?.claudeSessionId === 'new-claude-id')
  check('the new session is not waiting on a question', forNew[0]?.status !== 'needs_attention')
  check('the new session shows once', forNew.length === 1)
  check('the archived session does not take the pane', forOld.length === 0)

  // /resume inside a session: Claude Code switches to another conversation
  // and its status file says so. An older session, not archived, still holds
  // the same pane id in the same window from an earlier tmux run, and comes
  // first. The pane alone matched that old one, so the real session never
  // learnt its new conversation and its chat showed nothing.
  const otherPath = join(worktreeRoot, 'other-old-session')
  mkdirSync(otherPath, { recursive: true })
  mutate((draft) => {
    draft.sessions.unshift(
      record({
        id: 'old-live',
        title: 'Older session, same pane id',
        worktreePath: otherPath,
        tmuxWindowId: windowId,
        tmuxPaneId: paneId,
        claudeSessionId: 'older-claude-id',
        createdAt: now - 3 * 24 * 3600 * 1000,
        archivedAt: null
      })
    )
    const target = draft.sessions.find((r) => r.id === 'new-session')
    if (target) target.claudeSessionId = 'fresh-never-used-id'
  })
  writeFileSync(
    join(sessionsDir, 'new.json'),
    JSON.stringify({
      pid: 1,
      sessionId: 'resumed-claude-id',
      tmux: `${tmuxSession}:${windowId}.${paneId}`,
      cwd: newPath,
      startedAt: now - 30_000,
      status: 'idle',
      statusUpdatedAt: now
    })
  )
  const afterResume = await discoverLiveSessions()
  const { getState } = await import('../src/main/store/store')
  const stored = getState().sessions.find((r) => r.id === 'new-session')
  console.log(
    'after resume',
    afterResume.map((x) => ({ record: x.record?.id, claude: x.claudeSessionId }))
  )
  check(
    'after /resume, the session in that folder takes the status file, not an older one on the same pane',
    afterResume.some(
      (x) => x.record?.id === 'new-session' && x.claudeSessionId === 'resumed-claude-id'
    ) &&
      // The older one still lists, stopped, as every unarchived record does.
      !afterResume.some((x) => x.record?.id === 'old-live' && x.alive)
  )
  check(
    'and its record learns the resumed conversation, so its chat shows it',
    stored?.claudeSessionId === 'resumed-claude-id'
  )

  rmSync(root, { recursive: true, force: true })
  delete process.env.CR_SESSIONS_DIR

  console.log(failures === 0 ? '\nAll checks passed.' : `\n${failures} check(s) FAILED.`)
  process.exit(failures === 0 ? 0 : 1)
}

main()
