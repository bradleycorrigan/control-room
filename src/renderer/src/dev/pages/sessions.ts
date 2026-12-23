// Page checks: sessions.

import {
  api,
  wait,
  input,
  click,
  key,
  typeText,
  settle,
  until,
  byText,
  pickFromTitleMenu,
  resetProjectPane,
  $,
  $$,
  clickProject,
  type Section
} from './helpers'
import type { Harness } from './harness'
import { themes } from '../../theme/themes'
import { contrastRatio } from '../../theme/color'

export function sessionsList(h: Harness): Section {
  const { ctx, check } = h
  // ---- Sessions list ----
  return {
    name: 'Sessions list',
    run: async () => {
      await ctx.goTo('sessions')
      await wait(600)
      const sessionRow = $('.sessions-row')
      await check(
        'session rows lead with the title; the status chip is on line two',
        Boolean(sessionRow?.querySelector('.sessions-row-line1 .sessions-row-title')) &&
          Boolean(sessionRow?.querySelector('.sessions-row-line2 .sessions-row-badge')) &&
          !sessionRow?.querySelector('.sessions-row-line1 .sessions-row-badge')
      )
      // Ticket pills on session rows open the ticket panel, and J steps it to
      // the next session's ticket.
      {
        await api.invoke('jira:link', 'fixture-rec-working', 'PROJ-101')
        await api.invoke('jira:link', 'fixture-rec-ready', 'PROJ-102')
        await ctx.goTo('home')
        await wait(300)
        await ctx.goTo('sessions')
        await until(() => $$('.sessions-ticket-pill').length >= 2, 4000)
        const pills = $$('.sessions-ticket-pill')
        const firstPill = pills[0]?.textContent ?? ''
        const otherPill = pills.find((p) => p.textContent !== firstPill)?.textContent ?? ''
        await click(pills[0] ?? null)
        const opened = await until(() =>
          ($('.backlog-drawer')?.getAttribute('aria-label') ?? '').startsWith(firstPill)
        )
        ;(document.activeElement as HTMLElement | null)?.blur()
        const firstIndex = pills.findIndex((p) => p.textContent === firstPill)
        const otherIndex = pills.findIndex((p) => p.textContent === otherPill)
        await key(otherIndex > firstIndex ? 'j' : 'k')
        const stepped = await until(() =>
          ($('.backlog-drawer')?.getAttribute('aria-label') ?? '').startsWith(otherPill)
        )
        await check(
          "a session row's ticket pill opens the ticket, and J/K steps to the next session's ticket",
          pills.length >= 2 && opened && stepped,
          `${pills.length} pills (${firstPill}, ${otherPill}); opened=${opened}; panel ${$('.backlog-drawer')?.getAttribute('aria-label')?.slice(0, 10)}`
        )
        await key('Escape')
        await api.invoke('jira:link', 'fixture-rec-working', null)
        await api.invoke('jira:link', 'fixture-rec-ready', null)
        await ctx.goTo('sessions')
        await wait(300)
      }

      await check(
        'the list has its status tabs and sort menu',
        Boolean($('.sessions-filter-tab') && $('.sessions-sort-button'))
      )

      // The sidebar's foot names what's waiting on you, a question first,
      // and opens it. A finished turn is there only while unread, so the
      // two finished fixture sessions start unread.
      {
        const liveKeys =
          await api.invoke<{ key: string; record: { id: string } | null }[]>('sessions:list')
        for (const id of ['fixture-rec-ready', 'fixture-rec-done']) {
          const k = liveKeys.find((l) => l.record?.id === id)?.key
          if (k) await api.invoke('session:markUnread', k)
        }
        await ctx.refreshSessions()
        await until(() => $$('.projects-rail-needs-you-name').length >= 3, 3000)
        const names = $$('.projects-rail-needs-you-name').map((n) => n.textContent ?? '')
        await check(
          'the sidebar lists the sessions waiting on you, a question first, and one just finished',
          names[0] === 'Waiting session' &&
            names.includes('Ready session') &&
            names.includes('Done session'),
          names.join(' | ') || 'no card'
        )
        // Marking a just-finished session done takes it out of the box: an
        // archived session has nothing left to ask of you.
        await api.invoke('sessions:archive', 'fixture-rec-done')
        await ctx.refreshSessions()
        const gone = await until(
          () => !$$('.projects-rail-needs-you-name').some((n) => n.textContent === 'Done session'),
          5000
        )
        // Archived, its menu has Delete back (Archive is gone, so nothing
        // else could get rid of it). Cancelled here: the fixture keeps it.
        if ($('[aria-label="List view"]')) await click($('[aria-label="List view"]'))
        const doneMenu = (): HTMLElement | null =>
          byText('.sessions-row-title', 'Done session')
            ?.closest<HTMLElement>('.sessions-row')
            ?.querySelector<HTMLElement>('.overflow-menu-button[aria-label$=" actions"]') ?? null
        await until(() => Boolean(doneMenu()), 5000)
        await click(doneMenu())
        await until(() => Boolean(byText('[role="menuitem"]', 'Move back to Active')), 2000)
        const doneItems = $$('[role="menuitem"]')
          .map((m) => m.textContent ?? '')
          .join(' | ')
        await click(byText('[role="menuitem"]', 'Delete…'))
        const asks = await until(
          () => ($('.cr-modal')?.textContent ?? '').includes('Delete 1 session?'),
          2000
        )
        await check(
          'a session marked done offers Delete…, which asks first',
          doneItems.includes('Delete…') && asks,
          doneItems
        )
        await click(byText('.cr-modal button', 'Cancel'))
        await until(() => !$('.cr-modal'), 2000)
        await api.invoke('sessions:unarchive', 'fixture-rec-done')
        await ctx.refreshSessions()
        await check(
          'a finished session you mark done leaves the sidebar box',
          gone,
          $$('.projects-rail-needs-you-name')
            .map((n) => n.textContent ?? '')
            .join(' | ')
        )
        // Dismiss marks a finished turn read, and a read one leaves the box.
        // A question has no Dismiss: it can only be answered.
        const rowOf = (title: string): HTMLElement | null =>
          byText('.projects-rail-needs-you-name', title)?.closest<HTMLElement>(
            '.projects-rail-needs-you-row'
          ) ?? null
        await until(() => Boolean(rowOf('Ready session')), 5000)
        const questionHasDismiss = Boolean(
          rowOf('Waiting session')?.querySelector('button[aria-label="Dismiss"]')
        )
        // The refresh above can redraw the box just after it first shows, so the
        // row is looked up fresh for the click, and once more if the first click
        // landed on a row that was being replaced.
        let foundDismiss = false
        let dismissed = false
        for (let attempt = 0; attempt < 2 && !dismissed; attempt++) {
          await settle()
          const button =
            rowOf('Ready session')?.querySelector<HTMLElement>('button[aria-label="Dismiss"]') ??
            null
          foundDismiss = foundDismiss || Boolean(button)
          await click(button)
          dismissed = await until(() => !rowOf('Ready session'), 3000)
        }
        await check(
          'Dismiss takes a finished turn out of the box; a question has no Dismiss',
          dismissed && !questionHasDismiss,
          `${$$('.projects-rail-needs-you-name')
            .map((n) => n.textContent ?? '')
            .join(' | ')}; Dismiss button found: ${foundDismiss}`
        )
        const readyKey = (
          await api.invoke<{ key: string; record: { id: string } | null }[]>('sessions:list')
        ).find((l) => l.record?.id === 'fixture-rec-ready')?.key
        if (readyKey) await api.invoke('session:markUnread', readyKey)
        await ctx.refreshSessions()
        await until(() => Boolean(rowOf('Ready session')), 5000)
        await click(byText('.projects-rail-needs-you-item', 'Waiting session'))
        await until(() => Boolean($('.cr-session-body > .session-detail')), 3000)
        await check(
          'clicking one opens it',
          /Waiting session/.test($('.session-detail-breadcrumb-title')?.textContent ?? ''),
          $('.session-detail-breadcrumb-title')?.textContent ?? 'no session open'
        )
        await ctx.goTo('sessions')
        await wait(300)
      }

      // Status tabs stay on one line: squeezed, the rest fold behind
      // "+N more", and picking one there filters like the tab would.
      {
        const tabs = $('.sessions-filter-tabs')
        if (tabs) tabs.style.maxWidth = '360px'
        // The window may already fold one; wait for the squeezed fold.
        const lastRight = (): number =>
          $$('.sessions-filter-tabs > .sessions-filter-tab').at(-1)?.getBoundingClientRect()
            .right ?? Infinity
        await until(() => lastRight() <= (tabs?.getBoundingClientRect().right ?? 0) + 1, 2000)
        await wait(200)
        const more = $('[data-status-more]')
        const oneLine =
          tabs !== null &&
          new Set($$('.sessions-filter-tabs > .sessions-filter-tab').map((t) => t.offsetTop))
            .size === 1
        await click(more)
        await until(() => Boolean($('.cr-popover [data-status-filter]')), 1500)
        const item = $('.cr-popover [data-status-filter]')
        const id = item?.dataset.statusFilter ?? ''
        await click(item)
        await wait(300)
        const pressed = $(`.sessions-filter-tabs > [data-status-filter="${id}"]`)
        await check(
          'squeezed status tabs fold behind "+N more", and a folded one can be picked',
          Boolean(more) && oneLine && pressed?.getAttribute('aria-pressed') === 'true',
          `more: ${more?.textContent ?? 'none'}; one line: ${oneLine}; picked ${id}, its tab ${pressed ? pressed.getAttribute('aria-pressed') : 'not shown'}`
        )
        if (tabs) tabs.style.maxWidth = ''
        const all = byText('.sessions-filter-tab', 'All')
        if (all) await click(all)
        await wait(200)
      }

      // The house tab's number is the sessions finished since you last
      // looked; clicking it shows just those.
      {
        const list =
          await api.invoke<{ key: string; record: { id: string } | null }[]>('sessions:list')
        const target = list.find((s) => s.record?.id === 'fixture-rec-errored') ?? list[0]
        await api.invoke('session:markUnread', target.key)
        await ctx.refreshSessions()
        await until(() => Boolean($('[data-home-unread]')), 4000)
        await click($('[data-home-unread]'))
        await wait(400)
        const rows = $$('.sessions-row')
        await check(
          "clicking the house tab's number shows only the unread sessions",
          rows.length > 0 &&
            rows.every(
              (r) =>
                r.classList.contains('sessions-row-unread') &&
                r.querySelector('svg.status-dot')?.getAttribute('data-read') === 'false'
            ),
          `${rows.length} rows, ${rows.filter((r) => r.classList.contains('sessions-row-unread')).length} unread; badge ${$('[data-home-unread]')?.textContent ?? 'none'}`
        )
        const b = byText('.sessions-filter-clear', 'Clear filters')
        if (b) await click(b)
        await wait(200)
      }

      // Filters: several statuses at once, search, and the switches.
      {
        const rowStatuses = (): string[] =>
          $$('.sessions-row').map(
            (r) =>
              r.querySelector<HTMLElement>('.sessions-row-badge [data-status]')?.dataset.status ??
              '?'
          )
        // A status the row has no room for is behind "+N more": open it.
        const tab = async (id: string): Promise<HTMLElement | null> => {
          const shown = $<HTMLElement>(`.sessions-filter-tabs > [data-status-filter="${id}"]`)
          if (shown) return shown
          await click($('[data-status-more]'))
          await until(() => Boolean($(`.cr-popover [data-status-filter="${id}"]`)), 1500)
          return $<HTMLElement>(`.cr-popover [data-status-filter="${id}"]`)
        }
        // The switches live in the Filter menu: open it, flip one, close it.
        const toggleFilter = async (id: string): Promise<void> => {
          await click($('[data-sessions-filter-button]'))
          await until(() => Boolean($(`[data-filter-option="${id}"]`)), 1500)
          await click($(`[data-filter-option="${id}"]`))
          await key('Escape')
          await wait(150)
        }
        const clear = async (): Promise<void> => {
          const b = byText('.sessions-filter-clear', 'Clear filters')
          if (b) await click(b)
          await wait(200)
        }
        await clear()
        const before = rowStatuses().length

        // A click switches: the second status replaces the first.
        await click(await tab('working'))
        await click(await tab('errored'))
        await wait(200)
        const switched = rowStatuses()
        await check(
          'clicking a status tab switches to it alone, not adding it',
          switched.length > 0 && switched.every((st) => st === 'errored'),
          switched.join(',')
        )
        // ⌘-click adds one.
        await click(await tab('working'), ['meta'])
        await wait(200)
        const picked = rowStatuses()
        await check(
          '⌘-click adds a second status: both show, and nothing else',
          picked.length > 1 &&
            picked.length < before &&
            picked.every((st) => st === 'working' || st === 'errored') &&
            picked.includes('working') &&
            picked.includes('errored'),
          picked.join(',')
        )
        await clear()

        await key('/')
        const search = $<HTMLInputElement>('.sessions-search input')
        const focused = document.activeElement === search
        await typeText('waiting')
        const titles = $$('.sessions-row .sessions-row-title').map((t) => t.textContent ?? '')
        await check(
          '/ focuses Sessions search, and typing narrows the list to matching titles',
          focused &&
            titles.length >= 1 &&
            titles.length < before &&
            titles.every((t) => /waiting/i.test(t)),
          `focused=${focused}; ${titles.join(' | ')}`
        )
        await key('Escape')
        await wait(200)
        // A PR the agent opened in another repo, not its branch's PR.
        await key('/')
        await typeText('#8')
        {
          const prTitles = $$('.sessions-row .sessions-row-title').map((t) => t.textContent ?? '')
          await check(
            'Sessions search finds a session by the number of a PR it opened',
            prTitles.length === 1 && prTitles[0].includes('Working session'),
            prTitles.join(' | ')
          )
        }
        await key('Escape')
        await wait(200)
        await check(
          'Esc in Sessions search clears it',
          search?.value === '' && rowStatuses().length === before,
          `value "${search?.value}", ${rowStatuses().length} of ${before} rows`
        )

        const hadStopped = rowStatuses().includes('stopped')
        await toggleFilter('finished')
        await wait(200)
        const unfinished = rowStatuses()
        await check(
          'Hide finished hides done, stopped, missing and errored sessions',
          hadStopped &&
            unfinished.length > 0 &&
            !unfinished.some(
              (st) => st === 'done' || st === 'stopped' || st === 'missing' || st === 'errored'
            ),
          unfinished.join(',')
        )
        {
          // With a filter on, projects open so matches show, but the arrow still folds one.
          const arrow = $('.sessions-project .sessions-project-collapse')
          const project = arrow?.closest('.sessions-project') ?? null
          const bodyShown = (): boolean =>
            Boolean(project?.querySelector('.sessions-project-rows, .sessions-card-grid'))
          const openBefore = bodyShown()
          await click(arrow)
          await wait(200)
          const folded = !bodyShown()
          await click(arrow)
          await wait(200)
          await check(
            'with a filter on, the project arrow still folds and unfolds it',
            openBefore && folded && bodyShown(),
            `open before ${openBefore}, folded ${folded}, open after ${bodyShown()}`
          )
        }
        await check(
          'the filter switches sit in one Filter menu, which counts what is on',
          !$('.sessions-unread-toggle') &&
            $('[data-sessions-filter-button] .backlog-menu-badge')?.textContent === '1'
        )
        await clear()
        await check(
          'Clear filters turns every filter off',
          rowStatuses().length === before &&
            !$('.sessions-filter-clear') &&
            !$('[data-sessions-filter-button] .backlog-menu-badge'),
          `${rowStatuses().length} of ${before}`
        )
      }
    }
  }
}

