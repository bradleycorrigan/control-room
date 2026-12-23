// Page checks: palette.

import { keyName } from '../../lib/platform'
import {
  wait,
  input,
  click,
  key,
  typeText,
  until,
  api,
  byText,
  pickFromTitleMenu,
  $,
  $$,
  type Section
} from './helpers'
import type { Harness } from './harness'

export function paletteSearch(h: Harness): Section {
  const { ctx, check } = h
  // ---- Command palette: filters, preview, launchpad, asking the chief, actions ----
  return {
    name: 'Command palette search',
    run: async () => {
      await ctx.goTo('home')
      await wait(400)
      const openPalette = async (): Promise<void> => {
        await key('k', ['meta'])
        await until(() => Boolean($('.command-palette-input')))
      }
      const closePalette = async (): Promise<void> => {
        for (let i = 0; i < 4 && $('.command-palette-input'); i++) await key('Escape')
      }
      const chips = (): string[] =>
        $$('[data-palette-chip]').map((c) => c.textContent?.trim() ?? '')
      const activeChip = (): string =>
        $('[data-palette-chip][aria-selected="true"]')?.getAttribute('data-palette-chip') ?? ''

      // Before typing: Needs you cards, then recents.
      await openPalette()
      await check(
        'an empty palette shows Needs you with the waiting session as a card',
        Boolean(
          $$('[data-palette-section="needs"] .command-palette-card').find((c) =>
            (c.textContent ?? '').includes('Waiting session')
          )
        ) && Boolean($('[data-palette-section="recent"] .command-palette-item')),
        $$('.command-palette-heading')
          .map((h) => h.textContent?.trim())
          .join(', ')
      )
      await check(
        'the launchpad has no preview pane and no chips',
        !$('[data-palette-preview]') && !$('[data-palette-chip]')
      )
      await key('ArrowRight')
      await check(
        'arrow keys move through the cards',
        Boolean($('.command-palette-card.command-palette-item-highlighted')) ||
          $$('.command-palette-card').length < 2
      )
      await closePalette()

      // Filter chips with counts; Tab cycles them; a click filters.
      await openPalette()
      await typeText('session')
      await until(() => chips().length > 1, 3000)
      await check(
        'chips show a count for each kind that has results',
        chips().length > 1 &&
          chips().every((c) => /[0-9]$/.test(c)) &&
          chips()[0].startsWith('All'),
        chips().join(' | ')
      )
      const first = activeChip()
      await key('Tab')
      const second = activeChip()
      await key('Tab', ['shift'])
      await check(
        'Tab moves to the next filter and Shift-Tab back',
        first === 'all' && second !== 'all' && activeChip() === 'all',
        `${first} -> ${second} -> ${activeChip()}`
      )
      {
        await click($<HTMLElement>('[data-palette-chip="sessions"]'))
        await check(
          'clicking Sessions leaves only sessions',
          await until(
            () =>
              !$('[data-palette-section="commands"]') &&
              Boolean($('[data-palette-section="sessions"], [data-palette-section="tabs"]')),
            2000
          ),
          $$('.command-palette-heading')
            .map((h) => h.textContent?.trim())
            .join(', ')
        )
      }
      await closePalette()

      // The preview of the selected session.
      await openPalette()
      await typeText('Waiting session')
      await until(
        () =>
          ($('.command-palette-item-highlighted')?.textContent ?? '').includes('Waiting session'),
        3000
      )
      await check(
        'the preview shows the selected session’s status',
        await until(
          () =>
            ($('[data-palette-preview="session"]')?.textContent ?? '').includes('needs an answer'),
          3000
        ),
        $('[data-palette-preview]')?.textContent ?? 'no preview'
      )
      await check(
        'and Claude’s last message',
        await until(() => ($('[data-palette-last-reply]')?.textContent ?? '').length > 20, 4000),
        $('[data-palette-preview]')?.textContent ?? 'no preview'
      )

      // ⌘K on a result: its actions; Esc closes them first, then the palette.
      await key('k', ['meta'])
      await check(
        '⌘K on a result opens its actions',
        (await until(() => Boolean($('[data-palette-actions]')), 2000)) &&
          Boolean($('[data-palette-action="open"]')),
        $('[data-palette-actions]')?.textContent ?? 'no actions'
      )
      await key('Escape')
      await check(
        'Esc closes the actions and keeps the palette',
        !$('[data-palette-actions]') && Boolean($('.command-palette-input'))
      )
      await key('Escape')
      await check(
        'a second Esc closes the palette',
        await until(() => !$('.command-palette-input'), 2000)
      )

      // A question shows the Ask row first; Enter shows the answer in the row.
      await openPalette()
      await typeText('which sessions need me?')
      await until(() => Boolean($('[data-palette-ask]')), 2000)
      const firstOption = $('.command-palette-list [role="option"]')
      await check(
        'a question puts “Ask the chief” first',
        Boolean(firstOption?.hasAttribute('data-palette-ask')) &&
          (firstOption?.textContent ?? '').startsWith('Ask the chief'),
        firstOption?.textContent ?? 'no rows'
      )
      await key('Enter')
      await check(
        'Enter shows the chief’s answer in the same row',
        await until(
          () =>
            ($('[data-palette-ask-answer="done"]')?.textContent ?? '').includes('Fixture chief'),
          15000
        ),
        $('[data-palette-ask]')?.textContent ?? 'no ask row'
      )
      await check('the palette stays open with the answer', Boolean($('.command-palette-input')))
      {
        const answerEl = $('[data-palette-ask-answer="done"]')
        await check(
          'the answer is Markdown: bold, a list and code drawn, no raw marks, no session numbers',
          Boolean(answerEl?.querySelector('strong')) &&
            (answerEl?.querySelectorAll('li').length ?? 0) >= 2 &&
            Boolean(answerEl?.querySelector('code')) &&
            !(answerEl?.textContent ?? '').includes('**') &&
            !(answerEl?.textContent ?? '').includes('`') &&
            !/\(\d+\)|session \d+/i.test(answerEl?.textContent ?? ''),
          answerEl?.innerHTML ?? 'no answer'
        )
        const titleLink = $('[data-palette-ask-answer="done"] [data-chief-session-chip]')
        await check('a session title in the answer is a link', Boolean(titleLink))
        await click(titleLink)
        await check(
          'clicking it opens that session',
          await until(() => Boolean($('.session-detail-header')), 4000),
          $('.command-palette-input') ? 'palette still open' : 'no session header'
        )
      }
    }
  }
}

