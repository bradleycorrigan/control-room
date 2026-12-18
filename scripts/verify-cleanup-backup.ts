// "Remove anyway" on a clean-up keeps a branch's commits before the branch is
// deleted: a tag cleanup-backup/<branch>, then -2, -3… when the name is taken.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { tagBranchBackup } from '../src/main/exec/git'

let failed = 0
const check = (name: string, ok: boolean, detail = ''): void => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  (${detail})`}`)
  if (!ok) failed++
}

const repo = mkdtempSync(join(tmpdir(), 'cr-backup-'))
const git = (...args: string[]): string =>
  execFileSync('git', ['-C', repo, ...args], {
    encoding: 'utf8',
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'Fixture',
      GIT_AUTHOR_EMAIL: 'fixture@example.com',
      GIT_COMMITTER_NAME: 'Fixture',
      GIT_COMMITTER_EMAIL: 'fixture@example.com'
    }
  }).trim()

async function main(): Promise<void> {
  git('init', '-q', '-b', 'main')
  writeFileSync(join(repo, 'a.txt'), 'one\n')
  git('add', '.')
  git('commit', '-qm', 'start')
  git('switch', '-qc', 'feat/unpushed', 'main')
  writeFileSync(join(repo, 'b.txt'), 'work\n')
  git('add', '.')
  git('commit', '-qm', 'work nobody pushed')
  const tip = git('rev-parse', 'HEAD')
  git('switch', '-q', 'main')

  const first = await tagBranchBackup(repo, 'feat/unpushed')
  check(
    'the backup tag is cleanup-backup/<branch> and points at the branch tip',
    first.ok &&
      first.tag === 'cleanup-backup/feat/unpushed' &&
      git('rev-parse', 'cleanup-backup/feat/unpushed^{commit}') === tip,
    JSON.stringify(first)
  )
  const second = await tagBranchBackup(repo, 'feat/unpushed')
  check(
    'a second backup of the same name gets -2, and the first is left alone',
    second.ok &&
      second.tag === 'cleanup-backup/feat/unpushed-2' &&
      git('rev-parse', 'cleanup-backup/feat/unpushed^{commit}') === tip,
    JSON.stringify(second)
  )
  git('branch', '-D', 'feat/unpushed')
  git('branch', 'feat/unpushed', 'cleanup-backup/feat/unpushed')
  check(
    'deleting the branch loses nothing: it comes back from the tag',
    git('rev-parse', 'feat/unpushed') === tip
  )
  const missing = await tagBranchBackup(repo, 'no/such-branch')
  check('a branch that does not exist is refused, not tagged', !missing.ok, JSON.stringify(missing))
}

main()
  .catch((err) => {
    console.log(`FAIL  threw: ${String(err)}`)
    failed++
  })
  .finally(() => {
    rmSync(repo, { recursive: true, force: true })
    if (failed > 0) {
      console.log(`\n${failed} failed`)
      process.exit(1)
    }
    console.log('\nall passed')
  })
