// The clean main worktree: made detached at origin's tip, moved forward when
// origin moves, left alone when it has changes (until told otherwise), and
// never listed among a project's worktrees.
//
// Drives the real exec/cleanMain.ts against a throwaway repo with a bare
// repo as origin (only 'electron' is stubbed, as in verify-worktree-removal.ts).
//
// Run: npm run verify:clean-main

import Module from 'node:module'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

let failures = 0
function check(name: string, condition: boolean): void {
  if (condition) {
    console.log(`  ok — ${name}`)
  } else {
    console.error(`  FAIL — ${name}`)
    failures++
  }
}

const root = mkdtempSync(join(tmpdir(), 'cr-clean-main-'))

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const originalLoad = (Module as any)._load
// eslint-disable-next-line @typescript-eslint/no-explicit-any
;(Module as any)._load = function (request: string, parent: unknown, isMain: boolean) {
  if (request === 'electron') return { app: { getPath: () => root, isPackaged: false } }
  return originalLoad.call(this, request, parent, isMain)
}

const git = (cwd: string, ...a: string[]): string =>
  execFileSync('git', ['-C', cwd, ...a], { encoding: 'utf8' }).trim()
const commit = (cwd: string, msg: string): void =>
  void git(cwd, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qam', msg)

async function main(): Promise<void> {
  const { updateCleanMain, mainStatus, cleanMainPath } = await import('../src/main/exec/cleanMain')
  const { listWorktrees } = await import('../src/main/exec/git')

  const origin = join(root, 'origin.git')
  mkdirSync(origin)
  git(origin, 'init', '-q', '--bare', '-b', 'main')
  const repo = join(root, 'repo')
  mkdirSync(repo)
  git(root, 'init', '-q', '-b', 'main', repo)
  git(repo, 'remote', 'add', 'origin', origin)
  writeFileSync(join(repo, 'a.txt'), 'one\n')
  git(repo, 'add', 'a.txt')
  commit(repo, 'first')
  git(repo, 'push', '-q', 'origin', 'main')
  git(repo, 'remote', 'set-head', 'origin', 'main')

  // The project folder is on a feature branch, and main is held by another
  // worktree: the case that makes `git switch main` impossible.
  git(repo, 'switch', '-q', '-c', 'feature')
  const holder = join(root, 'holder')
  git(repo, 'worktree', 'add', '-q', holder, 'main')

  const project = {
    id: 'p',
    name: 'p',
    repoPath: repo,
    worktreeRoot: `${repo}.worktrees`
  } as never
  const path = cleanMainPath(project)

  const made = await updateCleanMain(project)
  check(`the first update makes the worktree (${made.error ?? 'ok'})`, made.ok && existsSync(path))
  check('it is detached', git(path, 'rev-parse', '--abbrev-ref', 'HEAD') === 'HEAD')
  check(
    'it sits at origin/main',
    git(path, 'rev-parse', 'HEAD') === git(repo, 'rev-parse', 'origin/main')
  )
  check(
    'git does not list it for the project',
    !(await listWorktrees(repo)).some((w) => realpathSync(w.path) === realpathSync(path))
  )
  check(
    'but can when asked',
    (await listWorktrees(repo, { withCleanMain: true })).some(
      (w) => realpathSync(w.path) === realpathSync(path)
    )
  )

  // origin moves on (a push from somewhere else).
  const other = join(root, 'other')
  git(root, 'clone', '-q', origin, other)
  writeFileSync(join(other, 'a.txt'), 'two\n')
  commit(other, 'second')
  git(other, 'push', '-q', 'origin', 'main')

  const status = await mainStatus(project, () => null)
  check(`it says "up to date" before fetching (${status.words})`, status.words === 'up to date')
  check('and names the worktree that holds main', status.checkedOut?.path === realpathSync(holder))

  const moved = await updateCleanMain(project)
  check(
    'update moves it to the new tip',
    moved.ok && git(path, 'rev-parse', 'HEAD') === git(other, 'rev-parse', 'HEAD')
  )

  // Local changes stay put.
  writeFileSync(join(path, 'a.txt'), 'mine\n')
  writeFileSync(join(other, 'a.txt'), 'three\n')
  commit(other, 'third')
  git(other, 'push', '-q', 'origin', 'main')
  const dirty = await mainStatus(project, () => null)
  check(
    `a changed copy says so (${dirty.words})`,
    dirty.state === 'changed' && dirty.clean.changes === 1
  )
  const refused = await updateCleanMain(project)
  check('update refuses and reports the change count', !refused.ok && refused.changes === 1)
  check('and leaves the file alone', git(path, 'status', '--porcelain').includes('a.txt'))
  const anyway = await updateCleanMain(project, 'anyway')
  check(
    '"anyway" touches nothing',
    anyway.ok && git(path, 'status', '--porcelain').includes('a.txt')
  )
  const discarded = await updateCleanMain(project, 'discard')
  check(
    'discard drops the change and moves to the tip',
    discarded.ok &&
      git(path, 'status', '--porcelain') === '' &&
      git(path, 'rev-parse', 'HEAD') === git(other, 'rev-parse', 'HEAD')
  )

  rmSync(root, { recursive: true, force: true })
  if (failures > 0) {
    console.error(`\nverify-clean-main: ${failures} failure(s)`)
    process.exit(1)
  }
  console.log('\nverify-clean-main: all checks passed')
}

void main()