export function paletteAndTitleBar(h: Harness): Section {
  const { ctx, check } = h
  // ---- Command palette, and the lighter title bar ----
  return {
    name: 'Command palette and title bar',
    run: async () => {
      await ctx.goTo('home')
      await wait(400)
      {
        // Outline icons stay outlines. An icon prop once passed fill={undefined},
        // which overrode the icon set's fill="none" and filled the inbox tray black.
        const solid = $$('svg.lucide').filter((svg) => {
          const fill = svg.getAttribute('fill')
          return fill !== 'none' && fill !== 'currentColor'
        })
        await check(
          'every icon on screen is an outline unless it is meant to be filled',
          solid.length === 0,
          solid
            .map((svg) => svg.getAttribute('class') ?? 'svg')
            .slice(0, 4)
            .join(', ')
        )
      }
      {
        // The running count is every live agent, not only those mid-turn: it
        // once read "No active sessions" while several waited on you.
        const list = (await api.invoke('sessions:list')) as Array<{ status: string }>
        const want = list.filter((s) => !['stopped', 'missing', 'shell'].includes(s.status)).length
        const shown = Number(
          $$('[aria-label="Primary view"] button')
            .find((b) => /^Sessions/.test(b.textContent ?? ''))
            ?.textContent?.replace(/\D/g, '') || '0'
        )
        await check(
          'the Sessions tab counts every running session, not only working ones',
          want > list.filter((s) => s.status === 'working').length && shown === want,
          `shown ${shown}, running ${want}, statuses ${list.map((s) => s.status).join(',')}`
        )
      }
      const heads = (): string[] =>
        $$('.command-palette-heading').map((h) => h.textContent?.trim() ?? '')
      const openPalette = async (): Promise<void> => {
        await key('k', ['meta'])
        await until(() => Boolean($('.command-palette-input')))
      }
      const closePalette = async (): Promise<void> => {
        for (let i = 0; i < 3 && $('.command-palette-input'); i++) await key('Escape')
      }

      await openPalette()
      await check(
        'before you type the palette is a launchpad: Needs you, recent sessions, things to do',
        heads().includes('Needs you') &&
          heads().includes('Recent sessions') &&
          heads().includes('Do something'),
        heads().join(', ')
      )
      await typeText('s')
      await check(
        'typing groups results under headings',
        heads().includes('Commands') &&
          (heads().includes('Sessions') || heads().includes('Open tabs')),
        heads().join(', ')
      )
      await closePalette()
      await openPalette()
      {
        const item = byText('.command-palette-item-label', 'New session')?.closest(
          '.command-palette-item'
        )
        await check(
          'a command shows its shortcut as key chips on the right',
          JSON.stringify(
            [...(item?.querySelectorAll('.command-palette-key') ?? [])].map((k) => k.textContent)
          ) === JSON.stringify([keyName('⌘'), 'N'])
        )
      }
      await typeText('sess')
      await check(
        'the matched characters are emphasised in the label',
        byText('.command-palette-item-label', 'New session')
          ?.querySelector('.command-palette-match')
          ?.textContent?.toLowerCase() === 'sess'
      )
      await closePalette()

      // A PR number finds the session that opened it, and says why.
      await openPalette()
      await typeText('#8')
      {
        const found = await until(() =>
          $$('.command-palette-item').some(
            (i) =>
              (i.textContent ?? '').includes('Working session') &&
              (i.textContent ?? '').includes('PR #8')
          )
        )
        await check(
          'typing a PR number finds the session that opened it, with "PR #8" beside its branch',
          found,
          $$('.command-palette-item')
            .slice(0, 4)
            .map((i) => i.textContent)
            .join(' | ')
        )
      }
      await closePalette()

      // "Change theme…": one command, then a theme list inside the palette.
      await openPalette()
      const commandCount = $$('.command-palette-item').length
      await check(
        'the 31 per-theme commands are gone: one “Change theme…” in their place',
        Boolean(byText('.command-palette-item-label', 'Change theme…')) &&
          !byText('.command-palette-item-label', 'Change theme:') &&
          commandCount < 31,
        `${commandCount} items`
      )
      await click(byText('.command-palette-item-label', 'Change theme…'))
      await until(() => Boolean($('[data-palette-section="themes"]')), 2000)
      const allThemes = $$('[data-palette-section="themes"] .command-palette-item').length
      await check(
        '“Change theme…” opens a theme list inside the palette',
        Boolean($('.command-palette-input')) &&
          allThemes > 10 &&
          !$('[data-palette-section="commands"]'),
        `${allThemes} themes`
      )
      {
        // Moving through the list shows each theme without saving it.
        const html = document.documentElement
        const original = html.getAttribute('data-theme')
        const startsOnCurrent = (
          $('[data-palette-section="themes"] .command-palette-item-highlighted')?.textContent ?? ''
        ).includes('current')
        // Up when it starts on the last theme: the list doesn't wrap.
        const rows = $$('[data-palette-section="themes"] .command-palette-item')
        const onLast = rows[rows.length - 1]?.classList.contains('command-palette-item-highlighted')
        await key(onLast ? 'Up' : 'Down')
        const previewed = await until(() => html.getAttribute('data-theme') !== original, 2000)
        await check(
          'the theme list opens on your theme, and an arrow key shows the next one at once',
          startsOnCurrent && previewed,
          `starts on current ${startsOnCurrent}, data-theme ${original} → ${html.getAttribute('data-theme')}, highlighted "${$('.command-palette-item-highlighted')?.textContent}"`
        )
        await key('Escape')
        const restored = await until(() => html.getAttribute('data-theme') === original, 2000)
        await check(
          'leaving the theme list without picking puts your theme back',
          restored,
          `data-theme ${html.getAttribute('data-theme')}, was ${original}`
        )
        await click(byText('.command-palette-item-label', 'Change theme…'))
        await until(() => Boolean($('[data-palette-section="themes"]')), 2000)
      }
      await typeText('dark')
      const filteredThemes = $$('[data-palette-section="themes"] .command-palette-item').length
      await check(
        'typing filters the theme list',
        filteredThemes > 0 && filteredThemes < allThemes,
        `${filteredThemes} of ${allThemes}`
      )
      await key('Escape')
      await check(
        'Esc goes back to the main list, with the palette still open',
        Boolean($('.command-palette-input')) &&
          !$('[data-palette-section="themes"]') &&
          Boolean($('[data-palette-section="do"]'))
      )
      await key('Escape')
      await check('Esc again closes it', await until(() => !$('.command-palette-input'), 2000))

      // A ticket key: the Tickets heading shows a spinner while it looks, then the result.
      await openPalette()
      await typeText('PROJ-101')
      await check(
        'typing a ticket key shows a spinner on the Tickets heading while it looks',
        await until(
          () => Boolean($('[data-palette-section="tickets"] .command-palette-spinner')),
          1500
        )
      )
      await check(
        'then the ticket replaces the spinner',
        await until(
          () =>
            Boolean(byText('.command-palette-item-label', 'PROJ-101')) &&
            !$('.command-palette-spinner'),
          4000
        )
      )
      await closePalette()

      // Grid and help left the bar: both are in the … menu and the palette, and keep their keys.
      await ctx.goTo('home')
      await check(
        'the title bar no longer has Grid view or Help buttons',
        !$('.app-titlebar [aria-label="Grid view"]') && !$('.app-titlebar [aria-label="Help"]')
      )
      await pickFromTitleMenu('Keyboard shortcuts')
      await check(
        'Keyboard shortcuts opens from the … menu',
        await until(() => Boolean($('.keyboard-help-list')), 2000)
      )
      await key('Escape')
      await until(() => !$('.keyboard-help-list'), 2000)
      await key('/', ['meta'])
      await check(
        '⌘/ still opens keyboard help',
        await until(() => Boolean($('.keyboard-help-list')), 2000)
      )
      await key('Escape')
      await until(() => !$('.keyboard-help-list'), 2000)
      await openPalette()
      await typeText('shortcuts')
      await key('Enter')
      await check(
        'the palette has “Keyboard shortcuts”',
        await until(() => Boolean($('.keyboard-help-list')), 2000)
      )
      await key('Escape')
      await until(() => !$('.keyboard-help-list'), 2000)

      await ctx.goTo('sessions')
      await wait(300)
      await pickFromTitleMenu('Show grid')
      await check(
        'Show grid in the … menu opens the grid',
        await until(() => Boolean($('.cr-grid-view')), 3000)
      )
      await key('g', ['meta'])
      await check('⌘G still toggles it off', await until(() => !$('.cr-grid-view'), 3000))
      await openPalette()
      await typeText('show grid')
      await key('Enter')
      await check(
        'the palette’s “Show grid” opens it too',
        await until(() => Boolean($('.cr-grid-view')), 3000)
      )
      await check(
        'and the menu now offers Hide grid',
        await (async () => {
          await click($('.app-titlebar-menu-button'))
          await until(() => $$('.app-titlebar-menu-item').length > 0, 2000)
          const labels = $$('.app-titlebar-menu-item').map(
            (b) => b.querySelector('span')?.textContent?.trim() ?? ''
          )
          await key('Escape')
          return labels.includes('Hide grid')
        })()
      )
      await key('g', ['meta'])
      await until(() => !$('.cr-grid-view'), 3000)

      // The bar holds still when a count changes. Earlier sections may have hidden
      // the fixture-cursor session this uses.
      await api.invoke('dev:unhide-sessions')
      await ctx.refreshSessions()
      await ctx.goTo('sessions')
      // Earlier sections can leave a session open; ⌘0 is the pinned All sessions tab.
      await key('0', ['meta'])
      if ($('.cr-grid-view')) await key('g', ['meta'])
      await until(() => Boolean($('.sessions-row [aria-label="fixture-cursor actions"]')), 8000)
      // The controls right of "N need you" (New and the menu) are what must hold still.
      const xs = (): string =>
        ['.app-titlebar-new', '.app-titlebar-menu-button']
          .map((q) => Math.round($(q)?.getBoundingClientRect().left ?? -1))
          .join(',')
      const unreadText = (): string =>
        $('.app-titlebar-menu-button')?.getAttribute('data-inbox-unread') ?? ''
      await api.invoke('inbox:clearAll')
      await until(() => unreadText() === '0', 3000)
      const need = (): string => $('[data-titlebar-need]')?.getAttribute('data-count') ?? ''
      const before = { xs: xs(), unread: unreadText(), need: need() }
      await api.invoke(
        'dev:inbox-seed',
        [
          {
            id: 'bar-still',
            kind: 'ticket',
            ticketKey: 'PROJ-101',
            at: Date.now(),
            title: 'Bar check',
            detail: 'detail',
            sessionKey: null,
            sessionId: null,
            url: null,
            prNumber: null,
            read: false,
            cleared: false
          }
        ],
        null
      )
      await until(() => unreadText() !== before.unread, 8000)
      const after = { xs: xs(), unread: unreadText(), need: need() }
      await check(
        'unread updates do not change the "need you" count',
        before.need === after.need && after.unread !== before.unread,
        `need ${before.need} to ${after.need}`
      )
      await check(
        'the title bar controls on the right keep their x positions when the unread count changes, and "need you" is the only accent control, with no separate Inbox, Chief or running buttons',
        before.xs === after.xs &&
          $$('[data-titlebar-count]').length === 0 &&
          $$('.app-titlebar-need--on').length <= 1 &&
          Boolean($('[data-titlebar-need]')) &&
          /need you|All clear/.test($('[data-titlebar-need]')?.textContent ?? ''),
        `x ${before.xs} to ${after.xs}; inbox "${before.unread}" to "${after.unread}"`
      )
      await api.invoke('inbox:clearAll')
      await until(() => unreadText() === before.unread, 8000)
      // Search, "need you", New and the overflow button are one family: the
      // same height and the same top edge, so the row reads as one line.
      const bar = [
        '.app-titlebar-search-button',
        '[data-titlebar-need]',
        '.app-titlebar-new',
        '.app-titlebar-menu-button'
      ].map((sel) => $(sel)?.getBoundingClientRect())
      const heights = bar.map((r) => Math.round(r?.height ?? 0))
      const tops = bar.map((r) => Math.round(r?.top ?? 0))
      await check(
        'the title bar controls on the right (search, need you, New, overflow) share one height and one top edge',
        bar.every(Boolean) &&
          Math.max(...heights) - Math.min(...heights) <= 1 &&
          Math.max(...tops) - Math.min(...tops) <= 1,
        `heights ${heights.join(',')}; tops ${tops.join(',')}`
      )
    }
  }
}

