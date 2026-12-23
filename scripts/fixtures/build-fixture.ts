#!/usr/bin/env node
// Builds the ONE seeded fixture CLAUDE.md's verification rule calls for: a
// fake project with real worktrees, plus synthetic ~/.claude/sessions/*.json
// files covering working, waiting (+ waitingFor), done, errored and stopped
// (missing is covered too — a registered worktree whose directory is gone).
//
// Deterministic and rebuildable — safe to delete .dev/fixture and re-run.
// Never touches the real ~/.claude or the real "Control Room Dev" userData.
//
// Usage: npm run fixture:build
// Then:  CR_SESSIONS_DIR=.dev/fixture/sessions npm run shot -- sessions tokyo-night

import { spawnSync } from 'node:child_process'
import { appendFileSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defaultFixtureRoot, fixtureTmuxName } from './fixture-name'

const __dirname = dirname(fileURLToPath(import.meta.url))
const root = join(__dirname, '..', '..')
// Where the fixture is built: .dev/fixture unless CR_FIXTURE_ROOT says otherwise
// (the gate's page-check shards each build their own). Never copy one fixture
// to another: its git worktrees hold absolute paths, so each root is built.
const fixtureRoot = process.env.CR_FIXTURE_ROOT
  ? resolve(root, process.env.CR_FIXTURE_ROOT)
  : defaultFixtureRoot(root)
// This checkout's fixture tmux session for this root (see fixture-name.ts).
const tmuxName = fixtureTmuxName(root, fixtureRoot)
const repoPath = join(fixtureRoot, 'project')
const worktreeRoot = join(fixtureRoot, 'project.worktrees')
const sessionsDir = join(fixtureRoot, 'sessions')

function git(args: string[], cwd: string): void {
  const res = spawnSync('git', args, { cwd, stdio: 'inherit' })
  if (res.status !== 0) {
    throw new Error(`git ${args.join(' ')} failed in ${cwd}`)
  }
}

function gitQuiet(args: string[], cwd: string): ReturnType<typeof spawnSync> {
  return spawnSync('git', args, { cwd, encoding: 'utf8' })
}

console.log('fixture: wiping', fixtureRoot)
rmSync(fixtureRoot, { recursive: true, force: true })
// A real page for one published artifact, so its preview can be drawn.
const funnelPage = join(fixtureRoot, 'artifacts', 'funnel-report.html')
mkdirSync(join(fixtureRoot, 'artifacts'), { recursive: true })
writeFileSync(
  funnelPage,
  '<!doctype html><html><head><title>Funnel report</title></head>' +
    '<body style="margin:0;background:royalblue;color:white;font:48px sans-serif;' +
    'border-top:120px solid navy">' +
    '<h1 style="padding:40px">Funnel report</h1></body></html>'
)
mkdirSync(repoPath, { recursive: true })
mkdirSync(worktreeRoot, { recursive: true })
mkdirSync(sessionsDir, { recursive: true })

console.log('fixture: creating main checkout at', repoPath)
git(['init', '-q', '-b', 'main'], repoPath)
git(['config', 'user.email', 'fixture@control-room.local'], repoPath)
git(['config', 'user.name', 'Control Room Fixture'], repoPath)

writeFileSync(
  join(repoPath, 'README.md'),
  '# fixture-project\n\nSynthetic repo used only by `npm run fixture:build` / `npm run shot`.\n'
)
writeFileSync(
  join(repoPath, 'CLAUDE.md'),
  [
    '# fixture-project — build conventions',
    '',
    'Synthetic CLAUDE.md for the Rules tab fixture.',
    '',
    '## Checks',
    '',
    '- Fixture rule that already exists',
    '- Run the gate before merging',
    '',
    '### Pages',
    '',
    'Every new screen gets a check.',
    '',
    '## Copy',
    '',
    'Plain British English.',
    ''
  ].join('\n')
)
mkdirSync(join(repoPath, 'models', 'v2'), { recursive: true })
writeFileSync(
  join(repoPath, 'models', 'v2', 'CLAUDE.md'),
  '# models/v2\n\n## Naming\n\nPrefix every model with its layer.\n'
)
// A SQL file and a YAML file with comments, strings and keywords, so the Files tab's
// syntax colours have something to colour.
mkdirSync(join(repoPath, 'config'), { recursive: true })
writeFileSync(
  join(repoPath, 'config', 'orders.sql'),
  "-- Orders placed in the last 30 days\nselect id, total, 'paid' as status\nfrom orders\nwhere created_at > current_date - 30\norder by total desc;\n"
)
writeFileSync(
  join(repoPath, 'config', 'settings.yml'),
  '# Fixture settings\nname: shop\nretries: 3\nenabled: true\nregions:\n  - eu\n  - us\n'
)
mkdirSync(join(repoPath, 'src'), { recursive: true })
writeFileSync(join(repoPath, 'src', 'index.js'), "console.log('hello from the fixture project')\n")
mkdirSync(join(repoPath, '.claude', 'skills', 'demo-skill'), { recursive: true })
writeFileSync(
  join(repoPath, '.claude', 'skills', 'demo-skill', 'SKILL.md'),
  '---\nname: demo-skill\ndescription: Synthetic project skill for the Skills tab fixture.\n---\n\nDemo skill body.\n\n## Steps\n\nDo the thing.\n\n## Notes\n\nMind the edges.\n'
)
// A global skill and a second project skill, so the Skills tab has both
// sections. CR_GLOBAL_SKILLS_DIR points the app here instead of ~/.claude/skills.
mkdirSync(join(repoPath, '.claude', 'skills', 'release-notes'), { recursive: true })
writeFileSync(
  join(repoPath, '.claude', 'skills', 'release-notes', 'SKILL.md'),
  '---\nname: release-notes\ndescription: Draft release notes from the merged pull requests since the last tag, grouped by area, in plain language a customer can read without knowing the code.\n---\n\nRelease notes body.\n'
)
mkdirSync(join(fixtureRoot, 'global-skills', 'tidy-commits'), { recursive: true })
writeFileSync(
  join(fixtureRoot, 'global-skills', 'tidy-commits', 'SKILL.md'),
  '---\nname: tidy-commits\ndescription: Squash and reword a messy branch history into a few clear commits.\n---\n\nTidy commits body.\n'
)
git(['add', '-A'], repoPath)
{
  const old = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString()
  const res = spawnSync('git', ['commit', '-q', '-m', 'Initial fixture commit'], {
    cwd: repoPath,
    stdio: 'inherit',
    env: { ...process.env, GIT_AUTHOR_DATE: old, GIT_COMMITTER_DATE: old }
  })
  if (res.status !== 0) throw new Error('fixture initial commit failed')
}