export function switchingScreens(h: Harness): Section {
  const { ctx, check } = h
  // ---- Switching screens with a session open ----
  return {
    name: 'Switching screens with a session open',
    run: async () => {
      // Each switch mounts a fresh terminal; its GPU context has to be handed
      // back, or Chromium hits its cap and the terminal shows a sad face.
      {
        const warningsBefore = await api.invoke<number>('dev:webgl-warnings')
        for (let n = 0; n < 20; n++) {
          await ctx.openFirstSession()
          await wait(350)
          await ctx.goTo(n % 2 ? 'backlog' : 'home')
          await wait(150)
        }
        await ctx.openFirstSession()
        await wait(1500)
        const warnings = (await api.invoke<number>('dev:webgl-warnings')) - warningsBefore
        const canvases = [
          ...document.querySelectorAll<HTMLCanvasElement>('.terminal-surface canvas')
        ]
        const lost = canvases.some((c) => c.getContext('webgl2')?.isContextLost())
        await check(
          'twenty screen switches leave no GPU contexts behind',
          warnings === 0 && !lost,
          `${warnings} WebGL warnings, ${canvases.length} canvases, lost=${lost}`
        )
      }
    }
  }
}

export function renameSuggestions(h: Harness): Section {
  const { ctx, check } = h
  return {
    name: 'Rename suggestions',
    run: async () => {
      // A list row renames in place, with the same Suggest as the header. (Cards
      // and tabs use the same field without Suggest: see "Inline rename and archive".)
      await ctx.goTo('sessions')
      if ($('[aria-label="List view"]')) await click($('[aria-label="List view"]'))
      const menu = (): HTMLElement | null => $('[aria-label="Ready session actions"]')
      await until(() => Boolean(menu()), 6000)
      await click(menu())
      await until(() => Boolean(byText('[role="menuitem"]', 'Rename')), 2000)
      await click(byText('[role="menuitem"]', 'Rename'))
      const rowField = (): HTMLInputElement | null =>
        $<HTMLInputElement>('.sessions-row-rename-form input')
      await until(() => Boolean(rowField()), 3000)
      const rowBefore = rowField()?.value ?? ''
      await click(byText('.sessions-row-rename-form button', 'Suggest'))
      // Focus lands a frame after the text, and frames wait in a background window.
      await until(
        () =>
          (rowField()?.value ?? '').startsWith('Suggested:') &&
          document.activeElement === rowField(),
        6000
      )
      await check(
        'a list row suggests a name in place',
        rowField()?.value === `Suggested: ${rowBefore}` && document.activeElement === rowField(),
        `"${rowField()?.value}" (was "${rowBefore}")`
      )
      await key('Escape')
      await until(() => !rowField(), 2000)
    }
  }
}