export function shortcutHints(h: Harness): Section {
  const { ctx, check } = h
  // ---- Shortcut hints ----
  return {
    name: 'Shortcut hints',
    run: async () => {
      // Reads window focus (a session opens as a tab only in the focused window),
      // so it runs serial: see PAGE_SERIAL in gate.mjs.
      for (let i = 0; i < 3 && !document.hasFocus(); i++) {
        await api.invoke('dev:window', 'restore')
        await until(() => document.hasFocus(), 2000)
      }
      await ctx.goTo('home')
      await wait(300)
      const titleHints = (): string[] =>
        $$('.app-titlebar [data-kbd-hint]').map((e) => e.textContent ?? '')
      await check('no hint chips on the title bar before ⌘ is held', titleHints().length === 0)
      await input({ type: 'keyDown', keyCode: 'Meta', modifiers: ['meta'] })
      await until(() => titleHints().length > 0, 600)
      const held = titleHints()
      await check(
        'holding ⌘ shows a chip on new session (grid and help now live in the … menu)',
        held.includes('N'),
        `hints=${held.join(',')}`
      )
      await input({ type: 'keyUp', keyCode: 'Meta' })
      await until(() => titleHints().length === 0, 600)
      await check('letting go hides them', titleHints().length === 0, titleHints().join(','))

      // A held ⌘ chip is drawn over its control, not in the flow.
      await input({ type: 'keyDown', keyCode: 'Meta', modifiers: ['meta'] })
      await until(() => titleHints().length > 0, 600)
      const chip = $('.app-titlebar [data-kbd-hint]')
      await check(
        'a held-⌘ chip is positioned over its control, so nothing shifts',
        Boolean(chip) && getComputedStyle(chip!).position === 'absolute'
      )
      await input({ type: 'keyUp', keyCode: 'Meta' })
      await until(() => titleHints().length === 0, 600)

      // A menu row with a binding carries its key chips (the ticket menu).
      await ctx.goTo('backlog')
      await wait(600)
      const row = await until(() => Boolean($('.backlog-row[data-issue]')), 4000)
      const rowEl = $('.backlog-row[data-issue]')
      if (row && rowEl) {
        const r = rowEl.getBoundingClientRect()
        rowEl.dispatchEvent(
          new MouseEvent('contextmenu', {
            bubbles: true,
            cancelable: true,
            clientX: Math.round(r.left + 40),
            clientY: Math.round(r.top + 10)
          })
        )
      }
      await until(() => Boolean($('.backlog-context-menu')), 3000)
      const menuKeys = $$('.backlog-context-menu [data-keys]').map(
        (e) => e.getAttribute('data-keys') ?? ''
      )
      await check(
        'a ticket menu row shows its key as a chip',
        menuKeys.includes('O') && menuKeys.includes('A'),
        `keys=${menuKeys.join(',')} row=${Boolean(rowEl)}`
      )
      await key('Escape')
      await until(() => !$('.backlog-context-menu'), 2000)
      await ctx.goTo('home')
      await wait(300)

      // Keyboard help: grouped by scope, and the filter narrows it.
      // Help left the title bar for the … menu; ⌘/ still opens it.
      await key('/', ['meta'])
      await until(() => Boolean($('.keyboard-help-list')), 3000)
      const headings = (): string[] => $$('.keyboard-help-heading').map((e) => e.textContent ?? '')
      const all = headings()
      await check(
        'keyboard help groups shortcuts under scope headings',
        ['Anywhere', 'Sessions', 'Tabs', 'Terminal', 'Chat', 'Tickets'].every((h) =>
          all.includes(h)
        ),
        `headings=${all.join(',')}`
      )
      const rowsBefore = $$('.keyboard-help-row').length
      await typeText('terminal')
      await until(() => $$('.keyboard-help-row').length < rowsBefore, 1500)
      const rowsAfter = $$('.keyboard-help-row').length
      await check(
        'typing in the filter narrows the list',
        rowsAfter > 0 && rowsAfter < rowsBefore && headings().length < all.length,
        `before=${rowsBefore} after=${rowsAfter} headings=${headings().join(',')}`
      )
      await key('Escape')
      await until(() => !$('.keyboard-help-list'), 2000)
    }
  }
}

