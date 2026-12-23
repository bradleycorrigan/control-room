// Page checks: git.

import { fileManager } from '../../lib/platform'
import {
  wait,
  click,
  key,
  until,
  byText,
  resetProjectPane,
  api,
  typeText,
  $,
  $$,
  clickProject,
  type Section
} from './helpers'
import type { Harness } from './harness'

export function gitTab(h: Harness): Section {
  const { ctx, check } = h
  // ---- Git tab: clean state, readable log, session branches ----
  return {
    name: 'Git tab',
    run: async () => {
      await ctx.goTo('home')
      await wait(300)
      await key('1', ['meta', 'shift'])
      await until(() => Boolean($('.projects-list-screen')), 3000)
      resetProjectPane()
      // The name, not the card's middle: that can land on a heatmap day.
      await click(
        $$('.project-row-name').find((el) => el.textContent?.trim() === 'fixture-project')
      )
      await until(() => Boolean($('.project-detail')), 8000)
      await until(() => Boolean($('[data-project-checkout]')), 10000)
      await click($('[data-project-checkout]'))
      await until(() => Boolean($('.git-tab')), 3000)
      // The project's own checkout has changes: both lists and the commit box.
      await until(() => $$('[data-git-file]').length > 0, 6000)
      await check(
        'a checkout with changes opens on Changes: ticked files, the commit box and a diff',
        $('[data-git-tab="changes"]')?.getAttribute('aria-selected') === 'true' &&
          $$('[data-git-file]').length > 0 &&
          $$('[data-git-file] input[type="checkbox"]').some(
            (c) => (c as HTMLInputElement).checked
          ) &&
          Boolean($('.git-tab-commit-message')) &&
          !$('.git-tab-clean'),
        $('.git-tab-status')?.textContent?.slice(0, 120) ?? 'no status'
      )
      await check(
        'the first changed file shows its diff beside the list, with line numbers',
        await until(() => $$('[data-git-diff] .diff-line').length > 0, 4000),
        $('[data-git-diff]')?.textContent?.slice(0, 120) ?? 'no diff pane'
      )
      // Ticking a file stages it, unticking unstages it: the commit button's count follows.
      const unticked = $$<HTMLInputElement>('[data-git-file] input[type="checkbox"]').find(
        (c) => !c.checked
      )
      if (unticked) {
        const path = unticked.closest('[data-git-file]')?.getAttribute('data-git-file') ?? ''
        unticked.click()
        await check(
          'ticking a file stages it',
          await until(
            () =>
              $<HTMLInputElement>(`[data-git-file="${path}"] input[type="checkbox"]`)?.checked ===
              true,
            4000
          ),
          path
        )
        $<HTMLInputElement>(`[data-git-file="${path}"] input[type="checkbox"]`)?.click()
        await until(
          () =>
            $<HTMLInputElement>(`[data-git-file="${path}"] input[type="checkbox"]`)?.checked ===
            false,
          4000
        )
      }
      // The list sits beside the checkout: the project's own first, then the
      // session branches in groups by what they need, quiet ones folded.
      await until(
        () => $$('[data-session-branch]').length > 0 || $$('[data-branch-group]').length > 0,
        6000
      )
      const groupIds = (): string[] =>
        $$('[data-branch-group]').map((g) => g.getAttribute('data-branch-group') ?? '')
      const order = ['changed', 'push', 'review', 'quiet', 'gone']
      await check(
        'the branch list sits beside the checkout, in groups by what each branch needs',
        Boolean($('.project-sidebar .git-branches')) &&
          Boolean($('.git-tab .git-tab-checkout')) &&
          groupIds().length > 0 &&
          groupIds().every((g, i, all) => i === 0 || order.indexOf(all[i - 1]) < order.indexOf(g)),
        groupIds().join(', ') || 'no groups'
      )
      const quietFold = (): HTMLElement | null =>
        $('[data-branch-group="quiet"] .git-branches-fold')
      if (quietFold()?.getAttribute('aria-expanded') === 'false') {
        const summary = $('[data-quiet-summary]')
        await check(
          'a folded Quiet group counts its branches by reason, with a Show button',
          /^(Merged \d+)?( · )?(Nothing new \d+)?\s*Show$/.test(
            (summary?.textContent ?? '').trim()
          ) && (summary?.textContent ?? '').trim() !== 'Show',
          summary?.textContent ?? 'no summary'
        )
        await click(summary?.querySelector<HTMLElement>('button') ?? null)
        await check(
          'Show opens the Quiet group',
          await until(() => quietFold()?.getAttribute('aria-expanded') === 'true', 1500)
        )
      }
      await check(
        'the selected branch row has no outline ring',
        $$<HTMLElement>('.git-tab-branch-item--current').every(
          (e) => !/\d+px/.test(getComputedStyle(e).boxShadow.replace(/rgba?\([^)]*\)/g, ''))
        )
      )
      // A session worktree with nothing changed collapses to one line.
      $('[data-session-branch="fixture/waiting"]')?.scrollIntoView({ block: 'center' })
      await click($('[data-session-branch="fixture/waiting"]'))
      await until(
        () =>
          ($('.git-tab-checkout')?.textContent ?? '').includes('fixture/waiting') &&
          !($('.git-tab-checkout')?.textContent ?? '').includes('Loading status'),
        5000
      )
      await check(
        'a clean checkout opens on its commits',
        $('[data-git-tab="commits"]')?.getAttribute('aria-selected') === 'true'
      )
      $('[data-git-tab="changes"]')?.scrollIntoView({ block: 'center' })
      await click($('[data-git-tab="changes"]'))
      await until(() => Boolean($('.git-tab-clean')), 5000)
      const statusText = $('.git-tab-status')?.textContent ?? ''
      await check(
        'a clean checkout says "Working tree clean" and has no Staged box or commit box',
        statusText.includes('Working tree clean') &&
          !$('.git-tab-file-group') &&
          !statusText.includes('Staged') &&
          !$('.git-tab-commit-message'),
        statusText.slice(0, 160)
      )
      $('[data-git-tab="commits"]')?.scrollIntoView({ block: 'center' })
      await click($('[data-git-tab="commits"]'))
      // This branch has no commits of its own: main's history sits folded below.
      await until(() => Boolean($('.git-tab-earlier-toggle')), 4000)
      await check(
        'a branch with no commits of its own says so, with main’s history folded under it',
        ($('[data-git-no-commits]')?.textContent ?? '') === 'No commits on this branch yet' &&
          /Earlier commits already on main\s*·\s*Show/.test(
            $('.git-tab-earlier-toggle')?.textContent ?? ''
          ) &&
          $$('.git-tab-day-heading').length === 0,
        $('.git-tab-log')?.textContent?.slice(0, 160) ?? 'no log'
      )
      await click($('.git-tab-earlier-toggle'))
      await until(() => $$('.git-tab-day-heading').length > 0, 4000)
      const headings = $$('.git-tab-day-heading').map((h) => h.textContent?.trim() ?? '')
      const tags = $$('.git-tab-tag').map((t) => t.textContent?.trim() ?? '')
      await check(
        'the commit log has day headings and a prefix tag, stripped from the message',
        headings.includes('Today') &&
          headings.length >= 3 &&
          tags.includes('feat(v2)') &&
          $$('.git-tab-commit-subject').some((s) => s.textContent === 'add the banner'),
        `${headings.join(', ')} | ${tags.join(', ')}`
      )
      await check(
        'each commit row has an avatar with initials',
        $$('.git-tab-avatar').length > 0 && $$('.git-tab-avatar').every((a) => a.textContent),
        `${$$('.git-tab-avatar').length} avatars`
      )
      await until(() => $$('.git-tab-branch-item').length > 0, 5000)
      await check(
        "session branches lists the fixture project's sessions",
        $$('.git-tab-branch-item').length > 0 &&
          $$('.git-tab-branch-name').some((n) => n.textContent?.includes('fixture/working')),
        $$('.git-tab-branch-name')
          .map((n) => n.textContent)
          .join(', ') || 'no rows'
      )
      // Picking a branch shows its checkout below: the list drives the checkout.
      const row = $$<HTMLElement>('.git-tab-branch-item').find((r) =>
        r.querySelector('.git-tab-branch-name')?.textContent?.includes('fixture/working')
      )
      await click(row ?? null)
      await check(
        'picking a session branch shows its checkout beside the list, marked as showing',
        await until(
          () =>
            Boolean(row?.classList.contains('git-tab-branch-item--current')) &&
            ($('.git-tab-checkout')?.textContent ?? '').includes('fixture/working'),
          4000
        ),
        $('.git-tab-checkout')?.textContent?.slice(0, 160) ?? 'no checkout box'
      )
      $('[data-git-tab="commits"]')?.scrollIntoView({ block: 'center' })
      await click($('[data-git-tab="commits"]'))
      await check(
        'the commit log names the checkout it belongs to',
        /Commits on/.test($('.git-tab-checkout .git-tab-log-heading')?.textContent ?? '')
      )
      // The filter finds a branch by its name or its session's title.
      const filterBox = $<HTMLInputElement>('.git-branches-filter')
      if (filterBox) {
        const proto = HTMLInputElement.prototype
        Object.getOwnPropertyDescriptor(proto, 'value')?.set?.call(filterBox, 'fixture/working')
        filterBox.dispatchEvent(new Event('input', { bubbles: true }))
      }
      await check(
        'the filter narrows the list to matching branches',
        await until(
          () =>
            $$('[data-session-branch]').length >= 1 &&
            $$('[data-session-branch]').every((r) =>
              (r.getAttribute('data-session-branch') ?? '').includes('fixture/working')
            ),
          2000
        ),
        $$('[data-session-branch]')
          .map((r) => r.getAttribute('data-session-branch'))
          .join(', ')
      )
      if (filterBox) {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(
          filterBox,
          ''
        )
        filterBox.dispatchEvent(new Event('input', { bubbles: true }))
      }
      // Graph: every branch on one timeline; picking a row goes back to the list on it.
      await click(byText('[aria-label="How to show branches"] .cr-segmented__option', 'Graph'))
      await until(() => Boolean($('.git-graph')), 3000)
      const graphRows = $$<HTMLElement>('[data-graph-branch]')
      if (graphRows.length === 0)
        await click(
          byText('.git-graph .git-tab-load-more', 'Show') ?? $('.git-graph .git-tab-load-more')
        )
      await until(() => $$('[data-graph-branch]').length > 0, 2000)
      const target = $$<HTMLElement>('[data-graph-branch]').find((r) =>
        (r.getAttribute('data-graph-branch') ?? '').includes('fixture/')
      )
      const targetBranch = target?.getAttribute('data-graph-branch') ?? ''
      await check(
        'Graph shows the branches as rows on a timeline, each with its line',
        Boolean(target) &&
          Boolean(target?.querySelector('.git-graph-line')) &&
          Boolean($('.git-graph-tick--now')),
        `${$$('[data-graph-branch]').length} rows`
      )
      await click(target ?? null)
      await check(
        'picking a row in the graph shows that branch in the list view',
        await until(
          () =>
            !$('.git-graph') &&
            ($('.git-tab-checkout')?.textContent ?? '').includes(targetBranch.replace(/^.*\//, '')),
          4000
        ),
        `${targetBranch}: ${$('.git-tab-checkout')?.textContent?.slice(0, 100) ?? 'no checkout'}`
      )
      // Back to the working branch for the open-session check below.
      await click($('[data-session-branch="fixture/working"]'))
      await until(
        () => ($('.git-tab-checkout')?.textContent ?? '').includes('fixture/working'),
        4000
      )
      await click(
        $('[data-session-branch="fixture/working"]')
          ?.closest('.git-branches-row')
          ?.querySelector<HTMLElement>('.git-tab-branch-open') ?? null
      )
      await check(
        'its open button opens the session',
        await until(() => Boolean($('.session-detail-header')), 6000),
        'no session header'
      )
    }
  }
}

export function gitTabCleanUp(h: Harness): Section {
  const { ctx, check } = h
  // ---- Git tab: gone folders, order, clean-up ----
  return {
    name: 'Git tab clean-up',
    run: async () => {
      await ctx.goTo('home')
      await wait(300)
      await key('1', ['meta', 'shift'])
      await until(() => Boolean($('.projects-list-screen')), 3000)
      resetProjectPane()
      await clickProject('fixture-project')
      await until(() => Boolean($('.project-detail')), 3000)
      await until(() => Boolean($('[data-project-checkout]')), 4000)
      await click($('[data-project-checkout]'))
      await until(() => Boolean($('.git-tab')), 3000)
      await until(() => $$('[data-branch-group]').length > 0, 6000)
      // Every group lists the most recently active branch first.
      const sortedGroups = $$('[data-branch-group]').every((g) => {
        const times = [...g.querySelectorAll('[data-last-active]')].map((r) =>
          Number(r.getAttribute('data-last-active'))
        )
        return times.every((t, i) => i === 0 || times[i - 1] >= t)
      })
      await check(
        'each group lists the most recently active branch first, with its age on the row',
        sortedGroups &&
          $$('[data-branch-when]').every((w) => /now$|\d[mhd]$/.test(w.textContent ?? '')),
        $$('[data-branch-when]')
          .map((w) => w.textContent)
          .join(', ')
      )
      // A branch whose folder is gone sits in its own group, not under Changed.
      const goneFold = $('[data-branch-group="gone"] .git-branches-fold')
      if (goneFold?.getAttribute('aria-expanded') === 'false') await click(goneFold)
      const goneRow = $('[data-branch-group="gone"] [data-session-branch="fixture/missing"]')
      await check(
        'a session whose folder is gone is under "Folder removed", not Changed',
        Boolean(goneRow) &&
          !$('[data-branch-group="changed"] [data-session-branch="fixture/missing"]') &&
          /folder removed/.test(goneRow?.textContent ?? ''),
        $$('[data-branch-group]')
          .map((g) => g.getAttribute('data-branch-group'))
          .join(', ')
      )
      await click(goneRow ?? null)
      await check(
        'clicking it shows its detail on the right and stays on this screen',
        await until(() => Boolean($('[data-git-gone]')), 3000),
        $('.git-tab-checkout')?.textContent?.slice(0, 120) ?? 'no detail'
      )
      await check(
        'the detail says the folder was removed and the branch is still here',
        ($('[data-git-gone]')?.textContent ?? '').includes(
          "This session's folder was removed. The branch fixture/missing is still here."
        ) &&
          Boolean($('.project-detail')) &&
          !$('.session-detail-header') &&
          byText('.git-checkout-actions button', 'Open session') !== undefined &&
          byText('.git-checkout-actions button', 'Delete branch') !== undefined,
        $('.git-tab-checkout')?.textContent?.slice(0, 160) ?? 'no detail'
      )
      // The project's own checkout: untracked folders keep their name, and there is no Clean up.
      await until(() => Boolean($('[data-project-checkout]')), 4000)
      await click($('[data-project-checkout]'))
      await until(() => $$('[data-git-file]').length > 0, 5000)
      const folderRow = $('[data-git-file="prod-target/"]')
      await check(
        'an untracked folder shows its name with a trailing slash',
        Boolean(folderRow) &&
          (folderRow?.querySelector('.git-changes-base')?.textContent ?? '') === 'prod-target/',
        $$('[data-git-file]')
          .map((r) => r.getAttribute('data-git-file'))
          .join(', ')
      )
      await check(
        'the project checkout offers Switch branch…',
        Boolean(byText('.git-checkout-actions button', 'Switch branch…')),
        $('.git-checkout-actions')?.textContent ?? ''
      )
      await check(
        'the project checkout has no Clean up',
        !$('[data-git-cleanup-button]') &&
          !$('[data-project-checkout]')?.closest('li')?.querySelector('[data-row-cleanup]'),
        $('.git-checkout-actions')?.textContent ?? ''
      )
      // Clean up on a worktree with an unsaved change: the confirm says exactly what goes.
      const readme = await api.invoke<{ ok: boolean; content?: string }>(
        'files:read',
        'fixture-project',
        'fixture-rec-idle',
        'README.md'
      )
      await api.invoke(
        'files:write',
        'fixture-project',
        'fixture-rec-idle',
        'README.md',
        `${readme.content ?? ''}clean-up check\n`
      )
      // The idle branch now has a change, so it may sit in either group.
      await wait(300)
      for (const fold of $$('.git-branches-fold')) {
        if (fold.getAttribute('aria-expanded') === 'false') await click(fold)
      }
      $('[data-session-branch="fixture/idle"]')?.scrollIntoView({ block: 'center' })
      await click($('[data-session-branch="fixture/idle"]'))
      await until(
        () =>
          ($('.git-tab-checkout')?.textContent ?? '').includes('fixture/idle') &&
          Boolean($('[data-git-cleanup-button]')),
        4000
      )
      await click($('[data-git-cleanup-button]'))
      await until(() => Boolean($('[data-cleanup-choice]')), 4000)
      const choiceText = $('[data-cleanup-choice]')?.textContent ?? ''
      // The fixture folders hold a key file: the dialog names it, offers Reveal in
      // Finder and See changes, and offers neither put aside nor discard.
      await check(
        'Clean up with a key file in the folder names the file and says to move it out first',
        /A key file is still in the folder: move it out first\./.test(choiceText) &&
          $$('[data-cleanup-file]').some((f) => /omni_key\.p8/.test(f.textContent ?? '')) &&
          Boolean(byText('[data-cleanup-choice] button', `Show in ${fileManager}`)) &&
          Boolean($('[data-cleanup-see]')) &&
          !$('[data-cleanup-aside]') &&
          !$('[data-cleanup-discard]') &&
          // A key file blocks Remove anyway too: it is never stashed or deleted.
          !$('[data-cleanup-force]'),
        choiceText
      )
      await key('Escape')
      await until(() => !$('[data-cleanup-choice]'), 2000)
      await api.invoke(
        'files:write',
        'fixture-project',
        'fixture-rec-idle',
        'README.md',
        readme.content ?? ''
      )
      await check(
        'cancelling leaves the row in place',
        Boolean($('[data-session-branch="fixture/idle"]')) && !$('[data-git-cleanup]')
      )
      // Delete the branch of the gone row: the row goes.
      await click($('[data-branch-group="gone"] [data-session-branch="fixture/missing"]'))
      await until(() => Boolean($('[data-git-gone]')), 3000)
      await click($('[data-git-cleanup-button]'))
      await until(() => Boolean($('[data-git-cleanup]')), 4000)
      await click(byText('.cr-confirm-actions button', 'Delete branch'))
      await check(
        'confirming removes the row and shows the project checkout again',
        await until(
          () =>
            !$('[data-session-branch="fixture/missing"]') &&
            $('[data-project-checkout]')?.getAttribute('aria-current') === 'true',
          6000
        ),
        $$('[data-session-branch]')
          .map((r) => r.getAttribute('data-session-branch'))
          .join(', ')
      )
    }
  }
}

export function gitTabActions(h: Harness): Section {
  const { ctx, check } = h
  // ---- Git tab: discard, put aside, edit in place, open a commit ----
  return {
    name: 'Git tab actions',
    run: async () => {
      await ctx.goTo('home')
      await wait(300)
      await key('1', ['meta', 'shift'])
      await until(() => Boolean($('.projects-list-screen')), 3000)
      resetProjectPane()
      await clickProject('fixture-project')
      await until(() => Boolean($('.project-detail')), 3000)
      await until(() => Boolean($('[data-project-checkout]')), 4000)
      await click($('[data-project-checkout]'))
      await until(() => Boolean($('.git-tab')), 3000)
      await until(() => $$('[data-branch-group]').length > 0, 6000)
      const openFolds = async (): Promise<void> => {
        for (const fold of $$('.git-branches-fold')) {
          if (fold.getAttribute('aria-expanded') === 'false') await click(fold)
        }
      }
      // Picks a branch row, after showing the project checkout so the tab reads git afresh.
      const pick = async (branch: string): Promise<void> => {
        // The rail stays scrolled from the last pick: bring the checkout row back first.
        $('[data-project-checkout]')?.scrollIntoView({ block: 'center' })
        await wait(100)
        await click($('[data-project-checkout]'))
        await until(() => $$('[data-git-file]').length > 0, 5000)
        await openFolds()
        $(`[data-session-branch="${branch}"]`)?.scrollIntoView({ block: 'center' })
        await click($(`[data-session-branch="${branch}"]`))
        await until(
          () =>
            ($('.git-tab-checkout')?.textContent ?? '').includes(branch) &&
            !($('.git-tab-checkout')?.textContent ?? '').includes('Loading status'),
          5000
        )
        await wait(300)
      }
      const confirmButton = (word: string): HTMLElement | undefined =>
        $$<HTMLElement>('.cr-confirm-actions button').find((b) =>
          (b.textContent ?? '').trim().startsWith(word)
        )
      const write = (session: string, path: string, text: string): Promise<unknown> =>
        api.invoke('files:write', 'fixture-project', session, path, text)
      const read = (session: string, path: string): Promise<{ ok: boolean; content?: string }> =>
        api.invoke('files:read', 'fixture-project', session, path)

      // ---- A branch's own commits, and opening one ----
      await pick('fixture/working')
      await click($('[data-git-tab="commits"]'))
      await until(() => $$('[data-git-commit]').length > 0, 4000)
      const own = (): HTMLElement[] =>
        $$<HTMLElement>('[data-git-commit]').filter((c) => !c.closest('[data-git-earlier]'))
      await check(
        'the Commits tab counts the branch’s own commits and lists only those',
        /Commits\s*2/.test($('[data-git-tab="commits"]')?.textContent ?? '') &&
          own().length === 2 &&
          $$('[data-git-commit]').length === 2,
        `${$('[data-git-tab="commits"]')?.textContent} | ${own().length} own of ${$$('[data-git-commit]').length}`
      )
      await check(
        'main’s history is folded under them',
        /Earlier commits already on main\s*·\s*Show/.test(
          $('.git-tab-earlier-toggle')?.textContent ?? ''
        )
      )
      const firstSha = own()[0]?.getAttribute('data-git-commit') ?? ''
      await click(own()[0].querySelector('.git-tab-commit-subject'))
      await check(
        'clicking a commit opens it: message, author, short hash, its files and a diff',
        (await until(() => Boolean($('[data-git-commit-open]')), 3000)) &&
          (await until(() => $$('[data-git-commit-file]').length > 0, 3000)) &&
          (await until(() => $$('[data-git-commit-open] .diff-line').length > 0, 3000)) &&
          ($('.git-commit-meta')?.textContent ?? '').includes(firstSha.slice(0, 7)) &&
          ($('.git-commit-subject')?.textContent ?? '').length > 0,
        $('[data-git-commit-open]')?.textContent?.slice(0, 160) ?? 'not open'
      )
      const openedSubject = $('.git-commit-subject')?.textContent ?? ''
      await key('j')
      await check(
        'J steps to the next commit while one is open',
        await until(() => ($('.git-commit-subject')?.textContent ?? '') !== openedSubject, 3000),
        $('.git-commit-subject')?.textContent ?? ''
      )
      await key('Escape')
      await check(
        'Esc goes back to the list',
        await until(() => !$('[data-git-commit-open]') && $$('[data-git-commit]').length > 0, 2000)
      )

      // ---- Discard ----
      const readme = (await read('fixture-rec-waiting', 'README.md')).content ?? ''
      await write('fixture-rec-waiting', 'README.md', `${readme}discard check\n`)
      await write('fixture-rec-waiting', 'zz-scratch.txt', 'scratch\n')
      await pick('fixture/waiting')
      await click($('[data-git-tab="changes"]'))
      await until(() => $$('[data-git-file]').length === 2, 4000)
      await check(
        'each changed file has a discard icon on its row',
        Boolean($('[data-git-discard-file="README.md"]')) &&
          Boolean($('[data-git-discard-file="zz-scratch.txt"]')),
        $$('[data-git-file]')
          .map((r) => r.getAttribute('data-git-file'))
          .join(', ')
      )
      await click($('[data-git-file="zz-scratch.txt"] .git-changes-file-name'))
      await until(
        () => ($('[data-git-diff-head]')?.textContent ?? '').includes('zz-scratch.txt'),
        3000
      )
      await click($('[data-git-discard-selected]'))
      await until(() => Boolean($('[data-git-discard-confirm]')), 3000)
      await check(
        'discarding a file git does not track says it cannot be got back',
        ($('[data-git-discard-confirm]')?.textContent ?? '').includes(
          "Delete zz-scratch.txt? It isn't in git, so it can't be got back."
        ),
        $('[data-git-discard-confirm]')?.textContent ?? ''
      )
      await click(byText('.cr-confirm-actions button', 'Cancel'))
      await check(
        'Cancel leaves the file',
        Boolean($('[data-git-file="zz-scratch.txt"]')) &&
          (await read('fixture-rec-waiting', 'zz-scratch.txt')).ok
      )
      await click($('[data-git-discard-file="README.md"]'))
      await until(() => Boolean($('[data-git-discard-confirm]')), 3000)
      await check(
        'discarding a tracked file says it goes back to the last commit',
        ($('[data-git-discard-confirm]')?.textContent ?? '').includes(
          'Discard your changes to README.md? This puts it back as it was at the last commit.'
        ),
        $('[data-git-discard-confirm]')?.textContent ?? ''
      )
      await click(confirmButton('Discard changes') ?? null)
      await check(
        'confirming puts README.md back as it was',
        (await until(() => !$('[data-git-file="README.md"]'), 4000)) &&
          (await read('fixture-rec-waiting', 'README.md')).content === readme
      )
      // Tick the scratch file: Discard 1 sits beside Commit.
      await click($('[data-git-file="zz-scratch.txt"] input[type="checkbox"]'))
      await until(() => Boolean($('[data-git-discard-ticked]')), 3000)
      await check(
        'with files ticked, "Discard 1" sits beside Commit',
        ($('[data-git-discard-ticked]')?.textContent ?? '').trim() === 'Discard 1' &&
          Boolean($('.git-tab-commit-actions .git-tab-commit-button'))
      )
      await click($('[data-git-discard-ticked]'))
      await until(() => Boolean($('[data-git-discard-confirm]')), 3000)
      await click(confirmButton('Delete') ?? null)
      await check(
        'Discard 1 deletes the ticked file and leaves the checkout clean',
        (await until(() => Boolean($('.git-tab-clean')), 4000)) &&
          !(await read('fixture-rec-waiting', 'zz-scratch.txt')).ok,
        $('.git-tab-status')?.textContent?.slice(0, 120) ?? ''
      )

      // ---- Put aside, bring back, throw away ----
      await write('fixture-rec-waiting', 'README.md', `${readme}put aside check\n`)
      await pick('fixture/waiting')
      await until(() => $$('[data-git-file]').length === 1, 4000)
      const putAside = $('[data-git-put-aside]')
      await check(
        'Put aside explains itself on hover',
        putAside?.getAttribute('title') ===
          'Saves your changes away and makes the folder clean. Bring them back any time. (git stash)',
        putAside?.getAttribute('title') ?? 'no button'
      )
      await click(putAside)
      await check(
        'Put aside makes the folder clean and lists the entry',
        (await until(() => Boolean($('.git-tab-clean')), 4000)) &&
          (await until(() => $$('[data-git-stash]').length === 1, 3000)) &&
          /^Put aside 1/.test($('.git-stashes-heading')?.textContent ?? '') &&
          ($('[data-git-stash]')?.textContent ?? '').includes('fixture/waiting') &&
          (await read('fixture-rec-waiting', 'README.md')).content === readme,
        $('[data-git-stashes]')?.textContent ?? 'no list'
      )
      await click($('[data-git-stash-pop]'))
      await check(
        'Bring back restores the change and removes the entry',
        (await until(() => $$('[data-git-file]').length === 1 && !$('[data-git-stash]'), 4000)) &&
          ((await read('fixture-rec-waiting', 'README.md')).content ?? '').endsWith(
            'put aside check\n'
          )
      )
      await click($('[data-git-put-aside]'))
      await until(() => $$('[data-git-stash]').length === 1, 4000)
      await click($('[data-git-stash-drop]'))
      await until(() => Boolean(confirmButton('Throw away')), 3000)
      await click(confirmButton('Throw away') ?? null)
      await check(
        'Throw away asks first, then deletes the entry for good',
        (await until(() => !$('[data-git-stash]'), 4000)) &&
          (await read('fixture-rec-waiting', 'README.md')).content === readme
      )

      // ---- Edit in place ----
      await write('fixture-rec-waiting', 'README.md', `${readme}edit check\n`)
      await pick('fixture/waiting')
      await until(() => $$('[data-git-file]').length === 1, 4000)
      await until(() => $$('[data-git-diff] .diff-line').length > 0, 4000)
      await check(
        'a changed text file offers Edit beside the diff',
        Boolean($('[data-git-edit-toggle]'))
      )
      await click($('[data-git-edit-toggle]'))
      await check(
        'Edit swaps the diff for the editor on the current file',
        (await until(() => Boolean($('[data-git-editor] .cm-editor')), 4000)) &&
          !$('[data-git-diff] .git-diff') &&
          Boolean($('[data-git-edit-save]')) &&
          Boolean($('[data-git-edit-cancel]'))
      )
      await click($('[data-git-editor] .cm-content'))
      await key('End', ['meta'])
      await typeText('saved from the diff')
      await key('s', ['meta'])
      await check(
        '⌘S saves through the guarded writer and the diff comes back with the change',
        (await until(
          () =>
            !$('[data-git-editor]') &&
            $$('[data-git-diff] .diff-add').some((l) =>
              (l.textContent ?? '').includes('saved from the diff')
            ),
          5000
        )) &&
          ((await read('fixture-rec-waiting', 'README.md')).content ?? '').includes(
            'saved from the diff'
          ),
        $('[data-git-diff]')?.textContent?.slice(0, 160) ?? ''
      )
      await check(
        'after Save the editor says the change is in the folder and not committed, with a Commit action that focuses the commit box',
        /Saved to the folder · not committed/.test($('[data-git-saved-note]')?.textContent ?? '') &&
          (await (async () => {
            await click($('[data-git-saved-commit]'))
            return (
              (await until(
                () => document.activeElement === $('textarea.git-tab-commit-message'),
                2000
              )) === true
            )
          })()),
        $('[data-git-diff-head]')?.textContent ?? 'no head'
      )
      await click($('[data-git-edit-toggle]'))
      await until(() => Boolean($('[data-git-editor]')), 3000)
      await click($('[data-git-edit-cancel]'))
      await check(
        'Cancel goes back to the diff',
        await until(() => !$('[data-git-editor]') && Boolean($('[data-git-diff] .git-diff')), 3000)
      )
      // Clean up the scratch edit with the header's Discard.
      await click($('[data-git-discard-selected]'))
      await until(() => Boolean($('[data-git-discard-confirm]')), 3000)
      await click(confirmButton('Discard changes') ?? null)
      await check(
        'the header’s Discard puts the file back, leaving the fixture as it was',
        (await until(() => Boolean($('.git-tab-clean')), 4000)) &&
          (await read('fixture-rec-waiting', 'README.md')).content === readme
      )

      // ---- Key files are never touched ----
      await pick('fixture/idle')
      await until(() => $$('[data-git-file]').length > 0, 4000)
      const keyRow = $('[data-git-file="omni_key.p8"]')
      await check(
        'a key file shows a lock, with no tick box and no discard',
        Boolean(keyRow?.querySelector('[data-git-locked]')) &&
          !keyRow?.querySelector('input[type="checkbox"]') &&
          !keyRow?.querySelector('[data-git-discard-file]') &&
          (keyRow?.querySelector('[data-git-locked]')?.getAttribute('title') ?? '') ===
            "Control Room won't change key files",
        keyRow?.outerHTML.slice(0, 200) ?? 'no key row'
      )
      await click(keyRow?.querySelector('.git-changes-file-name') ?? null)
      await check(
        'picking it says so in place of the diff, and offers no Discard',
        (await until(() => Boolean($('[data-git-locked-note]')), 3000)) &&
          ($('[data-git-locked-note]')?.textContent ?? '').includes(
            "Control Room won't change key files"
          ) &&
          !$('[data-git-discard-selected]') &&
          !$('[data-git-edit-toggle]')
      )
      await click($('[data-project-checkout]'))
      await until(() => Boolean($('.git-tab')), 3000)
    }
  }
}

export function seeChanges(h: Harness): Section {
  const { openSessionByTitle, ctx, check } = h
  // ---- See changes: every way in lands on the branch ----
  return {
    name: 'See changes',
    run: async () => {
      const onBranch = (branch: string): boolean =>
        Boolean($('.git-tab')) &&
        $(`[data-session-branch="${branch}"]`)?.getAttribute('aria-current') === 'true'
      // The session header.
      await openSessionByTitle('Idle session')
      await click($('[aria-label="See changes"]'))
      await check(
        'See changes in the session header lands on its branch in Projects',
        await until(() => onBranch('fixture/idle'), 8000),
        $('.project-detail')?.textContent?.slice(0, 100) ?? 'no project page'
      )
      // The session's menu in the Sessions list.
      await ctx.goTo('sessions')
      await wait(500)
      const menu = (): HTMLElement | null => $('[aria-label="Working session actions"]')
      await until(() => Boolean(menu()), 6000)
      await click(menu())
      await until(() => Boolean(byText('[role="menuitem"]', 'See changes')), 2000)
      await click(byText('[role="menuitem"]', 'See changes'))
      await check(
        'See changes in a Sessions row menu lands on that branch',
        await until(() => onBranch('fixture/working'), 8000),
        $('.project-detail')?.textContent?.slice(0, 100) ?? 'no project page'
      )
      // The command palette's actions on a session.
      await ctx.goTo('home')
      await wait(400)
      await key('k', ['meta'])
      await until(() => Boolean($('.command-palette-input')), 3000)
      await typeText('Idle session')
      await until(
        () => /Idle session/.test($('.command-palette-list [role="option"]')?.textContent ?? ''),
        4000
      )
      await key('k', ['meta'])
      await until(() => Boolean($('[data-palette-actions]')), 2000)
      await check(
        'the palette has See changes on a session, and no Review',
        Boolean($('[data-palette-action="changes"]')) && !$('[data-palette-action="review"]'),
        $('[data-palette-actions]')?.textContent ?? 'no actions'
      )
      await click($('[data-palette-action="changes"]'))
      await check(
        'See changes in the palette lands on that branch',
        await until(() => onBranch('fixture/idle'), 8000),
        $('.project-detail')?.textContent?.slice(0, 100) ?? 'no project page'
      )
      // Leave no session tabs open, and the project page closed.
      await click($('[aria-label="Back to projects"]'))
      await ctx.goTo('sessions')
      for (let i = 0; i < 4 && $('[aria-label="Close tab"]'); i++) {
        await click($('[aria-label="Close tab"]'))
        await wait(200)
      }
    }
  }
}

export function prOtherRepo(h: Harness): Section {
  const { openSessionByTitle, ctx, check } = h
  // ---- Ship ticks ----
  return {
    name: 'Pull requests opened in another repo',
    run: async () => {
      // The Working session's agent opened a PR in example/other-repo. Its
      // own branch has nothing to ship, so the header is the only place
      // that PR can show: as a chip naming the other repo, opening on click.
      await openSessionByTitle('Working session')
      await until(() => Boolean($('.session-detail-header')), 6000)
      // Two PRs: one "2 PRs" dropdown, a row each with number, repo and a
      // one-word state; with no word from GitHub that word says so.
      const prFolder = (): HTMLElement | undefined =>
        $$<HTMLElement>('.session-detail-status-row .cr-pill-folder').find((el) =>
          /PRs/.test(el.textContent ?? '')
        )
      await until(() => Boolean(prFolder()), 6000)
      await click(prFolder())
      await until(() => $$('[role="menuitem"]').length > 0, 2000)
      const prRows = $$<HTMLElement>('[role="menuitem"]').map((el) =>
        (el.textContent ?? '').replace(/\s+/g, ' ').trim()
      )
      await check(
        'two PRs fold into one "2 PRs" popover: repo, number, title and a lowercase state each',
        prFolder()?.textContent?.trim() === '2 PRs' &&
          prRows.length === 2 &&
          /^other-repo #7 .*unknown/.test(prRows[0]) &&
          /^other-repo #8 .*unknown/.test(prRows[1]),
        `${prFolder()?.textContent} → ${prRows.join(' | ')} | status row: ${$('.session-detail-status-row')?.textContent ?? 'none'}`
      )
      // A row opens that PR's card: no commits to review (they're in the
      // other repo's checkout), just its checks, review and what to do next.
      await click($$<HTMLElement>('[role="menuitem"]')[0])
      await until(() => Boolean($('[data-pr-card="7"]')), 3000)
      await check(
        'a row opens a card about that PR, named with its repo',
        ($('[data-pr-card]')?.getAttribute('aria-label') ?? '').includes('other-repo #7') &&
          Boolean(byText('[data-pr-card] button', 'Open on GitHub')),
        $('[data-pr-card]')?.textContent?.slice(0, 200) ?? 'no card'
      )
      // PR #7 has a conflict and a failing check: no Merge, the fix button and the reason.
      await until(() => /check failed/.test($('[data-pr-status]')?.textContent ?? ''), 6000)
      const conflictStatus = $('[data-pr-status]')?.textContent?.replace(/\s+/g, ' ') ?? ''
      await check(
        'a PR with a conflict says so, with a failed check and changes requested, and offers no Merge',
        /1 check failed/.test(conflictStatus) &&
          /changes requested/.test(conflictStatus) &&
          /conflicts/.test(conflictStatus) &&
          !byText('[data-pr-card] button', 'Merge') &&
          $('[data-pr-main]')?.getAttribute('data-pr-main') === 'fix',
        conflictStatus
      )
      // With two, the card has a tab each: the other is one click away.
      const tabs = (): HTMLElement[] => $$<HTMLElement>('[data-pr-tabs] button')
      await check(
        'with two PRs the card has a tab for each',
        tabs().length === 2 &&
          /#7/.test(tabs()[0]?.textContent ?? '') &&
          /#8/.test(tabs()[1]?.textContent ?? ''),
        tabs()
          .map((t) => t.textContent)
          .join(' | ') || 'no tabs'
      )
      await click(tabs()[1])
      await check(
        'a tab switches the card to that PR',
        await until(() => Boolean($('[data-pr-card="8"]')), 3000),
        $('[data-pr-card]')?.getAttribute('data-pr-card') ?? 'no card'
      )
      await key('Escape')
      await check('Escape closes the PR card', await until(() => !$('[data-pr-card]'), 2000))
      // Pages the agent published with the Artifact tool sit after the PRs;
      // an asset it uploaded doesn't count. Past two they fold into one
      // "N artifacts" pill, newest first, each row opening its page with
      // its other actions as icons.
      {
        const folder = (): HTMLElement | undefined =>
          $$<HTMLElement>('.session-detail-status-row .cr-pill-folder').find((el) =>
            /artifacts/.test(el.textContent ?? '')
          )
        await until(() => Boolean(folder()), 4000)
        await check(
          'three artifacts fold into one pill, and the asset is not one of them',
          folder()?.textContent?.trim() === '3 artifacts' &&
            !$('.session-detail-status-row .cr-artifact-chip:not(.cr-pill-folder)'),
          $$<HTMLElement>('.session-detail-status-row .cr-artifact-chip')
            .map((el) => el.textContent)
            .join(' | ') || 'no artifact pill'
        )
        await click(folder())
        await until(() => $$('.cr-pill-folder-row').length > 0, 2000)
        const rows = $$<HTMLElement>('.cr-pill-folder-row')
        await check(
          'the list is newest first, each row with Copy link',
          rows
            .map((r) => r.querySelector('.cr-pill-folder-main')?.textContent?.trim())
            .join('|') === 'Gap report|Churn plan|Funnel report' &&
            rows.every((r) => Boolean(r.querySelector('[aria-label="Copy link"]'))),
          rows.map((r) => r.textContent).join(' | ')
        )
        await click(rows[0].querySelector('[aria-label="Copy link"]'))
        await check(
          'a row copies its link',
          await until(() => /Link copied/.test(document.body.textContent ?? ''), 3000)
        )
      }
      // Squeezed, the status row wraps to a second line: no pill runs past
      // the column into the header's buttons, and none wraps its own text.
      {
        const column = $('.session-detail-breadcrumb-column')
        const prevWidth = column?.style.maxWidth ?? ''
        if (column) column.style.maxWidth = '260px'
        await wait(100)
        const edge = column?.getBoundingClientRect().right ?? 0
        const pills = $$<HTMLElement>('.session-detail-status-row > *')
        const bad = pills.filter((el) => {
          const r = el.getBoundingClientRect()
          return r.right > edge + 1 || r.height > 30
        })
        await check(
          'a squeezed status row wraps: every pill stays one line and inside the column',
          pills.length >= 3 && bad.length === 0,
          bad
            .map((el) => `${el.textContent} ${Math.round(el.getBoundingClientRect().height)}px`)
            .join(', ') || `${pills.length} pills`
        )
        if (column) column.style.maxWidth = prevWidth
      }
      await click($('[aria-label="Close tab"]'))
      await wait(300)

      // The Sessions list has room for one PR per session: the first as a
      // chip, then "+1" for the other, named in its tooltip.
      await ctx.goTo('sessions')
      const row = (): HTMLElement | undefined =>
        $$<HTMLElement>('.sessions-row, .session-card').find((el) =>
          (el.textContent ?? '').includes('Working session')
        )
      await until(() => Boolean(row()?.querySelector('.cr-pr-chip-more')), 6000)
      const more = row()?.querySelector('.cr-pr-chip-more')
      await check(
        'a session with two PRs shows one chip and "+1" in the Sessions list',
        row()?.querySelectorAll('.cr-pr-chip').length === 1 &&
          (row()?.querySelector('.cr-pr-chip')?.textContent ?? '').includes('PR #7') &&
          more?.textContent === '+1' &&
          (more?.getAttribute('title') ?? '').includes('PR #8'),
        row()
          ? `chips: ${[...row()!.querySelectorAll('.cr-pr-chip')].map((c) => c.textContent).join(' | ')}; more: "${more?.textContent ?? 'none'}" title "${more?.getAttribute('title') ?? ''}"`
          : 'no Working session in the list'
      )

      // In grid view a card's PRs sit on the right edge, ticket or no
      // ticket, never in the ticket's place on the left.
      await click($('.sessions-view-option[aria-label="Grid view"]'))
      const card = (): HTMLElement | null =>
        $('.session-card[data-record-id="fixture-rec-working"]')
      await until(() => Boolean(card()?.querySelector('.cr-pr-chip-more')), 6000)
      const bottom = card()?.querySelector('.session-card-bottom')?.getBoundingClientRect()
      const end = card()?.querySelector('.cr-pr-chip-more')?.getBoundingClientRect()
      const firstChip = card()?.querySelector('.cr-pr-chip')?.getBoundingClientRect()
      await check(
        "a card's PRs sit on the right, packed together, with no ticket on the left",
        Boolean(bottom && end && firstChip) &&
          Math.abs(bottom!.right - end!.right) <= 2 &&
          end!.left - firstChip!.right <= 8 &&
          firstChip!.left > bottom!.left + bottom!.width / 3,
        bottom && end && firstChip
          ? `row ${bottom.left}-${bottom.right}; chip ${firstChip.left}-${firstChip.right}; +1 ${end.left}-${end.right}`
          : `cards: ${$$('.session-card').length}; ids: ${$$('.session-card')
              .map((c) => c.getAttribute('data-record-id'))
              .join(
                ','
              )}; working card: ${card()?.querySelector('.session-card-bottom')?.outerHTML.slice(0, 300) ?? 'none'}`
      )
      // A chip opens its session with that PR's panel, every option in it,
      // not GitHub.
      await click(card()?.querySelector('.cr-pr-chip'))
      await check(
        "a PR chip on a card opens the session with that PR's card",
        await until(
          () =>
            Boolean($('[data-pr-card="7"]')) &&
            /Working session/.test($('.session-detail-breadcrumb-title')?.textContent ?? ''),
          4000
        ),
        `card: ${Boolean($('[data-pr-card]'))}; open: ${$('.session-detail-breadcrumb-title')?.textContent ?? 'no session'}`
      )
      await key('Escape')
      await until(() => !$('[data-pr-card]'), 2000)
      await click($('[aria-label="Close tab"]'))
      await wait(300)
      await ctx.goTo('sessions')
      await wait(300)
      await click($('[aria-label="List view"]'))
    }
  }
}

export function pullRequestCard(h: Harness): Section {
  const { openSessionByTitle, ctx, check } = h
  // ---- The pull request card in the branch view: merge, clean up, tick today's line ----
  return {
    name: 'Pull request card',
    run: async () => {
      const DATE = (() => {
        const d = new Date()
        const p = (n: number): string => String(n).padStart(2, '0')
        return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
      })()
      const before = await api.invoke<{ lines: unknown[]; notes: string }>('days:get', DATE)
      await api.invoke('days:save', DATE, {
        ...before,
        lines: [
          ...before.lines,
          {
            id: 'pr-card-line',
            text: 'Retry failed payments',
            done: false,
            sessionIds: ['fixture-rec-done'],
            createdAt: Date.now()
          }
        ]
      })
      try {
        // Done session's branch has #43: approved and every check green.
        await openSessionByTitle('Done session')
        await click($('[aria-label="See changes"]'))
        await until(() => Boolean($('[data-pr-card="43"]')), 10000)
        await until(() => Boolean($('[data-pr-main]')), 8000)
        const card = (): HTMLElement | null => $('[data-git-pr-card]')
        await check(
          'the branch view opens with the PR card above Changes and Commits',
          Boolean(card()) &&
            Boolean($('.git-checkout-tabs')) &&
            Boolean(
              card()!.compareDocumentPosition($('.git-checkout-tabs')!) &
              Node.DOCUMENT_POSITION_FOLLOWING
            ),
          card()?.textContent?.slice(0, 120) ?? 'no card'
        )
        await check(
          'an approved PR with every check green has Merge as its one main button',
          $('[data-pr-main]')?.getAttribute('data-pr-main') === 'merge' &&
            /Squash and merge/.test($('[data-pr-main]')?.textContent ?? '') &&
            /4 passed/.test($('[data-pr-status]')?.textContent ?? '') &&
            /approved/.test($('[data-pr-status]')?.textContent ?? ''),
          $('[data-pr-status]')?.textContent ?? 'no status'
        )
        await check(
          'the old Open pull request button is gone: the card has Open on GitHub',
          !byText('.git-checkout-actions button', 'Open pull request') &&
            Boolean(byText('[data-pr-card] button', 'Open on GitHub'))
        )
        await check(
          'the card shows the description, the commits and files line and a lowercase state',
          (await until(() => Boolean($('[data-pr-body]')), 6000)) &&
            /3 commits · 7 files, \+48 −6/.test($('[data-pr-files]')?.textContent ?? '') &&
            $('[data-pr-state]')?.textContent === 'open',
          $('[data-pr-card]')?.textContent?.slice(0, 200) ?? 'no card'
        )
        await click($('[data-pr-main="merge"]'))
        await until(() => /Squash and merge #43\?/.test(document.body.textContent ?? ''), 3000)
        await check(
          'Merge asks once, naming the method',
          /Squash and merge #43\?/.test($('[role="dialog"]')?.textContent ?? ''),
          $('[role="dialog"]')?.textContent ?? 'no dialog'
        )
        await click(byText('[role="dialog"] button', 'Squash and merge'))
        await check(
          'after merging the card says Merged and offers Clean up',
          (await until(() => Boolean($('[data-pr-cleanup]')), 5000)) &&
            $('[data-pr-state]')?.getAttribute('data-pr-state') === 'merged',
          $('[data-pr-card]')?.textContent?.slice(0, 200) ?? 'no card'
        )
        const after = await api.invoke<{ lines: Array<{ id: string; done: boolean }> }>(
          'days:get',
          DATE
        )
        await check(
          "merging ticks the linked line on today's list",
          after.lines.find((l) => l.id === 'pr-card-line')?.done === true,
          JSON.stringify(after.lines.map((l) => [l.id, l.done]))
        )
        await check(
          'Clean up asks first, as the branch list does',
          await (async () => {
            await click($('[data-pr-cleanup]'))
            const asked = await until(
              () =>
                /Clean up this session\?|Delete this branch\?/.test(
                  document.body.textContent ?? ''
                ),
              4000
            )
            await key('Escape')
            return asked
          })()
        )
      } finally {
        await api.invoke('days:save', DATE, before)
        await click($('[aria-label="Back to projects"]'))
        await ctx.goTo('sessions')
        for (let i = 0; i < 4 && $('[aria-label="Close tab"]'); i++) {
          await click($('[aria-label="Close tab"]'))
          await wait(200)
        }
      }
    }
  }
}