export function sessionsFlourishes(h: Harness): Section {
  const { ctx, check } = h
  // ---- Sessions flourishes ----
  return {
    name: 'Sessions flourishes',
    run: async () => {
      // The fixture has a working session, one that needs an answer, and several
      // at "your turn".
      await ctx.goTo('sessions')
      await wait(600)
      {
        const waitingRe = /^waiting \d+[smhd]$/
        await check(
          'rows waiting on you say how long, in one unit',
          await until(
            () =>
              $$('.sessions-row-waiting .sessions-row-elapsed').some((el) =>
                waitingRe.test(el.textContent?.trim() ?? '')
              ),
            5000
          ),
          $$('.sessions-row-waiting .sessions-row-elapsed')
            .map((el) => el.textContent?.trim())
            .join(' | ')
        )
        const workingRow = (): HTMLElement | undefined =>
          $$('.sessions-row').find((row) =>
            Boolean(row.querySelector('.sessions-row-badge [data-status="working"]'))
          )
        await check(
          "a working session's status dot spins",
          await until(() => {
            const dot = workingRow()?.querySelector('.status-dot-working .status-dot-arc')
            if (!dot) return false
            const anim = getComputedStyle(dot).animationName
            // Under reduced motion it is meant to be still.
            const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
            return reduced ? anim === 'none' : anim === 'status-dot-spin'
          }, 5000)
        )
      }
    }
  }
}