// Conventional-commit subjects, PR numbers and a few authors on different
// days, so the Git tab's log has day headings, prefix tags and avatars.
{
  const days = 24 * 60 * 60 * 1000
  const commitAs = (name: string, daysBack: number, file: string, subject: string): void => {
    writeFileSync(join(repoPath, file), `${subject}\n`)
    git(['add', file], repoPath)
    const when = new Date(Date.now() - daysBack * days).toISOString()
    const res = spawnSync('git', ['commit', '-q', '-m', subject], {
      cwd: repoPath,
      stdio: 'inherit',
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: name,
        GIT_AUTHOR_EMAIL: 'fixture@control-room.local',
        GIT_AUTHOR_DATE: when,
        GIT_COMMITTER_DATE: when
      }
    })
    if (res.status !== 0) throw new Error(`fixture commit failed: ${subject}`)
  }
  commitAs('Sam Rivers', 20, 'docs-a.md', 'docs: describe the setup (#3)')
  commitAs('Priya Nair', 9, 'perf-a.md', 'perf(engine): cache the session list (#9)')
  commitAs('Sam Rivers', 3, 'feat-a.md', 'feat(v2): add the banner (#12)')
  commitAs('Priya Nair', 1, 'fix-a.md', 'fix: stop the list flickering (#15)')
}

// A second commit so the Git tab's log section has more than one entry.
writeFileSync(join(repoPath, 'src', 'index.js'), "console.log('hello again from the fixture')\n")
git(['add', '-A'], repoPath)
git(['commit', '-q', '-m', 'Update greeting'], repoPath)

// A stand-in for GitHub: a bare repo as `origin`, holding main and a branch
// that exists only there, so the branch picker has something real to list and
// resolve against (and a typo has something real to miss).
{
  const originPath = join(fixtureRoot, 'origin.git')
  mkdirSync(originPath, { recursive: true })
  git(['init', '-q', '--bare', '-b', 'main'], originPath)
  git(['remote', 'add', 'origin', originPath], repoPath)
  // An unmerged branch with its own commit (in progress, so listed), and one
  // already merged (so only found by a search).
  git(['branch', 'feature/merged-old', 'main'], repoPath)
  git(['checkout', '-q', '-b', 'feature/remote-only', 'main'], repoPath)
  writeFileSync(join(repoPath, 'REMOTE_ONLY.md'), 'work that only exists on origin\n')
  git(['add', 'REMOTE_ONLY.md'], repoPath)
  git(['commit', '-q', '-m', 'Work on a branch that only exists on origin'], repoPath)
  git(['checkout', '-q', 'main'], repoPath)
  git(['push', '-q', 'origin', 'main', 'feature/remote-only', 'feature/merged-old'], repoPath)
  git(['branch', '-D', 'feature/remote-only', 'feature/merged-old'], repoPath)
  git(['fetch', '-q', 'origin'], repoPath)
  git(['remote', 'set-head', 'origin', 'main'], repoPath)
}

// Dev containers: a devcontainer.json in the project, and a stand-in for the
// Dev Containers CLI, so "Start in dev container" has something real to find.
// The config is excluded from git, so the Git and Files tabs' counts don't
// move. The stub starts nothing: `up` says so, `exec` runs the command after
// the workspace folder right here, so a session started this way still runs.
const devcontainerStub = join(fixtureRoot, 'bin', 'devcontainer')
{
  mkdirSync(join(repoPath, '.devcontainer'), { recursive: true })
  writeFileSync(
    join(repoPath, '.devcontainer', 'devcontainer.json'),
    JSON.stringify(
      { name: 'fixture', image: 'mcr.microsoft.com/devcontainers/base:ubuntu' },
      null,
      2
    )
  )
  writeFileSync(join(repoPath, '.git', 'info', 'exclude'), '.devcontainer/\n', { flag: 'a' })
  mkdirSync(dirname(devcontainerStub), { recursive: true })
  writeFileSync(
    devcontainerStub,
    [
      '#!/bin/sh',
      '# Fixture stand-in for the Dev Containers CLI. Starts no container.',
      'cmd="$1"; shift',
      'if [ "$1" = "--workspace-folder" ]; then shift 2; fi',
      'if [ "$cmd" = "up" ]; then echo "fixture devcontainer: up"; exit 0; fi',
      'if [ "$cmd" = "exec" ]; then exec "$@"; fi',
      'echo "fixture devcontainer: unknown command $cmd" >&2; exit 1',
      ''
    ].join('\n'),
    { mode: 0o755 }
  )
}

// Leave real staged + unstaged + untracked changes for the Git tab.
writeFileSync(join(repoPath, 'src', 'index.js'), "console.log('staged change')\n")
git(['add', 'src/index.js'], repoPath)
writeFileSync(join(repoPath, 'README.md'), '# fixture-project\n\nUnstaged edit for the Git tab.\n')
writeFileSync(join(repoPath, 'NOTES.txt'), 'untracked file for the Git tab\n')
// An untracked folder, like a copy of prod's dbt manifest: git lists it as
// "prod-target/", and the Git tab must show its name, not a nameless row.
mkdirSync(join(repoPath, 'prod-target'), { recursive: true })
writeFileSync(join(repoPath, 'prod-target', 'manifest.json'), '{}\n')

// Real worktrees for the sessions that need one on disk (Files/Git tabs
// operate on the main checkout, but Overview lists these against `sessions`).
const worktreeBranches = {
  'feature-working': 'working',
  'feature-waiting': 'waiting',
  'feature-ready': 'ready',
  'feature-done': 'done',
  'feature-errored': 'errored',
  'feature-stopped': 'stopped',
  'feature-idle': 'idle'
  // feature-missing is deliberately never created — its record points at a
  // path that doesn't exist, which is exactly what produces 'missing'.
}
for (const [dirName, branch] of Object.entries(worktreeBranches)) {
  const wtPath = join(worktreeRoot, dirName)
  git(['worktree', 'add', '-q', '-b', `fixture/${branch}`, wtPath, 'main'], repoPath)
}

// The "missing" session's folder is gone but its branch is still here, and its
// commits are already in main: the Git tab lists it as "Folder removed".
git(['branch', 'fixture/missing', 'main~1'], repoPath)

// One commit on the ready session's branch, so its Ship button shows. That
// session is the one with an open pull request (CR_PR_FIXTURE), so the gate
// can open Ship on a branch whose PR already exists.
{
  const wtPath = join(worktreeRoot, 'feature-ready')
  writeFileSync(join(wtPath, 'READY.md'), 'Ready for review.\n')
  git(['add', '-A'], wtPath)
  git(['commit', '-q', '-m', 'Ready for review'], wtPath)
}

// Real work on one worktree, so the diff overlay has something to show. Every
// worktree used to be a clean checkout of main, which meant "View diff" opened
// on "No changes" and there was no way to look at the diff in the real app at
// all. Several files, across directories, plus a deletion and an untracked
// file — the shapes the overlay has to render differently.
{
  const wtPath = join(worktreeRoot, 'feature-working')
  mkdirSync(join(wtPath, 'src', 'engine'), { recursive: true })
  writeFileSync(
    join(wtPath, 'src', 'index.js'),
    "console.log('hello from the working branch')\nconsole.log('a second line, so the diff has context')\n"
  )
  writeFileSync(
    join(wtPath, 'src', 'engine', 'status.js'),
    [
      'export function statusOf(session) {',
      "  if (session.exited) return 'stopped'",
      "  if (session.waitingFor) return 'waiting'",
      "  return 'working'",
      '}',
      ''
    ].join('\n')
  )
  writeFileSync(
    join(wtPath, 'README.md'),
    '# fixture-project\n\nNotes added on the working branch.\n'
  )
  rmSync(join(wtPath, 'CLAUDE.md'), { force: true })
  git(['add', '-A'], wtPath)
  git(['commit', '-q', '-m', 'Work in progress on the working branch'], wtPath)
  // A file long enough to overflow the diff overlay. Without one the overlay
  // never scrolls in the fixture, so a broken scroll container looks fine in
  // every screenshot — which is exactly how one shipped.
  writeFileSync(
    join(wtPath, 'src', 'long.js'),
    Array.from({ length: 200 }, (_, i) => `export const value${i} = ${i}`).join('\n') + '\n'
  )
  git(['add', '-A'], wtPath)
  git(['commit', '-q', '-m', 'A long file, so the diff overflows'], wtPath)
  writeFileSync(join(wtPath, 'scratch.txt'), 'untracked scratch file\n')
}

