// The branch view's git actions against a throwaway repo: discard (tracked,
// untracked file, untracked folder, key files refused), put aside and bring
// back, a branch's own commits, one commit's files and diff, and which branch
// a session clean-up deletes.
//
// Run: npx tsx scripts/verify-git-actions.ts

import Module from 'node:module'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

let failures = 0
function check(name: string, condition: boolean, detail = ''): void {
  if (condition) console.log(`  ok — ${name}`)
  else {
    console.error(`  FAIL — ${name}${detail ? ` (${detail})` : ''}`)
    failures++
  }
}

const root = mkdtempSync(join(tmpdir(), 'cr-git-actions-'))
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
  const { splitReviewFiles } = await import('../src/main/exec/reviewFilter')
  const keyOnly = splitReviewFiles([{ path: 'omni_key.p8', worktree: '?' }])
  check(
    'a folder with only a key file has no work for the Review tab',
    !keyOnly.hasWork && keyOnly.keyFiles.length === 1
  )
  const junkAndKey = splitReviewFiles([
    { path: 'omni_key.p8', worktree: '?' },
    { path: 'target/', worktree: '?' }
  ])
  check('key files plus junk still have no work', !junkAndKey.hasWork)
  const mixed = splitReviewFiles([
    { path: 'omni_key.p8', worktree: '?' },
    { path: 'src/a.ts', worktree: 'M' }
  ])
  check(
    'a key file beside a real change keeps the session and names the key file',
    mixed.hasWork && mixed.changes.length === 1 && mixed.keyFiles[0] === 'omni_key.p8'
  )
  const A = await import('../src/main/exec/gitActions')
  const { forceDeleteBranch, localBranchExists } = await import('../src/main/exec/git')

  const origin = join(root, 'origin.git')
  mkdirSync(origin)
  git(origin, 'init', '-q', '--bare', '-b', 'main')
  const repo = join(root, 'repo')
  mkdirSync(repo)
  git(root, 'init', '-q', '-b', 'main', repo)
  git(repo, 'remote', 'add', 'origin', origin)
  writeFileSync(join(repo, 'a.txt'), 'one\n')
  writeFileSync(join(repo, 'b.txt'), 'bee\n')
  git(repo, 'add', '.')
  commit(repo, 'first')
  writeFileSync(join(repo, 'a.txt'), 'one\ntwo\n')
  commit(repo, 'second on main')
  git(repo, 'push', '-q', 'origin', 'main')
  git(repo, 'fetch', '-q', 'origin')

  // ---- discard ----
  writeFileSync(join(repo, 'a.txt'), 'changed\n')
  git(repo, 'add', 'a.txt')
  writeFileSync(join(repo, 'new.txt'), 'new\n')
  mkdirSync(join(repo, 'scratch'))
  writeFileSync(join(repo, 'scratch', 'x.txt'), 'x\n')
  writeFileSync(join(repo, 'server.pem'), 'KEY\n')
  const r = await A.discardPaths(repo, ['a.txt', 'new.txt', 'scratch/', 'server.pem'])
  check('discard reports ok', r.ok, r.error)
  check(
    'a tracked file goes back to the last commit',
    readFileSync(join(repo, 'a.txt'), 'utf8') === 'one\ntwo\n'
  )
  check('and is no longer staged', git(repo, 'diff', '--cached', '--name-only') === '')
  check('an untracked file is deleted', !existsSync(join(repo, 'new.txt')))
  check('an untracked folder is cleaned', !existsSync(join(repo, 'scratch')))
  check(
    'a key file is left alone and reported',
    existsSync(join(repo, 'server.pem')) && r.skipped.includes('server.pem')
  )
  const bad = await A.discardPaths(repo, ['../outside.txt'])
  check('a path outside the folder is refused', !bad.ok)
  rmSync(join(repo, 'server.pem'))

  // ---- put aside ----
  writeFileSync(join(repo, 'b.txt'), 'bee changed\n')
  writeFileSync(join(repo, 'extra.txt'), 'extra\n')
  const put = await A.stashPut(repo, 'main · 16 Dec')
  check('put aside works', put.ok, put.error)
  check('the folder is clean afterwards', git(repo, 'status', '--porcelain') === '')
  let list = await A.stashList(repo)
  check(
    'the list has one entry with branch, message and 2 files',
    list.length === 1 &&
      list[0].branch === 'main' &&
      list[0].message === 'main · 16 Dec' &&
      list[0].files === 2,
    JSON.stringify(list)
  )
  const none = await A.stashPut(repo, 'again')
  void none
  // A clash: edit the same file differently, then bring back.
  writeFileSync(join(repo, 'b.txt'), 'other\n')
  commit(repo, 'clash')
  const clash = await A.stashPop(repo, list[0].ref)
  check(
    'a clash is reported plainly and keeps the stash',
    !clash.ok && clash.conflict === true && (await A.stashList(repo)).length === 1,
    JSON.stringify(clash)
  )
  git(repo, 'reset', '-q', '--hard')
  git(repo, 'clean', '-fdq')
  list = await A.stashList(repo)
  const dropped = await A.stashDrop(repo, list[0].ref)
  check('throw away drops it', dropped.ok && (await A.stashList(repo)).length === 0)
  check('a bad ref is refused', !(await A.stashDrop(repo, 'HEAD~1')).ok)
  writeFileSync(join(repo, 'b.txt'), 'again\n')
  await A.stashPut(repo, 'main · 17 Dec')
  const back = await A.stashPop(repo, (await A.stashList(repo))[0].ref)
  check(
    'bring back restores the change and removes the entry',
    back.ok &&
      readFileSync(join(repo, 'b.txt'), 'utf8') === 'again\n' &&
      (await A.stashList(repo)).length === 0
  )
  git(repo, 'reset', '-q', '--hard')

  // ---- own commits ----
  const onMain = await A.ownCommitsBase(repo, 'main')
  check('on the default branch there is no own range', onMain.onDefault && onMain.base === null)
  git(repo, 'push', '-q', 'origin', 'main')
  git(repo, 'fetch', '-q', 'origin')
  git(repo, 'switch', '-q', '-c', 'feat/x')
  const none0 = await A.ownCommitsBase(repo, 'main')
  check(
    'a fresh branch has the tip as base and no own commits',
    !none0.onDefault &&
      Boolean(none0.base) &&
      (await A.countCommits(repo, `${none0.base}..HEAD`)) === 0
  )
  writeFileSync(join(repo, 'c.txt'), 'c\n')
  git(repo, 'add', 'c.txt')
  commit(repo, 'own one')
  writeFileSync(join(repo, 'c.txt'), 'c2\n')
  commit(repo, 'own two')
  const own = await A.ownCommitsBase(repo, 'main')
  check("two own commits, none of main's", (await A.countCommits(repo, `${own.base}..HEAD`)) === 2)

  // ---- one commit ----
  const sha = git(repo, 'rev-parse', 'HEAD')
  const d = await A.commitDetail(repo, sha)
  check(
    'commit detail has subject, author and files',
    d?.subject === 'own two' &&
      d.authorName === 't' &&
      d.files.length === 1 &&
      d.files[0].path === 'c.txt' &&
      d.files[0].status === 'M',
    JSON.stringify(d)
  )
  const fd = await A.commitFileDiff(repo, sha, 'c.txt')
  check('commit file diff shows the change', fd.patch.includes('+c2'))
  check('a bad sha is refused', (await A.commitDetail(repo, '--output=x')) === null)

  // ---- clean-up branch ----
  const wt = join(root, 'wt')
  git(repo, 'worktree', 'add', '-q', '-b', 'start-here', wt, 'main')
  git(wt, 'switch', '-q', '-c', 'feat/real')
  const pick = await A.cleanupBranchFor(wt, 'start-here', 'origin/main')
  check(
    "clean-up uses the folder's real branch",
    pick.branch === 'feat/real' && !pick.error,
    JSON.stringify(pick)
  )
  git(wt, 'switch', '-q', 'main')
  const onDef = await A.cleanupBranchFor(wt, 'start-here', 'origin/main')
  check('a folder on the default branch is refused', Boolean(onDef.error))
  git(wt, 'switch', '-q', '--detach')
  const det = await A.cleanupBranchFor(wt, 'start-here', 'origin/main')
  check(
    'a detached folder removes the folder only',
    det.branch === null && det.detached && !det.error
  )
  const gonePick = await A.cleanupBranchFor(null, 'feat/real', 'origin/main')
  check('with no folder the recorded branch is used', gonePick.branch === 'feat/real')
  const del = await forceDeleteBranch(repo, 'feat/real')
  check(
    'the feature branch goes and main stays',
    del.ok &&
      !(await localBranchExists(repo, 'feat/real')) &&
      (await localBranchExists(repo, 'main'))
  )
}

main()
  .catch((e) => {
    console.error(e)
    failures++
  })
  .finally(() => {
    if (failures) {
      console.error(`${failures} check(s) failed`)
      process.exit(1)
    }
    console.log('all checks passed')
  })
