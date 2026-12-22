// Page checks: tickets.

import {
  wait,
  input,
  click,
  key,
  typeText,
  until,
  byText,
  api,
  settle,
  $,
  $$,
  type Section
} from './helpers'
import type { Harness } from './harness'

export function ticketBarFilter(h: Harness): Section {
  const { rows, row, cycleFilter, ctx, check } = h
  // ---- Ticket bar filter ----
  return {
    name: 'Ticket bar filter',
    run: async () => {
      await ctx.goTo('home')
      await wait(400)
      await click(byText('.app-titlebar-no-drag .cr-segmented__option', 'Tickets'))
      await wait(900)
      await click($('[aria-label="List view"]'))
      await click(byText('.backlog-filter', 'Everyone'))
      if ($('[data-filter-chip="done"] button')) await click($('[data-filter-chip="done"] button'))
      await cycleFilter('All open')
      const total = rows().length
      const filterInput = (): HTMLInputElement | null =>
        $<HTMLInputElement>('input[aria-label="Filter tickets"]')

      await check(
        'the bar has no search box, only a filter button',
        !$('input[type="search"]') &&
          !filterInput() &&
          Boolean($('.backlog-search-slot [aria-label="Filter tickets"]')),
        $('.backlog-search-slot')?.innerHTML.slice(0, 80) ?? 'no slot'
      )

      // Typing with nothing focused starts the filter. "f" is not a shortcut here.
      await click($('.backlog-title'))
      await key('f')
      await typeText('resh')
      await check(
        'typing a letter shows a filter chip and filters in place',
        filterInput()?.value === 'fresh' &&
          /^Filter:/.test($('[data-ticket-filter]')?.textContent ?? '') &&
          rows().length === 1 &&
          Boolean(row('PROJ-103')),
        `${filterInput()?.value ?? 'no input'}; ${rows()
          .map((r) => r.dataset.issue)
          .join(', ')}`
      )
      await key('Backspace')
      await check('Backspace edits the filter', filterInput()?.value === 'fres')
      await key('Escape')
      await check(
        'Escape clears it and the chip goes',
        !filterInput() && rows().length === total,
        `${rows().length} of ${total}`
      )

      // Shortcut letters keep their meaning: C is New ticket, not the start of a filter.
      await click($('.backlog-title'))
      await key('c')
      await check(
        'a shortcut letter still runs its shortcut',
        Boolean($('.cr-modal .backlog-create')) && !filterInput()
      )
      await key('Escape')
      await wait(300)

      // "/" is the way in for words that start with a shortcut letter, and the
      // button does the same.
      await click($('.backlog-title'))
      await key('/')
      await typeText('orders')
      await check(
        '"/" starts the filter for a word that begins with a shortcut letter',
        filterInput()?.value === 'orders',
        filterInput()?.value ?? 'no input'
      )
      await key('Enter')
      await check(
        'Enter moves to the list and the chip stays',
        Boolean(filterInput()) &&
          (document.activeElement as HTMLElement | null)?.dataset?.issue !== undefined,
        document.activeElement?.tagName ?? 'none'
      )
      await key('Backspace')
      await check('Backspace from the list edits it too', filterInput()?.value === 'order')
      await key('Escape')
      await check('Escape from the list clears it', !filterInput() && rows().length === total)

      await click($('.backlog-search-slot [aria-label="Filter tickets"]'))
      await typeText('runbook')
      await check(
        // Backlog (same shard) adds "Write the refunds runbook", so count
        // matches by title rather than expecting exactly one.
        'the button opens the filter, matching a ticket by title',
        rows().length < total &&
          Boolean(row('TEAM-202')) &&
          rows().every((r) => /runbook/i.test(r.textContent ?? '')),
        rows()
          .map((r) => r.dataset.issue)
          .join(', ')
      )
      await click($('[data-ticket-filter] button[aria-label="Clear the filter"]'))
      await check(
        'the ✕ clears it',
        !filterInput() && rows().length === total,
        `${rows().length} of ${total}`
      )

      // The filter also reads the ticket's key and its assignee.
      await click($('.backlog-title'))
      await key('/')
      await typeText('proj-103')
      await check(
        'the filter matches a ticket by key',
        rows().length === 1 && Boolean(row('PROJ-103')),
        rows()
          .map((r) => r.dataset.issue)
          .join(', ')
      )
      await key('Escape')
      await click($('.backlog-title'))
      // Earlier sections reassign tickets, so take the name from the list.
      const assigneeOf = (r: HTMLElement): string =>
        (r.querySelector('[aria-label^="Assignee: "]')?.getAttribute('aria-label') ?? '').replace(
          'Assignee: ',
          ''
        )
      const who =
        rows()
          .map(assigneeOf)
          .find((n) => n && n !== 'unassigned') ?? 'someone'
      const word = who.split(' ')[0].toLowerCase()
      await key('/')
      await typeText(word)
      await check(
        'the filter matches a ticket by assignee',
        rows().length > 0 &&
          rows().length < total &&
          rows().some((r) => assigneeOf(r) === who) &&
          rows().every(
            (r) =>
              assigneeOf(r).toLowerCase().includes(word) ||
              (r.textContent ?? '').toLowerCase().includes(word)
          ),
        rows()
          .map((r) => r.dataset.issue)
          .join(', ')
      )
      await key('Escape')
      await check('Escape clears the assignee filter', !filterInput() && rows().length === total)

      // Keys typed inside the ticket panel stay in the panel, and a long
      // filter does not wrap the bar when the panel narrows the list.
      await click(row('PROJ-102'))
      await until(() => Boolean($('.backlog-drawer')))
      await wait(400)
      $<HTMLElement>('.backlog-drawer button')?.focus()
      await key('f')
      await check('a letter typed in the ticket panel does not start a filter', !filterInput())
      await click(row('PROJ-102'))
      await key('/')
      await typeText('abcdefghijklmnopqrstuvwxyz0123456789')
      await wait(200)
      {
        const mid = (sel: string): number => {
          const r = $(sel)?.getBoundingClientRect()
          return r ? r.top + r.height / 2 : NaN
        }
        const titleMid = mid('.backlog-title')
        const menusMid = mid('.backlog-filter-menus')
        const rowH = $('.backlog-filters')?.getBoundingClientRect().height ?? 0
        await check(
          'a long filter keeps the bar on one line with the panel open',
          Math.abs(menusMid - titleMid) < 8 && rowH < 60,
          `title ${Math.round(titleMid)}, menus ${Math.round(menusMid)}, height ${Math.round(rowH)}`
        )
      }
      await key('Escape')
      await check('Escape clears the long filter', !filterInput())
      await key('Escape')
    }
  }
}