// The Idle session finished with real work, and what real worktrees leave
// around it, for the Review tab: two edited files and a new source file
// (shown), tool folders and editor settings (hidden), and a private key
// (a warning, never committed).
{
  const wtPath = join(worktreeRoot, 'feature-idle')
  writeFileSync(join(wtPath, 'src', 'index.js'), "console.log('idle branch change')\n")
  writeFileSync(join(wtPath, 'README.md'), '# fixture-project\n\nWhat the idle session wrote.\n')
  writeFileSync(join(wtPath, 'src', 'helpers.js'), 'export const helper = () => 1\n')
  for (const junk of [
    '.venv/bin/python',
    'prod-target/manifest.json',
    '.vscode/settings.json',
    '__pycache__/x.pyc'
  ]) {
    mkdirSync(dirname(join(wtPath, junk)), { recursive: true })
    writeFileSync(join(wtPath, junk), 'junk\n')
  }
  writeFileSync(join(wtPath, 'omni_key.p8'), 'not a real key\n')
}

// A small dbt project on the errored session's branch, for the lineage panel,
// its full-screen graph and the chat's model hover card (this session has a
// live pane, so its chat view shows). Committed, so the worktree reads clean;
// no packages.yml, so opening it never starts `dbt deps`. Two sources, two
// staging models, a mart, and a mart on the mart: enough for upstream,
// downstream and a hidden +N.
{
  const wtPath = join(worktreeRoot, 'feature-errored')
  const put = (rel: string, body: string): void => {
    mkdirSync(join(wtPath, rel, '..'), { recursive: true })
    writeFileSync(join(wtPath, rel), body)
  }
  put('dbt_project.yml', "name: shop\nmodel-paths: ['models']\n")
  put('models/staging/stg_orders.sql', "select * from {{ source('shop', 'orders') }}\n")
  put('models/staging/stg_customers.sql', "select * from {{ source('shop', 'customers') }}\n")
  put(
    'models/marts/orders.sql',
    "{{ config(materialized='table') }}\nselect * from {{ ref('stg_orders') }} join {{ ref('stg_customers') }} using (customer_id)\n"
  )
  put('models/marts/orders_monthly.sql', "select * from {{ ref('orders') }}\n")
  git(['add', '-A'], wtPath)
  git(['commit', '-q', '-m', 'A dbt project'], wtPath)
}

// The `.cursor` link worktree setup adds to real worktrees, pointing back at
// shared Cursor config. It's untracked but never counts as uncommitted work,
// so this worktree must still read as clean in "Clean up worktrees".
{
  const sharedCursor = join(fixtureRoot, 'shared-cursor')
  mkdirSync(sharedCursor, { recursive: true })
  writeFileSync(join(sharedCursor, 'rules.md'), 'shared Cursor rules\n')
  symlinkSync(sharedCursor, join(worktreeRoot, 'feature-done', '.cursor'))
}

const now = Date.now()
const addedAt = now - 7 * 24 * 60 * 60 * 1000

const project = {
  id: 'fixture-project',
  name: 'fixture-project',
  repoPath,
  worktreeRoot,
  workspacesDir: join(worktreeRoot, '.workspaces'),
  baseRef: 'main',
  tmuxSession: tmuxName,
  // Inert on purpose: the fixture exercises worktree creation and the tmux
  // join, and launching a real agent for that would burn tokens and leave a
  // live process behind on every check.
  agentCommand: 'echo fixture-agent',
  addedAt,
  // No remote here, so a fetch would fail and a base of origin/<default>
  // would not resolve. Without these two the fixture could never create a
  // worktree at all — which is the app's central operation and had nothing
  // covering it.
  worktreeFetchBeforeCreate: false,
  worktreeBaseBranch: 'main',
  setupCommand: '',
  // Pinned, so the pinned state has something to render. It was false here and
  // nowhere else, so nothing ever showed a pinned project — which is part of
  // how the pin button shipped using the same icon for both states.
  pinned: true,
  // What the lineage panel's Run types into the errored session's dbt window:
  // dbt's own lines for one model, printed, so the run path (a tmux window,
  // the command typed in, its output read back) is real without dbt installed.
  dbtRunCommand:
    "printf '1 of 1 START sql table model dev.{model} [RUN]\\n1 of 1 OK created sql table model dev.{model} [SUCCESS 1 in 0.1s]\\nDone. PASS=1 WARN=0 ERROR=0 SKIP=0 TOTAL=1\\n'"
}

interface RecordInput {
  id: string
  title: string
  branch: string
  dirName: string
  worktreePath: string
  claudeSessionId: string | null
  /** Which project owns the session; the main fixture project when left out. */
  projectId?: string
}

function record({
  id,
  title,
  branch,
  dirName,
  worktreePath,
  claudeSessionId,
  projectId
}: RecordInput): Record<string, unknown> {
  return {
    id,
    projectId: projectId ?? project.id,
    title,
    branch,
    dirName,
    worktreePath,
    workspaceFile: null,
    tmuxSessionName: tmuxName,
    tmuxWindowName: dirName,
    tmuxWindowId: null,
    tmuxPaneId: null,
    claudeSessionId,
    origin: 'app',
    createdAt: addedAt,
    archivedAt: null,
    lastPrompt: 'Fixture session — no real prompt.',
    originalClaudeSessionId: null,
    startKind: 'create',
    waitingReason: null,
    isCustomName: false
  }
}

/** Marks one record archived after the fact — `record()` has no field for it. */
function archived(r: Record<string, unknown>): Record<string, unknown> {
  return { ...r, archivedAt: now - 2 * 60 * 60 * 1000 }
}