export function titleBarTooltips(h: Harness): Section {
  const { ctx, check } = h
  // ---- Title bar tooltips sit under their own control ----
  return {
    name: 'Title bar tooltips sit under their own control',
    run: async () => {
      // Setup, so this runs alone: a tooltip needs the window to be the
      // frontmost one and the pointer to have moved onto the button from
      // somewhere inside the window. Left to the earlier sections, the first
      // label failed on its own (no tooltip shown), because a run started
      // alone isn't focused yet.
      // It also waits until the window really has focus: a freshly started
      // app can be asked to focus and still not be the key window for a moment.
      // Asked again if the first ask didn't take: another window can still
      // hold focus for a moment while it closes.
      for (let i = 0; i < 3 && !document.hasFocus(); i++) {
        await api.invoke('dev:window', 'restore')
        await until(() => document.hasFocus(), 2000)
      }
      await ctx.goTo('home')
      await input({ type: 'mouseMove', x: 5, y: Math.round(window.innerHeight / 2) })
      await wait(300)
      // Clamping by the tooltip's maximum width (not its real one) once pulled
      // every short label near the right edge under the + button.
      {
        const misplaced: string[] = []
        for (const label of ['need you']) {
          const btn = $('.app-titlebar-right [data-titlebar-need]')
          if (!btn) {
            misplaced.push(`${label}: no button`)
            continue
          }
          const r = btn.getBoundingClientRect()
          const at = { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }
          await input({ type: 'mouseMove', ...at })
          let shown = await until(() => Boolean($('.cr-tooltip')), 1500)
          // macOS sends no hover to a window that isn't frontmost, and
          // something else on the machine can take focus mid-run; a focused
          // window has also dropped the moves now and then, leaving the
          // pointer where an earlier section put it. What's checked here is
          // where the tooltip sits, so open it with the event a real hover
          // sends.
          if (!shown) {
            btn.closest('.cr-tooltip-trigger')?.dispatchEvent(new MouseEvent('mouseenter'))
            shown = await until(() => Boolean($('.cr-tooltip')), 1500)
          }
          const tip = $('.cr-tooltip')?.getBoundingClientRect()
          if (!shown || !tip) misplaced.push(`${label}: no tooltip`)
          else if (Math.abs(tip.left + tip.width / 2 - at.x) > 2)
            misplaced.push(`${label}: ${Math.round(tip.left + tip.width / 2 - at.x)}px off`)
          await input({ type: 'mouseMove', x: 5, y: Math.round(window.innerHeight / 2) })
          btn.closest('.cr-tooltip-trigger')?.dispatchEvent(new MouseEvent('mouseleave'))
          await until(() => !$('.cr-tooltip'), 1000)
        }
        await check(
          'title bar tooltips are centred under their own button',
          misplaced.length === 0,
          misplaced.join('; ')
        )
      }
    }
  }
}