export function ticketSidebar(h: Harness): Section {
  const { row, drawer, openSessionByTitle, ctx, check } = h
  return {
    name: 'Ticket sidebar',
    run: async () => {
      const rect = (sel: string): DOMRect | null => $(sel)?.getBoundingClientRect() ?? null
      const stored = (): number => Number(localStorage.getItem('cr:ticket-width'))
      await ctx.goTo('home')
      await wait(400)
      await click(byText('.app-titlebar-no-drag .cr-segmented__option', 'Tickets'))
      await wait(900)
      await click($('[aria-label="List view"]'))
      await click(byText('.backlog-filter', 'Everyone'))
      await click(row('PROJ-103'))
      await until(() => Boolean(drawer()), 2000)
      await wait(300)
      {
        const main = rect('.main-pane')
        const panel = rect('.backlog-drawer')
        await check(
          'with a ticket open, the panel sits right of the main panel, not over it',
          Boolean(main && panel && panel.left >= main.right - 1),
          `main right ${Math.round(main?.right ?? 0)}, panel left ${Math.round(panel?.left ?? 0)}`
        )
        await check(
          'and it is 420px wide by default',
          Math.abs((panel?.width ?? 0) - 420) <= 24,
          `width ${Math.round(panel?.width ?? 0)}`
        )
        const tabs = $$<HTMLElement>('.backlog-header button')
        const spilled = tabs.filter((b) => {
          const r = b.getBoundingClientRect()
          return !main || r.width === 0 || r.right > main.right + 1 || r.left < main.left
        })
        await check(
          'the list header controls stay fully visible beside it',
          tabs.length >= 3 && spilled.length === 0,
          spilled.map((b) => b.textContent?.trim()).join(', ')
        )
        {
          const mp = getComputedStyle($('.main-pane') as Element)
          const gap = main && panel ? panel.left - main.right : 0
          const mid = document.elementFromPoint(
            Math.round((main?.right ?? 0) + gap / 2),
            Math.round((main?.top ?? 0) + (main?.height ?? 0) / 2)
          )
          const midBg = mid ? getComputedStyle(mid).backgroundColor : ''
          const frameBg = getComputedStyle($('.app-root') as Element).backgroundColor
          await check(
            'the main panel keeps its rounded right corners beside the sidebar',
            parseFloat(mp.borderTopRightRadius) > 0 && parseFloat(mp.borderBottomRightRadius) > 0,
            `${mp.borderTopRightRadius} / ${mp.borderBottomRightRadius}`
          )
          await check(
            'with a gap of frame between the main panel and the sidebar',
            gap >= 4 &&
              Boolean(
                mid && !$('.main-pane')?.contains(mid) && !$('.backlog-drawer')?.contains(mid)
              ) &&
              (midBg === frameBg || /rgba\(.*, 0\)|transparent/.test(midBg)),
            `gap ${Math.round(gap)}px, over ${mid?.className ?? 'nothing'} ${midBg}, frame ${frameBg}`
          )
        }
        const bg = getComputedStyle($('.backlog-drawer') as Element).backgroundColor
        const frame = getComputedStyle($('.app-root') as Element).backgroundColor
        await check(
          'the panel sits on the window frame, with no card of its own',
          (bg === frame || /rgba\(.*, 0\)|transparent/.test(bg)) &&
            getComputedStyle($('.backlog-drawer') as Element).boxShadow === 'none',
          `panel ${bg}, frame ${frame}`
        )
      }
      // Drag the left edge to resize.
      {
        const handle = rect('.ticket-resize-handle')
        const before = rect('.backlog-drawer')?.width ?? 0
        if (handle) {
          const x = Math.round(handle.left + 2)
          const y = Math.round(handle.top + handle.height / 2)
          await input({ type: 'mouseMove', x, y })
          await input({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 })
          // Spaced like a hand's drag. Sent back to back while four apps
          // run at once, only the first move reached the page.
          for (const dx of [20, 40, 60, 80]) {
            await input({ type: 'mouseMove', x: x - dx, y })
            await wait(40)
          }
          await input({ type: 'mouseUp', x: x - 80, y, button: 'left', clickCount: 1 })
          await settle()
        }
        // The drag's last moves can still be queued behind the re-renders of
        // the earlier ones when four apps run at once: wait for the width.
        await until(() => (rect('.backlog-drawer')?.width ?? 0) > before + 60, 2000)
        const after = rect('.backlog-drawer')?.width ?? 0
        await check(
          'dragging the left edge widens the panel',
          after > before + 60,
          `before ${Math.round(before)}, after ${Math.round(after)}, window ${window.innerWidth} (widest allowed is half)`
        )
        await check(
          'and the width is remembered',
          Math.abs(stored() - after) <= 2,
          `stored ${stored()}, width ${Math.round(after)}`
        )
        await key('Escape')
        await until(() => !$('.backlog-drawer'))
        await click(row('PROJ-103'))
        await until(() => Boolean(drawer()), 2000)
        await wait(300)
        await check(
          'it opens at that width next time',
          Math.abs((rect('.backlog-drawer')?.width ?? 0) - after) <= 2,
          `${Math.round(rect('.backlog-drawer')?.width ?? 0)} vs ${Math.round(after)}`
        )
        // Put it back for the sections after this one.
        const h2 = rect('.ticket-resize-handle')
        if (h2) {
          const x = Math.round(h2.left + 2)
          const y = Math.round(h2.top + h2.height / 2)
          await input({ type: 'mouseMove', x, y })
          await input({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 })
          // Spaced like a hand's drag, as in the widening check above.
          for (const dx of [40, 160, 280, 400]) {
            await input({ type: 'mouseMove', x: x + dx, y })
            await wait(40)
          }
          await input({ type: 'mouseUp', x: x + 400, y, button: 'left', clickCount: 1 })
          await settle()
        }
        await until(() => Math.abs((rect('.backlog-drawer')?.width ?? 0) - 340) <= 2, 2000)
        await check(
          'and it stops at the minimum, 340px',
          Math.abs((rect('.backlog-drawer')?.width ?? 0) - 340) <= 2,
          `${Math.round(rect('.backlog-drawer')?.width ?? 0)}`
        )
        localStorage.setItem('cr:ticket-width', '420')
      }
      await key('Escape')
      await until(() => !$('.backlog-drawer'))
      await check(
        'closing it gives the room back to the main panel',
        (rect('.ticket-column')?.width ?? 1) === 0
      )

      // Peek over a session docks the same way.
      await api.invoke(
        'sessions:rename',
        'fixture-rec-waiting',
        'PROJ-102 Review the orders model tests'
      )
      await ctx.refreshSessions()
      await wait(600)
      await openSessionByTitle('PROJ-102 Review the orders model tests')
      await click($('.session-detail-ticket'))
      await until(() => Boolean(drawer()), 3000)
      await wait(300)
      {
        const main = rect('.main-pane')
        const panel = rect('.backlog-drawer')
        await check(
          'the peek over a session docks on the frame beside the main panel',
          Boolean(main && panel && panel.left >= main.right - 1),
          `main right ${Math.round(main?.right ?? 0)}, panel left ${Math.round(panel?.left ?? 0)}`
        )
        const bg = getComputedStyle($('.backlog-drawer') as Element).backgroundColor
        await check(
          'and has no card background',
          bg === getComputedStyle($('.app-root') as Element).backgroundColor ||
            /rgba\(.*, 0\)|transparent/.test(bg),
          bg
        )
        await key('Escape')
        await until(() => !$('.backlog-drawer'))
        await check('Escape closes the peek', !$('.backlog-drawer'))
      }
      await api.invoke('sessions:rename', 'fixture-rec-waiting', 'Waiting session')
      await ctx.refreshSessions()
    }
  }
}

