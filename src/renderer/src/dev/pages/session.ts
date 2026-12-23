// Page checks: session.

import { isMac } from '../../lib/platform'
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

export function sessionHeader(h: Harness): Section {
  const {
    rows,
    row,
    setSelect,
    setText,
    openRecent,
    termText,
    group,
    inGroup,
    dragTo,
    refreshTickets,
    donePlanning,
    capacityRows,
    noEstimate,
    openSessionByTitle,
    ctx,
    check
  } = h
  // ---- Session: header, terminal find ----
  return {
    name: 'Session: header, terminal find',
    run: async () => {
      await ctx.openFirstSession()
      // Wait for the screen, not a fixed time: after twenty quick switches it
      // can take longer than 2s to mount, and every header check below failed.
      await until(() => Boolean($('.session-detail-header')), 6000)
      const header = $('.session-detail-header')
      await check(
        'the session header is rounded',
        Boolean(header) && parseFloat(getComputedStyle(header!).borderTopLeftRadius) > 0
      )
      await check('the header has Close tab (×)', Boolean($('[aria-label="Close tab"]')))
      {
        // A real double-click: the second press carries clickCount 2.
        const title = $('.session-detail-breadcrumb-title')
        const before = title?.textContent ?? ''
        if (title) {
          title.scrollIntoView({ block: 'center' })
          const r = title.getBoundingClientRect()
          const at = {
            x: Math.round(r.left + Math.min(r.width / 2, 40)),
            y: Math.round(r.top + r.height / 2)
          }
          await input({ type: 'mouseMove', ...at })
          for (const clickCount of [1, 2]) {
            await input({ type: 'mouseDown', ...at, button: 'left', clickCount })
            await input({ type: 'mouseUp', ...at, button: 'left', clickCount })
          }
          await wait(300)
        }
        const field = $<HTMLInputElement>('.session-detail-header input')
        await check(
          "double-clicking the session's title renames it in place",
          Boolean(field) && field!.value === before,
          field ? `field holds "${field.value}", title was "${before}"` : 'no rename field'
        )
        // Suggest: Haiku (a stand-in here, which wraps its answer in quotes)
        // started when the field opened; its title lands cleaned up,
        // selected and focused, so Enter keeps it and Escape still cancels.
        await click(byText('.session-detail-rename-form button', 'Suggest'))
        // The focus and select-all land a frame after the text, and frames
        // wait in a background window: wait for all three.
        await until(() => {
          const f = $<HTMLInputElement>('.session-detail-header input')
          return (
            (f?.value ?? '').startsWith('Suggested:') &&
            document.activeElement === f &&
            f?.selectionStart === 0 &&
            f?.selectionEnd === f?.value.length
          )
        }, 6000)
        {
          const f = $<HTMLInputElement>('.session-detail-header input')
          await check(
            'Suggest fills the rename field with a cleaned-up title, selected',
            f?.value === `Suggested: ${before}` &&
              document.activeElement === f &&
              f.selectionStart === 0 &&
              f.selectionEnd === f.value.length,
            `"${f?.value}", focused: ${document.activeElement === f}, selection ${f?.selectionStart}-${f?.selectionEnd}`
          )
        }
        await key('Escape')
        await check(
          'Escape leaves the title as it was',
          !$('.session-detail-header input') &&
            $('.session-detail-breadcrumb-title')?.textContent === before
        )
      }
      await check(
        'the header folder opens the IDE and is a single tile',
        Boolean($('.session-detail-folder')) &&
          getComputedStyle($('.session-detail-folder')!).paddingLeft === '0px'
      )
      // A session with no ticket offers to make one, prefilled, and links it.
      {
        await until(
          () => Boolean($('.session-detail-ticket--create:not(.session-detail-pr-create)')),
          4000
        )
        await click($('.session-detail-ticket--create:not(.session-detail-pr-create)'))
        await until(() => Boolean($('.backlog-picker')), 6000)
        await check(
          'the ticket button offers to create a ticket or link one',
          /Create a new ticket/.test($('.backlog-picker')?.textContent ?? '') &&
            /PROJ-103/.test($('.backlog-picker')?.textContent ?? '')
        )
        await key('Enter')
        await until(() => Boolean($('.cr-modal .backlog-create')), 6000)
        const summary = $<HTMLInputElement>('.cr-modal input[aria-label="Summary"]')?.value ?? ''
        const headerTitle = $('.session-detail-breadcrumb-title')?.textContent ?? ''
        await check(
          'Create ticket from a session opens the form, waiting on the draft rather than prefilled',
          // Empty while drafting (it started with the menu), so it can
          // already hold the draft by now.
          summary === '' || summary === `Drafted: ${headerTitle}`,
          `${summary} vs ${headerTitle}`
        )
        // Then Haiku's draft (a stand-in in the gate) fills the fields from
        // the session, keeping only what the board has: the label it made
        // up is dropped.
        // Inputs by value; Epic and Priority are pickers (buttons), by text.
        const field = (label: string): string => {
          const el = $<HTMLElement>(`.cr-modal [aria-label="${label}"]`)
          return el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement
            ? el.value
            : (el?.textContent?.trim() ?? '')
        }
        await check(
          'while it drafts, the fields pulse and say so, and Create waits',
          Boolean($('.cr-modal .backlog-create--drafting')) &&
            /Drafting/.test(
              $<HTMLInputElement>('.cr-modal input[aria-label="Summary"]')?.placeholder ?? ''
            ) &&
            Boolean(byText('.cr-modal button', 'Drafting…')),
          `form: ${$('.cr-modal form')?.className}; summary "${field('Summary')}"`
        )
        await until(() => field('Summary').startsWith('Drafted:'), 8000)
        await check(
          'the draft fills summary, description, epic, priority, labels and estimate from the session',
          field('Summary') === `Drafted: ${headerTitle}` &&
            /Drafted by the fixture/.test(field('Description')) &&
            field('Epic').includes('TEAM-60') &&
            field('Priority') === 'High' &&
            field('Labels') === 'data-ask' &&
            field('Estimate') === '2d' &&
            !$('.backlog-create-draft'),
          ['Summary', 'Description', 'Epic', 'Priority', 'Labels', 'Estimate']
            .map((l) => `${l}=${field(l)}`)
            .join(' | ') + ` | note: ${$('.backlog-create-draft')?.textContent ?? 'none'}`
        )
        await click(byText('.cr-modal button', 'Create ticket'))
        await check(
          'and links the new ticket to the session',
          await until(
            () =>
              /^[A-Z]+-\d+$/.test($('.session-detail-ticket')?.textContent?.trim() ?? '') &&
              !$('.session-detail-ticket--create:not(.session-detail-pr-create)'),
            6000
          ),
          $('.session-detail-ticket')?.textContent ?? 'no pill'
        )
        await check(
          'the ticket shows once, as the breadcrumb step',
          $$('.session-detail-header .session-detail-ticket:not(.session-detail-ticket--create)')
            .length === 1 && Boolean($('.session-detail-breadcrumb .session-detail-ticket')),
          `${$$('.session-detail-header .session-detail-ticket').length} ticket pills in the header`
        )
      }
      {
        type Delivered = { ok: boolean; detail: string }
        const delivered = await api.invoke<Delivered>('dev:deliver-prompt')
        await check(
          'a first prompt is sent in one go, invisible characters stripped',
          delivered.ok,
          delivered.detail
        )
      }

      const fixtureRecords = [
        'fixture-rec-working',
        'fixture-rec-waiting',
        'fixture-rec-ready',
        'fixture-rec-done',
        'fixture-rec-errored',
        'fixture-rec-idle',
        'fixture-rec-stopped',
        'fixture-rec-resumable'
      ]
      // Several sessions from a branch that's already checked out: each gets a
      // detached worktree of its own, and Ship won't push the branch they started from.
      {
        type Created = {
          ok: boolean
          error?: string
          record?: { id: string; worktreePath: string; detached?: boolean; branch: string }
        }
        const start = (): Promise<Created> =>
          api.invoke<Created>('sessions:create', {
            creationId: crypto.randomUUID(),
            projectId: 'fixture-project',
            branch: 'fixture/working',
            basedOn: 'existing',
            title: 'detached check'
          })
        const a = await start()
        const b = await start()
        await check(
          'two sessions can start from a branch that is already checked out',
          Boolean(
            a.ok &&
            b.ok &&
            a.record?.detached &&
            b.record?.detached &&
            a.record.worktreePath !== b.record.worktreePath
          ),
          `${a.error ?? a.record?.worktreePath ?? ''} / ${b.error ?? b.record?.worktreePath ?? ''}`
        )
        if (a.record) {
          const shipped = await api.invoke<{ ok: boolean; error?: string }>(
            'sessions:ship',
            a.record.id,
            'title',
            'body',
            false
          )
          await check(
            "Ship refuses a detached session until it's on a branch of its own",
            !shipped.ok && /isn't on a branch of its own/.test(shipped.error ?? ''),
            shipped.error ?? 'shipped'
          )
        }
        for (const r of [a.record, b.record]) {
          if (r)
            await api.invoke('sessions:delete', r.id, {
              removeWorktree: true,
              discardChanges: true
            })
        }
      }

      // Link an existing ticket from the same button.
      for (const id of fixtureRecords) await api.invoke('jira:link', id, null)
      await ctx.goTo('home')
      await ctx.openFirstSession()
      await until(
        () => Boolean($('.session-detail-ticket--create:not(.session-detail-pr-create)')),
        4000
      )
      await click($('.session-detail-ticket--create:not(.session-detail-pr-create)'))
      await until(() => Boolean($('.backlog-picker')), 6000)
      setText($<HTMLInputElement>('.backlog-picker-input'), 'PROJ-103')
      await wait(200)
      await key('Enter')
      await check(
        'an existing ticket can be linked to a session',
        await until(() => $('.session-detail-ticket')?.textContent === 'PROJ-103', 4000),
        $('.session-detail-ticket')?.textContent ?? 'no pill'
      )
      for (const id of fixtureRecords) await api.invoke('jira:link', id, 'PROJ-101')
      await ctx.goTo('home')
      await ctx.openFirstSession()
      await wait(1500)
      await check(
        'a linked session shows its ticket in the header',
        $('.session-detail-ticket')?.textContent === 'PROJ-101',
        $('.session-detail-ticket')?.textContent ?? 'no pill'
      )
      const textBefore = termText()
      await click($('.session-detail-ticket'))
      await wait(300)
      await check(
        'opening the ticket panel leaves the terminal showing what it had',
        // The docked panel narrows the terminal, so some text reflows out of
        // view (1124 of 1253 characters once); a blanked terminal is far lower.
        // A blanked terminal drops to almost nothing. Half is the bar: on a
        // short screen (the fixture shell's 221 characters) narrowing loses a
        // bigger share to reflow and the prompt's right side, 78% on this
        // machine since before the dbt work, which an 80% bar failed.
        textBefore > 0 && (await until(() => termText() >= textBefore * 0.5, 2000)),
        `${textBefore} characters before, ${termText()} after`
      )
      await check(
        'and the pill opens that ticket over the session, without leaving it',
        await until(() => {
          // Seen, not merely in the page: what's actually drawn at the header's
          // middle has to be the header. A full-page wrapper once covered it.
          const header = $('.session-detail-header')
          const r = header?.getBoundingClientRect()
          const top = r ? document.elementFromPoint(r.left + 40, r.top + r.height / 2) : null
          return (
            ($('.backlog-drawer')?.getAttribute('aria-label') ?? '').startsWith('PROJ-101') &&
            Boolean(header && top && header.contains(top)) &&
            !$('.backlog-list')
          )
        }),
        `${$('.backlog-drawer')?.getAttribute('aria-label')?.slice(0, 20) ?? 'no panel'}, session ${Boolean($('.session-detail-header'))}, list ${Boolean($('.backlog-list'))}`
      )
      {
        const before = $<HTMLElement>('.backlog-drawer .cr-select[aria-label="Priority"]')?.dataset
          .value
        const next = before === 'High' ? 'Low' : 'High'
        await setSelect($<HTMLElement>('.backlog-drawer .cr-select[aria-label="Priority"]'), next)
        await check(
          "the ticket panel's dropdowns are the app's own, not the native menu",
          !$('.backlog-drawer select') && $$('.backlog-drawer .cr-select').length > 0,
          `${$$('.backlog-drawer select').length} native, ${$$('.backlog-drawer .cr-select').length} own`
        )
        await check(
          'a ticket can be edited in that panel',
          await until(
            () =>
              $<HTMLElement>('.backlog-drawer .cr-select[aria-label="Priority"]')?.dataset.value ===
              next
          ),
          $<HTMLElement>('.backlog-drawer .cr-select[aria-label="Priority"]')?.dataset.value ??
            'no select'
        )
        if (before)
          await setSelect(
            $<HTMLElement>('.backlog-drawer .cr-select[aria-label="Priority"]'),
            before
          )
        await wait(400)
      }
      {
        // ⌘⏎ in the comment box sends the comment, and only that: the
        // session's own ⌘⏎ (expand the terminal) once fired as well.
        const box = $<HTMLTextAreaElement>('.backlog-drawer textarea[aria-label="Add a comment"]')
        setText(box, 'Sent with the keyboard.')
        box?.focus()
        await key('Enter', ['meta'])
        await check(
          '⌘⏎ in the ticket panel sends the comment',
          await until(
            () =>
              $$('.backlog-drawer .backlog-comment').some((c) =>
                /Sent with the keyboard/.test(c.textContent ?? '')
              ),
            3000
          ),
          `comments=${$$('.backlog-drawer .backlog-comment').length} box="${box?.value ?? 'none'}"`
        )
        await check(
          'and does not also expand the session',
          !$('.session-detail-maximized'),
          'the session expanded'
        )
        if ($('.session-detail-maximized')) await click($('.session-detail-maximize-backdrop'))
      }
      await click($('.session-detail-ticket'))
      await check(
        'clicking the ticket again closes its panel',
        await until(() => !$('.backlog-drawer')),
        $('.backlog-drawer') ? 'still open' : ''
      )
      await click($('.session-detail-ticket'))
      await until(() => Boolean($('.backlog-drawer')))
      await click($('.backlog-drawer [aria-label="Open in Tickets"]'))
      await check(
        'Open in Tickets carries on with the ticket there',
        await until(
          () =>
            Boolean($('.backlog-list')) &&
            ($('.backlog-drawer')?.getAttribute('aria-label') ?? '').startsWith('PROJ-101'),
          5000
        ),
        `list=${Boolean($('.backlog-list'))} drawer=${$('.backlog-drawer')?.getAttribute('aria-label') ?? 'none'}`
      )
      await key('Escape')
      for (const id of fixtureRecords) await api.invoke('jira:link', id, null)
      await ctx.goTo('home')
      await ctx.openFirstSession()
      {
        // The header squares a top corner exactly when the active tab sits flush
        // over it, so no rounded notch shows beside the tab.
        await wait(400)
        const screen = $('.cr-session-screen')
        const tab = $('.cr-tab--active')?.getBoundingClientRect()
        const header = $('.session-detail-header')
        const h = header?.getBoundingClientRect()
        const r = header ? parseFloat(getComputedStyle(header).borderTopRightRadius) : 0
        const wantRight = Boolean(tab && h && tab.right >= h.right - 12)
        const wantLeft = Boolean(tab && h && tab.left <= h.left + 12)
        await check(
          'the session header squares the corner under a flush active tab, and only then',
          Boolean(screen && tab && h) &&
            (screen!.dataset.tabFlushRight !== undefined) === wantRight &&
            (screen!.dataset.tabFlushLeft !== undefined) === wantLeft &&
            (wantRight ? r === 0 : r > 0),
          `tab ${tab?.left}-${tab?.right}, header ${h?.left}-${h?.right}, flags L${screen?.dataset.tabFlushLeft !== undefined} R${screen?.dataset.tabFlushRight !== undefined}, radius ${r}`
        )
      }
      await wait(1500)

      const split = (await api.invoke('dev:split-check')) as {
        target: string | null
        got: string | null
      }
      await check(
        'a new terminal (+) starts in its session’s worktree',
        Boolean(split.target) && split.got === split.target,
        `${split.got ?? 'nothing'} (wanted ${split.target ?? 'no fixture pane'})`
      )

      // The split above leaves two panes in the worktree for a moment, and
      // the fixture finds a session's pane by its folder, so until the
      // next refresh the session reads as outside tmux and its terminal
      // goes. The keys below go to that terminal: wait for it to be back.
      await until(() => Boolean($('.terminal-surface')), 8000)
      const joinNote = JSON.stringify(
        (
          (await api.invoke('sessions:list')) as Array<{
            record: {
              title: string
              tmuxPaneId: string | null
              tmuxWindowId: string | null
            } | null
            tmux: unknown
            alive: boolean
            claudeSessionId: string | null
          }>
        )
          .filter((x) => x.record?.title === 'Working session')
          .map((x) => ({
            rec: [x.record?.tmuxPaneId, x.record?.tmuxWindowId],
            tmux: x.tmux,
            alive: x.alive
          }))
      )
      // Ctrl combinations belong to the terminal (tmux's Ctrl+B prefix, the
      // shell's Ctrl+K and Ctrl+F); only ⌘ makes an app shortcut.
      {
        // The sidebar stays mounted and slides shut, so "shown" is "not inert".
        const rail = (): boolean => !$('[data-sidebar]')?.hasAttribute('inert')
        const railBefore = rail()
        await click($('.terminal-surface'))
        await key('b', ['control'])
        await key('k', ['control'])
        await key('f', ['control'])
        await check(
          "Ctrl+B, Ctrl+K and Ctrl+F reach the terminal, not the app's sidebar, palette or find",
          rail() === railBefore && !$('.command-palette-input') && !$('.terminal-search'),
          `sidebar ${railBefore}→${rail()}, palette ${Boolean($('.command-palette-input'))}, find ${Boolean($('.terminal-search'))}`
        )
        await key('b', ['meta'])
        const toggled = rail() !== railBefore
        await key('b', ['meta'])
        await check('⌘B still shows and hides the sidebar', toggled && rail() === railBefore)
      }
      // A background window draws late, so wait for the bar itself; and
      // note whether the key reached the page, so a failure says which.
      let sawFindKey = false
      const seeFind = (e: KeyboardEvent): void => {
        if ((isMac ? e.metaKey : e.ctrlKey) && e.key.toLowerCase() === 'f') sawFindKey = true
      }
      window.addEventListener('keydown', seeFind, true)
      await key('f', ['meta'])
      await until(() => Boolean($('.terminal-search')), 2000)
      window.removeEventListener('keydown', seeFind, true)
      await check(
        '⌘F opens find in the terminal',
        Boolean($('.terminal-search')),
        `key reached the page: ${sawFindKey}; terminal mounted: ${Boolean($('.terminal-surface'))}; chat showing: ${Boolean($('[data-chat-view]'))}; open: "${$('.session-detail-breadcrumb-title')?.textContent ?? 'none'}"; join: ${joinNote}`
      )
      await typeText('feature')
      await until(() => /\d+ of \d+/.test($('.terminal-search-count')?.textContent ?? ''), 5000)
      const count = $('.terminal-search-count')?.textContent ?? ''
      await check(
        'find counts matches in the scrollback',
        /\d+ of \d+/.test(count),
        count || `empty (query ${$<HTMLInputElement>('.terminal-search-input')?.value ?? 'none'})`
      )
      await key('Escape')
      await check('Escape closes find', !$('.terminal-search'))

      // The footer is gone: actions live in a toolbar that shows on hover,
      // and focus is a ring with a short label.
      {
        await check(
          'the terminal has no footer row',
          !$('.terminal-frame-footer') && !$('.terminal-frame-focus-hint')
        )
        const body = $('.terminal-frame-body')
        const toolbar = (): HTMLElement | null => $('.terminal-frame-toolbar')
        await input({ type: 'mouseMove', x: 5, y: 5 })
        await wait(300)
        await check(
          'the terminal toolbar is hidden until you hover',
          toolbar()?.style.opacity !== '1' && getComputedStyle(toolbar()!).opacity === '0'
        )
        if (body) {
          const r = body.getBoundingClientRect()
          await input({
            type: 'mouseMove',
            x: Math.round(r.left + r.width / 2),
            y: Math.round(r.top + r.height / 2)
          })
        }
        await until(() => toolbar() !== null && getComputedStyle(toolbar()!).opacity === '1', 2000)
        await check(
          'hovering the terminal shows a toolbar with Find and Expand',
          Boolean(toolbar()?.querySelector('[aria-label="Find"]')) &&
            Boolean(toolbar()?.querySelector('[aria-label="Expand"]')) &&
            getComputedStyle(toolbar()!).opacity === '1',
          `buttons: ${$$('.terminal-frame-toolbar button')
            .map((b) => b.getAttribute('aria-label'))
            .join(', ')}`
        )
        await click(toolbar()?.querySelector('[aria-label="Find"]'))
        await until(() => Boolean($('.terminal-search')), 2000)
        await check('the toolbar Find opens search', Boolean($('.terminal-search')))
        await key('Escape')
        await until(() => !$('.terminal-search'), 2000)

        // The focus ring and label read window focus: checked in the
        // serial section 'Terminal focus ring', not in a parallel shard.
      }

      // The breadcrumb is navigation: the project step lists the project's
      // other running sessions, and choosing one opens it.
      {
        const open = $('.session-detail-breadcrumb-title')?.textContent ?? ''
        const crumb = $('.session-detail-crumb')
        // Flat text, not a padded button: the legacy header button rule
        // once made it 40px tall and grew the whole bar.
        {
          const h = crumb?.getBoundingClientRect().height ?? 0
          const line = $('.session-detail-breadcrumb-title')?.getBoundingClientRect().height ?? 0
          const bg = crumb ? getComputedStyle(crumb).backgroundColor : ''
          await check(
            'the project crumb is no taller than the title and has no fill at rest',
            h > 0 && h <= line + 2 && /rgba\(0, 0, 0, 0\)|transparent/.test(bg),
            `crumb ${h}px, title ${line}px, background ${bg}`
          )
        }
        await click(crumb)
        await until(() => $$('.session-detail-crumb-menu [role="menuitem"]').length > 0, 2000)
        const rows = $$('.session-detail-crumb-menu [role="menuitem"]').map(
          (b) => b.textContent ?? ''
        )
        await check(
          'the breadcrumb project menu lists other sessions and Open project',
          rows.length >= 2 &&
            rows.some((t) => t.includes('Open project')) &&
            rows.some((t) => /session/.test(t) && !t.includes(open)),
          `open "${open}"; rows: ${rows.join(' | ')}`
        )
        const pick = $$<HTMLElement>('.session-detail-crumb-menu [role="menuitem"]').find(
          (b) =>
            /session/i.test(b.textContent ?? '') && !(b.textContent ?? '').includes('Open project')
        )
        const picked = pick?.querySelector('.cr-popover-item-label')?.textContent ?? ''
        await click(pick)
        await until(() => $('.session-detail-breadcrumb-title')?.textContent === picked, 3000)
        await check(
          'choosing a session in the breadcrumb menu opens it',
          Boolean(picked) && $('.session-detail-breadcrumb-title')?.textContent === picked,
          `picked "${picked}", now "${$('.session-detail-breadcrumb-title')?.textContent ?? 'none'}"`
        )
      }

      // ==== checks: backlog round — add this team's checks directly below ====
      await ctx.goTo('backlog')
      await wait(900)
      await click($('[aria-label="List view"]'))
      await click(byText('.backlog-filter', 'Everyone'))
      if ($('[data-filter-chip="done"] button')) await click($('[data-filter-chip="done"] button'))

      // Bulk bar regression: the familiar M button (an active cycle exists) and
      // the Cycle picker (more than one cycle exists) should both show, not
      // just one or the other.
      await click(row('PROJ-101'))
      await click(row('TEAM-202')?.querySelector('.backlog-row-pick'))
      {
        const bar = $('.backlog-bulk')?.textContent ?? 'no bar'
        const moveBtn = byText('.backlog-bulk button', 'Move to')
        const cycleBtn = byText('.backlog-bulk button', 'Cycle')
        await check(
          'the bulk bar keeps the familiar Move-to-cycle button alongside the Cycle picker',
          Boolean(moveBtn) && Boolean(cycleBtn),
          `move=${Boolean(moveBtn)} cycle=${Boolean(cycleBtn)} bar="${bar}"`
        )
      }
      await key('Escape')
      await key('Escape')
      await check('Escape clears the selection', !$('.backlog-bulk'))

      // The top filter row: with the ticket panel open eating its width, it
      // should stay on one line rather than wrapping (the search box collapses
      // instead), and every tab must stay fully visible — none of them clipped
      // or pushed outside the row, whatever the search does.
      await click(row('PROJ-102'))
      await until(() => Boolean($('.backlog-drawer')))
      await wait(400)
      {
        const filtersRect = $('.backlog-filters')?.getBoundingClientRect()
        // One line: the title, the menus and New ticket share a row.
        const title = $('.backlog-title')?.getBoundingClientRect()
        const middle = title ? title.top + title.height / 2 : NaN
        const menusRect = $('.backlog-filter-menus')?.getBoundingClientRect()
        await check(
          'the filter row stays on one line with the ticket panel open',
          Boolean(
            filtersRect &&
            menusRect &&
            filtersRect.height > 0 &&
            Math.abs(menusRect.top + menusRect.height / 2 - middle) < 8 &&
            filtersRect.height < 60
          ),
          `height ${Math.round(filtersRect?.height ?? 0)}, title middle ${Math.round(middle)}, menus top ${Math.round(menusRect?.top ?? 0)}`
        )
        const tabs = $$('.backlog-filter-menus .backlog-menu-button, .backlog-view-option')
        const outside = tabs.filter((t) => {
          const r = t.getBoundingClientRect()
          return (
            !filtersRect ||
            r.width === 0 ||
            r.left < filtersRect.left - 0.5 ||
            r.right > filtersRect.right + 0.5
          )
        })
        await check(
          'every header control stays fully visible in the row, none clipped',
          tabs.length > 0 && outside.length === 0,
          `${outside.length} of ${tabs.length} clipped or out of bounds`
        )
      }
      await key('Escape')

      // O: on a ticket with a session already named after it, opens that
      // session; on one without, starts a new one seeded from it. The Backlog
      // round above renamed the waiting session back to "Waiting session" (later
      // checks find it by that title), so name it after PROJ-102 again just for
      // this check.
      await api.invoke(
        'sessions:rename',
        'fixture-rec-waiting',
        'PROJ-102 Review the orders model tests'
      )
      await ctx.refreshSessions()
      await ctx.goTo('home')
      await wait(200)
      await ctx.goTo('backlog')
      await wait(900)
      try {
        row('PROJ-102')?.focus()
        await key('o')
        await check(
          'O opens the ticket’s existing session',
          await until(() => Boolean($('.session-detail-breadcrumb-title'))),
          $('.session-detail-breadcrumb-title')?.textContent ??
            $('.cr-modal-title')?.textContent ??
            'no session header'
        )
        // A composer opened by mistake would swallow the next check's O.
        if ($('.cr-modal')) await key('Escape')
      } finally {
        await api.invoke('sessions:rename', 'fixture-rec-waiting', 'Waiting session')
        await ctx.refreshSessions()
      }
      await ctx.goTo('backlog')
      await wait(900)
      row('TEAM-202')?.focus()
      await key('o')
      await check(
        'O starts a session for a ticket with none, seeded with its title',
        await until(() => Boolean($('.cr-modal-title')?.textContent?.includes('TEAM-202'))),
        $('.cr-modal-title')?.textContent ?? 'no composer'
      )
      await key('Escape')

      // Sub-tasks: PROJ-101 has two in the fixture, hidden until unfolded, and
      // never counted as rows of their own.
      const topLevelCount = rows().length
      await check(
        'a ticket with sub-tasks shows a quiet count, not extra rows',
        Boolean(row('PROJ-101')?.querySelector('.backlog-subtask-count')) && !row('PROJ-104')
      )
      await click(row('PROJ-101')?.querySelector('.backlog-subtask-count'))
      await check(
        'clicking it unfolds them indented underneath, with key and summary',
        $$('.backlog-subtask-row').length === 2 &&
          Boolean(byText('.backlog-subtask-row .backlog-row-key', 'PROJ-104')) &&
          Boolean(byText('.backlog-subtask-row .backlog-row-key', 'PROJ-105')),
        $$('.backlog-subtask-row')
          .map((r) => r.textContent)
          .join(' | ')
      )
      await check('rows() still only counts top-level tickets', rows().length === topLevelCount)
      await click($$('.backlog-subtask-row')[0])
      await check(
        'clicking a sub-task opens its own panel',
        await until(() =>
          ($('.backlog-drawer')?.getAttribute('aria-label') ?? '').startsWith('PROJ-104')
        )
      )
      await check(
        'a sub-task shows a read-only Parent, not an Epic picker it can’t actually set',
        !$('.backlog-drawer .cr-select[aria-label="Parent"]') &&
          ($('.backlog-drawer .backlog-link.backlog-prop-text')?.textContent ?? '').includes(
            'PROJ-101'
          ),
        $('.backlog-drawer .cr-select[aria-label="Parent"]')
          ? 'still has the Epic select'
          : ($('.backlog-drawer .backlog-link.backlog-prop-text')?.textContent ?? 'no parent link')
      )
      await check(
        'and no live Cycle select — a sub-task can’t be re-sprinted on its own',
        !$('.backlog-drawer .cr-select[aria-label="Cycle"]')
      )
      await key('Escape')

      // The ticket panel lists sub-tasks too, and can add one.
      await click(row('PROJ-101'))
      await until(() => Boolean($('.backlog-drawer')))
      await check(
        'the panel lists both sub-tasks',
        await until(() => $$('.backlog-drawer-subtask').length === 2),
        `${$$('.backlog-drawer-subtask').length} listed`
      )
      await click(byText('.backlog-drawer button', 'Add sub-task'))
      setText(
        $<HTMLInputElement>('.backlog-drawer input[aria-label="Sub-task summary"]'),
        'Confirm the fix with the partner'
      )
      await click(byText('.backlog-drawer form button', 'Add'))
      await check(
        'adding one puts it straight in the list',
        await until(() =>
          $$('.backlog-drawer-subtask').some((el) =>
            (el.textContent ?? '').includes('Confirm the fix with the partner')
          )
        )
      )
      await check("a new sub-task doesn't become a top-level row", rows().length === topLevelCount)
      await key('Escape')

      // PR follow-up: an open PR on a ticket that isn't in review yet offers a
      // toast to move it there, once — with an Undo after. The "already offered"
      // list is a stored key, and the fixture's userData (.dev/fixture) survives
      // between separate gate runs, so start clean and remount to re-read it —
      // otherwise this never fires again after the first real run.
      try {
        localStorage.removeItem('backlog-pr-offered')
      } catch {
        // Private window / blocked storage: nothing to clear.
      }
      await ctx.goTo('sessions')
      await wait(200)
      await ctx.goTo('backlog')
      await wait(600)
      await click(row('TEAM-202'))
      await until(() => Boolean($('.backlog-drawer')))
      // Earlier rounds move TEAM-202 about; Undo should restore whatever it
      // was just before the toast's move, not a fixed status.
      const statusBeforePrMove =
        $<HTMLElement>('.backlog-drawer .cr-select[aria-label="Status"]')?.dataset.value ?? ''
      await setSelect(
        $<HTMLElement>('.backlog-drawer .cr-select[aria-label="Link a session"]'),
        'fixture-rec-ready'
      )
      await check(
        'a linked session with an open PR offers a toast, not just the panel nudge',
        await until(
          () => /PR #42 is open for TEAM-202/.test($('.toast-message')?.textContent ?? ''),
          4000
        ),
        $('.toast-message')?.textContent ?? 'no toast'
      )
      await click(byText('.toast-action', 'Move to '))
      await check(
        'its action moves the ticket',
        await until(
          () =>
            $<HTMLElement>('.backlog-drawer .cr-select[aria-label="Status"]')?.dataset.value ===
            'In Review'
        )
      )
      await check(
        'and a follow-up toast offers Undo',
        await until(() => Boolean(byText('.toast-action', 'Undo')))
      )
      await click(byText('.toast-action', 'Undo'))
      await check(
        'Undo puts it back',
        await until(
          () =>
            $<HTMLElement>('.backlog-drawer .cr-select[aria-label="Status"]')?.dataset.value ===
            statusBeforePrMove,
          4000
        ),
        `${$<HTMLElement>('.backlog-drawer .cr-select[aria-label="Status"]')?.dataset.value ?? 'no select'} (wanted ${statusBeforePrMove})`
      )
      await click($('.backlog-drawer [aria-label="Unlink this session"]'))
      await key('Escape')

      // Planning: a mode of the Tickets list, grouped by cycle, opened from a
      // cycle's Plan action. Tickets open, filter and drag as anywhere in Tickets.
      await ctx.goTo('backlog')
      await wait(600)
      {
        // At real volume (60 more tickets): nothing drawn over anything else.
        await api.invoke('dev:jira-filler', 60)
        await refreshTickets()
        await click($('[aria-label="Plan kestrel"]'))
        await until(() => Boolean($('.planning-bar')), 3000)
        const groups = $$('.backlog-group').map((g) => g.getBoundingClientRect())
        const overlap = groups.some((r, i) => i > 0 && r.top < groups[i - 1].bottom - 1)
        await check(
          'with 60 more tickets, planning lays the cycles out without overlap',
          groups.length >= 3 && !overlap && $$('.backlog-row').length > 20,
          `${groups.length} groups, ${$$('.backlog-row').length} rows, overlap ${overlap}`
        )
        await donePlanning()
        await api.invoke('dev:jira-filler', 0)
        await refreshTickets()
      }

      await click($('[aria-label="Plan kestrel"]'))
      await check(
        'Plan opens planning in the list: grouped by cycle, current folded, with the planning bar',
        (await until(
          () =>
            $<HTMLElement>(
              '.planning-bar .cr-select[aria-label="Cycle to plan"]'
            )?.textContent?.trim() === 'kestrel'
        )) &&
          Boolean(group('current')) &&
          Boolean(group('sprint-2')) &&
          Boolean(group('backlog')) &&
          !inGroup('current', 'PROJ-101'),
        $$('.backlog-group')
          .map((g) => g.getAttribute('data-lane'))
          .join(', ')
      )
      await check(
        'the current cycle says its unfinished tickets carry over when completed in Jira',
        /carry over to kestrel when you complete honey-buzzard in Jira/.test(
          $('[data-cycle-strip="current"]')?.textContent ?? ''
        ),
        $('[data-cycle-strip="current"]')?.textContent ?? 'no strip'
      )
      {
        const next = group('sprint-2')
        const shownRows = next?.querySelectorAll('.backlog-row').length ?? 0
        const titleCount = Number(next?.querySelector('.backlog-group-count')?.textContent ?? -1)
        await check(
          'the next cycle lists what carries over, and its count matches its rows',
          Boolean(next?.querySelector('[data-issue="PROJ-101"] .backlog-row-carry')) &&
            titleCount === shownRows,
          `title ${titleCount}, rows ${shownRows}`
        )
      }
      await check(
        'the next cycle shows everyone’s load, carry-over included, against one default capacity',
        capacityRows().length > 0 &&
          new Set(
            capacityRows().map(
              (r) => r.querySelector<HTMLInputElement>('.cycle-plan-capacity-input')?.value
            )
          ).size === 1 &&
          /carrying over/.test($('[data-cycle-strip="next"]')?.textContent ?? ''),
        $('[data-cycle-strip="next"]')?.textContent?.slice(0, 160) ?? 'no strip'
      )
      // Read the count once the strip has settled: a ticket an earlier check
      // created can still be arriving, and a mid-refresh read was off by one.
      let before = -1
      for (let i = 0; i < 20; i++) {
        const a = noEstimate()
        await wait(250)
        if (a > 0 && a === noEstimate()) {
          before = a
          break
        }
      }
      await dragTo('TEAM-202', 'sprint-2')
      await check(
        'dragging a backlog ticket into the next cycle moves it, and its load updates',
        (await until(() => inGroup('sprint-2', 'TEAM-202'))) &&
          (await until(() => noEstimate() === before + 1)),
        `in kestrel: ${inGroup('sprint-2', 'TEAM-202')}; without an estimate ${before} → ${noEstimate()}`
      )
      await click(byText('[data-cycle-strip="next"] .cycle-strip-link', `${noEstimate()} without`))
      await check(
        '"without an estimate" filters the list to those tickets',
        (await until(() => Boolean($('[data-filter-chip="no-estimate"]')))) &&
          !inGroup('sprint-2', 'PROJ-103') &&
          inGroup('sprint-2', 'TEAM-202'),
        $$('.backlog-row')
          .map((r) => r.dataset.issue)
          .join(', ')
      )
      await check(
        'it shows only that cycle, with a field to type each estimate',
        !group('backlog') &&
          !group('current') &&
          Boolean($('.backlog-row[data-issue="PROJ-102"] .backlog-row-estimate-input')),
        $$('.backlog-group')
          .map((g) => g.getAttribute('data-lane'))
          .join(', ')
      )
      {
        const field = $<HTMLInputElement>(
          '.backlog-row[data-issue="PROJ-102"] .backlog-row-estimate-input'
        )
        field?.focus()
        await typeText('2h')
        await key('Enter')
        await check(
          'typing an estimate and pressing Enter saves it, and the ticket leaves the list',
          await until(() => !$('.backlog-row[data-issue="PROJ-102"]')),
          $$('.backlog-row')
            .map((r) => r.dataset.issue)
            .join(', ')
        )
      }
      await click($('[data-filter-chip="no-estimate"] button'))
      await click($('.backlog-row[data-issue="TEAM-202"]'))
      await check(
        'clicking a ticket while planning opens it',
        await until(() => Boolean($('.backlog-drawer'))),
        'no panel'
      )
      await key('Escape')
      await until(() => !$('.backlog-drawer'))
      {
        // Goals are rarely used: a small link, and a field only while editing.
        const hadField = Boolean($('.cycle-strip-goal-input'))
        await click(byText('[data-cycle-strip="next"] .cycle-strip-link', 'Add goal'))
        const openAfterClick = await until(() => Boolean($('.cycle-strip-goal-input')))
        await typeText('Ship the partner reports')
        await key('Enter')
        await check(
          'the goal is a small "Add goal" link, and what you type saves as a quiet line',
          !hadField &&
            (await until(() =>
              /Ship the partner reports/.test($('.cycle-strip-goal')?.textContent ?? '')
            )),
          `field ${$<HTMLInputElement>('.cycle-strip-goal-input')?.value ?? 'gone'}; focus ${document.activeElement?.tagName}.${document.activeElement?.className}; open after click ${openAfterClick}`
        )
      }
      await dragTo('TEAM-202', 'backlog')
      await check('and back to the backlog', await until(() => inGroup('backlog', 'TEAM-202')))
      // Any open cycle can be planned, the current one too.
      await setSelect($<HTMLElement>('.planning-bar .cr-select[aria-label="Cycle to plan"]'), '1')
      await check(
        'the planning bar can switch to planning the current cycle, with no carry-over',
        (await until(() =>
          Boolean(group('current')?.querySelector('[data-cycle-strip="next"]'))
        )) &&
          !$('.backlog-row-carry') &&
          /days? left|Ends today|Ended/.test(
            group('current')?.querySelector('[data-cycle-strip="next"]')?.textContent ?? ''
          ),
        group('current')?.querySelector('.cycle-strip')?.textContent?.slice(0, 120) ?? 'no strip'
      )
      await donePlanning()
      await check(
        'Done planning puts the list back how it was',
        !$('.planning-bar') && !group('sprint-2') && Boolean(row('PROJ-101')),
        $$('.backlog-group')
          .map((g) => g.getAttribute('data-lane'))
          .join(', ')
      )

      // Plan cycle with the sidebar hidden: the sidebar row's hover action isn't
      // there, so the Filter menu's cycle list carries its own "Plan" action.
      await click($('[aria-label="Hide sidebar"]'))
      await wait(300)
      try {
        await click($('.backlog-menu-button[aria-label^="Filter"]'))
        await until(() => Boolean($('.backlog-filter-menu')))
        await check(
          'the Filter menu offers Plan cycle for the current cycle with the sidebar hidden',
          Boolean($('.backlog-menu-cycle-row [aria-label^="Plan "]')),
          $('.backlog-menu-cycle-row [aria-label^="Plan "]')?.getAttribute('aria-label') ??
            'no button'
        )
        await click($('.backlog-menu-cycle-row [aria-label^="Plan "]'))
        await check(
          'clicking it opens planning with no sidebar in the way',
          await until(() => Boolean($('.planning-bar'))),
          'no planning bar'
        )
        await key('Escape')
        await donePlanning()
      } finally {
        // Never leave the sidebar hidden for later rounds' checks.
        await click($('[aria-label="Show sidebar"]'))
        await wait(300)
      }

      // ==== checks: sessions round — add this team's checks directly below ====

      // Sessions Control Room didn't start: only ones in your projects show, every
      // screen offers them the same actions, and Hide sticks.
      {
        await api.invoke('dev:unhide-sessions')
        await ctx.refreshSessions()
        await ctx.goTo('sessions')
        // A poll or two for the reset to reach the list; reload rather than wait blind.
        await until(() => Boolean($('[aria-label="fixture-cursor actions"]')), 8000)
        await check(
          'a session in another terminal shows only if it works in one of your projects',
          /fixture-cursor/.test(document.body.textContent ?? '') &&
            !/fixture-elsewhere/.test(document.body.textContent ?? ''),
          'in project shown, outside every project hidden'
        )
        {
          const row = $('[aria-label="fixture-cursor actions"]')?.closest('.sessions-row')
          await check(
            'a session Control Room didn’t start says so, in place of repeating its name',
            /Started outside Control Room/.test(
              row?.querySelector('.sessions-row-branch')?.textContent ?? ''
            ),
            row?.querySelector('.sessions-row-line2')?.textContent ?? 'no fixture-cursor row'
          )
        }
        const menuLabels = async (button: Element | null | undefined): Promise<string[]> => {
          await click(button)
          await until(() => $$('[role="menuitem"]').length > 0, 2000)
          const labels = $$('[role="menuitem"]').map((m) => m.textContent?.trim() ?? '')
          await key('Escape')
          await wait(200)
          // Read or unread is the same item either way; compare the menus, not the state.
          return labels
            .filter((l) => l !== 'Add to Control Room')
            .map((l) => (l === 'Mark as read' ? 'Mark as unread' : l))
        }
        const rowLabels = await menuLabels($('[aria-label="fixture-cursor actions"]'))
        // Home shows only the most recent few, and earlier checks start newer
        // sessions; marked unread, Home's Unread filter always has its card.
        if (!$('[aria-label="fixture-cursor actions"]')?.closest('.sessions-row-unread')) {
          await click($('[aria-label="fixture-cursor actions"]'))
          await click(byText('[role="menuitem"]', 'Mark as unread'))
          await wait(300)
        }
        await ctx.goTo('home')
        await openRecent()
        await click(byText('.home-recent-filters .cr-pill', 'Unread'))
        await until(() => Boolean($('.session-card [aria-label="fixture-cursor actions"]')), 4000)
        const cardLabels = await menuLabels(
          $('.session-card [aria-label="fixture-cursor actions"]')
        )
        await check(
          'Home and the Sessions list offer a session in another terminal the same actions',
          rowLabels.length > 0 &&
            rowLabels.join('|') === cardLabels.join('|') &&
            rowLabels.includes('Hide') &&
            rowLabels.includes('End session…'),
          `row: ${rowLabels.join(', ')}; card: ${cardLabels.join(', ')}`
        )
        await click($('.session-card [aria-label="fixture-cursor actions"]'))
        await click(byText('[role="menuitem"]', 'Hide'))
        await wait(3000) // a poll or more: hidden must survive the list being rebuilt
        await check(
          'Hide removes it, and it stays gone after the list refreshes',
          !$('.session-card [aria-label="fixture-cursor actions"]'),
          'still on Home'
        )
        // Home's filter is remembered: put it back to everything.
        await click(byText('.home-recent-filters .cr-pill', 'Unread'))
      }

      // Several sessions deleted at once: tick them, then Delete in the bar.
      {
        type Created = { ok: boolean; error?: string; record?: { id: string; title: string } }
        const make = (name: string): Promise<Created> =>
          api.invoke<Created>('sessions:create', {
            creationId: crypto.randomUUID(),
            projectId: 'fixture-project',
            branch: `fixture/${name}`,
            basedOn: 'new',
            title: name
          })
        // Deleting keeps the branch, so each run needs names of its own.
        const run = Date.now().toString(36)
        const a = await make(`bulk-delete-a-${run}`)
        const b = await make(`bulk-delete-b-${run}`)
        await ctx.refreshSessions()
        await ctx.goTo('sessions')
        await wait(900)
        const rowFor = (id?: string): HTMLElement | null =>
          id ? $(`.sessions-row[data-record-id="${id}"]`) : null
        await until(() => Boolean(rowFor(a.record?.id) && rowFor(b.record?.id)), 4000)
        const bar = (): HTMLElement | null => $('.cr-selection-bar[aria-label="Selected sessions"]')
        await click(rowFor(a.record?.id)?.querySelector('.sessions-row-pick'))
        rowFor(b.record?.id)?.focus()
        await key('x')
        await check(
          'the check or X picks sessions, and the shared bar offers to act on them together',
          /2 selected/.test(bar()?.textContent ?? '') &&
            Boolean(byText('.cr-selection-bar button', 'Open in tabs')),
          bar()?.textContent ?? `no bar (${a.error ?? ''} ${b.error ?? ''})`
        )
        {
          const cap = bar()?.querySelector('kbd')
          const style = cap ? getComputedStyle(cap) : null
          await check(
            "the Sessions bar's key caps get the shared style, and nothing in it spills",
            style?.paddingLeft === '5px' &&
              style?.lineHeight === '16px' &&
              spills(bar()).length === 0,
            `padding ${style?.paddingLeft}, line ${style?.lineHeight}, spills: ${spills(bar()).join(', ')}`
          )
        }
        await key('Backspace')
        await until(() => Boolean(byText('.cr-modal button', 'Delete 2 sessions')), 3000)
        await check(
          'the delete dialog lists every picked session',
          /bulk-delete-a/.test($('.cr-modal')?.textContent ?? '') &&
            /bulk-delete-b/.test($('.cr-modal')?.textContent ?? '')
        )
        await click(byText('.cr-modal button', 'Delete 2 sessions'))
        // Deleting removes two worktrees and their terminals: slow when the
        // other shards are busy, so allow 20s and say how long it took.
        const t0 = Date.now()
        const gone = await until(
          () => !rowFor(a.record?.id) && !rowFor(b.record?.id) && !bar(),
          20000
        )
        await check(
          'both are deleted in one go',
          gone,
          `${Date.now() - t0}ms; ${$('.cr-modal')?.textContent?.slice(0, 120) ?? 'dialog closed'}`
        )
      }

      // Grid view picks the same way the list does, and the bar's Status
      // marks every picked session done at once.
      {
        type Created = { ok: boolean; error?: string; record?: { id: string; title: string } }
        const make = (name: string): Promise<Created> =>
          api.invoke<Created>('sessions:create', {
            creationId: crypto.randomUUID(),
            projectId: 'fixture-project',
            branch: `fixture/${name}`,
            basedOn: 'new',
            title: name
          })
        const run = Date.now().toString(36)
        const a = await make(`bulk-status-a-${run}`)
        const b = await make(`bulk-status-b-${run}`)
        await ctx.refreshSessions()
        await ctx.goTo('sessions')
        await wait(900)
        await click($('.sessions-view-option[aria-label="Grid view"]'))
        const cardFor = (id?: string): HTMLElement | null =>
          id ? $(`.session-card[data-record-id="${id}"]`) : null
        await until(() => Boolean(cardFor(a.record?.id) && cardFor(b.record?.id)), 4000)
        await check(
          'grid view shows the new sessions as cards',
          Boolean(cardFor(a.record?.id) && cardFor(b.record?.id)),
          `${$$('.session-card').length} cards, ${$$('.session-card[data-record-id]').length} with an id; grid: ${Boolean($('.sessions-card-grid'))}; created: ${a.ok}/${b.ok} ${a.error ?? ''}`
        )
        const bar = (): HTMLElement | null => $('.cr-selection-bar[aria-label="Selected sessions"]')
        {
          const card = cardFor(a.record?.id)
          card?.scrollIntoView({ block: 'center' })
          const r = card?.getBoundingClientRect()
          if (r) {
            await input({
              type: 'mouseMove',
              x: Math.round(r.left + r.width / 2),
              y: Math.round(r.top + r.height / 2)
            })
          }
          await wait(200)
        }
        await click(cardFor(a.record?.id)?.querySelector('.session-card-pick'))
        // Once anything is picked, a plain click on a card picks it too.
        await click(cardFor(b.record?.id)?.querySelector('.session-card-title'))
        await check(
          'in grid view, the check on a card picks it, and then a plain click picks another',
          /2 selected/.test(bar()?.textContent ?? '') &&
            Boolean(cardFor(a.record?.id)?.classList.contains('session-card--picked')) &&
            Boolean(cardFor(b.record?.id)?.classList.contains('session-card--picked')),
          bar()?.textContent ?? `no bar (${a.error ?? ''} ${b.error ?? ''})`
        )
        await key('s')
        const doneOption = (): HTMLElement | null => $('.backlog-picker [data-value="done"]')
        await until(() => Boolean(doneOption()), 3000)
        await check('S opens a status picker for the picked sessions', Boolean(doneOption()))
        await key('Escape')
        await wait(200)
        // Mark as done has its own button on the bar, as well as in Status.
        await click(byText('.cr-selection-bar button', 'Mark as done'))
        // Marked done with nothing running, a session leaves the live list.
        type Listed = { record: { id: string } | null }
        const stillListed = async (): Promise<string[]> =>
          (await api.invoke<Listed[]>('sessions:list'))
            .map((x) => x.record?.id)
            .filter((id): id is string => id === a.record?.id || id === b.record?.id)
        let left = await stillListed()
        for (let i = 0; i < 20 && left.length > 0; i++) {
          await wait(200)
          left = await stillListed()
        }
        await check(
          "the bar's Mark as done marks every picked session done, and the selection clears",
          left.length === 0 && !bar(),
          bar()?.textContent ?? `still active: ${left.join(', ')}`
        )
        await click($('.sessions-view-option[aria-label="List view"]'))
        for (const id of [a.record?.id, b.record?.id]) {
          if (id)
            await api.invoke('sessions:delete', id, {
              removeWorktree: true,
              discardChanges: true
            })
        }
        await ctx.refreshSessions()
      }

      // The sidebar's projects open to list their sessions, and a session opens
      // from there.
      {
        await ctx.goTo('sessions')
        await wait(600)
        const project = (): HTMLElement | null => $('[data-rail-project="fixture-project"]')
        await click(project()?.querySelector('.projects-rail-disclosure'))
        const item = (): HTMLElement | undefined =>
          $$<HTMLElement>('[data-rail-project="fixture-project"] .projects-rail-session').find(
            (b) => /Working session/.test(b.textContent ?? '')
          )
        await check(
          'a project in the sidebar opens to list its sessions, each with a status word',
          await until(() =>
            Boolean(item()?.querySelector('.projects-rail-session-status')?.textContent)
          ),
          project()?.textContent?.slice(0, 160) ?? 'no fixture-project in the sidebar'
        )
        await click(item())
        await check(
          'a session opens from under its project',
          await until(() =>
            /Working session/.test($('.session-detail-breadcrumb-title')?.textContent ?? '')
          ),
          $('.session-detail-breadcrumb-title')?.textContent ?? 'no session open'
        )
        await click(project()?.querySelector('.projects-rail-disclosure'))
        await check('and the project closes again', !item())
      }

      // The pull request card, from the Ready session's header chip: its branch's
      // PR (#42) has a failed check, so the card offers to send Claude the log.
      {
        await openSessionByTitle('Ready session')
        const chip = (): HTMLElement | null => $('[data-pr-header-chip="42"] button')
        await until(() => /1 check failed/.test(chip()?.textContent ?? ''), 8000)
        await check(
          'the header shows the PR as a chip with its worst fact, and no Ship button or Shipped window',
          /#42 · 1 check failed/.test(chip()?.textContent ?? '') &&
            !$('[aria-label="Ship"]') &&
            !$('.ship-panel'),
          $('.session-detail-header')?.textContent ?? 'no header'
        )
        await check(
          'the header has See changes, and no diff overlay control',
          Boolean($('[aria-label="See changes"]')) && !$('[aria-label="View diff"]')
        )
        // Tags (PR chip, artifacts) share one size. The "Create or link ticket"
        // action is a Button, so it is small (24px, 12px), not a tag.
        const statusChips = $$<HTMLElement>('.session-detail-status-row .cr-tag')
        const chipSizes = statusChips.map((el) => ({
          h: el.getBoundingClientRect().height,
          f: getComputedStyle(el).fontSize
        }))
        await check(
          'every chip in the header status row has the same height and font size',
          chipSizes.length >= 1 &&
            chipSizes.every((s) => Math.abs(s.h - chipSizes[0].h) <= 1 && s.f === chipSizes[0].f),
          chipSizes.map((s) => `${s.h}px/${s.f}`).join(', ')
        )
        const createBtn = $('.session-detail-status-row .session-detail-ticket--create')
        if (createBtn)
          await check(
            'the header ticket action is a small Button, 24px',
            Math.round(createBtn.getBoundingClientRect().height) === 24 &&
              getComputedStyle(createBtn).fontSize === '12px',
            `${createBtn.getBoundingClientRect().height}px/${getComputedStyle(createBtn).fontSize}`
          )
        await api.invoke('jira:link', 'fixture-rec-ready', 'PROJ-101')
        await wait(300)
        await click(chip())
        await until(() => Boolean($('[data-pr-card="42"]')), 4000)
        await until(() => /1 check failed/.test($('[data-pr-status]')?.textContent ?? ''), 6000)
        const status = (): string => $('[data-pr-status]')?.textContent?.replace(/\s+/g, ' ') ?? ''
        await check(
          'the chip opens the card: checks, review and who, each part its own button',
          /1 check failed/.test(status()) &&
            /3 passed/.test(status()) &&
            /review requested/.test(status()) &&
            /Jack/.test(status()) &&
            $$('[data-pr-status] button').length >= 3,
          status()
        )
        await check(
          'a failing PR has one main button, Ask Claude to fix, and no Merge',
          $('[data-pr-main]')?.getAttribute('data-pr-main') === 'fix' &&
            !byText('[data-pr-card] button', 'Merge') &&
            Boolean(byText('[data-pr-card] button', 'Open on GitHub')) &&
            Boolean(byText('[data-pr-card] button', 'Copy Slack message')),
          $('[data-pr-card]')?.textContent?.slice(0, 200) ?? 'no card'
        )
        const popBox = $<HTMLElement>('.session-pr-popover')?.getBoundingClientRect()
        const chipBox = chip()?.getBoundingClientRect()
        await check(
          'the card is a fixed-width popover under the chip, not the width of the window',
          Boolean(popBox && chipBox) &&
            popBox!.width <= 560 &&
            popBox!.width >= 400 &&
            Math.abs(popBox!.left - chipBox!.left) <= 40 &&
            popBox!.top >= chipBox!.bottom - 2,
          `popover ${popBox?.width}px wide at ${popBox?.left}; chip at ${chipBox?.left}`
        )
        const steps = $$<HTMLElement>('[data-pr-step]')
        await check(
          'the card is numbered steps: commits, then pull request, each with a number or a tick',
          steps[0]?.getAttribute('data-pr-step') === 'commits' &&
            steps[1]?.getAttribute('data-pr-step') === 'pr' &&
            /3 commits · 7 files/.test(steps[0]?.textContent ?? '') &&
            steps.every((el) => Boolean(el.querySelector('.pr-card-step-badge'))) &&
            Boolean(steps[1]?.querySelector('.pr-card-step-badge:not(.pr-card-step-badge--done)')),
          steps.map((el) => el.textContent?.slice(0, 60)).join(' | ')
        )
        await check(
          'each step holds its own actions: See changes in Commits; the main button, Open on GitHub and Copy Slack in Pull request',
          Boolean(steps[0]?.querySelector('[data-pr-see-changes]')) &&
            Boolean(steps[1]?.querySelector('[data-pr-main]')) &&
            Boolean(byText('[data-pr-step="pr"] button', 'Open on GitHub')) &&
            Boolean(steps[1]?.querySelector('[data-pr-slack]')),
          steps.map((el) => el.textContent?.slice(0, 60)).join(' | ')
        )
        const rowTops = $$('.pr-card-actions > *').map((el) => {
          const box = el.getBoundingClientRect()
          return Math.round(box.top + box.height / 2)
        })
        await check(
          'the pull request buttons share one row, with the "…" menu up beside the title',
          rowTops.length >= 3 &&
            new Set(rowTops).size === 1 &&
            Boolean($('.pr-card-step-head [aria-label="More pull request actions"]')),
          rowTops.join(', ')
        )
        await until(() => Boolean($('button[data-pr-ticket]')), 4000)
        const ticketChip = $('[data-pr-ticket]')?.getBoundingClientRect()
        const besideChip = $('[data-pr-ticket-note]')?.getBoundingClientRect()
        await check(
          'the ticket is as tall as the button beside it',
          Boolean(ticketChip && besideChip) &&
            Math.abs(ticketChip!.height - besideChip!.height) < 1,
          `ticket ${ticketChip?.height}, button ${besideChip?.height}`
        )
        await api.invoke('jira:link', 'fixture-rec-ready', null)
        const bodyEl = $('[data-pr-body]')
        await check(
          'the description sits under the header, collapsed, with Show more',
          Boolean(bodyEl) &&
            !$('.pr-card-body-text--open') &&
            Boolean($('[data-pr-body-toggle]')) &&
            Boolean(
              $('[data-pr-card] .pr-card-head')!.compareDocumentPosition(bodyEl!) &
              Node.DOCUMENT_POSITION_FOLLOWING
            ),
          bodyEl?.textContent?.slice(0, 80) ?? 'no body'
        )
        await check(
          'the card has one filled button',
          $$('[data-pr-card] .cr-button--filled').length === 1,
          String($$('[data-pr-card] .cr-button--filled').length)
        )
        await check(
          'moving the ticket is never the filled button',
          !$('[data-pr-card] [data-pr-ticket-move].cr-button--filled'),
          $('[data-pr-card] [data-pr-ticket-move]')?.className ?? 'no move button'
        )
        await check(
          'opening the card puts focus on its main button, not on Show more',
          document.activeElement === $('[data-pr-main]'),
          document.activeElement?.textContent ?? 'nothing'
        )
        await until(() => $$('[data-pr-check]').length === 1, 3000)
        await check(
          'only the failed check shows as a row; the passed ones fold into the summary',
          $$('[data-pr-check]').length === 1 &&
            /e2e \(checkout\).*5m 18s/.test($('[data-pr-check="failed"]')?.textContent ?? ''),
          $$('[data-pr-check]')
            .map((c) => c.textContent)
            .join(' | ')
        )
        await click($('[data-pr-part="checks"]'))
        await until(() => $$('[data-pr-check]').length === 4, 3000)
        const checkRows = $$('[data-pr-check]').map((c) => c.getAttribute('data-pr-check'))
        await check(
          'clicking the summary shows every check, failed first',
          checkRows[0] === 'failed' && checkRows.length === 4,
          checkRows.join(',')
        )
        await click($('[data-pr-check="failed"] button'))
        await until(() => Boolean($('[data-pr-log]')), 4000)
        await check(
          'a failed check opens the end of its log',
          /Expected string: "Order placed"/.test($('[data-pr-log]')?.textContent ?? ''),
          $('[data-pr-log]')?.textContent ?? 'no log'
        )
        const fixRect = $('[data-pr-main="fix"]')?.getBoundingClientRect()
        const pop = $<HTMLElement>('.session-pr-popover')
        const pr = pop?.getBoundingClientRect()
        const before = `fix button ${fixRect ? `${Math.round(fixRect.top)}-${Math.round(fixRect.bottom)} x${Math.round(fixRect.left)}` : 'missing'} of ${window.innerHeight}; popover ${pr ? `${Math.round(pr.top)}-${Math.round(pr.bottom)} x${Math.round(pr.left)}-${Math.round(pr.right)}` : 'none'} max ${pop?.style.maxHeight ?? '-'} client ${pop?.clientHeight} scroll ${pop?.scrollHeight} overflow ${pop ? getComputedStyle(pop).overflowY : '-'}`
        await click($('[data-pr-main="fix"]'))
        await until(() => Boolean($('[data-pr-draft] textarea')), 4000)
        const draftText = $<HTMLTextAreaElement>('[data-pr-draft] textarea')?.value ?? ''
        await check(
          'Ask Claude to fix drafts an instruction with the failed log, to review before it is sent',
          /"e2e \(checkout\)" check failed on #42/.test(draftText) &&
            /Expected string: "Order placed"/.test(draftText) &&
            Boolean($('[data-pr-send]')),
          `${draftText.slice(0, 160)} | before: ${before}; card now ${$('[data-pr-card]') ? 'open' : 'closed'}`
        )
        // Sending types into the session's terminal, which the fixture's shell pane
        // would run as commands: the send itself is left to the user.
        await click(byText('[data-pr-draft] button', 'Cancel'))
        await key('Escape')
        await check('Escape closes the card', await until(() => !$('[data-pr-card]'), 2000))
        await click($('[aria-label="Close tab"]'))
        await wait(300)
      }

      // ⌘⇧T reopens the last closed session tab, like a browser (App.tsx). Its
      // only meaning app-wide.
      {
        await ctx.goTo('sessions')
        await wait(600)
        const sessionRows = (): HTMLElement[] => $$('.sessions-row')
        const openTabs = (): HTMLElement[] => $$('.cr-tab:not(.cr-tab--home)')
        const tabTitle = (t: Element | undefined): string =>
          t?.querySelector('.cr-tab-title')?.textContent ?? ''

        // Meta-click opens a session as a background tab without switching to
        // it, as tabsCheck.ts does. A plain click on the second row would
        // otherwise land on the session detail screen a plain click on the first
        // row just switched to (SessionsScreen stays mounted behind it), not on
        // a second row.
        await click(sessionRows()[0], ['meta'])
        await wait(400)
        await click(sessionRows()[1] ?? sessionRows()[0], ['meta'])
        await wait(400)
        await check(
          'two sessions open as tabs, ready to close one',
          openTabs().length >= 2,
          `${openTabs().length} tabs`
        )

        // Switch into one of them so there's a live terminal to click into below.
        await click(openTabs()[0])
        await wait(600)

        const closing = openTabs()[openTabs().length - 1]
        const closingTitle = tabTitle(closing)
        await click(closing?.querySelector('.cr-tab-close'))
        await wait(400)
        await check(
          'the tab closes',
          !openTabs().map(tabTitle).includes(closingTitle),
          `still open: ${openTabs().map(tabTitle).join(', ')}`
        )

        // Click into the live terminal first — the shortcut has to survive
        // xterm's own keydown handling, not just fire into an unfocused window.
        await click($('.terminal-surface'))
        await wait(200)
        await key('t', ['meta', 'shift'])
        await wait(500)
        await check(
          '⌘⇧T reopens the last closed tab, even with the terminal focused',
          openTabs().map(tabTitle).includes(closingTitle),
          `open: ${openTabs().map(tabTitle).join(', ')} (wanted ${closingTitle})`
        )

        // Leave no tabs open behind this block, pass or fail.
        while (openTabs().length > 0) {
          await click(openTabs()[0]?.querySelector('.cr-tab-close'))
          await wait(200)
        }
      }

      // A second terminal, then both side by side and back to one: tmux's
      // own zoom toggle, read back from tmux.
      {
        await openSessionByTitle('Working session')
        const list =
          await api.invoke<{ record: { id: string; tmuxPaneId: string | null } | null }[]>(
            'sessions:list'
          )
        const pane = list.find((x) => x.record?.id === 'fixture-rec-working')?.record?.tmuxPaneId
        const panes = async (): Promise<{ zoomed: boolean }[]> =>
          pane ? api.invoke('terminal:listWindowPanes', pane) : []
        await click($('[aria-label="Add terminal"]'))
        await until(() => Boolean($('[data-side-by-side]')), 4000)
        await click($('[data-side-by-side]'))
        await until(() => $('[data-side-by-side]')?.dataset.sideBySide === 'on', 3000)
        const both = await panes()
        await click($('[data-side-by-side]'))
        await until(() => $('[data-side-by-side]')?.dataset.sideBySide === 'off', 3000)
        const one = await panes()
        await check(
          'two terminals show side by side, and back to one at a time',
          both.length === 2 && !both[0].zoomed && one.length === 2 && one[0].zoomed,
          `side by side: ${JSON.stringify(both)}; one: ${JSON.stringify(one)}`
        )
        await click($('[aria-label="Close second terminal"]'))
        await until(() => Boolean($('[aria-label="Add terminal"]')), 3000)
        await click($('[aria-label="Close tab"]'))
        await wait(300)
      }

      // A running session whose branch has work but no PR: the menu asks
      // Claude to open one, and the words land in its terminal.
      {
        await openSessionByTitle('Working session')
        await click($('[aria-label="More actions"]'))
        const ask = (): HTMLElement | null | undefined =>
          byText('.session-detail-menu button', 'Ask Claude to open a pull request')
        await until(() => Boolean(ask()), 3000)
        const items = $$('.session-detail-menu button').map((b) => b.textContent ?? '')
        await click(ask())
        const list =
          await api.invoke<{ record: { id: string; tmuxPaneId: string | null } | null }[]>(
            'sessions:list'
          )
        const pane = list.find((x) => x.record?.id === 'fixture-rec-working')?.record?.tmuxPaneId
        let screen = ''
        for (let i = 0; i < 20 && !/Open a pull request for this branch/.test(screen); i++) {
          await wait(300)
          screen = pane ? await api.invoke<string>('session:pane', pane, 200) : ''
        }
        await check(
          'a running session with no PR can ask Claude to open one, in its terminal',
          /Open a pull request for this branch/.test(screen),
          `menu: ${items.join(' | ')}; pane ${pane ?? 'none'}`
        )
        await click($('[aria-label="Close tab"]'))
        await wait(300)
      }

      // Fork: in the session's menu, ready to use on a session with a
      // conversation. (Running it makes a worktree and a terminal, which
      // would change the counts other checks rely on; the copying is
      // checked by scripts/verify-fork-changes.ts.)
      {
        await openSessionByTitle('Working session')
        await click($('[aria-label="More actions"]'))
        await until(() => Boolean(byText('.session-detail-menu button', 'Fork')), 2000)
        const fork = byText('.session-detail-menu button', 'Fork') as HTMLButtonElement | null
        await check(
          'Fork is in the session menu, and usable',
          !!fork && !fork.disabled && fork.getAttribute('aria-disabled') !== 'true',
          fork ? `disabled ${fork.disabled}, aria ${fork.getAttribute('aria-disabled')}` : 'missing'
        )
        await key('Escape')
        await wait(200)
      }

      // Hand-off note: header overflow menu -> dialog with the note built from
      // the branch's own history -> Post to a linked ticket, or Copy when
      // unlinked. Linked and unlinked in the same block, so this leaves the
      // fixture as it found it.
      {
        const HANDOFF_RECORD = 'fixture-rec-working'
        // This record's own branch (scripts/fixtures/build-fixture.ts). Read from
        // the sessions list instead, this would silently check whichever row's
        // branch renders first rather than this record's.
        const branchText = 'fixture/working'

        await api.invoke('jira:link', HANDOFF_RECORD, 'PROJ-101')
        await openSessionByTitle('Working session')

        await click($('[aria-label="More actions"]'))
        await click(byText('.session-detail-menu button', 'Write hand-off note'))
        await until(() => Boolean($('.cr-modal-title')), 3000)
        await check(
          '"Write hand-off note" opens a dialog from the header menu',
          ($('.cr-modal-title')?.textContent ?? '').toLowerCase().includes('hand-off note'),
          $('.cr-modal-title')?.textContent ?? 'no dialog'
        )

        await until(() => {
          const value = $<HTMLTextAreaElement>('[aria-label="Hand-off note"]')?.value ?? ''
          return value.length > 0 && !value.includes('Building the note')
        }, 4000)
        const noteValue = $<HTMLTextAreaElement>('[aria-label="Hand-off note"]')?.value ?? ''
        await check(
          'the note carries the branch name',
          Boolean(branchText) && noteValue.includes(branchText),
          `branch "${branchText}" not found in: ${noteValue.slice(0, 200)}`
        )

        const postBtn = byText('.cr-modal button', 'Post to PROJ-101')
        await check(
          'a session linked to a ticket offers Post to the ticket, not Copy',
          Boolean(postBtn),
          $('.cr-modal')?.textContent ?? 'no dialog'
        )
        await click(postBtn)
        await check('posting closes the dialog', await until(() => !$('.cr-modal'), 3000))

        // Unlink, and reopen the same dialog: no ticket means Copy instead of
        // Post. The clipboard isn't readable back from this harness, so this
        // checks the toast HandoffNoteDialog's copy() pushes rather than the
        // clipboard contents themselves.
        await api.invoke('jira:link', HANDOFF_RECORD, null)
        // The menu closed when the first dialog opened; open it again.
        await click($('[aria-label="More actions"]'))
        await until(() => Boolean(byText('.session-detail-menu button', 'Write hand-off note')))
        await click(byText('.session-detail-menu button', 'Write hand-off note'))
        await until(() => Boolean($('.cr-modal')), 3000)

        const copyBtn = byText('.cr-modal button', 'Copy')
        await check(
          'unlinking swaps Post for Copy',
          Boolean(copyBtn),
          $('.cr-modal')?.textContent ?? 'no dialog'
        )
        await until(() => {
          const value = $<HTMLTextAreaElement>('[aria-label="Hand-off note"]')?.value ?? ''
          return value.length > 0 && !value.includes('Building the note')
        }, 4000)
        await click(copyBtn)
        await check(
          'Copy pushes a toast confirming the note was copied',
          // Post's own toast may still be showing; look at every toast.
          await until(() =>
            $$('.toast-message').some((t) => /copied|couldn.t copy/i.test(t.textContent ?? ''))
          ),
          $$('.toast-message')
            .map((t) => t.textContent)
            .join(' | ') || 'no toast'
        )

        await click($('[aria-label="Close tab"]'))
        await wait(300)
      }

      // ==== checks: projects round — add this team's checks directly below ====
      await ctx.goTo('home')
      await wait(400)
      // ⌘⇧1, the app-wide shortcut to the Projects list (keyboard.ts).
      await key('1', ['meta', 'shift'])
      await wait(600)
      await check('⌘⇧1 opens the Projects list', Boolean($('.projects-list-screen')))

      // Item 1: a long repo path used to be truncated with a CSS rtl trick that
      // moved its leading "/" to the end ("Users/…/project/" instead of
      // "/Users/…/project"). The fix wraps the path in a <bdi> and swaps a
      // leading home dir for "~" — check the text itself reads correctly (the
      // rtl truncation is a paint-only effect a DOM check can't see).
      {
        const pathEl = $<HTMLElement>('.project-row-path bdi')
        const text = pathEl?.textContent ?? ''
        await check(
          'a project path reads with a leading "/" or "~", not a trailing "/"',
          /^[/~]/.test(text) && !text.endsWith('/'),
          `path text: "${text}" (raw ${$('.project-row-path')?.getAttribute('title') ?? 'none'})`
        )
      }

      // Item 4: the composer's CTA used to say "Start in ~/" with no project
      // selected — it should name where the session actually lands (the General
      // project, home screen sessions with no project chosen).
      await ctx.goTo('composer')
      await wait(400)
      {
        const cta = byText('.home-composer button', 'Start in')
        await check(
          'the composer button names General instead of "Start in ~/"',
          Boolean(cta) && cta!.textContent!.includes('General'),
          cta?.textContent ?? 'no CTA found'
        )
      }

      // The composer's two menu buttons, Attach and Options, each need a label
      // (it is their tooltip too). Plan mode and Start in background live in
      // Options as checkable rows; switched on, each also shows as a chip
      // beside the button, and the chip turns it off. Left as found.
      {
        const buttons = $$<HTMLElement>('.home-composer-toggles button.cr-icon-button')
        await check(
          'the composer has Attach and Options buttons, each with a label',
          buttons.length >= 2 &&
            buttons.every((el) => (el.getAttribute('aria-label') ?? '').length > 0) &&
            Boolean($('[data-composer-options]')),
          `${buttons.length} buttons, labels: ${buttons.map((el) => el.getAttribute('aria-label')).join(' | ')}`
        )
        const row = (key: string): HTMLElement | null =>
          $(`[data-composer-options-menu] [data-option="${key}"]`)
        const flips = async (key: string, label: string): Promise<void> => {
          if (!$('[data-composer-options-menu]')) await click($('[data-composer-options]'))
          await until(() => Boolean(row(key)), 2000)
          const before = row(key)?.getAttribute('aria-checked') === 'true'
          await click(row(key))
          await check(
            `${label}: its row in Options flips when clicked`,
            await until(() => (row(key)?.getAttribute('aria-checked') === 'true') !== before, 2000),
            row(key)?.getAttribute('aria-checked') ?? 'no row'
          )
          const chip = (): HTMLElement | null => $(`[data-composer-chip="${key}"]`)
          await check(
            `${label}: on shows a chip beside Options, off hides it`,
            await until(() => Boolean(chip()) === !before, 2000),
            chip() ? 'chip shown' : 'no chip'
          )
          await click(row(key))
          await until(() => (row(key)?.getAttribute('aria-checked') === 'true') === before, 2000)
        }
        // Model opens its list beside the menu; picking one names it on the row.
        await click($('[data-composer-options]'))
        await until(() => Boolean(row('model')), 2000)
        const modelBefore = row('model')?.textContent ?? ''
        await click(row('model'))
        const sub = (): HTMLElement | null => $('[data-composer-options-sub="model"]')
        await until(() => Boolean(sub()), 2000)
        {
          const r = row('model')?.getBoundingClientRect()
          const l = sub()?.getBoundingClientRect()
          await check(
            'Model opens a submenu beside the Options menu, which stays open',
            Boolean(r && l) && l!.left >= r!.right - 1 && Boolean(row('model')),
            r && l
              ? `row right ${Math.round(r.right)}, submenu left ${Math.round(l.left)}`
              : 'missing'
          )
        }
        const other = Array.from(
          sub()?.querySelectorAll<HTMLElement>('[aria-checked="false"]') ?? []
        )[0]
        const otherName = other?.textContent ?? ''
        await click(other ?? null)
        await check(
          'picking a model closes the submenu and shows it on the row',
          await until(() => !sub() && (row('model')?.textContent ?? '').includes(otherName), 2000),
          row('model')?.textContent ?? 'no row'
        )
        // Back to what it was.
        await click(row('model'))
        await until(() => Boolean(sub()), 2000)
        const was = Array.from(sub()?.querySelectorAll<HTMLElement>('button') ?? []).find((b) =>
          modelBefore.includes(b.textContent ?? '~')
        )
        await click(was ?? null)
        await until(() => !sub(), 2000)

        await flips('plan', 'Plan mode')
        await flips('background', 'Start in background')
        await key('Escape')
        await until(() => !$('[data-composer-options-menu]'), 2000)
      }

      // Step 2 — the fixture seeds two projects on the same repo path/worktreeRoot
      // ("fixture-project" and "data-infrastructure"), which used to disagree on
      // session counts between the Sessions rail (matched by projectId OR a
      // cwd-prefix, so both projects' sessions landed on both) and the Projects
      // list (matched by projectId alone). Both now go through the same rule
      // (resolveSessionProjectId in state/useSessions.ts) — check they agree,
      // whatever the number turns out to be, rather than hardcoding "9".
      {
        await ctx.goTo('home')
        await wait(400)
        await key('1', ['meta', 'shift'])
        await wait(600)

        const countOnCard = (name: string): number | null => {
          const label = byText('.project-row-name', name)
          const card = label?.closest('.project-row-card')
          // The card shows prompts now; its session count is on the card itself.
          const n = card?.getAttribute('data-session-count')
          return n == null ? null : Number(n)
        }
        const listFixtureCount = countOnCard('fixture-project')
        const listInfraCount = countOnCard('data-infrastructure')

        await ctx.goTo('sessions')
        await wait(600)

        const countInRail = (name: string): number | null => {
          const label = byText('.projects-rail-label', name)
          const item = label?.closest('.projects-rail-item')
          const text = item?.querySelector('.projects-rail-count')?.textContent ?? ''
          return text.trim() === '' ? null : Number(text.trim())
        }
        const railFixtureCount = countInRail('fixture-project')
        const railInfraCount = countInRail('data-infrastructure')

        await check(
          'the Sessions rail and Projects list agree on fixture-project’s session count',
          listFixtureCount !== null && listFixtureCount === railFixtureCount,
          `list ${listFixtureCount}, rail ${railFixtureCount}`
        )
        await check(
          'the Sessions rail and Projects list agree on data-infrastructure’s session count ' +
            '(a second project on the same path as fixture-project, so it should not inherit ' +
            'fixture-project’s sessions by path match)',
          listInfraCount !== null && listInfraCount === railInfraCount,
          `list ${listInfraCount}, rail ${railInfraCount}`
        )
      }
    }
  }
}
