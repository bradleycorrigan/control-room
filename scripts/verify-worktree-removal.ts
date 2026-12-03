// Regression test: removing a worktree follows the `wtrm` shell function's
// steps, so it never leaves a folder behind without saying so.
//
// git drops its record of a worktree before it fails to delete the folder.
// Control Room used to run `git worktree remove` alone in three places, so a
// folder git couldn't delete stayed on disk, untracked, and nothing said so.
//
// Drives the real exec/git.ts against a throwaway repo (only 'electron' is
// stubbed, as in verify-local-only-changes.ts).
//
// Run: npm run verify:worktree-removal

import Module from 'node:module'
import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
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

const root = mkdtempSync(join(tmpdir(), 'cr-wt-removal-'))

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const originalLoad = (Module as any)._load
// eslint-disable-next-line @typescript-eslint/no-explicit-any
;(Module as any)._load = function (request: string, parent: unknown, isMain: boolean) {
  if (request === 'electron') return { app: { getPath: () => root, isPackaged: false } }
  return originalLoad.call(this, request, parent, isMain)
}

const git = (cwd: string, ...a: string[]): string =>
  execFileSync('git', ['-C', cwd, ...a], { encoding: 'utf8' })

async function main(): Promise<void> {
  const { removeWorktreeLikeWtrm } = await import('../src/main/exec/git')

  const repo = join(root, 'repo')
  mkdirSync(repo)
  git(root, 'init', '-q', '-b', 'main', repo)
  writeFileSync(join(repo, '.gitignore'), 'target/\ndbt_packages/\n')
  git(repo, 'add', '.gitignore')
  git(repo, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'init')
  const listed = (): string => git(repo, 'worktree', 'list', '--porcelain')

  // Build output and a stray untracked file, as dbt and a session leave them.
  const wt = join(root, 'wt')
  git(repo, 'worktree', 'add', '-q', '-b', 'feature', wt)
  mkdirSync(join(wt, 'target', 'compiled'), { recursive: true })
  writeFileSync(join(wt, 'target', 'compiled', 'model.sql'), 'select 1')
  mkdirSync(join(wt, 'dbt_packages', 'dbt_utils'), { recursive: true })
  writeFileSync(join(wt, 'dbt_packages', 'dbt_utils', 'x.sql'), 'select 1')
  writeFileSync(join(wt, 'scratch.txt'), 'notes')

  const removed = await removeWorktreeLikeWtrm(repo, wt)
  check(`a worktree full of build output removes (${removed.error ?? 'ok'})`, removed.ok)
  check('its folder is gone', !existsSync(wt))
  check('git no longer lists it', !listed().includes(wt))

  // A folder git can't delete: the failure has to say so and name the folder.
  const stuck = join(root, 'stuck')
  git(repo, 'worktree', 'add', '-q', '-b', 'stuck', stuck)
  mkdirSync(join(stuck, 'locked'))
  writeFileSync(join(stuck, 'locked', 'f'), 'x')
  chmodSync(join(stuck, 'locked'), 0o555)
  const failed = await removeWorktreeLikeWtrm(repo, stuck)
  check('a folder that survives is reported as a failure', !failed.ok)
  check(
    'and the message names the folder to delete by hand',
    (failed.error ?? '').includes('delete it by hand') && (failed.error ?? '').includes(stuck)
  )
  chmodSync(join(stuck, 'locked'), 0o755)

  // Run again on the leftover folder, git no longer knowing it: still says so.
  const again = await removeWorktreeLikeWtrm(repo, stuck)
  check(
    'a second try on an orphaned folder is not reported as success',
    !again.ok || !existsSync(stuck)
  )

  rmSync(root, { recursive: true, force: true })
  if (failures > 0) {
    console.error(`\nverify-worktree-removal: ${failures} failure(s)`)
    process.exit(1)
  }
  console.log('\nverify-worktree-removal: all checks passed')
}

void main()