export function ticketPanelFields(h: Harness): Section {
  const { row, setText, cycleFilter, drawer, ctx, check } = h
  return {
    name: 'Ticket panel fields',
    run: async () => {
      await ctx.goTo('home')
      await wait(400)
      await click(byText('.app-titlebar-no-drag .cr-segmented__option', 'Tickets'))
      await wait(900)
      await click($('[aria-label="List view"]'))
      await click(byText('.backlog-filter', 'Everyone'))
      if ($('[data-filter-chip="done"] button')) await click($('[data-filter-chip="done"] button'))
      await cycleFilter('All open')
      await click(row('PROJ-101'))
      await until(() => Boolean(drawer()), 2000)
      await until(() => Boolean($('.backlog-drawer .backlog-comment')), 2000)

      // A: one property style, and an assignee picker with avatars and a filter.
      const props = ['Status', 'Priority', 'Assignee', 'Cycle', 'Parent']
      await check(
        'status, priority, assignee, cycle and parent are all the same picker button',
        props.every((p) => $(`.backlog-drawer .backlog-prop .cr-select[aria-label="${p}"]`)),
        props.filter((p) => !$(`.backlog-drawer .cr-select[aria-label="${p}"]`)).join(', ')
      )
      await check(
        'and none of them is a native select',
        !$('.backlog-drawer .backlog-props select')
      )
      $<HTMLElement>('.backlog-drawer .cr-select[aria-label="Assignee"]')?.click()
      await until(() => Boolean($('.backlog-picker [role="option"]')), 1500)
      const optionCount = $$('.backlog-picker [role="option"]').length
      await check(
        'the assignee picker shows an avatar beside every person',
        optionCount >= 3 &&
          $$('.backlog-picker [role="option"]').every((o) => o.querySelector('.backlog-avatar')),
        `${optionCount} options`
      )
      setText($<HTMLInputElement>('.backlog-picker-input'), 'jo')
      await wait(150)
      const filtered = $$<HTMLElement>('.backlog-picker [role="option"]')
      await check(
        'typing narrows the assignee list',
        filtered.length === 1 && filtered[0].dataset.value === 'fixture-jo',
        filtered.map((o) => o.dataset.value).join(',')
      )
      await click(filtered[0])
      await check(
        'picking from the filtered list assigns the ticket',
        await until(
          () =>
            $<HTMLElement>('.backlog-drawer .cr-select[aria-label="Assignee"]')?.dataset.value ===
            'fixture-jo',
          2000
        )
      )

      // C: the timeline under the comments.
      const lines = (): string[] =>
        $$('.backlog-drawer [aria-label="Activity"] .activity-line').map((l) => l.textContent ?? '')
      await check(
        'an Activity timeline sits under the comments',
        Boolean($('.backlog-drawer .backlog-comment')) &&
          Boolean(
            $('.backlog-drawer [aria-label="Activity"]')?.compareDocumentPosition(
              $$('.backlog-drawer .backlog-comment').pop()!
            ) === Node.DOCUMENT_POSITION_PRECEDING
          ),
        lines().join(' | ')
      )
      await check(
        'it lists the ticket history from Jira',
        lines().some((l) => l.includes('Priority set to High'))
      )
      await check(
        'and the assignment just made, newest first',
        await until(() => /Assigned to Jo Fixture/.test(lines()[0] ?? ''), 2500),
        lines().join(' | ')
      )
      await click($('.backlog-drawer .backlog-next-status-option'))
      await check(
        'a status move adds a line',
        await until(() => /^Moved to/.test(lines()[0] ?? ''), 2500),
        lines().join(' | ')
      )

      // B: the description edits as formatted text and saves as Jira markup.
      await click(byText('.backlog-drawer button', 'Edit'))
      await until(() => Boolean($('.backlog-drawer .wiki-editable')), 1500)
      await check(
        'Edit opens a formatted editor, not a textarea of markup',
        Boolean($('.backlog-drawer .wiki-editable')) &&
          !$('.backlog-drawer textarea[aria-label="Description"]') &&
          Boolean($('.backlog-drawer [aria-label="Formatting"]'))
      )
      const editor = $<HTMLElement>('.backlog-drawer .wiki-editable')!
      editor.innerHTML = '<p>word</p>'
      const para = editor.querySelector('p')!
      window.getSelection()?.selectAllChildren(para)
      await click($('.backlog-drawer [aria-label="Bold"]'))
      await check(
        'the Bold button formats the selected text',
        /<(b|strong)>word<\/(b|strong)>/.test(editor.innerHTML),
        editor.innerHTML
      )
      editor.innerHTML =
        '<h2>Plan</h2><ul><li>one</li><li>two</li></ul><pre>a = 1</pre>' +
        '<p>See <a href="https://example.com">docs</a> and <b>bold</b></p>'
      editor.dispatchEvent(new Event('input', { bubbles: true }))
      await click(byText('.backlog-drawer .backlog-drawer-buttons button', 'Save'))
      await until(() => !$('.backlog-drawer .wiki-editable'), 2500)
      const saved = await api.invoke<{ ok: boolean; value?: { descriptionWiki: string } }>(
        'jira:detail',
        'PROJ-101'
      )
      await check(
        'saving writes Jira wiki markup',
        saved.value?.descriptionWiki ===
          'h2. Plan\n\n* one\n* two\n\n{code}\na = 1\n{code}\n\nSee [docs|https://example.com] and *bold*',
        JSON.stringify(saved.value?.descriptionWiki)
      )
      // The read view re-renders from the refetched ticket, which can land
      // after the save on a busy shard.
      // Only the description: comments added by earlier sections in the
      // same shard also render as .backlog-wiki and can hold lists.
      const readView = (): boolean => {
        const d = $('.backlog-drawer .backlog-wiki')
        return Boolean(
          d?.querySelector('.backlog-wiki-h') &&
          d.querySelectorAll('li').length === 2 &&
          d.querySelector('pre') &&
          [...d.querySelectorAll('.backlog-link')].some((l) => l.textContent === 'docs')
        )
      }
      await check(
        'and the read view shows the heading, list, code and link',
        await until(readView, 3000),
        ($('.backlog-drawer .backlog-wiki')?.innerHTML ?? 'no read view').slice(0, 300)
      )
      await click(byText('.backlog-drawer button', 'Edit'))
      await until(() => Boolean($('.backlog-drawer .wiki-editable')), 1500)
      const again = $<HTMLElement>('.backlog-drawer .wiki-editable')
      await check(
        'editing again opens the same formatting, ready to change',
        Boolean(
          again?.querySelector('h2') &&
          again.querySelectorAll('li').length === 2 &&
          again.querySelector('pre') &&
          again.querySelector('a[href="https://example.com"]')
        ),
        again?.innerHTML ?? 'no editor'
      )
      // Escape in the editor leaves the box first, as it does in a text field;
      // it must not close the panel and drop the edit.
      again?.focus()
      await key('Escape')
      await wait(250)
      await check(
        'Escape in the editor leaves the box and keeps the panel and the edit open',
        Boolean(drawer()) &&
          Boolean($('.backlog-drawer .wiki-editable')) &&
          document.activeElement !== $('.backlog-drawer .wiki-editable')
      )
      await click(byText('.backlog-drawer .backlog-drawer-buttons button', 'Cancel'))
      await check(
        'Cancel closes the editor',
        await until(() => !$('.backlog-drawer .wiki-editable'), 1500)
      )
      await key('Escape')
    }
  }
}