export function sessionsGrid(h: Harness): Section {
  const { ctx, check } = h
  // ---- The grid: Urgency (bento) and Activity (lanes) ----
  return {
    name: 'Sessions grid: bento and lanes',
    run: async () => {
      const openGrid = async (layout: 'urgency' | 'activity'): Promise<void> => {
        await ctx.goTo('sessions')
        localStorage.setItem('grid-layout', JSON.stringify(layout))
        await wait(300)
        await pickFromTitleMenu('Show grid')
        await until(() => Boolean($('.cr-grid-view')), 3000)
        await wait(600)
      }
      await openGrid('urgency')
      const tiles = (): HTMLElement[] => $$('.cr-grid-tile')
      const statuses = tiles().map((t) =>
        t.querySelector('[data-status]')?.getAttribute('data-status')
      )
      await check(
        'the grid shows only live sessions: no stopped or missing tile',
        tiles().length >= 4 && !statuses.some((s) => s === 'stopped' || s === 'missing'),
        statuses.join(',')
      )
      const first = tiles()[0]
      const firstBox = first?.getBoundingClientRect()
      const smallest = Math.min(...tiles().map((t) => t.getBoundingClientRect().height))
      await check(
        'Urgency puts the session that needs an answer first, as a large tile with its question',
        first?.dataset.tileKind === 'needs' &&
          Boolean(firstBox && firstBox.height > smallest * 1.8 && firstBox.width > 300) &&
          (first?.textContent ?? '').includes('Needs you') &&
          (first?.textContent ?? '').includes('input needed') &&
          Boolean(first?.querySelector('.cr-grid-reply-input')),
        `${first?.dataset.tileKind} ${Math.round(firstBox?.width ?? 0)}x${Math.round(firstBox?.height ?? 0)} ${(first?.textContent ?? '').slice(0, 80)}`
      )
      const kinds = tiles().map((t) => t.dataset.tileKind)
      const rank = { needs: 0, turn: 1, working: 2, rest: 3 } as Record<string, number>
      await check(
        'tiles run needs you, your turn, working, then the rest',
        kinds.every((k, i) => i === 0 || rank[kinds[i - 1]!]! <= rank[k!]!) &&
          kinds.includes('turn') &&
          kinds.includes('working'),
        kinds.join(',')
      )
      await check(
        'every tile shows a status word beside its dot',
        tiles().every((t) => (t.querySelector('.status-badge-word')?.textContent ?? '').length > 0)
      )

      // The reply box answers the session and does not open it.
      const box = first?.querySelector<HTMLInputElement>('.cr-grid-reply-input')
      await click(box)
      await typeText('yes')
      await click(byText('.cr-grid-tile--needs .cr-button', 'Send'))
      await check(
        'typing in the reply box and pressing Send sends it, and the tile stays on the grid',
        (await until(() => (box?.value ?? 'x') === '', 3000)) && Boolean($('.cr-grid')),
        `value "${box?.value}"`
      )

      // A "your turn" tile has a Reply action that reveals a focused box.
      const turn = tiles().find((t) => t.dataset.tileKind === 'turn')
      await click(byText('.cr-grid-tile--turn .cr-button', 'Reply'))
      await check(
        'Reply on a your-turn tile opens a focused reply box',
        Boolean(
          turn?.querySelector('.cr-grid-reply-input') &&
          document.activeElement?.classList.contains('cr-grid-reply-input')
        ),
        String(document.activeElement?.className)
      )

      // Activity: lanes with stretches and marks on a time axis, quiet sessions folded.
      const count = tiles().length
      await click(byText('.cr-grid-topbar [role="tab"]', 'Activity'))
      await until(() => Boolean($('.cr-lane')), 3000)
      await wait(800)
      const quietButton = (): HTMLElement | null => $('.cr-lanes-quiet')
      const quietCount = (): number => parseInt(quietButton()?.textContent ?? '0', 10) || 0
      const lanes = $$('.cr-lane')
      const axis = $$('.cr-lanes-tick').map((t) => t.textContent?.trim() ?? '')
      await check(
        'Activity shows a lane for each session with something in the window, and folds the rest',
        lanes.length + quietCount() === count && lanes.length >= 3 && !$('.cr-grid-tile'),
        `${lanes.length} lanes, ${quietCount()} quiet, ${count} tiles`
      )
      await check(
        'Activity has a time axis of clock labels ending at "now"',
        axis.length >= 4 &&
          axis[axis.length - 1] === 'now' &&
          axis.slice(0, -1).every((t) => /^\d\d:\d\d/.test(t)),
        axis.join(' ')
      )
      const windowTabs = $$('[aria-label="Time window"] [role="tab"]').map((t) =>
        t.textContent?.trim()
      )
      await check(
        'a window switch offers 15 min, 1 hour, 4 hours and Today, on 1 hour at first',
        windowTabs.join('|') === '15 min|1 hour|4 hours|Today' &&
          $('[aria-label="Time window"] [aria-selected="true"]')?.textContent === '1 hour',
        windowTabs.join('|')
      )
      const barKinds = [...new Set($$('.cr-lane .cr-lane-bar').map((m) => m.dataset.kind))]
      await check(
        'a session with tool calls draws stretches: reading, editing and running',
        barKinds.length === 3,
        barKinds.join(',')
      )
      const markKinds = [...new Set($$('.cr-lane .cr-lane-mark').map((m) => m.dataset.kind))]
      await check(
        'marks show a failed command, a passed check and a commit',
        ['failed', 'passed', 'commit'].every((k) => markKinds.includes(k)),
        markKinds.join(',')
      )
      const laneFor = (title: string): HTMLElement | undefined =>
        $$('.cr-lane').find((l) => l.querySelector('.cr-lane-title')?.textContent === title)
      const nowText = (title: string): string =>
        laneFor(title)?.querySelector('.cr-lane-now')?.textContent?.trim() ?? 'no lane'
      await check(
        '"Right now" says in words what each session is doing',
        /^(Running|Editing|Reading) /.test(nowText('Working session')) &&
          /^Stopped at \d\d:\d\d.* after 2 failed runs$/.test(nowText('Errored session')) &&
          /^Waiting \d+ min: ./.test(nowText('Waiting session')),
        `${nowText('Working session')} | ${nowText('Errored session')} | ${nowText('Waiting session')}`
      )
      const laneTitles = $$('.cr-lane .cr-lane-title').map((t) => t.textContent)
      await check(
        'sessions that need you come before working ones, and done ones come last',
        laneTitles.indexOf('Waiting session') < laneTitles.indexOf('Working session') &&
          laneTitles.indexOf('Working session') < laneTitles.indexOf('Done session'),
        laneTitles.join(',')
      )
      // A bar whose middle is not covered by a mark.
      const bar = $$('.cr-lane .cr-lane-bar').find((b) => {
        const r = b.getBoundingClientRect()
        return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) === b
      })
      if (bar) {
        const r = bar.getBoundingClientRect()
        await input({
          type: 'mouseMove',
          x: Math.round(r.left + r.width / 2),
          y: Math.round(r.top + r.height / 2)
        })
        await until(() => Boolean($('.cr-lane-tip')), 1500)
      }
      await check(
        'hovering a stretch shows its kind, its time range and at most four files',
        /^(Reading|Editing|Running commands)/.test($('.cr-lane-tip')?.textContent ?? '') &&
          /\d\d:\d\d/.test($('.cr-lane-tip')?.textContent ?? '') &&
          $$('.cr-lane-tip-line').length <= 5,
        $('.cr-lane-tip')?.textContent ?? 'no tooltip'
      )
      // The quiet fold opens and closes.
      const before = $$('.cr-lane').length
      await click(quietButton())
      await check(
        'the quiet-sessions row expands to show those sessions',
        await until(() => $$('.cr-lane').length === before + quietCount(), 1500),
        `${before} then ${$$('.cr-lane').length}`
      )
      await click(quietButton())
      await check(
        'clicking it again folds them away',
        await until(() => $$('.cr-lane').length === before, 1500)
      )
      // The window switch changes the axis and is remembered.
      const axisBefore = $$('.cr-lanes-tick')
        .map((t) => t.textContent)
        .join(' ')
      await click(byText('[aria-label="Time window"] [role="tab"]', '15 min'))
      await until(
        () =>
          $$('.cr-lanes-tick')
            .map((t) => t.textContent)
            .join(' ') !== axisBefore,
        3000
      )
      await wait(300)
      await check(
        'choosing 15 min redraws the axis and the choice is remembered',
        localStorage.getItem('lanes-window') === '"15m"' &&
          $$('.cr-lanes-tick')
            .map((t) => t.textContent)
            .join(' ') !== axisBefore,
        $$('.cr-lanes-tick')
          .map((t) => t.textContent)
          .join(' ')
      )
      await click(byText('[aria-label="Time window"] [role="tab"]', '1 hour'))
      await wait(500)
      await check(
        'the layout choice is remembered',
        localStorage.getItem('grid-layout') === '"activity"'
      )
      // Back to Urgency with the same control, then open a session from a tile.
      await click(byText('.cr-grid-topbar [role="tab"]', 'Urgency'))
      await check(
        'switching back to Urgency brings the tiles back',
        await until(() => tiles().length === count && !$('.cr-lanes'), 3000),
        `${tiles().length} tiles`
      )
      await click($('.cr-grid-tile--needs .cr-grid-tile-title'))
      await check(
        'clicking a tile outside its reply box opens the session',
        await until(() => !$('.cr-grid') && Boolean($('.cr-sessions-home--behind')), 3000)
      )
      await openGrid('activity')
      await until(() => Boolean($('.cr-lane')), 3000)
      await click($('.cr-lane .cr-lane-title'))
      await check(
        'clicking a lane opens the session',
        await until(() => !$('.cr-lanes') && Boolean($('.cr-sessions-home--behind')), 3000)
      )
      localStorage.setItem('grid-layout', JSON.stringify('urgency'))
    }
  }
}

