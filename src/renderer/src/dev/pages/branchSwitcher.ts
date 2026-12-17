// Page checks: the project checkout's Switch branch picker.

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
  type Section
} from './helpers'
import type { Harness } from './harness'

export function branchSwitcher(h: Harness): Section {
  const { ctx, check } = h
  return {
    name: 'Branch switcher',
    run: async () => {
      // The project folder steps off main; a stray worktree named "main" holds it.
      await api.invoke('dev:main-stray', 'off')
      const setup = await api.invoke<string>('dev:main-stray', 'on')
      await check('setup: a stray worktree holds main', setup === '', setup)
      if (setup !== '') return
      await ctx.goTo('home')
      await wait(300)
      await key('1', ['meta', 'shift'])
      await until(() => Boolean($('.projects-list-screen')), 3000)
      resetProjectPane()
      await click(byText('.project-row-name', 'fixture-project'))
      await until(() => Boolean($('.project-detail')), 8000)
      await until(() => Boolean($('[data-project-checkout]')), 10000)
      await click($('[data-project-checkout]'))
      await until(() => Boolean($('.git-tab')), 3000)
      await until(() => Boolean($('[data-git-switch-branch]')), 6000)

      const openPicker = async (): Promise<void> => {
        await click($('[data-git-switch-branch]'))
        await until(() => Boolean($('.backlog-picker-input')), 3000)
        await wait(150)
      }
      const options = (): HTMLElement[] => $$<HTMLElement>('.backlog-picker [role="option"]')
      const branchOfRoot = async (): Promise<string | null> =>
        (await api.invoke<{ branch: string | null } | null>('git:status', 'fixture-project'))
          ?.branch ?? null

      await openPicker()
      const input = $<HTMLInputElement>('.backlog-picker-input')
      await check(
        'the picker has a filter input, focused on open',
        Boolean(input) && document.activeElement === input,
        document.activeElement?.className ?? 'nothing'
      )
      await check(
        'main is first in the list',
        options()[0]?.getAttribute('data-value') === 'main',
        options()
          .slice(0, 3)
          .map((o) => o.getAttribute('data-value'))
          .join(', ')
      )
      await check(
        'main shows "in main" for the worktree holding it',
        /in main/.test(options()[0]?.textContent ?? ''),
        options()[0]?.textContent ?? ''
      )
      await check(
        'a session branch shows its session title, not hidden',
        options().some(
          (o) =>
            o.getAttribute('data-value') === 'fixture/working' &&
            /in Working session/.test(o.textContent ?? '')
        ),
        options()
          .map((o) => o.textContent)
          .join(' | ')
      )

      // A dirty holder: Busy, and nothing changes.
      await api.invoke('dev:main-stray', 'dirty')
      await click(options()[0])
      await check(
        'a held branch with changes shows Busy and offers Open in editor',
        (await until(() => /Busy: changes in main/.test($('.toast')?.textContent ?? ''), 3000)) &&
          Boolean(byText('.toast button', 'Open in editor')),
        $('.toast')?.textContent ?? 'no toast'
      )
      await wait(300)
      await check(
        'Busy changes nothing: the worktree keeps main, the folder stays off it',
        (await api.invoke<string>('dev:main-stray', 'branch')) === 'main' &&
          (await branchOfRoot()) !== 'main'
      )

      // A clean holder: one confirm, then it is freed and the folder lands on main.
      await api.invoke('dev:main-stray', 'clean')
      await openPicker()
      await typeText('mai')
      await wait(200)
      await check(
        'typing filters the list',
        options().length >= 1 &&
          options().length < 5 &&
          options()[0]?.getAttribute('data-value') === 'main',
        String(options().length)
      )
      await key('Enter')
      await until(() => /Free it and switch\?/.test($('.cr-confirm-body')?.textContent ?? ''), 3000)
      await check(
        'a clean holder asks once: "main is checked out in main. Free it and switch?"',
        /main is checked out in main\. Free it and switch\?/.test(
          $('.cr-confirm-body')?.textContent ?? ''
        ),
        $('.cr-confirm-body')?.textContent ?? 'no dialog'
      )
      await click(byText('.cr-confirm-actions button', 'Free it and switch'))
      // The folder has changes, so it asks to put them aside as well.
      if (
        await until(
          () => Boolean(byText('.cr-confirm-actions button', 'Put aside and switch')),
          2500
        )
      )
        await click(byText('.cr-confirm-actions button', 'Put aside and switch'))
      await check(
        'confirming frees the other worktree and the checkout ends on main',
        (await until(() => $$('.cr-confirm').length === 0, 3000)) &&
          (await waitFor(async () => (await branchOfRoot()) === 'main')) &&
          (await api.invoke<string>('dev:main-stray', 'branch')) === '',
        `root on ${await branchOfRoot()}`
      )

      // Leave the fixture as found: changes back, stray worktree gone.
      const stashes = await api.invoke<{ ref: string }[]>('git:stashList', 'fixture-project')
      for (const s of stashes) await api.invoke('git:stashPop', 'fixture-project', undefined, s.ref)
      await api.invoke('dev:main-stray', 'off')
    }
  }

  async function waitFor(cond: () => Promise<boolean>): Promise<boolean> {
    for (let i = 0; i < 30; i++) {
      if (await cond()) return true
      await wait(100)
    }
    return false
  }
}
