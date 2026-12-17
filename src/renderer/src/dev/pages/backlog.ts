// Page checks: backlog.

import {
  api,
  wait,
  input,
  click,
  key,
  typeText,
  until,
  byText,
  spills,
  $,
  $$,
  type Section
} from './helpers'
import type { Harness } from './harness'

export function backlog(h: Harness): Section {
  const {
    rows,
    row,
    setSelect,
    selectValues,
    setDescriptionText,
    setText,
    groupBy,
    cycleFilter,
    sub,
    menuOn,
    drawer,
    blockRow,
    drag,
    pick,
    refreshTickets,
    ctx,
    check
  } = h
  // ---- Backlog ----
  return {
    name: 'Backlog',
    run: async () => {
      // A session whose title carries a ticket key: PROJ-102 should show it.
      await api.invoke(
        'sessions:rename',
        'fixture-rec-waiting',
        'PROJ-102 Review the orders model tests'
      )
      await ctx.refreshSessions()
      await wait(600)
      await ctx.goTo('home')
      await wait(400)
      await click(byText('.app-titlebar-no-drag .cr-segmented__option', 'Tickets'))
      await wait(900)
      // Views and filters are remembered between runs: start from the list, unfiltered.
      await click($('[aria-label="List view"]'))
      await click(byText('.backlog-filter', 'Everyone'))
      // Hide done is the one filter that's remembered.
      if ($('[data-filter-chip="done"] button')) await click($('[data-filter-chip="done"] button'))

      await cycleFilter('All open')
      await groupBy('Status')
      await check(
        'Backlog lists every ticket, not epics',
        rows().length === 5,
        `${rows().length} rows`
      )
      await click(byText('.backlog-filter', 'Mine'))
      await check('Mine shows only yours', rows().length === 3, `${rows().length}`)
      await click(byText('.backlog-filter', 'Unassigned'))
      await check('Unassigned shows only unassigned', rows().length === 1, `${rows().length}`)
      await click(byText('.backlog-filter', 'Everyone'))
      await check('Everyone shows them all again', rows().length === 5, `${rows().length}`)
      // A pill wider than its row used to spill off the left edge and get cut there.
      const clippedPills = $$<HTMLElement>('.backlog-row .backlog-pill').filter((pill) => {
        if (pill.getClientRects().length === 0) return false
        const box = pill.parentElement?.getBoundingClientRect()
        return box !== undefined && pill.getBoundingClientRect().left < box.left - 0.5
      })
      await check(
        'no pill on a ticket row is cut off on its left edge',
        clippedPills.length === 0,
        `${clippedPills.length} clipped: ${clippedPills.map((p) => p.textContent?.trim()).join(', ')}`
      )

      await cycleFilter('Current cycle (honey-buzzard)')
      await check(
        'the cycle filter shows the current cycle',
        rows().length === 3,
        `${rows().length}`
      )
      await cycleFilter('Backlog')
      // One of the other two is in the upcoming cycle, so it isn't backlog.
      await check('Backlog shows tickets in no cycle', rows().length === 1, `${rows().length}`)
      await cycleFilter('All open')
      // Status filter: leave a column out, and put it back
      await click($('.backlog-menu-button[aria-label^="Filter"]'))
      await click(byText('.backlog-filter-menu [role="menuitemcheckbox"]', 'Blocked'))
      await key('Escape')
      await check(
        'the status filter leaves a column out',
        rows().length === 4 &&
          !row('TEAM-201') &&
          /1 active/.test(
            $('.backlog-menu-button[aria-label^="Filter"]')?.getAttribute('aria-label') ?? ''
          ),
        `${rows().length} rows`
      )
      await check(
        'and says so in a chip under the tabs',
        /not Blocked/.test($('[data-filter-chip="status"]')?.textContent ?? ''),
        $('.backlog-filter-bar')?.textContent ?? 'no filter bar'
      )
      await click($('.backlog-menu-button[aria-label^="Filter"]'))
      await click(byText('.backlog-filter-menu button', 'Hide done'))
      await check(
        'Hide done leaves out the done column too',
        $$('.backlog-filter-menu [data-status-option][aria-checked="false"]').length === 2
      )
      await click(byText('.backlog-filter-menu button', 'Clear filters'))
      await key('Escape')
      await check('Clear filters brings everything back', rows().length === 5, `${rows().length}`)
      await check('and the filter bar goes', !$('.backlog-filter-bar'))

      // A search that the tab hides says where the rest are.
      await click(byText('.backlog-filter', 'Mine'))
      await click($('.backlog-title'))
      await key('/')
      await typeText('runbook')
      await check(
        'a search the tab hides offers to show what it hides',
        rows().length === 0 && Boolean(byText('button', 'Show 1 outside this tab'))
      )
      await click(byText('button', 'Show 1 outside this tab'))
      await check(
        'and showing it lands on Everyone with the ticket',
        Boolean(row('TEAM-202')) &&
          $('.backlog-filter-tabs [aria-checked="true"]')?.textContent?.startsWith('Everyone') ===
            true
      )
      await key('Escape')

      // Filters last while you're here; leave the Backlog and they're gone.
      await cycleFilter('Backlog')
      await ctx.goTo('home')
      await wait(300)
      await click(byText('.app-titlebar-no-drag .cr-segmented__option', 'Tickets'))
      await wait(900)
      await check(
        'leaving the Backlog clears its filters',
        !$('.backlog-filter-bar') && rows().length === 5,
        `${rows().length} rows; ${$('.backlog-filter-bar')?.textContent ?? 'no bar'}`
      )
      await click($('.backlog-menu-button[aria-label^="Filter"]'))
      await check(
        'with no one picked, everyone shows ticked',
        $$('.backlog-filter-people [role="menuitemcheckbox"]').every(
          (el) => el.getAttribute('aria-checked') === 'true'
        )
      )
      {
        const them = $$<HTMLElement>('.backlog-filter-people [role="menuitemcheckbox"]').find(
          (el) => (el.textContent ?? '').includes('Someone Else')
        )
        const r = them?.getBoundingClientRect()
        if (r)
          await input({
            type: 'mouseMove',
            x: Math.round(r.left + 20),
            y: Math.round(r.top + r.height / 2)
          })
        await wait(150)
        await click(them?.querySelector('.backlog-filter-only'))
      }
      await key('Escape')
      await check(
        'Filter → Assignee narrows to the people picked',
        rows().length === 1 && Boolean(row('PROJ-103')),
        `${rows().length} rows`
      )
      await click($('.backlog-menu-button[aria-label^="Filter"]'))
      await click(byText('.backlog-filter-menu button', 'Clear filters'))
      {
        const chip = row('PROJ-101')?.querySelector<HTMLElement>('.backlog-pill--accent')
        await click(chip, ['alt'])
        await check(
          '⌥-clicking an epic chip filters to that epic',
          await until(() => rows().every((r) => /Partner dashboards/.test(r.textContent ?? ''))),
          `${rows().length} rows`
        )
        await click($('.backlog-menu-button[aria-label^="Filter"]'))
        await click(byText('.backlog-filter-menu button', 'Clear filters'))
        await key('Escape')
      }
      await key('Escape')

      await check(
        'values sit in pills: the epic, priority, estimate',
        Boolean(row('PROJ-101')?.querySelector('.backlog-pill--accent')) &&
          Boolean(row('PROJ-101')?.querySelector('[aria-label="High priority"]')) &&
          [...(row('PROJ-101')?.querySelectorAll<HTMLElement>('.backlog-pill') ?? [])].some(
            (p) => p.textContent === '4h'
          ),
        [...(row('PROJ-101')?.querySelectorAll<HTMLElement>('.backlog-pill') ?? [])]
          .map((p) => p.textContent)
          .join(' | ')
      )

      // Every value on a row edits in place.
      await click(row('PROJ-101')?.querySelector('[aria-label^="Epic:"]'))
      await click(byText('.backlog-picker .cr-popover-item', 'Internal reporting'))
      await wait(300)
      await check(
        "clicking a row's epic changes it",
        /Internal reporting/.test(
          row('PROJ-101')?.querySelector('[aria-label^="Epic:"]')?.textContent ?? ''
        )
      )
      await click(row('PROJ-101')?.querySelector('[aria-label^="Epic:"]'))
      await click(byText('.backlog-picker .cr-popover-item', 'Partner dashboards'))
      await wait(300)
      await click(row('PROJ-101')?.querySelector('[aria-label^="Estimate:"]'))
      await typeText('3h')
      await key('Enter')
      await wait(300)
      await check(
        'and its estimate takes a typed value',
        row('PROJ-101')?.querySelector('[aria-label^="Estimate:"]')?.textContent === '3h',
        row('PROJ-101')?.querySelector('[aria-label^="Estimate:"]')?.textContent ?? 'none'
      )
      await click(row('TEAM-202')?.querySelector('[aria-label^="Assignee:"]'))
      await click(byText('.backlog-picker .cr-popover-item', 'Assign to me'))
      await wait(300)
      await check('and its assignee', !row('TEAM-202')?.querySelector('[aria-label="Unassigned"]'))
      await click(row('TEAM-202')?.querySelector('[aria-label^="Assignee:"]'))
      await click(byText('.backlog-picker .cr-popover-item', 'Unassign'))
      await wait(300)

      await groupBy('Epic')
      const epicTitles = $$('.backlog-group-title').map((g) => g.textContent ?? '')
      await check(
        'grouping by epic shows each epic, then No epic',
        epicTitles.some((t) => t.includes('Internal reporting')) &&
          /No epic/.test(epicTitles[epicTitles.length - 1] ?? ''),
        epicTitles.join(' / ')
      )
      await groupBy('Epic', 'Status')
      await check(
        'epics can be sub-grouped by status',
        Boolean(sub('TEAM-50', 'In Review')?.querySelector('[data-issue="PROJ-102"]')) &&
          Boolean(sub('TEAM-50', 'Backlog/Not started')?.querySelector('[data-issue="TEAM-202"]'))
      )
      {
        const data = new DataTransfer()
        const listHeight = (): number => $('.backlog-list')?.getBoundingClientRect().height ?? 0
        const before = listHeight()
        // Where every row and group sits, to compare during the drag.
        const layout = (skip: Element | null): string =>
          $$<HTMLElement>('.backlog-group, .backlog-subgroup, .backlog-row')
            .filter((el) => !skip || !skip.contains(el))
            .map((el) => {
              const r = el.getBoundingClientRect()
              return `${el.dataset.lane ?? el.dataset.issue ?? '?'}:${Math.round(r.top)}/${Math.round(r.height)}`
            })
            .join(' ')
        const dropTarget = sub('TEAM-60', 'In Progress')
        const outerGroup = dropTarget?.closest('.backlog-group') ?? null
        const layoutBefore = layout(outerGroup)
        row('TEAM-202')?.dispatchEvent(
          new DragEvent('dragstart', { bubbles: true, dataTransfer: data })
        )
        await wait(200)
        dropTarget?.dispatchEvent(
          new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: data })
        )
        await wait(100)
        const layoutDuring = layout(outerGroup)
        const targetBox = dropTarget?.getBoundingClientRect()
        await wait(100)
        const targetBox2 = dropTarget?.getBoundingClientRect()
        await check(
          'during a drag the other groups and rows keep their size and place',
          layoutBefore.length > 0 && layoutBefore === layoutDuring,
          layoutBefore === layoutDuring ? '' : `before: ${layoutBefore}\nduring: ${layoutDuring}`
        )
        await check(
          'and the group under the pointer holds its size while highlighted',
          Boolean(targetBox && targetBox2) &&
            targetBox!.height === targetBox2!.height &&
            dropTarget!.classList.contains('backlog-subgroup--over'),
          `${targetBox?.height} -> ${targetBox2?.height}, over: ${dropTarget?.className}`
        )
        await check(
          'starting a drag leaves the list where it is, and offers empty groups in the drag bar',
          listHeight() === before && Boolean($('.backlog-drag-bar [data-drop-chip]')),
          `list ${before}px -> ${listHeight()}px, ${$$('.backlog-drag-bar [data-drop-chip]').length} chips`
        )
        const target = sub('TEAM-60', 'In Progress')
        target?.dispatchEvent(
          new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: data })
        )
        target?.dispatchEvent(
          new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: data })
        )
        row('TEAM-202')?.dispatchEvent(
          new DragEvent('dragend', { bubbles: true, dataTransfer: data })
        )
        await wait(500)
      }

      await check(
        'dropping into a sub-group sets both its epic and its status',
        Boolean(sub('TEAM-60', 'In Progress')?.querySelector('[data-issue="TEAM-202"]'))
      )
      // A drag with the real pointer isn't checked here: sendInputEvent starts a
      // native macOS drag but can't end it, and the open drag session swallows
      // every input after it. Checked by hand on 2026-10-07: the drag used to
      // cancel itself at once (dragstart, then dragend) because the drop targets
      // appeared in the same tick; BacklogScreen now shows them a tick later.
      await check('after a drop, the drag bar goes away again', !$('.backlog-drag-bar'))
      {
        // The drop leaves emptied groups holding their place. Collapsing one
        // removes it, as an empty group would anywhere else.
        const emptiedGroups = (): HTMLElement[] =>
          $$('.backlog-subgroup').filter((g) => /Nothing left here/.test(g.textContent ?? ''))
        const where = (g: HTMLElement): string =>
          `${g.closest('.backlog-group')?.getAttribute('data-lane')}/${g.getAttribute('data-lane')}`
        const before = emptiedGroups().map(where)
        const first = emptiedGroups()[0]
        const firstAt = first ? where(first) : ''
        await click(first?.querySelector('[aria-label^="Collapse"]'))
        const after = emptiedGroups().map(where)
        const gone = !$$('.backlog-subgroup').some((g) => where(g) === firstAt)
        await check(
          'collapsing a group you just emptied removes it',
          Boolean(first) && gone,
          `emptied before: ${before.join(', ') || 'none'}; after: ${after.join(', ') || 'none'}`
        )
      }
      await groupBy('Status', 'Epic')
      await click($('.backlog-menu-button[aria-label^="Display"]'))
      await click($('.backlog-display-menu [aria-label^="Swap order"]'))
      await key('Escape')
      await check(
        'Swap order flips status-then-epic to epic-then-status',
        Boolean(sub('TEAM-50', 'In Review')),
        $('.backlog-menu-button[aria-label^="Display"]')?.getAttribute('aria-label') ?? ''
      )
      await click($('[aria-label="Collapse Partner dashboards"]'))
      await check(
        'a group can be collapsed',
        !$('.backlog-group[data-lane="TEAM-60"] [data-issue="PROJ-101"]')
      )
      await click($('[aria-label="Expand Partner dashboards"]'))
      await click(
        sub('TEAM-50', 'In Review')?.querySelector('[aria-label="Collapse In Review"]') ?? null
      )
      await check(
        'a status inside an epic can be collapsed on its own',
        !sub('TEAM-50', 'In Review')?.querySelector('[data-issue="PROJ-102"]') &&
          Boolean(sub('TEAM-50', 'In Review')?.querySelector('.backlog-subgroup-title'))
      )
      await click(
        sub('TEAM-50', 'In Review')?.querySelector('[aria-label="Expand In Review"]') ?? null
      )
      await groupBy('Status')

      await check(
        'a ticket with a Slack thread has Open in Slack',
        Boolean(row('PROJ-101')?.querySelector('[aria-label="Open in Slack"]')) &&
          !row('PROJ-103')?.querySelector('[aria-label="Open in Slack"]')
      )
      await check(
        "a ticket in a session says so, with that session's status",
        Boolean(row('PROJ-102')?.classList.contains('backlog-row--in-session')) &&
          /needs an answer/.test(
            row('PROJ-102')?.querySelector('.backlog-session-chip')?.textContent ?? ''
          ),
        row('PROJ-102')?.querySelector('.backlog-session-chip')?.textContent ?? 'no chip'
      )
      await check(
        "a ticket's session shows its branch or pull request",
        await until(() =>
          Boolean(
            row('PROJ-102')?.querySelector('[aria-label^="Branch"], [aria-label^="Pull request"]')
          )
        )
      )
      await check(
        'a pull request Jira knows about shows on the row',
        await until(() =>
          Boolean(row('PROJ-102')?.querySelector('[aria-label="Pull request (open)"]'))
        )
      )
      await check(
        'tickets without a session offer Start session',
        Boolean(row('PROJ-101')?.querySelector('[aria-label="Start session"]'))
      )
      {
        // Hover help: every control says what it does. Start session has no
        // <Tooltip> of its own, so the app-wide fallback has to cover it.
        const start = row('PROJ-101')?.querySelector<HTMLElement>('[aria-label="Start session"]')
        start?.scrollIntoView({ block: 'center' })
        const rowRect = row('PROJ-101')?.getBoundingClientRect()
        if (rowRect) {
          await input({
            type: 'mouseMove',
            x: Math.round(rowRect.left + 60),
            y: Math.round(rowRect.top + rowRect.height / 2)
          })
        }
        await wait(150)
        const r = start?.getBoundingClientRect()
        if (r) {
          await input({
            type: 'mouseMove',
            x: Math.round(r.left + r.width / 2),
            y: Math.round(r.top + r.height / 2)
          })
        }
        await check(
          'hovering a button with no tooltip of its own still says what it does',
          await until(
            () => ($('[data-hover-help]')?.textContent ?? '') === 'Start a session on this ticket',
            2000
          ),
          $('[data-hover-help]')?.textContent ?? 'no hover text'
        )
        await input({ type: 'mouseMove', x: 5, y: Math.round(window.innerHeight / 2) })
        // And none is left with nothing to say: a button with no words must
        // carry a label, a title, or a <Tooltip>.
        const silent = $$<HTMLElement>('button, [role="button"]').filter(
          (b) =>
            !(b.textContent ?? '').trim() &&
            !b.getAttribute('aria-label') &&
            !b.getAttribute('title') &&
            !b.closest('.cr-tooltip-trigger')
        )
        await check(
          'every button on Tickets has words, a label, or a tooltip',
          silent.length === 0,
          silent
            .slice(0, 5)
            .map((b) => b.outerHTML.slice(0, 120))
            .join(' | ')
        )
      }

      await check(
        'rows show status as a glyph, and Slack as its own mono mark',
        Boolean(row('PROJ-101')?.querySelector('svg[aria-label="In Progress"]')) &&
          Boolean(row('PROJ-101')?.querySelector('[aria-label="Open in Slack"] svg path'))
      )

      // Search, and "/" to get there
      await click($('.backlog-title'))
      await key('/')
      await check(
        '"/" starts the filter',
        document.activeElement === $('input[aria-label="Filter tickets"]')
      )
      await typeText('freshness')
      await check(
        'search narrows the list',
        rows().length === 1 && Boolean(row('PROJ-103')),
        rows()
          .map((r) => r.dataset.issue)
          .join(', ')
      )
      await key('Escape')
      await check('Escape clears search', rows().length === 5, `${rows().length}`)

      // J / K walk the list; Enter opens; the panel follows J
      await click($('.backlog-title'))
      await key('j')
      const firstKey = (document.activeElement as HTMLElement | null)?.dataset?.issue
      await check(
        'J focuses the first ticket',
        firstKey === rows()[0]?.dataset.issue,
        firstKey ?? 'none'
      )
      await key('Enter')
      await until(() => Boolean($('.backlog-drawer')))
      await check(
        'Enter opens it',
        ($('.backlog-drawer')?.getAttribute('aria-label') ?? '').startsWith(firstKey ?? '?')
      )
      {
        // The age moved out of the header to the line under the title, in full.
        const age = $('.backlog-drawer-byline .backlog-age')?.textContent?.trim() ?? ''
        await check(
          'the age sits on the meta line under the title and reads "Nd in <status>"',
          /^\d+d in .+/.test(age) && !$('.backlog-drawer-crumbs .backlog-age'),
          age || 'no age on the meta line'
        )
        // Top row: only controls. Second row: the crumbs, key in full, at the panel's width.
        const head = $<HTMLElement>('.backlog-drawer-header')
        const strays = $$<HTMLElement>('.backlog-drawer-header *').filter((el) =>
          el.matches('.backlog-drawer-crumbs, .backlog-age, .backlog-drawer-key')
        )
        const headText = (head?.textContent ?? '').replace(/\s/g, '')
        const crumbs = $<HTMLElement>('.backlog-drawer-crumbs')
        const keyEl = $<HTMLElement>('.backlog-drawer-crumbs .backlog-drawer-key')
        const panelBox = $('.backlog-drawer')?.getBoundingClientRect()
        const crumbBox = crumbs?.getBoundingClientRect()
        const headBox = head?.getBoundingClientRect()
        await check(
          'the panel header row holds only buttons, and the breadcrumb row under it shows the full key',
          Boolean(head && crumbs && keyEl) &&
            strays.length === 0 &&
            headText === '' &&
            (keyEl?.textContent ?? '') === firstKey &&
            keyEl!.scrollWidth <= keyEl!.clientWidth &&
            crumbBox!.top >= headBox!.bottom - 1 &&
            crumbBox!.width > panelBox!.width * 0.7,
          `header text "${headText}", strays ${strays.length}, key "${keyEl?.textContent}", crumbs ${Math.round(crumbBox?.width ?? 0)} of ${Math.round(panelBox?.width ?? 0)}px`
        )
        // Docked beside the list: it keeps clear of the window edge, and the
        // list keeps its right padding.
        const main = $<HTMLElement>('.backlog')
        const mainBox = main?.getBoundingClientRect()
        const ends = $$<HTMLElement>('.backlog button, .backlog-row')
          .map((el) => el.getBoundingClientRect())
          .filter((r) => r.width > 0 && r.height > 0)
          .map((r) => r.right)
        const furthest = Math.max(...ends)
        const furthestEl = $$<HTMLElement>('.backlog button, .backlog-row').find(
          (el) => el.getBoundingClientRect().right === furthest
        )
        await check(
          'with the panel docked, the list ends at least 12px inside the main panel',
          Boolean(mainBox) && furthest <= mainBox!.right - 12,
          `rightmost control ends ${Math.round(furthest)} (${furthestEl?.className.slice(0, 50)}), main panel ends ${Math.round(mainBox?.right ?? 0)}, padding-right ${main ? getComputedStyle(main).paddingRight : '?'}, window ${window.innerWidth}`
        )
        const drawerEl = $<HTMLElement>('.backlog-drawer')
        if (drawerEl) drawerEl.scrollTop = drawerEl.scrollHeight
        await wait(100)
        const lastSection = drawerEl?.lastElementChild?.getBoundingClientRect()
        await check(
          'the docked panel scrolls its last section (Work) at least 12px clear of the window edge',
          Boolean(lastSection) && lastSection!.bottom <= window.innerHeight - 12,
          `last section ends ${Math.round(lastSection?.bottom ?? 0)} of ${window.innerHeight}`
        )
        const linkSel = $<HTMLElement>('.backlog-drawer-group .backlog-select--flat')
        await check(
          '"Link a session…" is not truncated in the panel',
          !linkSel ||
            (getComputedStyle(linkSel).flexShrink === '0' &&
              linkSel.getBoundingClientRect().right <=
                (linkSel.parentElement?.getBoundingClientRect().right ?? 0) + 1),
          `${Math.round(linkSel?.getBoundingClientRect().width ?? 0)}px wide, shrink ${linkSel ? getComputedStyle(linkSel).flexShrink : 'none'}`
        )
        if (drawerEl) drawerEl.scrollTop = 0
      }
      const secondKey = rows()[1]?.dataset.issue ?? '?'
      row(firstKey ?? '')?.focus()
      await wait(300)
      await key('j')
      await wait(500)
      row('PROJ-102')?.focus()
      await wait(500)
      row(secondKey)?.focus()
      await check(
        'with the panel open, J moves it to the next ticket',
        await until(
          () => ($('.backlog-drawer')?.getAttribute('aria-label') ?? '').startsWith(secondKey),
          4000
        ),
        `panel ${$('.backlog-drawer')?.getAttribute('aria-label')?.slice(0, 12) ?? 'closed'}, focus ${(document.activeElement as HTMLElement | null)?.dataset?.issue ?? document.activeElement?.tagName}, wanted ${secondKey}`
      )
      // Expand: the same panel as a wide reading view; Escape goes back to the
      // panel first, then closes it.
      await click($('[data-drawer-expand]'))
      const expanded = await until(() => Boolean($('.backlog-drawer--wide')))
      ;(document.activeElement as HTMLElement | null)?.blur()
      await key('Escape')
      await check(
        'Expand widens the ticket panel into a reading view, and Escape goes back to the panel',
        expanded &&
          (await until(() => !$('.backlog-drawer--wide'))) &&
          Boolean($('.backlog-drawer')),
        `expanded=${expanded}, wide now ${Boolean($('.backlog-drawer--wide'))}, panel ${Boolean($('.backlog-drawer'))}`
      )
      await key('Escape')

      await menuOn('TEAM-201')
      await check(
        'right-click opens the ticket menu',
        Boolean(byText('.backlog-context-menu .cr-popover-item', 'Copy branch name'))
      )
      await click(byText('.backlog-context-menu .cr-popover-item', 'In Review'))
      await wait(400)
      await check(
        'its Status items move the ticket',
        Boolean($('.backlog-group[data-lane="In Review"] [data-issue="TEAM-201"]'))
      )
      await menuOn('TEAM-201')
      await click(byText('.backlog-context-menu .cr-popover-item', 'Move to backlog'))
      await wait(400)
      await check(
        'and Move to backlog takes it out of the cycle',
        !row('TEAM-201')?.textContent?.includes('honey-buzzard')
      )
      await check(
        'Disconnect lives in the ⋯ menu, not the header',
        !byText('.backlog-header-actions button', 'Disconnect')
      )

      // Start session → pre-filled composer
      await click(row('PROJ-101')?.querySelector('[aria-label="Start session"]'))
      await wait(500)
      const composer = $('[role="dialog"]')
      const promptBox = composer?.querySelector<HTMLTextAreaElement>('textarea') ?? null
      await check(
        'Start session opens the composer, titled and pre-filled from the ticket',
        (composer?.getAttribute('aria-label') ?? '').startsWith('PROJ-101') &&
          Boolean(
            promptBox?.value.includes('Re-run the model') &&
            promptBox.value.includes('Jira: https://')
          )
      )
      await check(
        'the pre-filled prompt is sized to its text when the composer opens, and can be dragged taller',
        Boolean(promptBox) &&
          // Showing all of it, or as much as half the window allows.
          promptBox!.clientHeight >=
            Math.min(promptBox!.scrollHeight, Math.round(window.innerHeight * 0.5)) - 4 &&
          getComputedStyle(promptBox!).resize === 'vertical',
        `box ${promptBox?.clientHeight}px, text ${promptBox?.scrollHeight}px`
      )
      await key('Escape')
      await check('Escape closes the composer', !$('[role="dialog"]'))

      // The ticket panel: every edit
      await click(row('PROJ-103'))
      await wait(500)
      await check(
        'clicking a ticket opens its panel',
        (drawer()?.getAttribute('aria-label') ?? '').startsWith('PROJ-103')
      )
      await click($('.backlog-drawer-summary'))
      setText(
        $<HTMLInputElement>('.backlog-drawer-summary-form input'),
        'Add freshness checks to every run'
      )
      $('.backlog-drawer-summary-form')?.dispatchEvent(
        new Event('submit', { bubbles: true, cancelable: true })
      )
      await wait(400)
      await check(
        'the summary can be edited',
        /every run/.test(row('PROJ-103')?.textContent ?? ''),
        row('PROJ-103')?.querySelector('.backlog-row-summary')?.textContent ?? ''
      )
      await setSelect(
        $<HTMLElement>('.backlog-drawer .cr-select[aria-label="Status"]'),
        'In Review'
      )
      await wait(400)
      await check(
        'the status can be changed',
        $<HTMLElement>('.backlog-drawer .cr-select[aria-label="Status"]')?.dataset.value ===
          'In Review'
      )
      await click(byText('.backlog-drawer button', 'Assign to me'))
      await wait(300)
      await check('Assign to me assigns it', /Unassign/.test(drawer()?.textContent ?? ''))
      await setSelect(
        $<HTMLElement>('.backlog-drawer .cr-select[aria-label="Priority"]'),
        'Highest'
      )
      await wait(400)
      await check(
        'the priority can be changed',
        Boolean(row('PROJ-103')?.querySelector('[aria-label="Highest priority"]'))
      )
      setText(
        $<HTMLTextAreaElement>('.backlog-drawer textarea[aria-label="Add a comment"]'),
        'half'
      )
      $<HTMLTextAreaElement>('.backlog-drawer textarea[aria-label="Add a comment"]')?.focus()
      await key('Escape')
      await check(
        'Escape in a field leaves the field, not the panel',
        Boolean(drawer()) &&
          $<HTMLTextAreaElement>('.backlog-drawer textarea[aria-label="Add a comment"]')?.value ===
            'half'
      )
      setText($<HTMLTextAreaElement>('.backlog-drawer textarea[aria-label="Add a comment"]'), '')

      {
        type Result = { ok: boolean; error?: string }
        const bare = await api.invoke<Result>(
          'jira:slackLink',
          'TEAM-201',
          'example.slack.com/archives/C01ABC123/p1789660839431909?thread_ts=1789483818.132249'
        )
        await check('a Slack link without https:// is accepted', bare.ok, bare.error ?? '')
      }
      // A Slack thread added by hand, for a ticket Zapier didn't link
      await click($('.backlog-drawer [aria-label="Add Slack link"]'))
      await until(() => Boolean($('input[aria-label="Slack message link"]')))
      setText(
        $<HTMLInputElement>('input[aria-label="Slack message link"]'),
        'https://example.slack.com/archives/C01ABC123/p1789660839431909'
      )
      await click(byText('.backlog-save-view button', 'Add link'))
      await check(
        'a Slack link can be added to a ticket without one',
        await until(
          () =>
            Boolean($('.backlog-drawer [aria-label="Open in Slack"]')) &&
            Boolean(row('PROJ-103')?.querySelector('[aria-label="Open in Slack"]'))
        )
      )
      await setSelect($<HTMLElement>('.backlog-drawer .cr-select[aria-label="Cycle"]'), '1')
      await wait(400)
      await check(
        'it can be added to the current cycle',
        /honey-buzzard/.test(row('PROJ-103')?.textContent ?? '')
      )
      await setSelect($<HTMLElement>('.backlog-drawer .cr-select[aria-label="Cycle"]'), '')
      await wait(400)
      await check(
        'and put back in the backlog',
        !/honey-buzzard/.test(row('PROJ-103')?.textContent ?? '') &&
          $<HTMLElement>('.backlog-drawer .cr-select[aria-label="Cycle"]')?.dataset.value === ''
      )
      await setSelect($<HTMLElement>('.backlog-drawer .cr-select[aria-label="Parent"]'), 'TEAM-50')
      await wait(400)
      await check(
        'a parent epic can be set',
        /Internal reporting/.test(row('PROJ-103')?.textContent ?? '')
      )
      await click(byText('.backlog-drawer button', 'Edit'))
      await until(() => Boolean($('.backlog-drawer .wiki-editable')), 1500)
      setDescriptionText('Nightly freshness, h2. checks')
      await click(
        [...$$<HTMLElement>('.backlog-drawer .backlog-drawer-buttons button')].find(
          (b) => b.textContent === 'Save'
        )
      )
      await wait(400)
      await check(
        'the description can be edited',
        /Nightly freshness/.test($('.backlog-drawer .backlog-drawer-text')?.textContent ?? '')
      )
      // A long description folds, and opens in full without Edit. Whichever
      // ticket the drawer has open: no keys, so a fixture rename can't break it.
      {
        const descText = (): HTMLElement | null => $('.backlog-drawer .backlog-drawer-text')
        const foldToggle = (): HTMLElement | null => $('.backlog-drawer .backlog-fold-toggle')
        const shownInFull = (): boolean => {
          const el = descText()
          const inner = el?.firstElementChild as HTMLElement | null | undefined
          return Boolean(el && inner && el.clientHeight + 4 >= inner.offsetHeight)
        }
        await check(
          'a short description shows in full, with no Show more',
          !foldToggle() && !descText()?.hasAttribute('data-folded') && shownInFull(),
          foldToggle()?.textContent ?? ''
        )
        const short = 'Nightly freshness, h2. checks'
        const long = Array.from(
          { length: 30 },
          (_, i) => `Line ${i + 1} of the long description.`
        ).join('\n\n')
        const saveDescription = async (text: string): Promise<void> => {
          await click(byText('.backlog-drawer button', 'Edit'))
          await until(() => Boolean($('.backlog-drawer .wiki-editable')), 1500)
          setDescriptionText(text)
          await click(
            [...$$<HTMLElement>('.backlog-drawer .backlog-drawer-buttons button')].find(
              (b) => b.textContent === 'Save'
            )
          )
          await until(() => !$('.backlog-drawer .wiki-editable'))
        }
        await saveDescription(long)
        await check(
          'a long description folds, with Show more',
          await until(
            () =>
              foldToggle()?.textContent === 'Show more' &&
              Boolean(descText()?.hasAttribute('data-folded')) &&
              !shownInFull()
          ),
          `toggle: ${foldToggle()?.textContent ?? 'none'}`
        )
        await click(descText())
        await check(
          'clicking the faded description opens it in full',
          await until(() => foldToggle()?.textContent === 'Show less' && shownInFull()),
          `toggle: ${foldToggle()?.textContent ?? 'none'}`
        )
        await click(foldToggle())
        await check(
          'Show less folds it again',
          await until(() => foldToggle()?.textContent === 'Show more' && !shownInFull())
        )
        await click(foldToggle())
        await check(
          'Show more opens it in full',
          await until(
            () =>
              foldToggle()?.textContent === 'Show less' &&
              foldToggle()?.getAttribute('aria-expanded') === 'true' &&
              shownInFull() &&
              /Line 30 of the long description/.test(descText()?.textContent ?? '')
          )
        )
        await saveDescription(short)
        // Let the save land and the panel settle: a refresh still in flight
        // replaced the comment box under the next check, and a scroll from the
        // shrinking description closed the tooltip the one after.
        await until(() => !foldToggle() && shownInFull(), 3000)
        await wait(600)
        // Reading the long description in full scrolled the panel down; put it
        // back so the checks after this one find their controls on screen.
        for (let el = $('.backlog-drawer') as HTMLElement | null; el; el = el.parentElement)
          el.scrollTop = 0
        await wait(200)
      }
      // Open in Jira: a plain click opens the browser (not driven here, it would
      // open a real one); ⌘-click copies the ticket's link instead, with a toast.
      {
        const openBtn = $<HTMLElement>('.backlog-drawer [data-open-in-jira]')
        await input({ type: 'mouseMove', x: 5, y: Math.round(window.innerHeight / 2) })
        if (openBtn) {
          const r = openBtn.getBoundingClientRect()
          await input({
            type: 'mouseMove',
            x: Math.round(r.left + r.width / 2),
            y: Math.round(r.top + r.height / 2)
          })
        }
        await check(
          'Open in Jira says ⌘-click copies the link',
          await until(
            () => /⌘-click to copy the link/.test($('.cr-tooltip')?.textContent ?? ''),
            1500
          ),
          $('.cr-tooltip')?.textContent ??
            `no tooltip (button top ${Math.round(openBtn?.getBoundingClientRect().top ?? -1)}px)`
        )
        await click(openBtn, ['meta'])
        // The clipboard refuses a window that isn't focused, which the test
        // window sometimes isn't; either toast still proves ⌘-click took the
        // copy path rather than opening the browser.
        await check(
          '⌘-click on Open in Jira copies the link',
          await until(
            () =>
              $$('.toast-message').some((t) =>
                /^(Copied|Couldn’t copy) the link$/.test(t.textContent?.trim() ?? '')
              ),
            3000
          ),
          $$('.toast-message')
            .map((t) => t.textContent)
            .join(' | ') || 'no toast'
        )
        await check(
          'a toast carries its tone glyph and a countdown line',
          Boolean($('.toast .toast-glyph svg')) && Boolean($('.toast .toast-timer')),
          $('.toast')?.outerHTML.slice(0, 200) ?? 'no toast'
        )
        await input({ type: 'mouseMove', x: 5, y: Math.round(window.innerHeight / 2) })
        // The toast sits over the panel's lower buttons; wait for it to go
        // (5s lifetime) before the comment check clicks Add note.
        await until(() => $$('.toast-message').length === 0, 6000)
      }
      setText(
        $<HTMLTextAreaElement>('.backlog-drawer textarea[aria-label="Add a comment"]'),
        'Picked this up.'
      )
      await click(byText('.backlog-drawer button', 'Add note'))
      await wait(400)
      await check(
        'a comment can be added',
        $$('.backlog-comment').some((c) => /Picked this up/.test(c.textContent ?? '')),
        `comments=${$$('.backlog-comment').length} box=${$<HTMLTextAreaElement>('.backlog-drawer textarea[aria-label="Add a comment"]')?.value ?? 'none'} btn=${Boolean(byText('.backlog-drawer button', 'Add note'))} toasts=${$$(
          '.toast-message'
        )
          .map((t) => t.textContent)
          .join('|')}`
      )
      {
        // A pasted screenshot rides along with a note: it goes up to the
        // ticket and is embedded at the end of the comment.
        const box = $<HTMLTextAreaElement>('.backlog-drawer textarea[aria-label="Add a comment"]')
        const png = Uint8Array.from(
          atob(
            'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg=='
          ),
          (ch) => ch.charCodeAt(0)
        )
        const data = new DataTransfer()
        data.items.add(new File([png], 'image.png', { type: 'image/png' }))
        box?.focus()
        box?.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true }))
        await check(
          'pasting an image into a comment adds it as a chip',
          await until(() =>
            Boolean(
              $('.backlog-comment-box .cr-attachment-chip--ok[data-attachment-source="paste"]')
            )
          ),
          $('.backlog-comment-box .cr-attachments')?.textContent ?? 'no chips'
        )
        setText(box, 'Screenshot attached.')
        await click(byText('.backlog-drawer button', 'Add note'))
        await check(
          'and sending puts the image on the ticket, embedded in the note',
          await until(() =>
            $$('.backlog-comment').some(
              (c) =>
                /Screenshot attached/.test(c.textContent ?? '') &&
                /pasted-.*\.png/.test(
                  c.querySelector('.backlog-wiki-attachment, .backlog-wiki-image')?.textContent ??
                    ''
                )
            )
          ),
          $$('.backlog-comment')
            .map((c) => c.textContent?.slice(0, 80))
            .join(' | ')
        )
        await check(
          'the chips clear once it is sent',
          !$('.backlog-comment-box .cr-attachment-chip')
        )
      }
      await check('a ticket shows what blocks it', Boolean(blockRow('blockedBy', 'TEAM-201')))
      await click($('.backlog-drawer [aria-label="Add blocking"]'))
      await until(() => Boolean($('.backlog-picker')))
      setText($<HTMLInputElement>('.backlog-picker-input'), 'TEAM-202')
      await wait(200)
      await key('Enter')
      await check(
        'a ticket it blocks can be added',
        await until(() => Boolean(blockRow('blocking', 'TEAM-202')))
      )
      await click(blockRow('blocking', 'TEAM-202')?.querySelector('.backlog-drawer-subtask'))
      await check(
        'the other ticket shows the same link, from its side',
        await until(
          () =>
            (drawer()?.getAttribute('aria-label') ?? '').startsWith('TEAM-202') &&
            Boolean(blockRow('blockedBy', 'PROJ-103'))
        ),
        drawer()?.getAttribute('aria-label')?.slice(0, 14) ?? 'closed'
      )
      await click(
        blockRow('blockedBy', 'PROJ-103')?.querySelector('[aria-label^="Remove PROJ-103"]')
      )
      await check('a link can be removed', await until(() => !blockRow('blockedBy', 'PROJ-103')))
      await click(row('TEAM-201'))
      await check(
        'a blocker on another board shows too, and opens in Jira',
        await until(
          () =>
            blockRow('blockedBy', 'PLAT-9')
              ?.querySelector('.backlog-drawer-subtask')
              ?.getAttribute('title') === 'Not on this board: opens in Jira' &&
            Boolean(blockRow('blocking', 'PROJ-103'))
        )
      )
      await check(
        'nothing in the Blocked by and Blocking rows spills out',
        spills($('.backlog-drawer [data-blocks="blockedBy"]')).length === 0,
        spills($('.backlog-drawer [data-blocks="blockedBy"]')).join(', ')
      )

      await key('Escape')
      await check('Escape closes the panel', !drawer())

      // The panel shows what matters, and links a session that started elsewhere.
      await click(row('PROJ-101'))
      await wait(500)
      const panelText = drawer()?.textContent ?? ''
      await check(
        'tagged people show by name in comments',
        await until(() => /@Jo Fixture/.test($('.backlog-drawer')?.textContent ?? ''))
      )
      {
        // @-mentions: type @ and a name, pick from the list, and it's sent as a
        // Jira mention that shows by name.
        const box = $<HTMLTextAreaElement>('.backlog-drawer textarea[aria-label="Add a comment"]')
        box?.focus()
        setText(box, 'Over to you @Some')
        await until(() => Boolean($('.backlog-mention-option')))
        await click($('.backlog-mention-option'))
        await check(
          'typing @ offers people, and picking one puts their name in the comment',
          /@Someone Else /.test(box?.value ?? ''),
          box?.value ?? 'no box'
        )
        await click(byText('.backlog-drawer-buttons button', 'Add note'))
        await check(
          'and the comment posts it as a mention, shown by name',
          await until(() =>
            $$('.backlog-comment').some((c) =>
              /Over to you @Someone Else/.test(c.textContent ?? '')
            )
          ),
          $$('.backlog-comment')
            .map((c) => c.textContent?.slice(0, 60))
            .join(' | ')
        )

        // People who can't be assigned tickets: the one who raised this ticket
        // (from the ticket itself), and anyone else on the site (by search).
        const offered = async (typed: string, name: string): Promise<boolean> => {
          setText(box, typed)
          const ok = await until(() =>
            $$('.backlog-mention-option').some((o) => o.textContent?.includes(name))
          )
          setText(box, '')
          return ok
        }
        await check(
          '@ offers the person who raised the ticket, though they can’t be assigned it',
          await offered('Thanks @Ra', 'Rae Reporter'),
          $$('.backlog-mention-option')
            .map((o) => o.textContent)
            .join(' | ')
        )
        await check(
          '@ finds anyone else on the Jira site by name',
          await offered('cc @Sam', 'Sam Elsewhere'),
          $$('.backlog-mention-option')
            .map((o) => o.textContent)
            .join(' | ')
        )
      }
      await check(
        'the panel shows reporter, labels, estimate and why it matters',
        /reported this/.test(panelText) &&
          /data-ask/.test(panelText) &&
          /\d+[hdmw]\b/.test(panelText) &&
          /Why it matters/.test(panelText),
        panelText.slice(0, 160)
      )
      await setSelect(
        $<HTMLElement>('.backlog-drawer .cr-select[aria-label="Link a session"]'),
        'fixture-rec-working'
      )
      await wait(500)
      await check(
        'a session can be linked to a ticket',
        Boolean($('.backlog-drawer [aria-label="Unlink this session"]')) &&
          Boolean(row('PROJ-101')?.querySelector('.backlog-session-chip')),
        row('PROJ-101')?.querySelector('.backlog-session-chip')?.textContent ?? 'no chip'
      )
      await click($('.backlog-drawer [aria-label="Unlink this session"]'))
      await wait(500)
      await check(
        'and unlinked again',
        !row('PROJ-101')?.querySelector('.backlog-session-chip') &&
          !$('.backlog-drawer [aria-label="Unlink this session"]')
      )
      await key('Escape')

      await click(row('PROJ-102'))
      await wait(500)
      const wiki = $('.backlog-drawer .backlog-wiki')
      await check(
        'and the ticket panel lists it',
        await until(() =>
          /fixture pull request/.test($('.backlog-drawer .backlog-work')?.textContent ?? '')
        )
      )
      await check(
        'a ticket with a pull request gets Open in GitHub beside Slack and Jira',
        Boolean($('.backlog-drawer-header [aria-label="Open in GitHub"]'))
      )
      await check(
        'Jira formatting renders: headings, bold, lists, code',
        Boolean(wiki?.querySelector('.backlog-wiki-h')) &&
          /model tests/.test(wiki?.querySelector('strong')?.textContent ?? '') &&
          (wiki?.querySelectorAll('li').length ?? 0) === 2 &&
          Boolean(wiki?.querySelector('code')) &&
          !/h3\.|\*model/.test(wiki?.textContent ?? ''),
        (wiki?.textContent ?? 'no description').slice(0, 80)
      )
      await key('Escape')

      await groupBy('Epic')
      await drag(row('TEAM-202'), () => $('.backlog-group[data-lane="TEAM-60"]'))
      await check(
        'dropping a ticket on an epic makes it the parent',
        Boolean($('.backlog-group[data-lane="TEAM-60"] [data-issue="TEAM-202"]'))
      )
      await groupBy('Cycle')
      // Folds are remembered between runs; an older build left the current
      // cycle folded after planning. Start from it open.
      await click($('[aria-label="Expand Current cycle"]'))
      await drag(row('TEAM-202'), () => $('.backlog-group[data-lane="current"]'))
      await check(
        'dropping a ticket on the current cycle adds it',
        Boolean($('.backlog-group[data-lane="current"] [data-issue="TEAM-202"]'))
      )
      await drag(row('TEAM-202'), () => $('.backlog-group[data-lane="backlog"]'))
      await check(
        'and on Backlog takes it out',
        Boolean($('.backlog-group[data-lane="backlog"] [data-issue="TEAM-202"]'))
      )
      // Upcoming cycles are there to plan into, not just the active one.
      await drag(row('TEAM-202'), () => $('.backlog-group[data-lane="sprint-2"]'))
      await check(
        'an upcoming cycle is its own group, and a drop adds the ticket to it',
        Boolean($('.backlog-group[data-lane="sprint-2"] [data-issue="TEAM-202"]'))
      )
      await click($('[data-sidebar-cycle="sprint-2"]'))
      await check(
        'and the sidebar lists it, showing only its tickets',
        rows().length === 1 && Boolean(row('TEAM-202')),
        `${rows().length} rows`
      )
      await cycleFilter('All open')
      await drag(row('TEAM-202'), () => $('.backlog-group[data-lane="backlog"]'))
      await groupBy('Status')

      // The current cycle's progress sits under the title.
      await check(
        'the sidebar shows the cycle and how much of it is done',
        /honey-buzzard/.test($('[data-sidebar-cycle="current"]')?.textContent ?? '') &&
          /\d+ of \d+ done/.test($('[data-sidebar-cycle="current"]')?.textContent ?? ''),
        $('[data-sidebar-cycle="current"]')?.textContent ?? 'none'
      )

      // Tickets sidebar: 30px rows, folding sections, epic rings, the cycle card.
      {
        const rowsIn = $$<HTMLElement>(
          '.backlog-sidebar .projects-rail-item, .backlog-sidebar .backlog-view-tab .backlog-filter'
        ).filter((r) => !r.classList.contains('backlog-sidebar-item--card'))
        const odd = rowsIn.filter((r) => Math.round(r.getBoundingClientRect().height) !== 30)
        await check(
          'every Tickets sidebar row is 30px tall',
          rowsIn.length >= 8 && odd.length === 0,
          `${rowsIn.length} rows; off: ${odd.map((r) => `${r.textContent?.trim().slice(0, 14)}=${r.getBoundingClientRect().height}`).join(', ')}`
        )
        await check(
          'epic rows show a progress ring',
          $$('[data-sidebar-epic="TEAM-60"] svg.backlog-epic-ring circle').length >= 1 &&
            Boolean($('[data-sidebar-epic="TEAM-60"] [data-epic-ring]'))
        )
        const head = (): HTMLElement | null =>
          $('[data-sidebar-section="epics"] .backlog-sidebar-section-head')
        await click(head())
        await check(
          'a section header folds its section',
          await until(() => !$('[data-sidebar-epic]'), 2000)
        )
        await click(head())
        await check(
          'and unfolds it again',
          await until(() => Boolean($('[data-sidebar-epic="TEAM-60"]')), 2000)
        )
        const card = (): HTMLElement | null => $('[data-sidebar-cycle="current"]')
        await check(
          'the current cycle is a card with its days left and a burn-up line',
          /days? left|Ends today|Ended/.test(card()?.textContent ?? '') &&
            Boolean(card()?.querySelector('svg polyline')) &&
            Boolean(card()?.querySelector('svg line')),
          card()?.textContent ?? 'no card'
        )
        await cycleFilter('All open')
        const allRows = rows().length
        await click(card())
        await check(
          'clicking the card filters to the cycle',
          (await until(() => rows().length > 0 && rows().length < allRows, 2000)) &&
            card()?.getAttribute('aria-pressed') === 'true',
          `${rows().length} of ${allRows} rows`
        )
        await cycleFilter('All open')
      }

      // Sidebar: an epic filters, a drop onto one sets it, ⌘B hides it all.
      await click($('[data-sidebar-epic="TEAM-60"]'))
      await check(
        'clicking an epic in the sidebar shows only its tickets',
        rows().length > 0 &&
          rows().every((r) => /Partner dashboards/.test(r.textContent ?? '')) &&
          Boolean($('.backlog-active-chip')),
        rows()
          .map((r) => r.dataset.issue)
          .join(', ')
      )
      await click($('[data-sidebar-epic="TEAM-60"]'))
      {
        const data = new DataTransfer()
        row('TEAM-201')?.dispatchEvent(
          new DragEvent('dragstart', { bubbles: true, dataTransfer: data })
        )
        const target = $('[data-sidebar-epic="TEAM-50"]')
        target?.dispatchEvent(
          new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: data })
        )
        target?.dispatchEvent(
          new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: data })
        )
        row('TEAM-201')?.dispatchEvent(
          new DragEvent('dragend', { bubbles: true, dataTransfer: data })
        )
      }
      await check(
        'dropping a ticket on a sidebar epic sets its epic',
        await until(() =>
          /Internal reporting/.test(
            row('TEAM-201')?.querySelector('[aria-label^="Epic:"]')?.textContent ?? ''
          )
        )
      )
      // The sidebar sits in the frame column beside the panel, not inside it.
      await check(
        'the Tickets sidebar is in the frame slot, not inside the main panel',
        Boolean($('[data-sidebar] .backlog-sidebar')) && !$('.main-pane .backlog-sidebar')
      )
      // It stays mounted and slides shut, so hidden is `inert`.
      await key('b', ['meta'])
      await check(
        '⌘B hides the sidebar',
        await until(() => Boolean($('[data-sidebar]')?.hasAttribute('inert')))
      )
      await key('b', ['meta'])
      await until(() => !$('[data-sidebar]')?.hasAttribute('inert'))

      // Keyboard edits on the focused ticket: P priority, S status, A assign.
      await click(row('PROJ-103'))
      await key('Escape')
      row('PROJ-103')?.focus()
      await key('p')
      await check('P opens the priority picker', Boolean($('.backlog-picker')))
      await typeText('low')
      await key('Enter')
      await check(
        'and picking one sets it',
        Boolean(row('PROJ-103')?.querySelector('[aria-label="Low priority"]'))
      )
      row('PROJ-103')?.focus()
      await key('s')
      await typeText('review')
      await key('Enter')
      await check(
        'S changes the status the same way',
        Boolean($('.backlog-group[data-lane="In Review"] [data-issue="PROJ-103"]'))
      )
      const assignedBefore = row('PROJ-103')
        ?.querySelector('.backlog-avatar')
        ?.getAttribute('aria-label')
      row('PROJ-103')?.focus()
      await key('a')
      await wait(300)
      const assignedAfter = row('PROJ-103')
        ?.querySelector('.backlog-avatar')
        ?.getAttribute('aria-label')
      await check(
        'A assigns it to you, or takes you off it',
        assignedBefore !== assignedAfter,
        `${assignedBefore} → ${assignedAfter}`
      )

      await click(row('PROJ-103'), ['meta'])
      await check(
        '⌘-click opens a ticket rather than picking it',
        ($('.backlog-drawer')?.getAttribute('aria-label') ?? '').startsWith('PROJ-103') &&
          !$('.backlog-bulk')
      )
      await key('Escape')
      await pick('TEAM-202')
      await pick('PROJ-101')
      await check(
        'the check picks tickets, and a bar offers to change them together',
        /2 selected/.test($('.backlog-bulk')?.textContent ?? '')
      )
      await check(
        'nothing in the selection bar spills out of its button',
        spills($('.backlog-bulk')).length === 0,
        spills($('.backlog-bulk')).join(', ')
      )
      await click(row('PROJ-102'))
      await check(
        'once picking, a plain click adds to the pick',
        /3 selected/.test($('.backlog-bulk')?.textContent ?? '') && !$('.backlog-drawer'),
        $('.backlog-bulk')?.textContent ?? 'no bar'
      )
      await click(byText('.backlog-bulk button', 'Epic'))
      await click(byText('.backlog-picker .cr-popover-item', 'Partner dashboards'))
      await check(
        'the bar sets an epic on all of them at once',
        await until(() =>
          ['TEAM-202', 'PROJ-102'].every((k) =>
            /Partner dashboards/.test(
              row(k)?.querySelector('.backlog-pill--accent')?.textContent ?? ''
            )
          )
        )
      )
      await click(byText('.backlog-bulk button', 'Priority'))
      await click(byText('.backlog-picker .cr-popover-item', 'Lowest'))
      await wait(400)
      await check(
        'a change from the bar lands on every picked ticket',
        Boolean(row('TEAM-202')?.querySelector('[aria-label="Lowest priority"]')) &&
          Boolean(row('PROJ-101')?.querySelector('[aria-label="Lowest priority"]'))
      )
      // The bar stays clear of an open panel.
      await key('Escape')
      await click(row('PROJ-103'))
      await until(() => Boolean($('.backlog-drawer')))
      await pick('TEAM-201')
      {
        const bar = $('.backlog-bulk')?.getBoundingClientRect()
        const panel = $('.backlog-drawer')?.getBoundingClientRect()
        await check(
          'with the panel open, the bar sits over the list, not under the panel',
          Boolean(bar && panel && bar.right <= panel.left),
          `bar right ${Math.round(bar?.right ?? 0)}, panel left ${Math.round(panel?.left ?? 0)}`
        )
        await check(
          'with the panel open, nothing in the bar spills out of its button',
          spills($('.backlog-bulk')).length === 0,
          spills($('.backlog-bulk')).join(', ')
        )
      }
      // Escape closes the panel first, then clears the pick.
      await key('Escape')
      await key('Escape')
      await check('Escape clears the selection', !$('.backlog-bulk'))

      // Saved views
      await click(byText('.backlog-filter', 'Mine'))
      const mineCount = rows().length
      await click(byText('.backlog-filter', 'Save view'))
      await typeText('My tickets')
      await key('Enter')
      await check(
        'the current filters can be saved as a view',
        Boolean($('.backlog-view-tab--selected')) &&
          /My tickets/.test($('.backlog-view-tab--selected')?.textContent ?? '')
      )
      await click(byText('.backlog-filter', 'Everyone'))
      await click(byText('.backlog-view-tab .backlog-filter', 'My tickets'))
      await check(
        'and applied again in one click',
        rows().length === mineCount && Boolean($('.backlog-view-tab--selected')),
        `${rows().length} vs ${mineCount}`
      )
      // Filters change the view you're in, in place: adding someone on Mine
      // gives you and them, not the empty overlap of two filters.
      {
        const openFilter = async (): Promise<void> => {
          await click($('.backlog-menu-button[aria-label^="Filter"]'))
          await until(() => Boolean($('.backlog-filter-menu')))
        }
        // By now an earlier check has assigned "Someone Else"'s ticket to you,
        // so Unassigned is the other choice the list is sure to have.
        const unassigned = (): number =>
          rows().filter((r) => r.querySelector('.backlog-avatar--none')).length
        await openFilter()
        await click(
          $$<HTMLElement>('.backlog-filter-menu .backlog-filter-people button').find((b) =>
            (b.textContent ?? '').includes('Unassigned')
          )
        )
        await key('Escape')
        await check(
          'adding to the Assignee filter on Mine shows yours and theirs',
          // Mine plus Unassigned can be everyone on the fixture board, which is
          // then the Everyone filter: what matters is that theirs show too.
          rows().length > mineCount && unassigned() > 0,
          `${rows().length} rows (mine ${mineCount}), ${unassigned()} unassigned`
        )
        await check(
          'and the saved view stays selected, marked as changed, with Save and Reset',
          Boolean(
            $('.backlog-filter-tabs .backlog-view-tab--selected .backlog-view-tab-changed')
          ) &&
            Boolean(byText('.backlog-filter-tabs .backlog-view-tab-action', 'Save')) &&
            Boolean(byText('.backlog-filter-tabs .backlog-view-tab-action', 'Reset')),
          $('.backlog-view-tab--selected')?.textContent ?? 'no view selected'
        )
        await click(byText('.backlog-filter-tabs .backlog-view-tab-action', 'Reset'))
        await check(
          'Reset puts the view back as saved',
          rows().length === mineCount && !$('.backlog-view-tab-changed'),
          `${rows().length} vs ${mineCount}`
        )
        await click(byText('.backlog-filter', 'Everyone'))
        await openFilter()
        const cycleItem = (label: string): HTMLElement | undefined =>
          $$<HTMLElement>('.backlog-filter-menu .backlog-menu-item').find((b) =>
            (b.textContent ?? '').startsWith(label)
          )
        await click(cycleItem('Current cycle'))
        await click(cycleItem('kestrel'))
        await key('Escape')
        const chip = $$('.backlog-active-chip').find((c) => /Cycle:/.test(c.textContent ?? ''))
        await check(
          'two cycles can be shown together',
          /honey-buzzard \+ kestrel/.test(chip?.textContent ?? ''),
          chip?.textContent ?? 'no cycle chip'
        )
        chip?.querySelector<HTMLButtonElement>('button')?.click()
        await wait(300)
      }
      $<HTMLButtonElement>('[aria-label="Delete view My tickets"]')?.click()
      await wait(300)
      await check('a view can be deleted', !$('.backlog-view-tab'))
      await click(byText('.backlog-filter', 'Everyone'))

      // Panel: estimate, labels, and the pull request offer
      await click(row('PROJ-101'))
      await wait(500)
      await until(() => Boolean($('.backlog-drawer [aria-label^="Estimate"]')))
      await click($('.backlog-drawer [aria-label^="Estimate"]'))
      await until(() => Boolean($('.backlog-drawer input[aria-label="Estimate"]')))
      setText($<HTMLInputElement>('.backlog-drawer input[aria-label="Estimate"]'), '1d')
      $<HTMLInputElement>('.backlog-drawer input[aria-label="Estimate"]')?.focus()
      await key('Enter')
      await check(
        'the estimate can be edited',
        await until(() =>
          [...(row('PROJ-101')?.querySelectorAll('.backlog-pill') ?? [])].some(
            (p) => p.textContent === '1d'
          )
        ),
        `panel ${$('.backlog-drawer')?.getAttribute('aria-label')?.slice(0, 8) ?? 'closed'}, input ${Boolean($('.backlog-drawer input[aria-label="Estimate"]'))}, row pills ${[...(row('PROJ-101')?.querySelectorAll('.backlog-pill') ?? [])].map((p) => p.textContent).join('|')}`
      )
      await click($('.backlog-drawer input[aria-label="Add a label"]'))
      await typeText('urgent')
      await key('Enter')
      await wait(300)
      await check(
        'a label can be added',
        Boolean($('.backlog-drawer [aria-label="Remove label urgent"]'))
      )
      await click($('.backlog-drawer [aria-label="Remove label urgent"]'))
      await wait(300)
      await check('and removed', !$('.backlog-drawer [aria-label="Remove label urgent"]'))

      await check(
        'the panel offers the next statuses in the workflow, one click each',
        $$('.backlog-drawer .backlog-next-status-option').length > 0,
        $('.backlog-drawer .backlog-next-status')?.textContent ?? 'none'
      )

      // Assignee: anyone, not only you.
      await setSelect(
        $<HTMLElement>('.backlog-drawer .cr-select[aria-label="Assignee"]'),
        'fixture-someone'
      )
      await check(
        'a ticket can be assigned to someone else',
        await until(
          () =>
            $<HTMLElement>('.backlog-drawer .cr-select[aria-label="Assignee"]')?.dataset.value ===
            'fixture-someone'
        ),
        $<HTMLElement>('.backlog-drawer .cr-select[aria-label="Assignee"]')?.dataset.value ??
          'no select'
      )
      await setSelect($<HTMLElement>('.backlog-drawer .cr-select[aria-label="Assignee"]'), 'me')
      await until(
        () =>
          $<HTMLElement>('.backlog-drawer .cr-select[aria-label="Assignee"]')?.dataset.value ===
          'me'
      )

      // Moving an epic's last ticket out leaves the sidebar where it was.
      {
        const epicOrder = (): string =>
          $$<HTMLElement>('[data-sidebar-epic]')
            .map((e) => e.dataset.sidebarEpic)
            .join(',')
        const before = epicOrder()
        const parentSelect = $<HTMLElement>('.backlog-drawer .cr-select[aria-label="Parent"]')
        const was = parentSelect?.dataset.value ?? ''
        const other = (await selectValues(parentSelect)).find((v) => v && v !== was)
        await setSelect(parentSelect, other ?? '')
        await until(
          () =>
            $<HTMLElement>('.backlog-drawer .cr-select[aria-label="Parent"]')?.dataset.value ===
            other
        )
        await wait(300)
        await check(
          "moving an epic's last ticket out doesn't reshuffle the sidebar",
          Boolean(before) && epicOrder() === before,
          `${before} -> ${epicOrder()}`
        )
        await setSelect($<HTMLElement>('.backlog-drawer .cr-select[aria-label="Parent"]'), was)
        await until(
          () =>
            $<HTMLElement>('.backlog-drawer .cr-select[aria-label="Parent"]')?.dataset.value === was
        )
      }
      await setSelect(
        $<HTMLElement>('.backlog-drawer .cr-select[aria-label="Link a session"]'),
        'fixture-rec-ready'
      )
      await wait(800)
      await check(
        'a linked session with an open PR offers to move the ticket on',
        /#42/.test($('.backlog-drawer .backlog-ticket-pr')?.textContent ?? ''),
        $('.backlog-drawer .backlog-work')?.textContent ?? 'no offer'
      )
      await check(
        'and the row swaps the branch for the pull request',
        await until(() =>
          Boolean(row('PROJ-101')?.querySelector('[aria-label^="Pull request #42"]'))
        )
      )
      // Visibility, not display: the hover tools keep their room, so a real click
      // lands on them whether or not the pointer got there first.
      await click($('.backlog-drawer .backlog-ticket-pr [aria-label="Add note with link"]'))
      await wait(400)
      await check(
        'Add note with link puts the PR on the ticket',
        $$('.backlog-comment').some((c) => /#42/.test(c.textContent ?? ''))
      )
      await click(byText('.backlog-drawer .backlog-next-status-option', 'In Review'))
      await wait(400)
      await check(
        'Move to In Review moves it',
        $<HTMLElement>('.backlog-drawer .cr-select[aria-label="Status"]')?.dataset.value ===
          'In Review'
      )
      await click($('.backlog-drawer [aria-label="Unlink this session"]'))
      await key('Escape')

      // Columns: your own, from the ⋯ menu; Jira's board stays the default.
      await click($('.backlog-menu-button[aria-label^="Display"]'))
      await click(byText('.backlog-display-menu .cr-popover-item', 'Columns'))
      await wait(300)
      setText($<HTMLInputElement>('input[aria-label="Column 1 name"]'), 'Not started')
      {
        const data = new DataTransfer()
        $('[data-status-chip="In Review"]')?.dispatchEvent(
          new DragEvent('dragstart', { bubbles: true, dataTransfer: data })
        )
        const hiddenZone = $('[data-columns-target="hidden"]')
        hiddenZone?.dispatchEvent(
          new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: data })
        )
        hiddenZone?.dispatchEvent(
          new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: data })
        )
        await wait(200)
      }
      await check(
        'a status can be dragged into Hidden',
        Boolean($('[data-columns-target="hidden"] [data-status-chip="In Review"]'))
      )
      await click(byText('.cr-modal button', 'Save columns'))
      await wait(400)
      await click($('[aria-label="Board view"]'))
      const boardNames = $$('.backlog-column').map((c) => c.dataset.status ?? '')
      await check(
        'saved columns rename and hide columns, and that status’s tickets',
        boardNames.includes('Not started') &&
          !boardNames.includes('In Review') &&
          Boolean($('.backlog-hidden-note')),
        boardNames.join(' / ')
      )
      await click($('[aria-label="List view"]'))
      await click($('.backlog-hidden-note button'))
      await wait(300)
      await click(byText('.cr-modal button', 'Reset to Jira board'))
      await wait(400)
      await check(
        "and one click goes back to the Jira board's columns",
        $$('.backlog-group').some((g) => g.dataset.lane === 'In Review') &&
          !$('.backlog-hidden-note')
      )

      // New ticket (C)
      await click($('.backlog-title'))
      await key('c')
      await check('C opens New ticket', Boolean($('.cr-modal .backlog-create')))
      await wait(300)
      await typeText('Write the refunds runbook')
      await click(byText('.cr-modal button', 'Create ticket'))
      await wait(600)
      const created = rows().find((r) => /Write the refunds runbook/.test(r.textContent ?? ''))
      await check(
        'creating a ticket adds it and opens it',
        Boolean(created) &&
          /Write the refunds runbook/.test($('.backlog-drawer')?.getAttribute('aria-label') ?? ''),
        created?.dataset.issue ?? 'not listed'
      )
      await key('Escape')

      // Board: columns, and a drag across them
      await click($('[aria-label="Board view"]'))
      await wait(500)
      const columns = $$('.backlog-column')
      const columnNames = columns.map((c) => c.dataset.status ?? '')
      await check(
        "the board uses the Jira board's own columns",
        columns.length === 5 && columnNames.includes('Backlog/Not started'),
        columnNames.join(' / ')
      )
      const card = $('.backlog-card[data-issue="TEAM-202"]')
      const target = $('.backlog-column[data-status="In Progress"]')
      const dt = new DataTransfer()
      card?.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: dt }))
      target?.dispatchEvent(
        new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt })
      )
      target?.dispatchEvent(
        new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt })
      )
      await wait(500)
      await check(
        'dragging a card to another column moves the ticket there',
        Boolean(
          $('.backlog-column[data-status="In Progress"] .backlog-card[data-issue="TEAM-202"]')
        )
      )
      await check(
        'board cards show the session a ticket is in',
        Boolean($('.backlog-card[data-issue="PROJ-102"] .backlog-session-chip'))
      )
      await groupBy('Epic')
      await click($('[aria-label="Collapse Internal reporting"]'))
      await check(
        'board swimlanes collapse too',
        Boolean($('.backlog-lane[data-lane="TEAM-50"]')) &&
          !$('.backlog-lane[data-lane="TEAM-50"] .backlog-card')
      )
      await click($('[aria-label="Expand Internal reporting"]'))
      await groupBy('Status')
      await click($('.backlog-menu-button[aria-label^="Filter"]'))
      await click(byText('.backlog-filter-menu button', 'Hide done'))
      await key('Escape')
      await check(
        'on the board, a filtered-out column stays as a drop target',
        Boolean($('.backlog-column--filtered[data-status="Done/Not doing"]'))
      )
      {
        // A title with a long unbroken URL breaks inside its card; the column
        // keeps its width, in line with its header and every other lane.
        const card = $<HTMLElement>('.backlog-card')
        const key0 = card?.dataset.issue ?? ''
        const before = card?.querySelector('.backlog-card-summary')?.textContent ?? ''
        await click(card)
        await until(() => Boolean($('.backlog-drawer')))
        await click($('.backlog-drawer-summary'))
        setText(
          $<HTMLInputElement>('.backlog-drawer-summary-form input'),
          'https://metabase.example.com/dashboard/1021-weekly-metrics-with-a-very-long-unbroken-path-segment'
        )
        $('.backlog-drawer-summary-form')?.dispatchEvent(
          new Event('submit', { bubbles: true, cancelable: true })
        )
        await wait(500)
        await key('Escape')
        await until(() => !$('.backlog-drawer'))
        // Every column in a lane is the same width; the bug made the one
        // holding the long title wider than its neighbours.
        const widths = $$<HTMLElement>('.backlog-lane .backlog-board').map((lane) =>
          [...lane.children].map((col) => Math.round(col.getBoundingClientRect().width))
        )
        const uneven = widths.filter((w) => w.length > 1 && Math.max(...w) - Math.min(...w) > 2)
        await check(
          'a long unbroken title wraps in its card; every column in a lane stays the same width',
          widths.length > 0 && uneven.length === 0,
          widths.map((w) => w.join('/')).join(' | ')
        )
        // Put the title back.
        await click($(`.backlog-card[data-issue="${key0}"]`))
        await until(() => Boolean($('.backlog-drawer')))
        await click($('.backlog-drawer-summary'))
        setText($<HTMLInputElement>('.backlog-drawer-summary-form input'), before)
        $('.backlog-drawer-summary-form')?.dispatchEvent(
          new Event('submit', { bubbles: true, cancelable: true })
        )
        await wait(400)
        await key('Escape')
        await until(() => !$('.backlog-drawer'))

        // A card's pick check sits in its bottom-right corner: it takes no room
        // in the top row (so priority starts at the edge) and covers nothing.
        const hit = (x: DOMRect, y: DOMRect): boolean =>
          x.left < y.right && y.left < x.right && x.top < y.bottom && y.top < x.bottom
        const clashes = $$<HTMLElement>('.backlog-card').filter((card) => {
          const pick = card.querySelector('.backlog-card-pick')
          if (!pick || pick.closest('.backlog-card-top')) return true
          const box = pick.getBoundingClientRect()
          // The summary's box spans the card; what must stay clear is its text,
          // line by line.
          const summary = card.querySelector('.backlog-card-summary')
          const lines = summary
            ? (() => {
                const range = document.createRange()
                range.selectNodeContents(summary)
                return [...range.getClientRects()]
              })()
            : []
          return (
            [...card.querySelectorAll('.backlog-card-top > *, .backlog-pill')].some(
              (el) => el !== pick && hit(box, el.getBoundingClientRect())
            ) || lines.some((line) => hit(box, line))
          )
        })
        await check(
          "a board card's pick check takes no room in its top row and covers nothing",
          $$('.backlog-card .backlog-card-pick').length > 0 && clashes.length === 0,
          clashes.map((c) => c.dataset.issue).join(', ') ||
            `${$$('.backlog-card .backlog-card-pick').length} checks`
        )
      }
      await click($('.backlog-menu-button[aria-label^="Filter"]'))
      await click(byText('.backlog-filter-menu button', 'Clear filters'))
      await key('Escape')
      await click($('[aria-label="List view"]'))
      await groupBy('Status')
      await wait(300)
      {
        // Group headers are text on a hairline: none is filled like a card.
        const fillOf = (token: string): string => {
          const probe = document.createElement('div')
          probe.style.background = `var(${token})`
          document.body.appendChild(probe)
          const c = getComputedStyle(probe).backgroundColor
          probe.remove()
          return c
        }
        const raised = [fillOf('--surface'), fillOf('--surface-raised')]
        const titles = $$<HTMLElement>('.backlog-group-title, .backlog-subgroup-title')
        const filled = titles.filter((t) => raised.includes(getComputedStyle(t).backgroundColor))
        await check(
          'group headers have no filled background',
          titles.length > 0 && filled.length === 0,
          `${titles.length} headers, filled: ${filled.map((t) => t.textContent).join(', ')}`
        )
      }
      {
        // Meta columns: every row puts each value at the same x, at volume too.
        await api.invoke('dev:jira-filler', 60)
        await refreshTickets()
        const cells = ['type', 'estimate', 'session', 'pr', 'slack', 'age', 'updated', 'avatar']
        const spread = (): string[] =>
          cells.flatMap((c) => {
            const xs = $$<HTMLElement>(`.backlog-row .backlog-cell--${c}`).map((el) =>
              Math.round(el.getBoundingClientRect().left)
            )
            return new Set(xs).size > 1 ? [`${c}: ${[...new Set(xs)].join('/')}`] : []
          })
        const emptyCellsKept = $$('.backlog-row').every(
          (r) => r.querySelectorAll('.backlog-cell').length >= 8
        )
        await check(
          'every row puts its meta columns at the same x, with 60 more tickets',
          $$('.backlog-row').length > 40 && spread().length === 0 && emptyCellsKept,
          `${$$('.backlog-row').length} rows; uneven: ${spread().join('; ')}`
        )
        await groupBy('Epic', 'Status')
        await wait(300)
        await check(
          'and still when grouped by epic then status',
          spread().length === 0,
          spread().join('; ')
        )
        {
          // An epic's header: the name is bold, and its reference sits on the
          // same baseline as the name.
          const baselineOf = (el: HTMLElement): number => {
            const probe = document.createElement('span')
            probe.style.cssText =
              'display:inline-block;width:0;height:0;vertical-align:baseline;overflow:hidden'
            el.appendChild(probe)
            const y = probe.getBoundingClientRect().bottom
            probe.remove()
            return y
          }
          const header = $$<HTMLElement>('.backlog-group-title').find((t) =>
            t.querySelector('.backlog-group-hint')
          )
          const nameEl = header?.querySelector<HTMLElement>('.backlog-group-name') ?? null
          const refEl = header?.querySelector<HTMLElement>('.backlog-group-hint') ?? null
          const drift = nameEl && refEl ? Math.abs(baselineOf(nameEl) - baselineOf(refEl)) : 99
          await check(
            "an epic header has a bold name and its reference on the name's baseline",
            Boolean(nameEl) && Number(getComputedStyle(nameEl!).fontWeight) >= 600 && drift <= 1,
            `weight ${nameEl ? getComputedStyle(nameEl).fontWeight : 'none'}, name ${nameEl?.outerHTML.slice(0, 90)}, label weight ${nameEl?.parentElement ? getComputedStyle(nameEl.parentElement).fontWeight : ''}, header ${header?.className} (${header ? getComputedStyle(header).fontWeight : ''}), baseline off by ${drift.toFixed(2)}px`
          )
        }
        await groupBy('Status')
        const long = $$<HTMLElement>('.backlog-row-summary').filter(
          (el) => el.scrollWidth > el.clientWidth
        )
        await check(
          'long titles are cut short instead of pushing a column over',
          long.length > 0 && spread().length === 0,
          `${long.length} cut titles`
        )
        {
          // A title runs on across empty columns and is cut only where the
          // row is full: nothing is cut with room still to its right.
          const rowFit = (): {
            cutWithRoom: string[]
            whole: number
            cut: number
            chips: string[]
          } => {
            const cutWithRoom: string[] = []
            const chips: string[] = []
            let whole = 0
            let cut = 0
            for (const r of $$<HTMLElement>('.backlog-row')) {
              const title = r.querySelector<HTMLElement>('.backlog-row-summary')
              if (!title) continue
              const filled = [...r.querySelectorAll<HTMLElement>('.backlog-cell')].filter(
                (c) =>
                  c.offsetParent !== null &&
                  c.childElementCount + (c.textContent?.trim().length ?? 0) > 0
              )
              const nextLeft = Math.min(...filled.map((c) => c.getBoundingClientRect().left))
              const gap = nextLeft - title.getBoundingClientRect().right
              if (title.scrollWidth > title.clientWidth) {
                cut++
                if (gap > 16) cutWithRoom.push(`${r.dataset.issue} (${Math.round(gap)}px free)`)
              } else whole++
              const chip = r.querySelector<HTMLElement>('.backlog-session-chip')
              const cell = r.querySelector<HTMLElement>('.backlog-cell--session')
              if (chip && cell) {
                const cb = chip.getBoundingClientRect()
                const cellBox = cell.getBoundingClientRect()
                if (chip.scrollWidth > chip.clientWidth || cb.right > cellBox.right + 0.5)
                  chips.push(`${r.dataset.issue} "${chip.textContent}"`)
              }
            }
            return { cutWithRoom, whole, cut, chips }
          }
          const wide = rowFit()
          const widths = $$<HTMLElement>('.backlog-row-summary').map((t) => t.clientWidth)
          await check(
            'a title is cut only when its row is full; a quiet row shows its whole title; session chips never clip',
            wide.cutWithRoom.length === 0 &&
              wide.whole > 0 &&
              wide.cut > 0 &&
              Math.max(...widths) - Math.min(...widths) > 60 &&
              wide.chips.length === 0,
            `cut with room: ${wide.cutWithRoom.join(', ')}; whole ${wide.whole}, cut ${wide.cut}; clipped chips: ${wide.chips.join(', ')}; spread ${Math.max(...widths) - Math.min(...widths)}; sample ${$$<HTMLElement>(
              '.backlog-row-summary'
            )
              .slice(0, 3)
              .map((t) => `${t.scrollWidth}/${t.clientWidth}`)
              .join(' ')}`
          )
          // The same beside the docked panel.
          await click($('.backlog-row'))
          await until(() => Boolean($('.backlog-drawer')))
          await wait(300)
          const narrow = rowFit()
          await check(
            'beside the docked panel a title is still cut only when its row is full, and session chips never clip',
            narrow.cutWithRoom.length === 0 && narrow.whole > 0 && narrow.chips.length === 0,
            `cut with room: ${narrow.cutWithRoom.join(', ')}; whole ${narrow.whole}, cut ${narrow.cut}; clipped chips: ${narrow.chips.join(', ')}`
          )
          await key('Escape')
          await wait(300)
        }
        await api.invoke('dev:jira-filler', 0)
        await refreshTickets()
      }
      {
        // Three times on a row, each saying what it is: "est. 1d", the ring,
        // "2d ago". And the session chip ("stopped +1") isn't cut off.
        // "est." is drawn by CSS (::before) so the pill's own text stays the value.
        const est = $$('.backlog-row [data-cell="estimate"] .backlog-pill')
          .map(
            (c) =>
              getComputedStyle(c, '::before').content.replace(/"/g, '') +
              ' ' +
              (c.textContent?.trim() ?? '')
          )
          .filter((t) => t.trim())
        const upd = $$('.backlog-row [data-cell="updated"]')
          .map((c) => c.textContent?.trim() ?? '')
          .filter(Boolean)
        await check(
          'estimates read "est. …" and last updates read "… ago" or "on …"',
          est.length > 0 &&
            est.every((t) => /^est\./.test(t)) &&
            upd.length > 0 &&
            upd.every((t) => / ago$|^on /.test(t)),
          `estimates: ${est.slice(0, 3).join(', ')}; updates: ${upd.slice(0, 3).join(', ')}`
        )
        const clipped = $$<HTMLElement>('.backlog-row [data-cell="session"] > *').filter(
          (el) =>
            el.getBoundingClientRect().right >
            (el.closest('[data-cell]') as HTMLElement).getBoundingClientRect().right + 1
        )
        await check(
          'session chips fit their column',
          clipped.length === 0,
          `${clipped.length} clipped: ${clipped.map((c) => c.textContent).join(' | ')}`
        )
      }
      {
        // The age ring: days beside it, attention colour from a week.
        const days = (k: string): string | undefined =>
          row(k)?.querySelector<HTMLElement>('[data-age-days]')?.dataset.ageDays
        const tone = (k: string): string =>
          row(k)?.querySelector('.backlog-age')?.className ?? 'none'
        await check(
          'every row has an age ring with its days, from the status change date',
          $$('.backlog-row').every((r) => r.querySelector('.backlog-age svg circle')) &&
            days('PROJ-101') === '4' &&
            /4d/.test(row('PROJ-101')?.querySelector('.backlog-age')?.textContent ?? '') &&
            days('TEAM-201') === '9',
          `PROJ-101 ${days('PROJ-101')}, TEAM-201 ${days('TEAM-201')}`
        )
        await check(
          'under 3 days the ring is muted, from 3 it is normal, from 7 it is attention',
          /--quiet/.test(tone('PROJ-102')) &&
            /--normal/.test(tone('PROJ-101')) &&
            /--attention/.test(tone('TEAM-201')),
          `${tone('PROJ-102')} | ${tone('PROJ-101')} | ${tone('TEAM-201')}`
        )
        const tip = (k: string): string =>
          row(k)?.querySelector<HTMLElement>('.backlog-age')?.title ?? 'none'
        await check(
          'a ticket with no status change date falls back to when it was updated, and says so',
          /since the last update/.test(tip('PROJ-103')) && /in progress/.test(tip('PROJ-101')),
          `${tip('PROJ-103')} | ${tip('PROJ-101')}`
        )
      }
      {
        // Stuck longest: TEAM-201 (9 days) goes ahead of PROJ-101 (4) and PROJ-102 (1).
        const order = (): string[] => rows().map((r) => r.dataset.issue ?? '')
        const before = order()
        await click($('.backlog-menu-button[aria-label^="Display"]'))
        await click($('.backlog-display-menu [data-sort="stuck"]'))
        await key('Escape')
        await wait(300)
        const after = order()
        await check(
          'Display > Stuck longest puts the ticket that sat longest first in its group',
          after.indexOf('TEAM-201') >= 0 &&
            after.indexOf('TEAM-201') < after.indexOf('PROJ-101') &&
            after.indexOf('PROJ-101') < after.indexOf('PROJ-102') &&
            before.indexOf('PROJ-101') < before.indexOf('TEAM-201'),
          `${before.join(',')} -> ${after.join(',')}`
        )
        await click($('.backlog-menu-button[aria-label^="Display"]'))
        await click($('.backlog-display-menu [data-sort="default"]'))
        await key('Escape')
        await wait(300)
      }
      {
        // The peek panel opens with the ticket's session, when there is one.
        await click(row('PROJ-102'))
        await until(() => Boolean($('.backlog-drawer')))
        const block = $<HTMLElement>('.backlog-drawer .backlog-linked-session')
        await check(
          'the panel for a ticket in a session leads with that session, its status and a way in',
          Boolean(block) &&
            /needs an answer/.test(block?.textContent ?? '') &&
            /Open session/.test(block?.textContent ?? ''),
          block?.textContent ?? 'no block'
        )
        await key('Escape')
        await until(() => !$('.backlog-drawer'))
        await click(row('PROJ-101'))
        await until(() => Boolean($('.backlog-drawer')))
        await check(
          'the panel for a ticket with no session has no session block',
          !$('.backlog-drawer .backlog-linked-session')
        )
        await key('Escape')
        await until(() => !$('.backlog-drawer'))
      }
      await api.invoke('sessions:rename', 'fixture-rec-waiting', 'Waiting session')
      await ctx.refreshSessions()
    }
  }
}