const sessions = [
  record({
    id: 'fixture-rec-working',
    title: 'Working session',
    branch: 'fixture/working',
    dirName: 'feature-working',
    worktreePath: join(worktreeRoot, 'feature-working'),
    claudeSessionId: 'fixture-working'
  }),
  record({
    id: 'fixture-rec-waiting',
    title: 'Waiting session',
    branch: 'fixture/waiting',
    dirName: 'feature-waiting',
    worktreePath: join(worktreeRoot, 'feature-waiting'),
    claudeSessionId: 'fixture-waiting'
  }),
  // ready: finished its turn and sitting at the prompt. Distinct from
  // 'waiting' above, which sets waitingFor and is genuinely blocked on an
  // answer. The two used to report as one status, so nothing here covered the
  // far more common of them.
  record({
    id: 'fixture-rec-ready',
    title: 'Ready session',
    branch: 'fixture/ready',
    dirName: 'feature-ready',
    worktreePath: join(worktreeRoot, 'feature-ready'),
    claudeSessionId: 'fixture-ready'
  }),
  record({
    id: 'fixture-rec-done',
    title: 'Done session',
    branch: 'fixture/done',
    dirName: 'feature-done',
    worktreePath: join(worktreeRoot, 'feature-done'),
    claudeSessionId: 'fixture-done'
  }),
  record({
    id: 'fixture-rec-errored',
    title: 'Errored session',
    branch: 'fixture/errored',
    dirName: 'feature-errored',
    worktreePath: join(worktreeRoot, 'feature-errored'),
    claudeSessionId: 'fixture-errored'
  }),
  // idle: the common case — finished, at its prompt, nothing pending.
  record({
    id: 'fixture-rec-idle',
    title: 'Idle session',
    branch: 'fixture/idle',
    dirName: 'feature-idle',
    worktreePath: join(worktreeRoot, 'feature-idle'),
    claudeSessionId: 'fixture-idle'
  }),
  // stopped: registered, worktree exists on disk, no live session file below.
  record({
    id: 'fixture-rec-stopped',
    title: 'Stopped session',
    branch: 'fixture/stopped',
    dirName: 'feature-stopped',
    worktreePath: join(worktreeRoot, 'feature-stopped'),
    claudeSessionId: null
  }),
  // stopped AND resumable: the case Resume exists for. The record above has no
  // claudeSessionId, so it is stopped with nothing to resume from — both states
  // matter and the fixture could previously only produce the first, which is why
  // the Resume control shipped with its positive case unverified.
  record({
    id: 'fixture-rec-resumable',
    title: 'Resumable session',
    branch: 'fixture/resumable',
    dirName: 'feature-stopped',
    worktreePath: join(worktreeRoot, 'feature-stopped'),
    claudeSessionId: 'fixture-claude-resumable'
  }),
  // archived: resumable (it has a claudeSessionId) and put aside. This is the
  // state History's Archived section exists for, and nothing here produced one.
  archived(
    record({
      id: 'fixture-rec-archived',
      title: 'Archived session',
      branch: 'fixture/archived',
      dirName: 'feature-stopped',
      worktreePath: join(worktreeRoot, 'feature-stopped'),
      claudeSessionId: 'fixture-claude-archived'
    })
  ),
  // deleted: its worktree and branch are gone, but Claude's record of the chat
  // is still on disk, so a message saved from it can bring the chat back.
  {
    ...archived(
      record({
        id: 'fixture-rec-deleted',
        title: 'Deleted session',
        branch: 'fixture/deleted',
        dirName: 'feature-deleted',
        worktreePath: join(worktreeRoot, 'feature-deleted'),
        claudeSessionId: 'fixture-claude-deleted'
      })
    ),
    deletedAt: now - 2 * 60 * 60 * 1000
  },
  // missing: registered, but the worktree directory was never created —
  // simulates `wtrm` running behind the app's back.
  // Two busy sessions in the other projects, so the Orbit map has slices to
  // draw. Their folders are plain directories, not git worktrees, so the
  // main project's worktree lists keep their counts.
  record({
    id: 'fixture-rec-data-working',
    projectId: 'fixture-long-name',
    title: 'Data pipeline session',
    branch: 'fixture/data-working',
    dirName: 'other-data',
    worktreePath: join(worktreeRoot, 'other-data'),
    claudeSessionId: 'fixture-data-working'
  }),
  record({
    id: 'fixture-rec-web-working',
    projectId: 'fixture-web',
    title: 'Web session',
    branch: 'fixture/web-working',
    dirName: 'other-web',
    worktreePath: join(worktreeRoot, 'other-web'),
    claudeSessionId: 'fixture-web-working'
  }),
  record({
    id: 'fixture-rec-missing',
    title: 'Missing session',
    branch: 'fixture/missing',
    dirName: 'feature-missing',
    worktreePath: join(worktreeRoot, 'feature-missing'),
    claudeSessionId: null
  })
]

const state = {
  version: 1,
  // A second project whose name is long enough to stress the composer's chip
  // row. Every shot used "fixture-project", which is short enough that a row
  // too narrow for a real project name still looked fine.
  // The three projects share one repo. Sessions are spread across them so the
  // Orbit map has slices to draw; the rest stay on the main one.
  projects: [
    project,
    { ...project, id: 'fixture-long-name', name: 'data-infrastructure' },
    { ...project, id: 'fixture-web', name: 'web-app' }
  ],
  sessions,
  settings: {
    hookPort: 47821,
    pollIntervalMs: 2000,
    terminalApp: 'Terminal',
    notifyOn: ['needs_attention', 'ready', 'done', 'errored'],
    hooksInstalled: false,
    hooksInstalledUrl: null,
    theme: 'tokyo-night',
    themeFollowsSystem: false,
    // Proposals depend on every session's folder and pull requests, so the other
    // checks keep their exact counts with them off. The Chief proposals section turns them on.
    chiefProposals: false,
    // The standard commands, pointed at the stub above.
    devContainerByDefault: false,
    devContainerUpCommand: `'${devcontainerStub}' up --workspace-folder {folder}`,
    devContainerRunCommand: `'${devcontainerStub}' exec --workspace-folder {folder} {agent}`,
    devContainerNeedsConfig: true
  }
}
writeFileSync(join(fixtureRoot, 'state.json'), JSON.stringify(state, null, 2))

// Live ~/.claude/sessions/*.json-shaped files. `alive` is computed from `pid`
// via `process.kill(pid, 0)` — pid 1 (launchd on macOS) is always alive, so
// every "live" fixture session uses it rather than a pid that could exit.
function sessionFile(name: string, body: Record<string, unknown>): void {
  writeFileSync(join(sessionsDir, `${name}.json`), JSON.stringify(body, null, 2))
}

// Two Claude sessions Control Room didn't start (no record, no tmux pane of
// ours). One works in a project worktree, as one opened in Cursor would: it
// shows, as "another terminal", with the shared actions. One works outside
// every project: it doesn't show at all. pid 1 keeps both "alive".
sessionFile('cursor', {
  pid: 1,
  sessionId: 'fixture-cursor',
  cwd: join(worktreeRoot, 'feature-stray'),
  startedAt: now - 20 * 60 * 1000,
  status: 'idle',
  statusUpdatedAt: now - 60_000,
  name: 'fixture-cursor'
})
sessionFile('elsewhere', {
  pid: 1,
  sessionId: 'fixture-elsewhere',
  cwd: '/tmp/cr-fixture-not-a-project',
  startedAt: now - 20 * 60 * 1000,
  status: 'idle',
  statusUpdatedAt: now - 60_000,
  name: 'fixture-elsewhere'
})

sessionFile('working', {
  pid: 1,
  sessionId: 'fixture-working',
  cwd: join(worktreeRoot, 'feature-working'),
  startedAt: now - 10 * 60 * 1000,
  status: 'busy',
  statusUpdatedAt: now - 5000,
  name: 'fixture-working'
})

sessionFile('waiting', {
  pid: 1,
  sessionId: 'fixture-waiting',
  cwd: join(worktreeRoot, 'feature-waiting'),
  startedAt: now - 20 * 60 * 1000,
  status: 'waiting',
  waitingFor: 'input needed',
  statusUpdatedAt: now - 60_000,
  name: 'fixture-waiting'
})

