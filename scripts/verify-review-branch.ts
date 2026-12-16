// Review tab rules: which changed files count, and when a branch is "merged".
// Pure filter rules plus the real exec/reviewBranch.ts against a throwaway repo
// (only 'electron' is stubbed, as in verify-local-only-changes.ts).
//
// Run: npm run verify:review-branch

import Module from 'node:module'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

let failures = 0
function check(name: string, condition: boolean): void {
  if (condition) console.log(`  ok — ${name}`)
  else {
    console.error(`  FAIL — ${name}`)
    failures++
  }
}

const root = mkdtempSync(join(tmpdir(), 'cr-review-branch-'))
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const originalLoad = (Module as any)._load
// eslint-disable-next-line @typescript-eslint/no-explicit-any
;(Module as any)._load = function (request: string, parent: unknown, isMain: boolean) {
  if (request === 'electron') return { app: { getPath: () => root, isPackaged: false } }
  return originalLoad.call(this, request, parent, isMain)
}

const git = (cwd: string, ...a: string[]): string =>
  execFileSync('git', ['-C', cwd, '-c', 'user.email=t@t', '-c', 'user.name=t', ...a], {
    encoding: 'utf8'
  })

async function main(): Promise<void> {
  const { reviewKind } = await import('../src/main/exec/reviewFilter')
  check('a .p8 file is a key', reviewKind('omni_key.p8', true) === 'key')
  check('a tracked key file is still a key', reviewKind('a/id_rsa', false) === 'key')
  check('.env.local is a key', reviewKind('.env.local', true) === 'key')
  check('a credentials file is a key', reviewKind('my_credentials.json', true) === 'key')
  for (const p of [
    '.venv/',
    'prod-target/',
    'target/x.json',
    'logs/',
    'dbt_packages/',
    '.vscode/settings.json',
    'a/__pycache__/x.pyc'
  ])
    check(`untracked ${p} is junk`, reviewKind(p, true) === 'junk')
  check('a tracked file under build/ still counts', reviewKind('build/x.ts', false) === 'change')
  check('an untracked source file is new', reviewKind('src/helpers.js', true) === 'new')

  const { reviewBranchState, discardChanges } = await import('../src/main/exec/reviewBranch')
  const repo = join(root, 'repo')
  mkdirSync(repo)
  git(repo, 'init', '-q', '-b', 'main')
  writeFileSync(join(repo, 'a.txt'), 'one\n')
  git(repo, 'add', '-A')
  git(repo, 'commit', '-qm', 'init')
  // The remote's view of main is a local ref here.
  git(repo, 'update-ref', 'refs/remotes/origin/main', 'HEAD')

  const wt = join(root, 'wt')
  git(repo, 'worktree', 'add', '-q', '-b', 'fix', wt)
  const fresh = await reviewBranchState(wt, 'origin/main', 'fix', null)
  check('a fresh branch is not merged', !fresh.merged && fresh.ahead === 0)

  writeFileSync(join(wt, 'b.txt'), 'two\n')
  git(wt, 'add', '-A')
  git(wt, 'commit', '-qm', 'work')
  const ahead = await reviewBranchState(wt, 'origin/main', 'fix', null)
  check('a branch with a commit is ahead by one', !ahead.merged && ahead.ahead === 1)

  // Merge it on "origin": main moves past it, and the branch had been pushed.
  git(repo, 'merge', '-q', '--ff-only', 'fix')
  git(repo, 'commit', '-q', '--allow-empty', '-m', 'later')
  git(repo, 'update-ref', 'refs/remotes/origin/main', 'main')
  git(repo, 'update-ref', 'refs/remotes/origin/fix', 'fix')
  const merged = await reviewBranchState(wt, 'origin/main', 'fix', null)
  check('a pushed branch inside the default branch is merged', merged.merged && merged.ahead === 0)
  const viaPr = await reviewBranchState(wt, 'origin/main', 'fix', { state: 'MERGED', number: 519 })
  check('a merged pull request names its number', viaPr.merged && viaPr.mergedPr === 519)

  writeFileSync(join(wt, 'a.txt'), 'edited\n')
  writeFileSync(join(wt, 'scratch.txt'), 'new\n')
  const res = await discardChanges(wt, ['a.txt', 'scratch.txt', 'omni_key.p8'])
  check(
    'discard restores tracked files and deletes untracked ones',
    res.ok && git(wt, 'status', '--porcelain').trim() === ''
  )
}

main()
  .catch((e) => {
    console.error(e)
    failures++
  })
  .finally(() => {
    rmSync(root, { recursive: true, force: true })
    if (failures > 0) {
      console.error(`${failures} check(s) failed`)
      process.exit(1)
    }
    console.log('review branch checks passed')
  })
