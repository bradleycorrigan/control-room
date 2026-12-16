// Page checks: inbox.

import { api, wait, click, key, until, byText, $, $$, type Section } from './helpers'
import type { Harness } from './harness'

export function inbox(h: Harness): Section {
  const { ctx, check } = h
  // ---- Inbox ----
  return {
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
      const rowEls = (): HTMLElement[] => $$('[data-inbox-row]')
      const titles = (): string[] =>
        rowEls().map((r) => r.querySelector('.inbox-row-title')?.textContent?.trim() ?? '')
      const focused = (): string =>
        (document.activeElement as HTMLElement | null)
          ?.closest<HTMLElement>('[data-inbox-row]')
          ?.querySelector('.inbox-row-title')
          ?.textContent?.trim() ?? 'nothing'
      // The slot keeps its last number while it fades out, so zero means not visible.
      const tabCount = (): number =>
        Number($('.app-titlebar-menu-button')?.getAttribute('data-inbox-unread') ?? 0)
      const trayOpen = (): boolean => Boolean($('[data-inbox-tray]'))
      const openTray = async (): Promise<void> => {
        if (!trayOpen()) await key('i', ['meta', 'shift'])
        await until(trayOpen, 3000)
        await wait(200)
      }

      // Start empty, then seed one row of each kind and a "left an hour ago".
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
          }),
          mk({
            id: 'seed-old',
            kind: 'finished',
            at: now - 5 * 3600_000,
            title: 'Old finish',
            detail: 'Finished its turn',
            read: true
          })
        ],
        now - 3 * 3600_000
      )
      // The bell and the Inbox tab are gone; the Inbox is one button.
      await ctx.goTo('sessions')
      await until(() => $$('.sessions-row').length > 0, 6000)
      await check(
        'the title bar has no bell, no Inbox tab and no Inbox button: the Inbox is in the menu and on ⌘⇧I, and is not counted in "need you"',
        !$('[data-titlebar-count="unread"]') &&
          !$('.app-titlebar [aria-label="Unread sessions"]') &&
          !byText('.app-titlebar-no-drag .cr-segmented__option', 'Inbox') &&
          !$('[data-titlebar-count="inbox"]') &&
          Boolean($('[data-titlebar-need]'))
      )
      await until(() => tabCount() === 3, 3000)
      await check(
        'the Inbox count in the menu shows how many rows are unread',
        tabCount() === 3,
        `button says ${tabCount()}`
      )
      const behind = $('.sessions-row')
      await check('the tray is closed to start', !trayOpen())
      await openTray()
      await check(
        '⌘⇧I opens the tray over the current screen, which stays mounted',
        trayOpen() &&
          behind?.isConnected === true &&
          $$('.sessions-row').length > 0 &&
          /^Inbox/.test($('.inbox-tray-header')?.textContent ?? ''),
        `tray ${trayOpen()}, behind ${behind?.isConnected}`
      )
      {
        const r = $('[data-inbox-tray]')?.getBoundingClientRect()
        await check(
          'the tray sits at the right edge, under the title bar',
          Boolean(r) &&
            Math.abs(window.innerWidth - r!.right) <= 16 &&
            r!.top >= 56 &&
            r!.width <= 421,
          r ? `left ${r.left}, right ${r.right}, top ${r.top}, width ${r.width}` : 'no tray'
        )
      }
      await key('Escape')
      await check(
        'Escape closes the tray',
        await until(() => !trayOpen(), 2000),
        `tray ${trayOpen()}`
      )
      await openTray()
      await click($('.inbox-tray-controls button[aria-label="Close"]'))
      await check('the X closes the tray', await until(() => !trayOpen(), 2000))
      await openTray()
      await click($('.inbox-tray-scrim'))
      await check('a click outside closes the tray', await until(() => !trayOpen(), 2000))
      await check(
        'the screen behind is the same one after all that',
        behind?.isConnected === true,
        `${$$('.sessions-row').length} rows`
      )

      await ctx.goTo('home')
      await openTray()
      // Closing the tray above put the band away; leave again an hour ago.
      await api.invoke('dev:inbox-seed', [], now - 3 * 3600_000)
      await until(() => rowEls().length >= 4, 3000)

      await check(
        'the Inbox lists a row for each, newest first',
        titles().join('|') === 'Waiting session|Fix the join|PROJ-101 A ticket|Old finish',
        titles().join('|')
      )
      await check(
        'the Inbox button counts the rows not yet read',
        tabCount() === 3,
        `tab says ${tabCount()}; ${$('.cr-segmented__count')?.outerHTML ?? 'no count element'}`
      )
      await check(
        'unread rows are marked and the read one is not',
        rowEls().filter((r) => r.hasAttribute('data-unread')).length === 3 &&
          !rowEls()[3].hasAttribute('data-unread')
      )

      // The digest: what happened since you left, a line each.
      const digest = $('[data-inbox-digest]')
      await check(
        'after an hour away, a "Since" band counts what happened, and leaves out older rows',
        /^Since /.test(digest?.querySelector('.inbox-band-title')?.textContent ?? '') &&
          $$('[data-digest-line]')
            .map((l) => l.querySelector('span')?.textContent?.trim())
            .join('|') ===
            '1 asked a question|PR #42 merged|PROJ-101 moved from To Do to In Review',
        $$('[data-digest-line]')
          .map((l) => l.querySelector('span')?.textContent?.trim())
          .join('|')
      )
      await click($('[data-digest-line="seed-t"]'))
      await until(() => Boolean($('.backlog-drawer')), 3000)
      await check(
        'a digest line opens the thing: a ticket opens its panel',
        /PROJ-101/.test($('.backlog-drawer')?.textContent ?? ''),
        $('.backlog-drawer')?.textContent?.slice(0, 80) ?? 'no panel'
      )
      await key('Escape')
      await until(() => !$('.backlog-drawer'), 2000)
      await check(
        'opening it reads its row',
        (await until(() => !$('[data-inbox-row="seed-t"]')?.hasAttribute('data-unread'), 2000)) &&
          tabCount() === 2,
        `tab says ${tabCount()}`
      )
      // Opening a row closes the tray, which also puts the band away. Bring it back to test Dismiss.
      await check('opening a row closes the tray', !trayOpen())
      await openTray()
      await api.invoke('dev:inbox-seed', [], now - 3 * 3600_000)
      await until(() => Boolean($('[data-inbox-digest]')), 3000)
      await click($('.inbox-digest button[aria-label="Dismiss"]'))
      await check('Dismiss closes the band', await until(() => !$('[data-inbox-digest]'), 2000))

      // J, K, E, Enter
      ;(document.activeElement as HTMLElement | null)?.blur()
      await key('j')
      await check('J focuses the first row', focused() === 'Waiting session', focused())
      await key('j')
      await key('j')
      await check('J again moves down', focused() === 'PROJ-101 A ticket', focused())
      await key('k')
      await check('K moves up', focused() === 'Fix the join', focused())
      const before = tabCount()
      await key('e')
      await check(
        'E clears the focused row, focus moves to the next, and the count drops',
        (await until(() => !titles().includes('Fix the join'), 2000)) &&
          focused() === 'PROJ-101 A ticket' &&
          tabCount() === before - 1,
        `${titles().join('|')}; focus ${focused()}; tab ${tabCount()}`
      )
      // Clearing sticks across a reload of the list.
      const again = await api.invoke<{ items: { id: string }[] }>('inbox:get')
      await check(
        'a cleared row stays cleared',
        !again.items.some((i) => i.id === 'seed-pr'),
        again.items.map((i) => i.id).join(',')
      )
      ;(document.activeElement as HTMLElement | null)?.blur()
      await key('j')
      await key('Enter')
      await until(() => Boolean($('.cr-session-body > .session-detail')), 3000)
      await check(
        'Enter on a session row opens that session',
        /Waiting session/.test($('.session-detail-breadcrumb-title')?.textContent ?? ''),
        $('.session-detail-breadcrumb-title')?.textContent ?? 'no session open'
      )
      await ctx.goTo('home')
      await openTray()
      await check(
        'the session’s row is read once you have opened the session',
        await until(() => !$('[data-inbox-row="seed-q"]')?.hasAttribute('data-unread'), 2000)
      )

      // Opening a session by any route (its tab, a card) reads its rows: the
      // same acknowledge that clears its unread dot, not the row's own click.
      await api.invoke(
        'dev:inbox-seed',
        [
          mk({
            id: 'seed-q2',
            kind: 'question',
            at: Date.now(),
            title: 'Waiting session',
            detail: 'Another question',
            sessionKey: waiting?.key ?? null,
            sessionId: waiting?.record?.id ?? null
          })
        ],
        null
      )
      await check(
        'a new row starts unread',
        await until(
          () => $('[data-inbox-row="seed-q2"]')?.hasAttribute('data-unread') === true,
          2000
        )
      )
      await api.invoke('session:acknowledge', waiting?.key ?? '')
      await check(
        'acknowledging its session (opening it anywhere) reads the row',
        await until(
          () => $('[data-inbox-row="seed-q2"]')?.hasAttribute('data-unread') === false,
          2000
        )
      )

      // A real status change: the fixture's working session finishes its turn.
      await api.invoke('dev:set-fixture-status', 'working.json', 'idle')
      await check(
        'a session finishing its turn adds a row',
        await until(
          () =>
            $$('[data-inbox-kind="finished"]').some((r) =>
              /Working session/.test(r.textContent ?? '')
            ),
          6000
        ),
        titles().join('|')
      )
      await api.invoke('dev:set-fixture-status', 'working.json', 'busy')

      // Clear all
      await click(byText('.inbox-tray-controls button', 'Clear all'))
      await check(
        'Clear all empties the list and says so',
        (await until(() => rowEls().length === 0, 2000)) &&
          /Nothing new/.test($('[data-inbox-tray]')?.textContent ?? '') &&
          tabCount() === 0,
        `rows ${rowEls().length}; button ${tabCount()}; tray text ${$('[data-inbox-tray]')?.textContent?.slice(0, 120) ?? 'no tray'}`
      )

      // ⌘⇧I
      await ctx.goTo('home')
      await key('i', ['meta', 'shift'])
      await check('⌘⇧I opens the Inbox tray', await until(trayOpen, 2000))
      await key('i', ['meta', 'shift'])
      await check('⌘⇧I again closes it', await until(() => !trayOpen(), 2000))
      await api.invoke('inbox:clearAll')
    }
  }
}