// waiting with no waitingFor. Kept for coverage of status.ts rule 4, but the
// comment here used to claim this is "what most sessions look like most of the
// time" and that is simply false: across a real ~/.claude/sessions directory,
// every finished session reports 'idle' and 'waiting' only ever appears with a
// waitingFor. Believing this fixture is how rule 4 looked exercised while
// never firing against the real thing. See the 'idle' session below, which is
// the common case.
sessionFile('ready', {
  pid: 1,
  sessionId: 'fixture-ready',
  cwd: join(worktreeRoot, 'feature-ready'),
  startedAt: now - 25 * 60 * 1000,
  status: 'waiting',
  statusUpdatedAt: now - 120_000,
  name: 'fixture-ready'
})

// done/errored: idle at the session-file level. The 'done'/'errored'
// verdicts themselves come from the Stop/StopFailure hook fixture below,
// which computeInteractiveStatus prefers over a bare idle rawStatus.
sessionFile('done', {
  pid: 1,
  sessionId: 'fixture-done',
  cwd: join(worktreeRoot, 'feature-done'),
  startedAt: now - 30 * 60 * 1000,
  status: 'idle',
  statusUpdatedAt: now - 15 * 60 * 1000,
  name: 'fixture-done'
})

// The shape almost every real session has: finished, sitting at its prompt,
// nothing pending. There was no fixture for it at all, which is why the most
// common state in the app was also the least looked at.
sessionFile('idle', {
  pid: 1,
  sessionId: 'fixture-idle',
  cwd: join(worktreeRoot, 'feature-idle'),
  startedAt: now - 45 * 60 * 1000,
  status: 'idle',
  statusUpdatedAt: now - 8 * 60 * 1000,
  name: 'fixture-idle'
})

mkdirSync(join(worktreeRoot, 'other-data'), { recursive: true })
mkdirSync(join(worktreeRoot, 'other-web'), { recursive: true })
sessionFile('data-working', {
  pid: 1,
  sessionId: 'fixture-data-working',
  cwd: join(worktreeRoot, 'other-data'),
  startedAt: now - 12 * 60 * 1000,
  status: 'busy',
  statusUpdatedAt: now - 6000,
  name: 'fixture-data-working'
})
sessionFile('web-working', {
  pid: 1,
  sessionId: 'fixture-web-working',
  cwd: join(worktreeRoot, 'other-web'),
  startedAt: now - 14 * 60 * 1000,
  status: 'busy',
  statusUpdatedAt: now - 7000,
  name: 'fixture-web-working'
})

sessionFile('errored', {
  pid: 1,
  sessionId: 'fixture-errored',
  cwd: join(worktreeRoot, 'feature-errored'),
  startedAt: now - 40 * 60 * 1000,
  status: 'idle',
  statusUpdatedAt: now - 20 * 60 * 1000,
  name: 'fixture-errored'
})

// No session file for 'fixture-stopped' or 'fixture-missing' — those two
// statuses come purely from a SessionRecord with no matching live session.

const hookEvents = [
  {
    type: 'Stop',
    sessionId: 'fixture-done',
    cwd: join(worktreeRoot, 'feature-done'),
    message: 'Finished the fixture task.',
    at: now - 60_000
  },
  {
    type: 'StopFailure',
    sessionId: 'fixture-errored',
    cwd: join(worktreeRoot, 'feature-errored'),
    message: 'Fixture error: build failed.',
    at: now - 30_000
  }
]
writeFileSync(join(fixtureRoot, 'hooks.json'), JSON.stringify(hookEvents, null, 2))

// Confirm the working tree actually has the staged/unstaged/untracked mix
// the Git tab fixture depends on (sanity check, not required for the app).
const status = gitQuiet(['status', '--porcelain'], repoPath)
console.log('fixture: repo status:\n' + status.stdout)

// CLI history (plan 3, Part 4) — a fake ~/.claude/projects/<slug>/*.jsonl
// directory, read via CR_CLAUDE_PROJECTS_DIR so `npm run shot` and the V6
// verify step ("CLI list count must match `ls .../*.jsonl | wc -l`") never
// touch the real ~/.claude. The slug itself is never parsed by the app —
// only `cwd` inside each file matters — so any directory name will do.
const claudeProjectsDir = join(fixtureRoot, 'claude-projects')
const cliProjectDir = join(claudeProjectsDir, '-fixture-project-slug')
mkdirSync(cliProjectDir, { recursive: true })

function cliTranscript(sessionId: string, lines: Array<Record<string, unknown>>): void {
  const body = lines.map((l) => JSON.stringify(l)).join('\n') + '\n'
  writeFileSync(join(cliProjectDir, `${sessionId}.jsonl`), body)
}

cliTranscript('cli-session-1', [
  {
    type: 'user',
    cwd: repoPath,
    gitBranch: 'main',
    timestamp: new Date(now - 3 * 3_600_000).toISOString()
  },
  {
    type: 'assistant',
    cwd: repoPath,
    gitBranch: 'main',
    timestamp: new Date(now - 3 * 3_600_000 + 1000).toISOString()
  },
  {
    type: 'ai-title',
    aiTitle: 'Fix the flaky worktree test',
    cwd: repoPath,
    timestamp: new Date(now - 3 * 3_600_000 + 2000).toISOString()
  }
])

cliTranscript('cli-session-2', [
  {
    type: 'last-prompt',
    lastPrompt: 'add a README section on fixtures',
    cwd: repoPath,
    gitBranch: 'main',
    timestamp: new Date(now - 26 * 3_600_000).toISOString()
  },
  { type: 'user', cwd: repoPath, timestamp: new Date(now - 26 * 3_600_000 + 500).toISOString() },
  {
    type: 'assistant',
    cwd: repoPath,
    timestamp: new Date(now - 26 * 3_600_000 + 1000).toISOString()
  }
])

// A transcript carrying real `usage` lines, so the context-window panel has
// something to show. Without one it only ever rendered "No usage data
// available yet" in every screenshot, which says nothing about the numbers it
// is supposed to display.
// What the user typed to three finished sessions, for "Suggest rules" (the
// fake Haiku ignores the text; the app only sends sessions that have some).
for (const [sid, asks] of [
  [
    'fixture-claude-resumable',
    ['always run the gate before you say done', 'no em dashes in UI copy']
  ],
  ['fixture-done', ['you forgot the gate again, always run it']],
  ['fixture-idle', ['never use em dashes in copy']]
] as const) {
  cliTranscript(
    sid,
    asks.map((text, i) => ({
      type: 'user',
      cwd: repoPath,
      message: { role: 'user', content: text },
      timestamp: new Date(now - (5 - i) * 3_600_000).toISOString()
    }))
  )
}

