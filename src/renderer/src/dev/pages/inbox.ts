// Page checks: what used to be the Inbox. It is the chief's Updates now: ticket
// moves and pull request news in the Chief page's sidebar. Questions, failures
// and finished turns are in the queue, so they are not here.

import { api, wait, click, key, until, byText, $, $$, type Section } from './helpers'
import type { Harness } from './harness'

export function inbox(h: Harness): Section {
  const { ctx, check } = h
  return {
    // The section keeps its name, so it stays in its shard.
    name: 'Inbox',
    run: async () => {
      type Row = Record<string, unknown>
      const mk = (over: Row): Row => ({
        kind: 'finished',
        at: Date.now(),
        title: 'Row',
        detail: 'detail',
        sessionKey: null,
        sessionId: null,
        url: null,
        ticketKey: null,
        prNumber: null,
        read: false,
        cleared: false,
        ...over
      })
      const rows = (): HTMLElement[] => $$('[data-chief-update]')
      const ids = (): string[] => rows().map((r) => r.getAttribute('data-chief-update') ?? '')
      // The menu button carries the unread count.
      const menuCount = (): number =>
        Number($('.app-titlebar-menu-button')?.getAttribute('data-inbox-unread') ?? 0)

      await api.invoke('inbox:clearAll')
      const live =
        await api.invoke<Array<{ key: string; record: { id: string; title: string } | null }>>(
          'sessions:list'
        )
      const waiting = live.find((s) => s.record?.title === 'Waiting session')
      const now = Date.now()
      await api.invoke(
        'dev:inbox-seed',
        [
          mk({
            id: 'seed-q',
            kind: 'question',
            at: now - 1000,
            title: 'Waiting session',
            detail: 'Which table?',
            sessionKey: waiting?.key ?? null,
            sessionId: waiting?.record?.id ?? null
          }),
          mk({
            id: 'seed-pr',
            kind: 'pr',
            at: now - 2000,
            title: 'Fix the join',
            detail: 'Merged',
            url: 'https://github.com/example/fixture/pull/42',
            prNumber: 42
          }),
          mk({
            id: 'seed-t',
            kind: 'ticket',
            at: now - 3000,
            title: 'PROJ-101 A ticket',
            detail: 'Moved from To Do to In Review',
            ticketKey: 'PROJ-101'
          })
        ],
        null
      )
      await ctx.goTo('sessions')
      await until(() => $$('.sessions-row').length > 0, 6000)
      await check(
        'no Inbox tray or Inbox button anywhere: Updates is in the menu and on ⌘⇧I',
        !$('[data-inbox-tray]') &&
          !byText('.app-titlebar-no-drag .cr-segmented__option', 'Inbox') &&
          !$('[data-titlebar-count="inbox"]') &&
          Boolean($('[data-titlebar-need]'))
      )
      await until(() => menuCount() === 2, 3000)
      await check(
        'the menu counts unread updates only (a question is in the queue, not here)',
        menuCount() === 2,
        `menu says ${menuCount()}`
      )

      await key('i', ['meta', 'shift'])
      await check(
        '⌘⇧I opens the Chief page with Updates in its sidebar',
        await until(() => rows().length > 0, 4000),
        `rows ${rows().length}`
      )
      await check(
        'Updates lists ticket and pull request news, newest first, and not the question',
        ids().join(',') === 'seed-pr,seed-t',
        ids().join(',')
      )
      await check(
        'unread updates are marked',
        rows().every((r) => r.hasAttribute('data-unread')),
        rows()
          .map((r) => r.getAttribute('data-unread'))
          .join(',')
      )

      await click($('[data-chief-update="seed-t"]'))
      await check(
        'a ticket update opens its panel',
        await until(() => /PROJ-101/.test($('.backlog-drawer')?.textContent ?? ''), 3000),
        $('.backlog-drawer')?.textContent?.slice(0, 80) ?? 'no panel'
      )
      await key('Escape')
      await until(() => !$('.backlog-drawer'), 2000)
      await check(
        'opening it reads it, and the count drops',
        (await until(
          () => !$('[data-chief-update="seed-t"]')?.hasAttribute('data-unread'),
          3000
        )) && menuCount() === 1,
        `menu says ${menuCount()}`
      )

      await click($('[data-chief-update-clear="seed-pr"]'))
      await check(
        'the cross clears one update',
        await until(() => ids().join(',') === 'seed-t', 3000),
        ids().join(',')
      )
      await click($('[data-chief-updates-clear-all]'))
      await check(
        'Clear all empties them, and the section goes',
        await until(() => rows().length === 0 && !$('[data-chief-updates]'), 3000),
        `rows ${rows().length}`
      )

      // From the menu as well.
      await api.invoke(
        'dev:inbox-seed',
        [mk({ id: 'seed-t2', kind: 'ticket', title: 'PROJ-102 Another', ticketKey: 'PROJ-102' })],
        null
      )
      await ctx.goTo('home')
      await wait(300)
      await click($('.app-titlebar-menu-button'))
      await until(() => Boolean($('[data-menu-inbox]')), 2000)
      await check(
        'the menu item says Updates, with its count',
        /^Updates · 1 unread/.test($('[data-menu-inbox]')?.textContent ?? ''),
        $('[data-menu-inbox]')?.textContent ?? 'no item'
      )
      await click($('[data-menu-inbox]'))
      await check(
        'and opens the Chief page at Updates',
        await until(() => ids().join(',') === 'seed-t2', 4000),
        ids().join(',')
      )
      await api.invoke('inbox:clearAll')
    }
  }
}