export function statusDots(h: Harness): Section {
  const { openSessionByTitle, ctx, check } = h
  // ---- Status dots ----
  return {
    name: 'Status dots',
    run: async () => {
      type Live = {
        key: string
        status: string
        unread: boolean
        record: { id: string; title: string } | null
      }
      const live = (): Promise<Live[]> => api.invoke<Live[]>('sessions:list')
      const YOUR_TURN = ['ready', 'idle', 'done']
      // The shape the design gives each status, so a check never parses paths.
      const expected = (status: string, read: boolean): string =>
        status === 'working'
          ? 'spinner'
          : status === 'needs_attention'
            ? 'bang'
            : YOUR_TURN.includes(status)
              ? read
                ? 'tick-outline'
                : 'tick-filled'
              : status === 'errored'
                ? read
                  ? 'cross-outline'
                  : 'cross'
                : status === 'shell'
                  ? 'circle'
                  : 'dashed'
      const rowOf = (title: string): HTMLElement | null =>
        byText('.sessions-row-title', title)?.closest<HTMLElement>('.sessions-row') ?? null
      const dotOf = (title: string): SVGElement | null =>
        rowOf(title)?.querySelector<SVGElement>('svg.status-dot[data-status]') ?? null
      const showAll = async (): Promise<void> => {
        await ctx.goTo('sessions')
        await wait(500)
        const all = byText('.sessions-filter-tab', 'All')
        if (all) await click(all)
        await wait(200)
      }

      // Finishing then starting again at once: the brief finished tick must
      // not stay up over "working" (seen 30 Nov: a blue tick beside "working").
      {
        await showAll()
        await until(() => Boolean(dotOf('Working session')), 3000)
        await api.invoke('dev:set-fixture-status', 'working.json', 'idle')
        await until(() => dotOf('Working session')?.getAttribute('data-status') === 'idle', 4000)
        await api.invoke('dev:set-fixture-status', 'working.json', 'busy')
        await until(() => dotOf('Working session')?.getAttribute('data-status') === 'working', 4000)
        await wait(1600)
        const d = dotOf('Working session')
        await check(
          'a session that finishes and starts again shows the spinner, never a leftover tick',
          d?.getAttribute('data-status') === 'working' &&
            d?.getAttribute('data-shape') === 'spinner' &&
            !d?.hasAttribute('data-finished'),
          `${d?.getAttribute('data-status')} ${d?.getAttribute('data-shape')} finished=${d?.hasAttribute('data-finished')}`
        )
      }

      // Every status draws its own shape.
      await showAll()
      const dots = $$<SVGElement>('.sessions-row svg.status-dot[data-status]')
      const wrong = dots.filter(
        (d) =>
          d.getAttribute('data-shape') !==
          expected(d.getAttribute('data-status') ?? '', d.getAttribute('data-read') === 'true')
      )
      await check(
        'each status draws its own shape',
        dots.length > 0 && wrong.length === 0,
        wrong
          .map((d) => `${d.getAttribute('data-status')}:${d.getAttribute('data-shape')}`)
          .join(', ') || `${dots.length} dots`
      )
      const seenShapes = new Set(dots.map((d) => d.getAttribute('data-shape')))
      await check(
        'the fixture shows a spinner, a "!" disc, a tick, a cross and a dashed circle',
        ['spinner', 'bang', 'dashed'].every((x) => seenShapes.has(x)) &&
          (seenShapes.has('cross') || seenShapes.has('cross-outline')) &&
          (seenShapes.has('tick-filled') || seenShapes.has('tick-outline')),
        [...seenShapes].join(', ')
      )
      await check(
        'a working dot has a faint ring and an arc that spins',
        Boolean($('.sessions-row svg[data-shape="spinner"] .status-dot-track')) &&
          Boolean($('.sessions-row svg[data-shape="spinner"] .status-dot-arc'))
      )

      // Unread your-turn is a filled tick, read is an outlined one.
      const turn = (await live()).find(
        (x) => YOUR_TURN.includes(x.status) && x.record && x.record.title === 'Ready session'
      )
      const title = turn?.record?.title ?? ''
      if (!turn) {
        await check('a your-turn fixture session exists', false, 'no Ready session')
        return
      }
      await api.invoke('session:markUnread', turn.key)
      await ctx.refreshSessions()
      await until(() => dotOf(title)?.getAttribute('data-read') === 'false', 3000)
      await check(
        'an unread your-turn session draws the filled tick',
        dotOf(title)?.getAttribute('data-shape') === 'tick-filled',
        `${dotOf(title)?.getAttribute('data-shape')} read=${dotOf(title)?.getAttribute('data-read')}`
      )
      await api.invoke('session:acknowledge', turn.key)
      await ctx.refreshSessions()
      await until(() => dotOf(title)?.getAttribute('data-read') === 'true', 3000)
      await check(
        'a read your-turn session draws the outlined tick, with its word unchanged',
        dotOf(title)?.getAttribute('data-shape') === 'tick-outline' &&
          /your turn/.test(rowOf(title)?.querySelector('.sessions-row-badge')?.textContent ?? ''),
        `${dotOf(title)?.getAttribute('data-shape')}; ${rowOf(title)?.querySelector('.sessions-row-badge')?.textContent}`
      )

      // One mark per session: the status dot. No separate blue unread dot on
      // any row or tab, and each list row has exactly one dot, left of its title.
      await api.invoke('session:markUnread', turn.key)
      await ctx.refreshSessions()
      await until(() => dotOf(title)?.getAttribute('data-read') === 'false', 3000)
      const rowsNow = $$<HTMLElement>('.sessions-row')
      await check(
        'no session row or tab shows a separate unread dot',
        rowsNow.length > 0 &&
          !$('.cr-tab-unread') &&
          rowsNow.every((r) => !r.querySelector('.cr-tab-unread, .sessions-row-unread-dot')) &&
          getComputedStyle(
            rowsNow
              .find((r) => r.classList.contains('sessions-row-unread'))!
              .querySelector('.sessions-row-title')!,
            '::before'
          ).content === 'none',
        `${rowsNow.length} rows`
      )
      const oneDot = rowsNow.filter((r) => {
        const dotEls = r.querySelectorAll('svg.status-dot')
        const t = r.querySelector('.sessions-row-title')
        const d = dotEls[0]
        return (
          dotEls.length === 1 &&
          t !== null &&
          d.getBoundingClientRect().right <= t.getBoundingClientRect().left + 1
        )
      })
      await check(
        'each sessions-list row has exactly one status dot, left of its title',
        oneDot.length === rowsNow.length,
        `${oneDot.length} of ${rowsNow.length} rows`
      )
      await check(
        'an unread session names itself "unread" on its dot',
        dotOf(title)?.getAttribute('aria-label') === 'unread'
      )

      // Errored: an unread one draws the filled cross. The outlined cross (a
      // read errored session) is not reachable here: opening a failed session
      // turns it into "your turn" (status.ts), so the fixture never holds one.
      // It is drawn in the primitives gallery and looked at in a screenshot.
      const errored = (await live()).find((x) => x.record?.title === 'Errored session')
      if (!errored) {
        await check('an errored fixture session exists', false, 'no Errored session')
      } else {
        await api.invoke('session:markUnread', errored.key)
        await ctx.refreshSessions()
        await until(() => dotOf('Errored session')?.getAttribute('data-read') === 'false', 3000)
        const d = dotOf('Errored session')
        await check(
          'an unread errored session draws the filled cross in the error red',
          d?.getAttribute('data-shape') === 'cross' &&
            d?.classList.contains('status-dot-error') === true,
          `${d?.getAttribute('data-status')}:${d?.getAttribute('data-shape')}`
        )
      }
      await api.invoke('session:acknowledge', turn.key)
      await ctx.refreshSessions()
      await until(() => dotOf(title)?.getAttribute('data-read') === 'true', 3000)

      // Opening an unread session marks it read.
      await api.invoke('session:markUnread', turn.key)
      await ctx.refreshSessions()
      await until(() => dotOf(title)?.getAttribute('data-read') === 'false', 3000)
      await openSessionByTitle(title)
      const nowRead = await until(() => dotOf(title)?.getAttribute('data-read') === 'true', 4000)
      await check(
        'opening an unread session marks it read and its dot changes',
        nowRead && dotOf(title)?.getAttribute('data-shape') === 'tick-outline',
        `${dotOf(title)?.getAttribute('data-shape')} read=${dotOf(title)?.getAttribute('data-read')}`
      )

      // A folded group counts only what is unread or needs an answer.
      const strip = (name: string): HTMLElement | undefined =>
        $$<HTMLElement>('.cr-tab:not(.cr-tab--home)').find((t) =>
          (t.textContent ?? '').includes(name)
        )
      await openSessionByTitle('Done session')
      const ready = strip('Ready session')
      const rect = ready?.getBoundingClientRect()
      ready?.dispatchEvent(
        new MouseEvent('contextmenu', {
          bubbles: true,
          cancelable: true,
          clientX: (rect?.left ?? 0) + 20,
          clientY: (rect?.top ?? 0) + 10
        })
      )
      await until(() => Boolean(byText('.cr-tab-menu .cr-popover-item', 'Add to new group')), 2000)
      await click(byText('.cr-tab-menu .cr-popover-item', 'Add to new group'))
      await until(() => Boolean($('.cr-tab-group-input')), 2000)
      await key('Enter')
      await wait(300)
      const groupLabel = (): HTMLElement | null => $('.cr-tab-group-label')
      await click(groupLabel())
      await until(() => groupLabel()?.getAttribute('aria-expanded') === 'false', 2000)
      await wait(400)
      await check(
        'a folded group with only read sessions shows no count',
        groupLabel()?.getAttribute('aria-expanded') === 'false' &&
          !groupLabel()?.querySelector('.cr-tab-group-folded'),
        groupLabel()?.getAttribute('aria-label') ?? 'no group label'
      )
      await api.invoke('session:markUnread', turn.key)
      await ctx.refreshSessions()
      await until(() => Boolean(groupLabel()?.querySelector('.cr-tab-group-folded')), 3000)
      await check(
        'it shows the dot and a count of 1 once a hidden session is unread',
        groupLabel()?.querySelector('.cr-tab-group-folded')?.textContent?.trim() === '1' &&
          groupLabel()
            ?.querySelector('.cr-tab-group-folded svg.status-dot')
            ?.getAttribute('data-read') === 'false',
        groupLabel()?.querySelector('.cr-tab-group-folded')?.textContent ?? 'none'
      )
      await api.invoke('session:acknowledge', turn.key)
      await ctx.refreshSessions()
      await check(
        'and drops back to just its name when that session is read',
        await until(() => !groupLabel()?.querySelector('.cr-tab-group-folded'), 3000)
      )
      // Cleanup: dissolve the group so later sections start without one.
      groupLabel()?.dispatchEvent(
        new MouseEvent('contextmenu', { bubbles: true, cancelable: true })
      )
      await until(() => Boolean(byText('.cr-popover-item', 'Ungroup')), 2000)
      await click(byText('.cr-popover-item', 'Ungroup'))
      await wait(300)

      // The new colour holds 3:1 on the app's surfaces in every theme, and exists.
      const low = themes.filter(
        (t) => contrastRatio(t.status.seen, t.surface) < 3 || contrastRatio(t.status.seen, t.bg) < 3
      )
      await check(
        '--status-seen is defined and holds 3:1 in every theme',
        getComputedStyle(document.documentElement).getPropertyValue('--status-seen').trim() !==
          '' && low.length === 0,
        low.map((t) => t.id).join(', ')
      )
    }
  }
}