cliTranscript('fixture-working', [
  {
    type: 'user',
    cwd: join(worktreeRoot, 'feature-working'),
    timestamp: new Date(now - 40 * 60_000).toISOString()
  },
  {
    type: 'assistant',
    cwd: join(worktreeRoot, 'feature-working'),
    timestamp: new Date(now - 39 * 60_000).toISOString(),
    message: {
      model: 'claude-opus-5',
      usage: {
        input_tokens: 1420,
        output_tokens: 860,
        cache_creation_input_tokens: 24_000,
        cache_read_input_tokens: 1_900_000
      }
    }
  },
  {
    type: 'assistant',
    cwd: join(worktreeRoot, 'feature-working'),
    timestamp: new Date(now - 12 * 60_000).toISOString(),
    message: {
      model: 'claude-opus-5',
      usage: {
        input_tokens: 2310,
        output_tokens: 4120,
        cache_creation_input_tokens: 11_500,
        cache_read_input_tokens: 5_100_000
      }
    }
  },
  // A pull request the agent opened in another repo, which never touches this
  // worktree's branch: the session header shows it from this line.
  {
    type: 'pr-link',
    sessionId: 'fixture-working',
    prNumber: 7,
    prUrl: 'https://github.com/example/other-repo/pull/7',
    prRepository: 'example/other-repo',
    timestamp: new Date(now - 10 * 60_000).toISOString()
  },
  // A second one, so the Sessions list has a session with more PRs than its
  // card shows: one chip, then "+1".
  {
    type: 'pr-link',
    sessionId: 'fixture-working',
    prNumber: 8,
    prUrl: 'https://github.com/example/other-repo/pull/8',
    prRepository: 'example/other-repo',
    timestamp: new Date(now - 9 * 60_000).toISOString()
  },
  // A page the agent published with the Artifact tool, and its result: the
  // session header shows it beside the PRs. An asset upload is left out.
  {
    type: 'assistant',
    timestamp: new Date(now - 8 * 60_000).toISOString(),
    message: {
      content: [
        {
          type: 'tool_use',
          id: 'toolu_fixture_artifact',
          name: 'Artifact',
          input: { file_path: funnelPage, title: 'Funnel report' }
        },
        {
          type: 'tool_use',
          id: 'toolu_fixture_artifact_2',
          name: 'Artifact',
          input: { file_path: '/nonexistent/fixture/churn-plan.html', title: 'Churn plan' }
        },
        {
          type: 'tool_use',
          id: 'toolu_fixture_artifact_3',
          name: 'Artifact',
          input: { file_path: '/nonexistent/fixture/gap-report.html', title: 'Gap report' }
        },
        {
          type: 'tool_use',
          id: 'toolu_fixture_asset',
          name: 'Artifact',
          input: { file_path: '/nonexistent/logo.png', asset: true, url: 'x' }
        }
      ]
    }
  },
  {
    type: 'user',
    timestamp: new Date(now - 8 * 60_000).toISOString(),
    message: {
      content: [
        {
          type: 'tool_result',
          tool_use_id: 'toolu_fixture_artifact',
          content: 'Published: https://claude.ai/code/artifact/0f1e2d3c-fixture-artifact'
        },
        {
          type: 'tool_result',
          tool_use_id: 'toolu_fixture_artifact_2',
          content: 'Published: https://claude.ai/code/artifact/0f1e2d3c-fixture-churn'
        },
        {
          type: 'tool_result',
          tool_use_id: 'toolu_fixture_artifact_3',
          content: 'Published: https://claude.ai/code/artifact/0f1e2d3c-fixture-gap'
        },
        {
          type: 'tool_result',
          tool_use_id: 'toolu_fixture_asset',
          content: 'Uploaded: https://claude.ai/code/artifact/0f1e2d3c-fixture-asset'
        }
      ]
    }
  },
  // Someone else's page the agent read through a shared link: the Artifacts
  // screen lists it as shared with you, by the <title> the read returned.
  {
    type: 'assistant',
    timestamp: new Date(now - 7.5 * 60_000).toISOString(),
    message: {
      content: [
        {
          type: 'tool_use',
          id: 'toolu_fixture_artifact_read',
          name: 'Artifact',
          input: {
            action: 'read',
            url: 'https://claude.ai/artifact/FixtureSharedPack01?sk=fixture-share-key'
          }
        }
      ]
    }
  },
  {
    type: 'user',
    timestamp: new Date(now - 7.5 * 60_000).toISOString(),
    message: {
      content: [
        {
          type: 'tool_result',
          tool_use_id: 'toolu_fixture_artifact_read',
          content:
            '[Artifact 0f1e2d3c-fixture-shared — shared with you (visible to your organization); raw HTML follows]\n<html><head><title>Board pack</title></head></html>'
        }
      ]
    }
  },
  // Tool calls on files in this session's diff (they open in the diff's
  // editor), then one of each other kind, last, so the chat view shows them.
  {
    type: 'assistant',
    timestamp: new Date(now - 7.2 * 60_000).toISOString(),
    message: {
      content: [
        {
          type: 'tool_use',
          id: 'toolu_fixture_edit',
          name: 'Edit',
          input: {
            file_path: join(worktreeRoot, 'feature-working', 'src', 'index.js'),
            old_string: "console.log('a second line')",
            new_string: "console.log('a second line, so the diff has context')"
          }
        },
        {
          type: 'tool_use',
          id: 'toolu_fixture_read',
          name: 'Read',
          input: {
            file_path: join(worktreeRoot, 'feature-working', 'src', 'engine', 'status.js'),
            offset: 3
          }
        },
        {
          type: 'tool_use',
          id: 'toolu_fixture_grep',
          name: 'Grep',
          input: { pattern: 'statusOf' }
        },
        {
          type: 'tool_use',
          id: 'toolu_fixture_fetch',
          name: 'WebFetch',
          input: { url: 'https://example.com/docs/status', prompt: 'Summarise' }
        },
        {
          type: 'tool_use',
          id: 'toolu_fixture_task',
          name: 'Task',
          input: { description: 'Review the status tests', prompt: 'Review them' }
        }
      ]
    }
  },
  // What it last said: the Sessions rows and cards show it under the title.
  {
    type: 'assistant',
    timestamp: new Date(now - 7 * 60_000).toISOString(),
    message: {
      role: 'assistant',
      content: [
        {
          type: 'text',
          text: 'Running the **status** tests again now that `poller.ts` reads the hook port.'
        }
      ]
    }
  }
])

// What Claude said in the other sessions, for the chat view and the hand-off
// note. No `cwd` on these lines, so they stay out of History's CLI list
// (whose count the checks know).
function claudeSaid(sessionId: string, lines: string[]): void {
  cliTranscript(
    sessionId,
    lines.map((text, i) => ({
      type: 'assistant',
      timestamp: new Date(now - (60 - i) * 60_000).toISOString(),
      message: { role: 'assistant', content: [{ type: 'text', text }] }
    }))
  )
}
/** As claudeSaid, onto the end of a transcript that already has lines. */
function claudeSaidMore(sessionId: string, lines: string[]): void {
  appendFileSync(
    join(cliProjectDir, `${sessionId}.jsonl`),
    lines
      .map((text, i) =>
        JSON.stringify({
          type: 'assistant',
          timestamp: new Date(now - (60 - i) * 60_000).toISOString(),
          message: { role: 'assistant', content: [{ type: 'text', text }] }
        })
      )
      .join('\n') + '\n'
  )
}
claudeSaid('fixture-claude-deleted', [
  '## Done\n\nThe export reads from the **orders** model now. Run `npm test` before you merge.'
])
claudeSaidMore('fixture-idle', [
  '## Done\n\nRefunds now come through the subscription models, and the README says how. I added a helper for the amounts.'
])
claudeSaid('fixture-ready', [
  'Looking at the worktree tests first.',
  '## Done\n\nThe worktree tests pass now. I moved the fixture setup into `beforeEach` so each test gets a clean repo. Want me to open a PR?'
])
// It edited a dbt model before it stopped, so the chat has a model link to
// rest on. The edit comes first: the session's last line is what makes it
// errored, and an edit after it read as idle.
{
  const file = join(worktreeRoot, 'feature-errored', 'models', 'marts', 'orders.sql')
  cliTranscript('fixture-errored', [
    {
      type: 'assistant',
      timestamp: new Date(now - 90 * 60_000).toISOString(),
      message: {
        role: 'assistant',
        content: [
          {
            type: 'tool_use',
            id: 'toolu_fixture_dbt_edit',
            name: 'Edit',
            input: { file_path: file, old_string: 'using (id)', new_string: 'using (customer_id)' }
          }
        ]
      }
    }
  ])
}
claudeSaidMore('fixture-errored', [
  'The build failed: `tsc` can’t find the `SessionRecord` type after the rename. I stopped there.'
])

// The waiting session has a whole conversation, for the chat view: what you
// asked, Claude's words, its tool calls (one failed) and the question it's
// waiting on. Still no `cwd`, and its last words are the question.
{
  const at = (min: number): string => new Date(now - min * 60_000).toISOString()
  const said = (min: number, text: string): Record<string, unknown> => ({
    type: 'assistant',
    // Its own line id, as Claude Code writes one: the chat view forks from it.
    uuid: `chat-said-${min}`,
    timestamp: at(min),
    message: { role: 'assistant', content: [{ type: 'text', text }] }
  })
  cliTranscript('fixture-waiting', [
    {
      type: 'user',
      uuid: 'chat-you-1',
      timestamp: at(26 * 60),
      message: { role: 'user', content: 'Clean up the worktrees whose branches have merged.' }
    },
    said(26 * 60 - 1, 'I’ll list the worktrees and check each branch against its pull request.'),
    {
      type: 'assistant',
      timestamp: at(48),
      message: {
        role: 'assistant',
        content: [
          {
            type: 'tool_use',
            id: 'toolu_chat_1',
            name: 'Bash',
            input: { command: 'git worktree list', description: 'List the worktrees' }
          },
          {
            type: 'tool_use',
            id: 'toolu_chat_2',
            name: 'Bash',
            // The `cd <folder> &&` agents put on nearly every command: the
            // row leaves it off, and shows it when opened.
            input: { command: 'cd /fixture/repo && gh pr list --state merged --limit 20' }
          },
          {
            type: 'tool_use',
            id: 'toolu_chat_3',
            name: 'Edit',
            input: {
              // A real file of this worktree, so its path is a link: it isn't
              // in the session's diff, so it opens read-only.
              file_path: join(worktreeRoot, 'feature-waiting', 'README.md'),
              old_string: 'a\nb\nc',
              new_string: 'a\nB\nc\nd\ne\nf\ng\nh'
            }
          },
          {
            type: 'tool_use',
            id: 'toolu_chat_4',
            name: 'Read',
            input: {
              file_path: join(worktreeRoot, 'feature-waiting', 'CLAUDE.md'),
              offset: 5,
              limit: 10
            }
          }
        ]
      }
    },
    {
      type: 'user',
      timestamp: at(47),
      message: {
        role: 'user',
        content: [
          { type: 'tool_result', tool_use_id: 'toolu_chat_1', content: 'quokka-listing-output' },
          { type: 'tool_result', tool_use_id: 'toolu_chat_2', content: 'ok', is_error: true },
          { type: 'tool_result', tool_use_id: 'toolu_chat_3', content: 'ok' },
          { type: 'tool_result', tool_use_id: 'toolu_chat_4', content: 'ok' }
        ]
      }
    },
    // Said after the last tool call: the turn's reply, shown under its folded work.
    said(46.8, 'Two of the branches have merged.'),
    // A long paste with a file on it, as Home or Chat sends one, and a reply
    // with a code block: the chat view folds the first and copies the second.
    {
      type: 'user',
      uuid: 'chat-you-2',
      timestamp: at(46.5),
      message: {
        role: 'user',
        content:
          'Here is the worktree list:\n' +
          Array.from(
            { length: 24 },
            (_, i) => `/fixture/wt-${i + 1}  abc${i}  [fixture/branch-${i + 1}]`
          ).join('\n') +
          '\n\nAttached files - read these from disk before you start:\n- /fixture/notes/cleanup-plan.md\n\nLook at each one above before continuing.'
      }
    },
    // A pasted screenshot, which the chat view shows as a thumbnail.
    {
      type: 'user',
      uuid: 'chat-you-3',
      timestamp: at(46.3),
      message: {
        role: 'user',
        content: [
          { type: 'text', text: 'This is the screen I mean.' },
          {
            type: 'image',
            source: {
              type: 'base64',
              media_type: 'image/png',
              data: 'iVBORw0KGgoAAAANSUhEUgAAAKAAAABkCAIAAACO1KzYAAABcklEQVR42u3dMUoDQRSA4beSSrC0MaUiqW0E7SStljZewMIThJTiCSy8QBrLpBVLIY038C4WCzLMQ1CQ7ES+rxp2u/l5ZJksbHcwPg7+rx1bIDAC06rRdzc+bm77xeHiKd99e7zoF2d3r/nu/WraL+aXL7a4xQn+qlutq7rVuqpbrWklcC5aXslFyyu5qMZ+gxGYPwycn6rKK/mpqrySn6o8Z7U4wWXR3LssmnuXRdUdXOeo0m8wAiMwgxjt7u3bBROMwAiMwAiMwAgsMAIjMNHoW5Wl65m/dX/k+WFqghEYgREYgQVm23VHk3O7YIIRGIERGIERmPjVv0knp1d2aljv66UJRmCBEZhwFo0JRmAERmCBEZhwFk1s+JzZBCOwwAhMOIvGBCMwAiOwwAhMOIsOZ8UmGIERGIHDWTQmGIERGIERGIERWGAERmDCV1diu79vYoIRGIERGIEFRmAERmAEJrxViQkWGIERGIERGIERmE80B0BVtrjphQAAAABJRU5ErkJggg=='
            }
          }
        ]
      }
    },
    said(
      46.2,
      'The merged ones can go with:\n\n```sh\ngit worktree remove ../wt-3\ngit branch -d fixture/branch-3\n```'
    ),
    said(
      46.1,
      'Report: https://example.com/report.\n\n| Branch | State |\n|---|---:|\n| [branch-3](https://example.com/pr/3) | merged |\n| branch-4 | open |'
    ),
    // Code pasted into a message, straight after the fence and indented, as
    // people type it: the chat view draws it as a code block.
    {
      type: 'user',
      uuid: 'chat-you-4',
      timestamp: at(46.05),
      message: {
        role: 'user',
        content:
          "```   case\n      when merged then 'remove'\n      else 'keep'\n   end as action\n```\ncan this be `simpler`?"
      }
    },
    said(
      46,
      'Should the cleanup also delete branches whose pull request was closed without merging, or only merged ones?'
    )
  ])
}