export function inlineRenameAndArchive(h: Harness): Section {
  const { ctx, check } = h
  return {
    name: 'Inline rename and archive',
    run: async () => {
      const modalOpen = (): boolean => Boolean($('.cr-modal'))

      // A card renames where its title is: no dialog.
      await ctx.goTo('home')
      const card = (): HTMLElement | undefined =>
        $$<HTMLElement>('.session-card').find(
          (c) => !/fixture-cursor/.test(c.getAttribute('data-session-key') ?? '')
        )
      await until(() => Boolean(card()), 4000)
      const recordId = card()?.dataset.recordId ?? ''
      const before = card()?.querySelector('.session-card-title')?.textContent ?? ''
      await click(card()?.querySelector('.overflow-menu-button[aria-label$=" actions"]'))
      await until(() => Boolean(byText('[role="menuitem"]', 'Rename')), 2000)
      await check(
        'a card menu says Rename, not Rename…',
        Boolean(byText('[role="menuitem"]', 'Rename')) && !byText('[role="menuitem"]', 'Rename…')
      )
      await click(byText('[role="menuitem"]', 'Rename'))
      const field = (): HTMLInputElement | null =>
        $<HTMLInputElement>('.session-card .inline-rename-field')
      await until(() => Boolean(field()), 2000)
      await check(
        'Rename on a card turns its title into a field with the old name, and opens no dialog',
        field()?.value === before && document.activeElement === field() && !modalOpen(),
        `"${field()?.value}" (was "${before}"); dialog ${modalOpen()}`
      )
      await key('Escape')
      await until(() => !field(), 2000)
      await check(
        'Esc leaves the name alone',
        !field() &&
          card()?.querySelector('.session-card-title')?.textContent === before &&
          !modalOpen()
      )
      // Double-click is the same thing without the menu.
      card()
        ?.querySelector('.session-card-title span')
        ?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
      await until(() => Boolean(field()), 2000)
      await check(
        'double-clicking a card title opens the same field',
        field()?.value === before && !modalOpen(),
        `"${field()?.value}" (was "${before}")`
      )
      // The field selects its text on open, but a shard window without
      // focus can drop that selection; select it as a person would.
      field()?.select()
      await typeText('Renamed in place')
      await key('Enter')
      await until(() => !field(), 3000)
      await until(
        () => card()?.querySelector('.session-card-title')?.textContent === 'Renamed in place',
        3000
      )
      await check(
        'typing a name and pressing Enter saves it on the card',
        card()?.querySelector('.session-card-title')?.textContent === 'Renamed in place',
        card()?.querySelector('.session-card-title')?.textContent ?? 'no card'
      )
      if (recordId) await api.invoke('sessions:rename', recordId, before)
      await ctx.refreshSessions()

      // The menu no longer has Delete: Archive, with Undo.
      await ctx.goTo('sessions')
      if ($('[aria-label="List view"]')) await click($('[aria-label="List view"]'))
      await wait(600)
      const stoppedMenu = (): HTMLElement | null =>
        byText('.sessions-row-title', 'Stopped session')
          ?.closest<HTMLElement>('.sessions-row')
          ?.querySelector<HTMLElement>('.overflow-menu-button[aria-label$=" actions"]') ?? null
      await until(() => Boolean(stoppedMenu()), 6000)
      const stoppedId =
        byText('.sessions-row-title', 'Stopped session')
          ?.closest<HTMLElement>('[data-record-id]')
          ?.getAttribute('data-record-id') ?? ''
      await click(stoppedMenu())
      await until(() => Boolean(byText('[role="menuitem"]', 'Archive')), 2000)
      await check(
        'the session menu offers Archive, and no Delete',
        Boolean(byText('[role="menuitem"]', 'Archive')) &&
          !byText('[role="menuitem"]', 'Delete…') &&
          !byText('[role="menuitem"]', 'Delete'),
        $$('[role="menuitem"]')
          .map((m) => m.textContent)
          .join(' | ')
      )
      await click(byText('[role="menuitem"]', 'Archive'))
      await until(() => Boolean(byText('.toast-action', 'Undo')), 3000)
      await check(
        'Archive files it away with a toast that has Undo, and no confirm dialog',
        /^Archived: /.test($('.toast-message')?.textContent ?? '') && !modalOpen(),
        $('.toast-message')?.textContent ?? 'no toast'
      )
      // It really is archived, in the stored record: the row may move out of view.
      const stopped = async (): Promise<{ archivedAt: number | null } | undefined> =>
        (
          await api.invoke<Array<{ id: string; archivedAt: number | null }>>(
            'sessions:recordsForProject',
            'fixture-project'
          )
        ).find((r) => r.id === stoppedId)
      for (let i = 0; i < 15 && !(await stopped())?.archivedAt; i++) await wait(200)
      await check(
        'Archive sets archivedAt on the session record',
        Boolean(stoppedId) && Boolean((await stopped())?.archivedAt),
        `id "${stoppedId}"; record ${JSON.stringify(await stopped())}`
      )
      await click(byText('.toast-action', 'Undo'))
      for (let i = 0; i < 15 && (await stopped())?.archivedAt; i++) await wait(200)
      await check('Undo clears archivedAt', !(await stopped())?.archivedAt)
      await wait(600)
      await click(stoppedMenu())
      await until(() => Boolean(byText('[role="menuitem"]', 'Archive')), 2000)
      await check(
        'Undo puts it back: its menu offers Archive again, not Move back to Active',
        Boolean(byText('[role="menuitem"]', 'Archive')) &&
          !byText('[role="menuitem"]', 'Move back to Active'),
        $$('[role="menuitem"]')
          .map((m) => m.textContent)
          .join(' | ')
      )
      await key('Escape')

      // Add rule: a slim bar at the top of the window.
      await ctx.goTo('home')
      await wait(300)
      await key('1', ['meta', 'shift'])
      await until(() => Boolean($('.projects-list-screen')), 3000)
      resetProjectPane()
      await clickProject('fixture-project')
      await until(() => Boolean($('.project-detail')), 3000)
      const openTab = async (name: string): Promise<void> => {
        await click($(`[data-project-section="${name.toLowerCase()}"]`))
        await wait(500)
      }
      await openTab('Rules')
      await until(() => Boolean($('[data-rules-add]')), 4000)
      await click($('[data-rules-add]'))
      await until(() => Boolean($('.cr-command-bar')), 2000)
      const bar = (): HTMLElement | null => $('.cr-command-bar')
      const barTop = bar()?.getBoundingClientRect().top ?? 9999
      await check(
        'Add rule opens a slim bar near the top of the window, not a dialog, with its text field focused',
        Boolean(bar()) &&
          !modalOpen() &&
          barTop < 120 &&
          (bar()?.getBoundingClientRect().height ?? 999) < 120 &&
          document.activeElement === bar()?.querySelector('input'),
        `bar ${Boolean(bar())}; top ${Math.round(barTop)}; dialog ${modalOpen()}; focus ${document.activeElement?.tagName}`
      )
      // A session an earlier section made never gets a real Claude, and says so
      // up to a minute later. That toast is not this bar's.
      const barToast = (): string | undefined =>
        $$('.toast-message')
          .map((t) => t.textContent ?? '')
          .find((t) => !/^Couldn’t send your message/.test(t))
      await key('Enter')
      await check(
        'Enter on an empty bar does nothing',
        Boolean(bar()) && barToast() === undefined,
        barToast() ?? 'no toast'
      )
      await key('Escape')
      await until(() => !bar(), 2000)
      await check('Esc closes the bar', !bar())
      await click($('[data-rules-add]'))
      await until(() => Boolean(bar()), 2000)
      await click($('.cr-command-bar-away'))
      await until(() => !bar(), 2000)
      await check('clicking away closes the bar without saving', !bar() && barToast() === undefined)
      await click($('[data-rules-add]'))
      await until(() => Boolean(bar()), 2000)
      await typeText('- check the bar saves on Enter')
      await key('Enter')
      await until(() => !bar(), 4000)
      await until(() => Boolean(byText('.toast-action', 'Undo')), 3000)
      await check(
        'Enter saves the rule, closes the bar and offers Undo',
        !bar() && /Added to/.test(barToast() ?? ''),
        `${barToast() ?? 'no toast'}; bar note: ${$('.cr-command-bar-note')?.textContent ?? 'none'}; field "${$<HTMLInputElement>('.cr-command-bar-field')?.value ?? ''}"`
      )
      await click(byText('.toast-action', 'Undo'))
      await wait(600)

      // New skill: the same bar, two fields. Cancelled, so no skill is left behind.
      await openTab('Skills')
      await until(() => Boolean($('.skills-tab-new-button')), 4000)
      await click($('.skills-tab-new-button'))
      await until(() => Boolean(bar()), 2000)
      await check(
        'New skill opens the same bar, with name and description fields',
        Boolean(bar()) && !modalOpen() && (bar()?.querySelectorAll('input').length ?? 0) === 2,
        `inputs ${bar()?.querySelectorAll('input').length}`
      )
      await key('Escape')
      await until(() => !bar(), 2000)
      await check('Esc closes the New skill bar', !bar())
    }
  }
}