// Dropped files listed under a message: a screenshot that exists (the chat
// draws the picture), one that has gone and a text file (both stay chips).
// A 1x1 PNG, in the notes folder, referenced in place as a Finder drop is.
mkdirSync(join(fixtureRoot, 'notes'), { recursive: true })
const droppedPng = join(fixtureRoot, 'notes', 'dropped-screenshot.png')
writeFileSync(
  droppedPng,
  Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAKAAAABkCAIAAACO1KzYAAABcklEQVR42u3dMUoDQRSA4beSSrC0MaUiqW0E7SStljZewMIThJTiCSy8QBrLpBVLIY038C4WCzLMQ1CQ7ES+rxp2u/l5ZJksbHcwPg7+rx1bIDAC06rRdzc+bm77xeHiKd99e7zoF2d3r/nu/WraL+aXL7a4xQn+qlutq7rVuqpbrWklcC5aXslFyyu5qMZ+gxGYPwycn6rKK/mpqrySn6o8Z7U4wWXR3LssmnuXRdUdXOeo0m8wAiMwgxjt7u3bBROMwAiMwAiMwAgsMAIjMNHoW5Wl65m/dX/k+WFqghEYgREYgQVm23VHk3O7YIIRGIERGIERmPjVv0knp1d2aljv66UJRmCBEZhwFo0JRmAERmCBEZhwFk1s+JzZBCOwwAhMOIvGBCMwAiOwwAhMOIsOZ8UmGIERGIHDWTQmGIERGIERGIERWGAERmDCV1diu79vYoIRGIERGIEFRmAERmAEJrxViQkWGIERGIERGIERmE80B0BVtrjphQAAAABJRU5ErkJggg==',
    'base64'
  )
)
const droppedMsg = (text: string, files: string[]): Record<string, unknown> => ({
  type: 'user',
  uuid: 'dropped-you-1',
  timestamp: new Date(now - 20 * 60_000).toISOString(),
  message: {
    role: 'user',
    content: `${text}\n\nAttached files - read these from disk before you start:\n${files.map((f) => `- ${f}`).join('\n')}\n\nLook at each one above before continuing.`
  }
})
appendFileSync(
  join(cliProjectDir, 'fixture-done.jsonl'),
  JSON.stringify(
    droppedMsg('Here is the broken layout.', [
      droppedPng,
      join(fixtureRoot, 'notes', 'gone-screenshot.png'),
      join(fixtureRoot, 'notes', 'layout-notes.txt')
    ])
  ) + '\n'
)
writeFileSync(join(fixtureRoot, 'notes', 'layout-notes.txt'), 'header wraps at 900px\n')

// Recent tool calls for the grid's Activity lanes, which draw the last hour.
// Only tool calls and edits, appended: no words and no typed prompts, so what
// the chat view, the last-reply peek and "Suggest rules" read stays as it was.
// No `cwd`, so History's CLI list keeps its count.
for (const [sid, toolMinutes, editMinutes] of [
  ['fixture-working', [30, 27, 22, 18, 14, 9, 5, 2], [24, 11, 4]],
  ['fixture-ready', [40, 36, 33, 20], [34, 21]],
  ['fixture-idle', [50, 44, 41], [43]],
  ['fixture-done', [28, 25, 17, 16], [26]]
] as const) {
  const line = (min: number, name: string): string =>
    JSON.stringify({
      type: 'assistant',
      timestamp: new Date(now - min * 60_000).toISOString(),
      message: {
        role: 'assistant',
        content: [
          {
            type: 'tool_use',
            id: `toolu_lane_${min}`,
            name,
            input: name === 'Edit' ? { file_path: '/fixture/src/app.ts' } : { command: 'ls src' }
          }
        ]
      }
    })
  const lines = [
    ...toolMinutes.map((m) => line(m, 'Bash')),
    ...editMinutes.map((m) => line(m, 'Edit'))
  ]
  appendFileSync(join(cliProjectDir, `${sid}.jsonl`), lines.join('\n') + '\n')
}

// Richer activity for two lanes: a run of Reads 20 seconds apart (one stretch),
// a failed and then a passing check, and a commit, each with the result the
// transcript carries back; and two failed runs on the errored session. Tool
// calls and results only, so no words land in the chat view.
{
  const stamp = (min: number): string => new Date(now - min * 60_000).toISOString()
  const call = (min: number, id: string, name: string, input: Record<string, unknown>): string =>
    JSON.stringify({
      type: 'assistant',
      timestamp: stamp(min),
      message: { role: 'assistant', content: [{ type: 'tool_use', id, name, input }] }
    })
  const result = (min: number, id: string, text: string, isError: boolean): string =>
    JSON.stringify({
      type: 'user',
      timestamp: stamp(min),
      message: {
        role: 'user',
        content: [{ type: 'tool_result', tool_use_id: id, content: text, is_error: isError }]
      }
    })
  const working = [
    call(40, 'toolu_lane_r1', 'Read', { file_path: '/fixture/src/app.ts' }),
    result(39.9, 'toolu_lane_r1', 'ok', false),
    call(39.67, 'toolu_lane_r2', 'Grep', { pattern: 'startSession' }),
    result(39.6, 'toolu_lane_r2', 'ok', false),
    call(39.33, 'toolu_lane_r3', 'Read', { file_path: '/fixture/src/lib/util.ts' }),
    result(39.3, 'toolu_lane_r3', 'ok', false),
    call(20.5, 'toolu_lane_g1', 'Bash', { command: 'npm run gate' }),
    result(20, 'toolu_lane_g1', 'Exit code 1\nFAIL one check', true),
    call(16.5, 'toolu_lane_g2', 'Bash', { command: 'npm run gate' }),
    result(16.2, 'toolu_lane_g2', 'PASS', false),
    call(15.5, 'toolu_lane_c1', 'Bash', { command: 'git commit -m "Fix the check"' }),
    result(15.4, 'toolu_lane_c1', '[branch abc1234] Fix the check', false)
  ]
  appendFileSync(join(cliProjectDir, 'fixture-working.jsonl'), working.join('\n') + '\n')
  const errored = [
    call(12, 'toolu_lane_e1', 'Bash', { command: 'npm test' }),
    result(11.8, 'toolu_lane_e1', 'Exit code 1\nFAIL', true),
    call(10, 'toolu_lane_e2', 'Bash', { command: 'npm test' }),
    result(9.8, 'toolu_lane_e2', 'Exit code 1\nFAIL', true)
  ]
  appendFileSync(join(cliProjectDir, 'fixture-errored.jsonl'), errored.join('\n') + '\n')
}

// Claude's prompt history, for the Projects heat map: prompts typed in the
// project and its worktrees on a few days, and the history starting 60 days
// ago, so older squares read as "no data". Beside claude-projects, where the
// app looks for it when CR_CLAUDE_PROJECTS_DIR is set.
{
  const day = 24 * 3_600_000
  const prompt = (daysAgo: number, project: string): string =>
    JSON.stringify({ display: 'fixture prompt', timestamp: now - daysAgo * day, project })
  writeFileSync(
    join(fixtureRoot, 'claude-history.jsonl'),
    [
      prompt(60, join(fixtureRoot, 'elsewhere')),
      prompt(1, repoPath),
      prompt(1, repoPath),
      prompt(1, join(worktreeRoot, 'feature-working')),
      prompt(3, join(worktreeRoot, 'feature-waiting')),
      prompt(10, repoPath)
    ].join('\n') + '\n'
  )
}

console.log(`fixture: built at ${fixtureRoot}`)
console.log(`fixture: CR_SESSIONS_DIR=${sessionsDir}`)
console.log(`fixture: CR_CLAUDE_PROJECTS_DIR=${claudeProjectsDir}`)
