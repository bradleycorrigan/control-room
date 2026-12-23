// Page checks: projects.

import {
  api,
  wait,
  log,
  click,
  key,
  typeText,
  until,
  byText,
  resetProjectPane,
  takeFocus,
  $,
  $$,
  type Section,
  clickProject
} from './helpers'
import type { Harness } from './harness'

export function projectsTidy(h: Harness): Section {
  const { setText, openRecent, ctx, check } = h
  // ---- Projects tidy ----
  return {
    name: 'Projects tidy',
    run: async () => {
      // When anything is left lying around, each project row loads a tidy-up
      // strip ending in "Clean up" (projects:tidy, loaded
      // lazily after the list renders). The fixture's worktree branches are never
      // pushed, so its row should show at least that count.
      {
        await ctx.goTo('home')
        await wait(400)
        await key('1', ['meta', 'shift'])
        await until(() => Boolean($('.projects-list-screen')), 3000)

        await check(
          'the Projects list is titled Projects, with an Add project button',
          $('.projects-list-title')?.textContent?.trim() === 'Projects' &&
            Boolean(
              $$('.projects-list-header-buttons button').find(
                (b) => b.textContent?.trim() === 'Add project'
              )
            ),
          `title ${$('.projects-list-title')?.textContent ?? 'none'}`
        )
        {
          const sort = $('.projects-list-sort .cr-segmented')?.getBoundingClientRect()
          const add = $$('.projects-list-header-buttons button')
            .find((b) => b.textContent?.trim() === 'Add project')
            ?.getBoundingClientRect()
          await check(
            'the sort control and Add project are the same height and on one centre line',
            Boolean(sort && add) &&
              Math.abs(sort!.height - add!.height) < 3 &&
              Math.abs(sort!.top + sort!.height / 2 - (add!.top + add!.height / 2)) < 1.5,
            `sort ${sort?.top}/${sort?.height}; add ${add?.top}/${add?.height}`
          )
        }

        const fixtureCard = (): HTMLElement | null =>
          $$('.project-row-name')
            .find((el) => el.textContent?.trim() === 'fixture-project')
            ?.closest<HTMLElement>('.project-row-card') ?? null
        const counts = (): string[] =>
          [...(fixtureCard()?.querySelectorAll('.project-tidy-clean') ?? [])].map(
            (c) => c.textContent?.trim() ?? ''
          )
        await check(
          'the fixture project card shows what needs tidying as a chip',
          await until(() => counts().length > 0, 20000),
          counts().join(' | ') || 'no tidy-up chip'
        )

        // The grid: every card has a GitHub-style heat map (a column per
        // week, Monday on top, ending today), and cards in a row are the
        // same height with their footers on one line.
        {
          const cards = $$<HTMLElement>('.project-row-card')
          const mondayIndex = (new Date().getDay() + 6) % 7
          // As many whole weeks as fit the card (10px squares, 3px gaps).
          const wantDays = (c: HTMLElement): number => {
            const w = c.querySelector<HTMLElement>('.project-heatmap')?.clientWidth ?? 0
            const weeks = Math.min(53, Math.max(4, Math.floor((w + 3) / 13)))
            return 7 * (weeks - 1) + mondayIndex + 1
          }
          const dayCount = (c: HTMLElement): number =>
            c.querySelectorAll('.project-heatmap-day').length
          await check(
            'project cards each show a heat map of as many weeks as fit, ending today',
            // It redraws a moment after the card's width changes, such as when a
            // scrollbar appears.
            await until(
              () => cards.length > 0 && cards.every((c) => dayCount(c) === wantDays(c)),
              3000
            ),
            cards.map((c) => `${dayCount(c)}/${wantDays(c)}`).join(',')
          )
          {
            const map = cards[0]?.querySelector<HTMLElement>('.project-heatmap')
            const days = [...(map?.querySelectorAll<HTMLElement>('.project-heatmap-day') ?? [])]
            const first = days[0]?.getBoundingClientRect()
            const last = days.at(-1)?.getBoundingClientRect()
            const box = map?.getBoundingClientRect()
            await check(
              'the heat map fits its card, a week per column, and shades busy days',
              Boolean(first && last && box) &&
                first!.left >= box!.left - 1 &&
                last!.right <= box!.right + 1 &&
                // Monday sits above Tuesday in the first column.
                Math.abs(days[1].getBoundingClientRect().left - first!.left) < 1 &&
                days[1].getBoundingClientRect().top > first!.top &&
                cards.some((c) =>
                  c.querySelector('.project-heatmap-day:not(.project-heatmap-day--0)')
                ),
              `map ${Math.round(box?.width ?? 0)}px, first ${Math.round(first?.left ?? 0)}, last ${Math.round(last?.right ?? 0)}`
            )
          }
          {
            // From Claude's prompt history (the fixture's): 5 prompts in the
            // project and its worktrees, yesterday the busiest; the count is
            // for the weeks shown; days before the history are "no data".
            const card = cards.find((c) =>
              /\/project$/.test(c.querySelector('.project-row-path')?.textContent ?? '')
            )
            const head = card?.querySelector('.project-strip-head')?.textContent ?? ''
            const days = [...(card?.querySelectorAll<HTMLElement>('.project-heatmap-day') ?? [])]
            const yesterday = days.at(-2)
            await check(
              'the heat map counts prompts from Claude’s history, in project and worktrees',
              /5 prompts/.test(head) &&
                yesterday?.dataset.count === '3' &&
                Boolean(yesterday?.classList.contains('project-heatmap-day--4')),
              `head "${head}", yesterday ${yesterday?.dataset.count} ${yesterday?.className}`
            )
            await check(
              'days before Claude’s history starts are marked as no data',
              Boolean(days[0]?.classList.contains('project-heatmap-day--none')) &&
                !days.at(-1)?.classList.contains('project-heatmap-day--none'),
              `${days[0]?.className} … ${days.at(-1)?.className}`
            )
          }
          const rows = new Map<number, HTMLElement[]>()
          for (const c of cards) {
            const top = Math.round(c.getBoundingClientRect().top)
            rows.set(top, [...(rows.get(top) ?? []), c])
          }
          const h = (c: HTMLElement): number => Math.round(c.getBoundingClientRect().height)
          const foot = (c: HTMLElement): number =>
            Math.round(c.querySelector('.project-row-foot')?.getBoundingClientRect().top ?? -1)
          await check(
            'project cards in a row are equal in height, with footers on one line',
            [...rows.values()].every(
              (r) => new Set(r.map(h)).size === 1 && new Set(r.map(foot)).size === 1
            ),
            [...rows.entries()]
              .map(([t, r]) => `row ${t}: h ${r.map(h).join('/')} foot ${r.map(foot).join('/')}`)
              .join('; ')
          )
          const list = $('.project-card-grid')
          const sw = $('.projects-list-screen')
          await check(
            'the project grid fills the page width',
            Boolean(list && sw) &&
              list!.getBoundingClientRect().width > sw!.getBoundingClientRect().width * 0.7,
            `${Math.round(list?.getBoundingClientRect().width ?? 0)} of ${Math.round(sw?.getBoundingClientRect().width ?? 0)}`
          )
        }
        if (counts().length > 0) {
          const cleanUp = fixtureCard()?.querySelector<HTMLElement>('.project-tidy-clean') ?? null
          await check('the tidy-up chip is a button on the card', Boolean(cleanUp))
          await click(cleanUp)
          await check(
            '"Clean up" opens the worktree cleanup dialog without opening the project',
            (await until(
              () => Boolean($('.cr-modal-title')?.textContent?.includes('Clean up worktrees')),
              3000
            )) && Boolean($('.projects-list-screen')),
            $('.cr-modal-title')?.textContent ?? 'no dialog'
          )
          await until(() => Boolean(byText('.cr-modal button', 'Cancel')), 5000)
          await click(byText('.cr-modal button', 'Cancel'))
          if ($('.cr-modal')) await key('Escape')
          await until(() => !$('.cr-modal'), 2000)
        } else {
          await log('NOTE fixture-project has no non-zero tidy count; Clean up checks skipped')
        }
      }

      // Step 2 — "Clean up worktrees" dialog on the project detail Overview tab.
      // Opens it, checks the fixture's real worktrees are listed, and that a
      // worktree with a live session on it (feature-working) can't be selected.
      // Cancels rather than removing anything, so the fixture is untouched.
      {
        await ctx.goTo('home')
        await wait(400)
        await key('1', ['meta', 'shift'])
        await wait(600)
        const fixtureRow = byText('.project-row-name', 'fixture-project')?.closest(
          '.project-row-card'
        ) as HTMLElement | undefined
        await click(fixtureRow)
        await until(() => Boolean($('.project-detail')), 3000)

        const worktreesHeader = byText('.cr-disclosure-label', 'Worktrees')?.closest(
          '.cr-disclosure-header'
        ) as HTMLElement | undefined
        await click(worktreesHeader)
        await wait(300)
        await check(
          'Worktrees lists the ones sessions are using, with Open session, not just idle ones',
          await until(() =>
            $$('.cr-worktree-card:not(.cr-worktree-card--new)').some((c) =>
              /Open session/.test(c.textContent ?? '')
            )
          ),
          `${$$('.cr-worktree-card:not(.cr-worktree-card--new)').length} cards; hint ${byText('.cr-disclosure-label', 'Worktrees')?.parentElement?.textContent?.slice(0, 80)}`
        )

        {
          const cards = $$('.cr-worktree-card:not(.cr-worktree-card--new)')
          const live = cards.filter((c) => /Open session/.test(c.textContent ?? ''))
          await check(
            'Worktree cards say which have a session, with its status word, and lead with a title over the branch',
            live.length > 0 &&
              live.every((c) =>
                Boolean(c.querySelector('.cr-worktree-card-session .status-badge'))
              ) &&
              cards.every(
                (c) =>
                  Boolean(c.querySelector('.cr-worktree-card-title')?.textContent) &&
                  Boolean(c.querySelector('.cr-worktree-card-branch')?.textContent)
              ),
            `${live.length} live of ${cards.length}; ${cards.map((c) => c.querySelector('.cr-worktree-card-session')?.textContent).join(' | ')}`
          )
        }

        {
          const cards = $$('.cr-worktree-card:not(.cr-worktree-card--new)')
          const running = cards.filter((c) =>
            Boolean(c.querySelector('.cr-worktree-card-session .status-badge'))
          )
          const heads = $$('.cr-worktree-group-label').map((h) => h.textContent ?? '')
          await check(
            'worktrees sit under group headings, and a card with Claude running never offers Start agent',
            heads.length > 0 && running.every((c) => !/Start agent/.test(c.textContent ?? '')),
            `groups ${heads.join(' | ')}; running cards ${running
              .map((c) => c.querySelector('.cr-worktree-card-actions')?.textContent)
              .join(' | ')}`
          )
          // One way to carry on and one way to remove, never two of either.
          const labels = cards.map((c) =>
            [...c.querySelectorAll('.cr-worktree-card-actions button')].map(
              (b) => b.textContent ?? ''
            )
          )
          const count = (ls: string[], words: string[]): number =>
            ls.filter((l) => words.includes(l)).length
          await check(
            'each worktree card offers at most one way to carry on and one way to remove it',
            labels.every(
              (ls) =>
                count(ls, ['Remove', 'Wrap up']) <= 1 &&
                count(ls, ['Open session', 'Resume', 'Start agent']) <= 1
            ),
            labels.map((ls) => ls.join('+')).join(' | ')
          )
        }

        // Clicking a card (not one of its buttons) opens its overlay.
        {
          const card = $$('.cr-worktree-card--clickable').find((c) =>
            /fixture\/working/.test(c.querySelector('.cr-worktree-card-branch')?.textContent ?? '')
          )
          await click(card?.querySelector<HTMLElement>('.cr-worktree-card-branch') ?? null)
          const opened = await until(() => Boolean($('.wt-overlay')), 2000)
          const filesShown = await until(() => $$('.wt-overlay-files li').length > 0, 4000)
          await check(
            'clicking a worktree card opens its overlay: branch, session, and the uncommitted files',
            opened &&
              /fixture\/working/.test($('.cr-modal-title')?.textContent ?? '') &&
              Boolean($('.wt-overlay .status-badge')) &&
              filesShown &&
              Boolean($('.wt-overlay-pathrow [aria-label="Open in Cursor"]')) &&
              $$('.wt-overlay .backlog-prop').length >= 6,
            `opened=${opened}; title ${$('.cr-modal-title')?.textContent}; ${$$('.wt-overlay-files li').length} files; ${$('.wt-overlay')?.textContent?.slice(0, 160)}`
          )
          await key('Escape')
          await check('Esc closes the worktree overlay', await until(() => !$('.wt-overlay')))
        }

        // History: one filter bar with counts, rows in the Tickets list's style.
        {
          const segs = (): HTMLElement[] => $$('.history-bar .cr-segmented__option')
          const segCount = (label: string): number =>
            Number(
              segs()
                .find((o) => o.textContent?.startsWith(label))
                ?.querySelector('.cr-count')?.textContent ?? NaN
            )
          // Show everything first so rows exist whatever the default view was.
          await click(segs().find((o) => o.textContent?.startsWith('All')))
          const rows = $$('.history-row')
          await check(
            'History has one filter bar (Running, Stopped, Done, Ended, All, each with a count) and rows with a status, title and time',
            segs()
              .map((o) => o.textContent?.replace(/\d+$/, ''))
              .join(',') === 'Running,Stopped,Done,Ended,All' &&
              segs().every((o) =>
                Number.isFinite(Number(o.querySelector('.cr-count')?.textContent))
              ) &&
              $$('.history-bar').length === 1 &&
              !$('.history-tabs') &&
              Boolean($('.history-terminal-toggle .cr-switch')) &&
              rows.length > 0 &&
              rows.every(
                (r) =>
                  Boolean(r.querySelector('.history-row-title')?.textContent) &&
                  Boolean(r.querySelector('.history-row-time')?.textContent)
              ) &&
              rows.some((r) => Boolean(r.querySelector('.history-row-status .status-dot'))),
            `${segs()
              .map((o) => o.textContent)
              .join(' | ')}; ${rows.length} rows; ${rows[0]?.textContent}`
          )
          await check(
            'the bar counts agree: Running + Stopped + Done + Ended = All',
            segCount('Running') + segCount('Stopped') + segCount('Done') + segCount('Ended') ===
              segCount('All'),
            segs()
              .map((o) => o.textContent)
              .join(' | ')
          )

          // Shift-click two rows: the pick bar offers "Mark 2 done". Nothing
          // is marked, so other sections keep their counts.
          const view =
            segCount('Running') >= 2 ? 'Running' : segCount('Stopped') >= 2 ? 'Stopped' : 'All'
          await click(segs().find((o) => o.textContent?.startsWith(view)))
          const list = $$('.history-row--clickable')
          await click(list[0], ['shift'])
          await click(list[1], ['shift'])
          const bar = $('.history-pickbar')
          await check(
            'shift-clicking two History rows picks both: "2 picked", "Mark 2 done", Clear, and a check on each',
            Boolean(bar) &&
              /2 picked/.test(bar?.textContent ?? '') &&
              Boolean(byText('.history-pickbar button', 'Mark 2 done')) &&
              Boolean(byText('.history-pickbar button', 'Clear')) &&
              $$('.history-row--picked .history-row-check--on').length === 2,
            `view ${view}; ${list.length} clickable rows; bar ${bar?.textContent ?? 'none'}`
          )
          await key('Escape')
          await check(
            'Escape clears the picks and hides the pick bar',
            await until(() => !$('.history-pickbar') && !$('.history-row--picked'), 1500)
          )
        }

        // Worktree settings: a live line of what a new worktree will do.
        {
          const toggle = $$<HTMLElement>('.cr-disclosure-header').find((el) =>
            /^\s*Worktree settings/.test(el.textContent ?? '')
          )
          if (!$('.cr-worktree-preview')) await click(toggle)
          await until(() => Boolean($('.cr-worktree-preview')), 2000)
          const steps = (): string[] =>
            $$('.cr-worktree-preview-chip').map((c) => c.textContent?.trim() ?? '')
          const setup = $$<HTMLInputElement>('.cr-worktree-settings-field')
            .find((f) => f.textContent?.trim().startsWith('Setup command'))
            ?.querySelector<HTMLInputElement>('input')
          const before = steps()
          setText(setup ?? null, 'make bootstrap')
          await until(() => steps().includes('make bootstrap'), 1500)
          const typed = steps()
          setText(setup ?? null, '')
          await until(() => !steps().includes('make bootstrap'), 1500)
          const blank = steps()
          await check(
            'Worktree settings opens with a step line that follows the setup command, and always ends at claude',
            before.length >= 3 &&
              before[before.length - 1] === 'claude' &&
              typed.includes('make bootstrap') &&
              typed[typed.length - 1] === 'claude' &&
              typed.indexOf('make bootstrap') === typed.length - 2 &&
              !blank.includes('make bootstrap') &&
              blank.length === typed.length - 1,
            `before ${before.join(' > ')}; typed ${typed.join(' > ')}; blank ${blank.join(' > ')}`
          )
          // Restore what the section showed, so the draft is not left edited.
          setText(setup ?? null, before.length > blank.length ? before[before.length - 2] : '')
        }

        const cleanupButton = byText('.overview-worktrees-actions button', 'Clean up worktrees')
        await click(cleanupButton)
        await until(
          () => Boolean($('.cr-modal-title')?.textContent?.includes('Clean up worktrees')),
          3000
        )
        await check(
          '"Clean up worktrees" opens a dialog',
          Boolean($('.cr-modal-title')?.textContent?.includes('Clean up worktrees')),
          $('.cr-modal-title')?.textContent ?? 'no dialog'
        )

        // Give the dialog's own worktree listing (a real `git worktree list`, plus
        // merged/PR/dirty checks) a moment to load before reading it.
        // The "Looking at…" loading line shares the note class, so wait past it
        // — the merged/PR checks go through git and gh and can take a while.
        await until(
          () =>
            $$('.wt-cleanup-row').length > 0 ||
            Boolean(
              $('.wt-cleanup-note') && !/Looking at/.test($('.wt-cleanup-note')!.textContent ?? '')
            ),
          20000
        )
        const rows = $$('.wt-cleanup-row')
        await check(
          'it lists the fixture’s worktrees',
          rows.length > 0,
          rows.length === 0
            ? ($('.wt-cleanup-note')?.textContent ?? 'no rows')
            : `${rows.length} rows`
        )

        const liveRow = rows.find((r) => r.textContent?.includes('fixture/working'))
        await check(
          'the worktree Claude is working in is disabled, says so, and offers Open session',
          Boolean(liveRow) &&
            liveRow!.classList.contains('wt-cleanup-row--disabled') &&
            (liveRow as HTMLButtonElement).disabled === true &&
            /Claude working/.test(liveRow!.textContent ?? '') &&
            Boolean(
              [...(liveRow!.closest('.wt-cleanup-line')?.querySelectorAll('button') ?? [])].find(
                (b) => b.textContent?.trim() === 'Open session'
              )
            ),
          liveRow?.closest('.wt-cleanup-item')?.textContent ?? 'fixture/working row not found'
        )
        {
          const groups = $$('.wt-cleanup-group').map((g) => g.textContent ?? '')
          let heading = ''
          for (
            let el = (liveRow?.closest('.wt-cleanup-item') ?? null) as Element | null;
            el;
            el = el.previousElementSibling
          ) {
            const g = el.querySelector('.wt-cleanup-group')
            if (g) {
              heading = g.textContent ?? ''
              break
            }
          }
          await check(
            'the dialog groups worktrees, busy ones under In use, and says which have landed',
            groups.length > 0 &&
              /^In use/.test(heading) &&
              rows.some((r) => /merged|no commits of its own/.test(r.textContent ?? '')),
            `groups ${groups.join(' | ')}; busy under "${heading}"; tags ${rows
              .map((r) => r.querySelector('.wt-cleanup-row-tag')?.textContent)
              .join(', ')}`
          )
        }
        await check(
          'each worktree says when it was last committed to, so abandoned ones stand out',
          rows.some((r) =>
            /Last commit (just now|.+ ago)/.test(
              r.querySelector('.wt-cleanup-row-age')?.textContent ?? ''
            )
          ),
          rows
            .map((r) => r.querySelector('.wt-cleanup-row-age')?.textContent ?? 'no age')
            .join(' | ')
        )

        // feature-done holds only an untracked `.cursor` link (the fixture adds
        // it), which must not count as uncommitted changes.
        const cursorRow = rows.find((r) => r.textContent?.includes('fixture/done'))
        await check(
          'a worktree whose only change is the .cursor link does not count as uncommitted',
          Boolean(cursorRow) && !/uncommitted/.test(cursorRow!.textContent ?? ''),
          cursorRow?.textContent ?? 'fixture/done row not found'
        )

        await click(byText('.cr-modal button', 'Cancel'))
        await until(() => !$('.cr-modal'), 2000)
      }

      // A done session's worktree can be removed and the session kept: it
      // stays done, marked as having no worktree, and Resume puts the
      // worktree back at the same path from its branch.
      {
        type Created = {
          ok: boolean
          error?: string
          record?: { id: string; worktreePath: string }
        }
        type Rec = {
          id: string
          archivedAt: number | null
          deletedAt?: number | null
          worktreeRemovedAt?: number | null
        }
        type Cand = { path: string }
        const run = Date.now().toString(36)
        const made = await api.invoke<Created>('sessions:create', {
          creationId: crypto.randomUUID(),
          projectId: 'fixture-project',
          branch: `fixture/shelve-${run}`,
          basedOn: 'new',
          title: `shelve-${run}`
        })
        const id = made.record?.id ?? ''
        const path = made.record?.worktreePath ?? ''
        await api.invoke('sessions:archive', id)
        const removed = await api.invoke<{ removed: string[]; failed: { reason: string }[] }>(
          'projects:removeWorktrees',
          'fixture-project',
          [path],
          false
        )
        const recordOf = async (): Promise<Rec | undefined> =>
          (await api.invoke<Rec[]>('sessions:recordsForProject', 'fixture-project')).find(
            (s) => s.id === id
          )
        const kept = await recordOf()
        await check(
          "removing a done session's worktree keeps the session, done, with no worktree",
          removed.removed.includes(path) &&
            Boolean(kept?.archivedAt) &&
            !kept?.deletedAt &&
            Boolean(kept?.worktreeRemovedAt),
          `${made.error ?? ''} removed ${removed.removed.length}, failed ${removed.failed
            .map((f) => f.reason)
            .join(', ')}; record ${JSON.stringify(kept)}`
        )
        await api.invoke('sessions:resume', id)
        const listed = await api.invoke<Cand[]>('projects:worktreesForCleanup', 'fixture-project')
        const back = await recordOf()
        await check(
          'Resume rebuilds its worktree at the same path',
          listed.some((w) => w.path === path) && !back?.worktreeRemovedAt,
          `worktree listed: ${listed.some((w) => w.path === path)}; record ${JSON.stringify(back)}`
        )
        await api.invoke('sessions:delete', id, { removeWorktree: true, discardChanges: true })
        await ctx.refreshSessions()
      }

      // Step 3 — pin a session from Home's recent list: it should jump to the
      // front (pinned now sorts ahead of attention rank — see HomeScreen's
      // comparator) and carry a quiet mark, and unpinning should put things
      // back. Targets the card by its title/data-session-key, never by index,
      // and always tries to unpin in a finally-style block — including a direct
      // IPC fallback — so a failed assertion above can't leave the fixture with
      // a stray pin.
      {
        await openRecent()
        await wait(600)
        const cardsBefore = $$('.session-card')
        await check('Home has at least two recent sessions to pin against', cardsBefore.length >= 2)

        const wrapOf = (card: Element): HTMLElement | null =>
          card.closest<HTMLElement>('.session-card')
        const titleOf = (card: Element): string =>
          card.querySelector('.session-card-title')?.textContent?.trim() ?? ''
        const keyOf = (card: Element): string | null =>
          wrapOf(card)?.getAttribute('data-session-key') ?? null
        const findByKey = (key: string): Element | undefined =>
          $$('.session-card').find((c) => keyOf(c) === key)
        const isPinned = (card: Element): boolean =>
          Boolean(wrapOf(card)?.querySelector('.sessions-row-pinned'))

        const target = cardsBefore[1]
        const targetTitle = titleOf(target)
        const targetKey = keyOf(target)
        const targetId = targetKey?.startsWith('record:') ? targetKey.slice('record:'.length) : null

        const openMenuFor = async (card: Element): Promise<HTMLElement | undefined> => {
          const button =
            wrapOf(card)?.querySelector<HTMLElement>(
              '.overflow-menu-button[aria-label$=" actions"]'
            ) ?? undefined
          await click(button)
          return button
        }

        try {
          await openMenuFor(target)
          const pinItem = byText('.overflow-menu-list .cr-popover-item', 'Pin')
          await check('the session card menu offers Pin', Boolean(pinItem))
          await click(pinItem)
          await until(() => (targetKey ? isPinned(findByKey(targetKey) ?? target) : true), 3000)

          const cardsAfterPin = $$('.session-card')
          await check(
            'pinning a session moves it to the front of Home',
            titleOf(cardsAfterPin[0]) === targetTitle,
            `front is now "${titleOf(cardsAfterPin[0])}", expected "${targetTitle}"`
          )
          await check('the pinned session shows a pin mark', isPinned(cardsAfterPin[0]))
        } finally {
          // Unpin by key, wherever the card ended up — never by index, since a
          // failed assertion above may have left it somewhere other than the
          // front this check expected.
          const stillThere = targetKey ? findByKey(targetKey) : undefined
          if (stillThere && isPinned(stillThere)) {
            await openMenuFor(stillThere)
            const unpinItem = byText('.overflow-menu-list .cr-popover-item', 'Unpin')
            if (unpinItem) {
              await click(unpinItem)
              await until(() => !isPinned(findByKey(targetKey!) ?? stillThere), 3000)
            } else if (targetId) {
              // The menu didn't offer Unpin (e.g. it re-rendered mid-click) —
              // fall back to the same IPC call the menu item would have made,
              // so the fixture never comes out of this check with a stray pin.
              await api.invoke('sessions:setPinned', targetId, false)
            }
          } else if (targetId) {
            // Belt and braces: whatever the DOM shows, make sure the record
            // itself isn't left pinned.
            await api.invoke('sessions:setPinned', targetId, false)
          }
          await check('unpinning removes the mark', !$$('.session-card').some(isPinned))
        }
      }

      // Home lists your open tickets beside your sessions: view one in place,
      // or start a session for one.
      {
        await ctx.goTo('home')
        await openRecent()
        await until(() => $$('[data-home-ticket]').length > 0, 6000)
        const cards = $$<HTMLElement>('[data-home-ticket]')
        await check(
          'Home lists your open tickets beside your sessions',
          cards.length > 0 && Boolean($('.home-recent:not(.home-tickets)')),
          `${cards.length} tickets: ${cards.map((c) => c.dataset.homeTicket).join(', ')}`
        )
        // Cards sharing a row (same top edge) are the same height, and their
        // footers start on the same line.
        {
          const rows = new Map<number, HTMLElement[]>()
          for (const c of cards) {
            const top = Math.round(c.getBoundingClientRect().top)
            rows.set(top, [...(rows.get(top) ?? []), c])
          }
          const multi = [...rows.values()].filter((r) => r.length > 1)
          const foot = (c: HTMLElement): number =>
            Math.round(c.querySelector('.cr-ticket-card-foot')?.getBoundingClientRect().top ?? -1)
          await check(
            'ticket cards in a row are equal in height, with footers on one line',
            cards.length > 0 &&
              multi.every(
                (r) =>
                  new Set(r.map((c) => Math.round(c.getBoundingClientRect().height))).size === 1 &&
                  new Set(r.map(foot)).size === 1
              ),
            [...rows.entries()]
              .map(
                ([t, r]) =>
                  `row ${t}: h ${r.map((c) => Math.round(c.getBoundingClientRect().height)).join('/')} foot ${r.map(foot).join('/')}`
              )
              .join('; ')
          )
          const title = cards[0]?.querySelector<HTMLElement>('.cr-ticket-card-title')
          await check(
            'a ticket title is card-title size and clamped to two lines',
            Boolean(title) &&
              getComputedStyle(title!).webkitLineClamp === '2' &&
              parseFloat(getComputedStyle(title!).fontSize) <= 16,
            `${title ? getComputedStyle(title).fontSize : 'no title'}`
          )
          const sessionCards = $$<HTMLElement>('.home-recent:not(.home-tickets) .session-card')
          const sRows = new Map<number, HTMLElement[]>()
          for (const c of sessionCards) {
            const top = Math.round(c.getBoundingClientRect().top)
            sRows.set(top, [...(sRows.get(top) ?? []), c])
          }
          const bottomTop = (c: HTMLElement): number =>
            Math.round(c.querySelector('.session-card-bottom')?.getBoundingClientRect().top ?? -1)
          await check(
            'recent session cards in a row keep their footers on one line',
            [...sRows.values()].every((r) => new Set(r.map(bottomTop)).size === 1),
            [...sRows.entries()]
              .map(([t, r]) => `row ${t}: ${r.map(bottomTop).join('/')}`)
              .join('; ')
          )
        }
        const first = cards[0]?.dataset.homeTicket ?? ''
        await click(cards[0]?.querySelector('.cr-ticket-card-view'))
        await check(
          'View ticket opens it in place, over Home',
          await until(() => {
            // Home still drawn beside the panel: the panel docks to the right of
            // the main panel, and Home's first ticket card ends before it.
            const cardEl = $('[data-home-ticket]')
            const card = cardEl?.getBoundingClientRect()
            const panel = $('.backlog-drawer')?.getBoundingClientRect()
            return (
              ($('.backlog-drawer')?.getAttribute('aria-label') ?? '').startsWith(first) &&
              Boolean(card && panel && card.width > 0 && card.right <= panel.left + 1)
            )
          }),
          $('.backlog-drawer')?.getAttribute('aria-label')?.slice(0, 24) ?? 'no panel'
        )
        await key('Escape')
        await until(() => !$('.backlog-drawer'))
        const fresh = $$<HTMLElement>('[data-home-ticket]').find((c) =>
          /Start a session/.test(c.textContent ?? '')
        )
        if (fresh) {
          const k = fresh.dataset.homeTicket ?? ''
          await click(fresh.querySelector('.cr-ticket-card'))
          await check(
            'a ticket without a session starts one, the composer filled in from it',
            await until(() => ($('.cr-modal-title')?.textContent ?? '').startsWith(k)),
            $('.cr-modal-title')?.textContent ?? 'no composer'
          )
          await key('Escape')
          await until(() => !$('.cr-modal'))
        } else {
          await check(
            'a ticket without a session starts one (fixture had none)',
            false,
            'every ticket had a session'
          )
        }
      }

      // ==== checks: palette round — add this team's checks directly below ====
      await ctx.goTo('home')
      await wait(400)

      // Typing a ticket key on the loaded board — PROJ-101 is on the fixture
      // board — shows it and Enter opens its Backlog panel.
      await key('k', ['meta'])
      await until(() => Boolean($('.command-palette-input')))
      await typeText('PROJ-101')
      await until(() => Boolean(byText('.command-palette-item-label', 'PROJ-101')), 3000)
      await check(
        '⌘K "PROJ-101" shows the ticket, from the loaded board',
        Boolean(byText('.command-palette-item-label', 'PROJ-101'))
      )
      await key('Enter')
      await until(() => Boolean($('.backlog-drawer')))
      await check(
        'choosing it opens PROJ-101’s panel on the Backlog',
        ($('.backlog-drawer')?.getAttribute('aria-label') ?? '').startsWith('PROJ-101')
      )

      // "proj 101" (space, lower case) normalizes the same way.
      await ctx.goTo('home')
      await wait(400)
      await key('k', ['meta'])
      await until(() => Boolean($('.command-palette-input')))
      await typeText('proj 101')
      await check(
        '⌘K normalizes "proj 101" to the ticket, case and separator insensitive',
        await until(() => Boolean(byText('.command-palette-item-label', 'PROJ-101')), 3000)
      )
      await key('Escape')

      // PROJ-104 is Done, so it isn't on the fixture board's Backlog. It still
      // opens in the app, in its own panel, not in Jira in the browser.
      await ctx.goTo('home')
      await wait(400)
      await key('k', ['meta'])
      await until(() => Boolean($('.command-palette-input')))
      await typeText('PROJ-104')
      await until(() => Boolean(byText('.command-palette-item-label', 'PROJ-104')), 3000)
      const doneTicketItem = byText('.command-palette-item-label', 'PROJ-104')?.closest(
        '.command-palette-item'
      )
      await check(
        '⌘K on a Done ticket not on the board doesn’t send it to Jira',
        Boolean(doneTicketItem) && !doneTicketItem?.textContent?.includes('Jira')
      )
      await key('Enter')
      await until(
        () =>
          ($('.backlog-drawer')?.getAttribute('aria-label') ?? '').startsWith('PROJ-104') &&
          !/Loading PROJ-104|couldn’t be loaded|couldn't be loaded/.test(
            $('.backlog-drawer')?.textContent ?? ''
          ) &&
          Boolean($('.backlog-drawer')?.textContent?.includes('Re-run the dbt model')),
        4000
      )
      await check(
        'choosing it opens PROJ-104’s panel in the app',
        ($('.backlog-drawer')?.getAttribute('aria-label') ?? '').startsWith('PROJ-104') &&
          !/Loading PROJ-104|couldn’t be loaded|couldn't be loaded/.test(
            $('.backlog-drawer')?.textContent ?? ''
          ) &&
          Boolean($('.backlog-drawer')?.textContent?.includes('Re-run the dbt model')),
        $('.backlog-drawer')?.textContent?.slice(0, 120) ?? 'no panel'
      )
      await key('Escape')

      // A branch name (3+ characters): the fixture origin has feature/remote-only.
      // Choosing it must open the composer already set to run on that branch —
      // not the default branch (checkout mode dropped the preset) or the
      // new-branch-name field (worktree mode misread it as one to create).
      await ctx.goTo('home')
      await wait(400)
      try {
        await key('k', ['meta'])
        await until(() => Boolean($('.command-palette-input')))
        await typeText('remote-only')
        await check(
          '⌘K matches a branch name across projects',
          await until(
            () => Boolean(byText('.command-palette-item-label', 'feature/remote-only')),
            5000
          ),
          `palette shows: ${
            $$('.command-palette-item-label')
              .map((el) => el.textContent ?? '')
              .slice(0, 12)
              .join(' | ') || 'nothing'
          }`
        )
        await click(byText('.command-palette-item-label', 'feature/remote-only'))
        await check(
          'choosing a branch opens the composer already set to run on it',
          await until(() => Boolean(byText('button', 'Start on feature/remote-only')), 3000)
        )
      } finally {
        // Whether the assertion above passed or not, close whatever the palette
        // or the composer sheet left open so the next check starts clean.
        await key('Escape')
        await key('Escape')
      }
    }
  }
}

export function projectOverview(h: Harness): Section {
  const { setText, ctx, check } = h
  // ---- Project overview: header band, notes, pinned links, worktree size ----
  return {
    name: 'Project overview',
    run: async () => {
      await takeFocus()
      type ProjectRow = {
        id: string
        name: string
        notes?: string
        pinnedLinks?: { id: string; title: string; url: string }[]
        autoTidyMerged?: boolean
      }
      const fixtureProject = async (): Promise<ProjectRow | undefined> =>
        (await api.invoke<ProjectRow[]>('projects:list')).find((p) => p.name === 'fixture-project')

      await ctx.goTo('home')
      await wait(300)
      await key('1', ['meta', 'shift'])
      await until(() => Boolean($('.projects-list-screen')), 3000)
      const openProject = async (): Promise<void> => {
        resetProjectPane()
        await clickProject('fixture-project')
        await until(() => Boolean($('.project-overview-header')), 4000)
      }
      await openProject()
      const factText = (name: string): string =>
        $(`.project-overview-fact[data-fact="${name}"] dd`)?.textContent?.trim() ?? ''

      // 7A — the header band.
      await check(
        'the Overview opens with a header band: default branch, open PRs, running sessions, last activity',
        await until(() => factText('branch') === 'main' && /^\d+$/.test(factText('prs')), 15000),
        `branch "${factText('branch')}", prs "${factText('prs')}"`
      )
      await check(
        'the band counts running sessions with a word beside the dot, and says when it last moved',
        /^(\d+ running|None running)$/.test(factText('running')) &&
          Boolean($('.project-overview-dot')) &&
          factText('activity') !== '',
        `running "${factText('running')}", activity "${factText('activity')}"`
      )
      await check(
        'there is one way to start an empty session: no "＋ New" tile beside the worktrees',
        !$('.cr-worktree-card--new') &&
          !$$('button').some((b) => /^＋ New$/.test(b.textContent?.trim() ?? '')) &&
          $$('.cr-session-card--new').length === 1,
        `${$$('.cr-session-card--new').length} quick-empty tiles`
      )
      {
        const rows = $$('[data-project-section]').map((b) => b.getAttribute('data-project-section'))
        await check(
          'the project sidebar lists Main, Overview, Files, Skills and Rules',
          rows.join('|') === 'main|overview|files|skills|rules',
          rows.join('|')
        )
        await check(
          'the sidebar lists the branches under the sections',
          (await until(() => $$('[data-session-branch]').length > 0, 6000)) &&
            Boolean($('[data-project-checkout]'))
        )
        await until(() => Boolean($('[data-project-section="files"]')), 4000)
        await click($('[data-project-section="files"]'))
        await check(
          'a section row swaps the page to that section',
          await until(
            () =>
              $('[data-project-section="files"]')?.getAttribute('aria-current') === 'page' &&
              Boolean($('.files-tab')) &&
              !$('.project-overview-header'),
            3000
          )
        )
        await until(() => Boolean($('[data-project-section="overview"]')), 4000)
        await click($('[data-project-section="overview"]'))
        await until(() => Boolean($('.project-overview-header')), 3000)
      }

      // 7C — the note: edit, save on blur, again with ⌘S, and it survives a reload.
      const original = (await fixtureProject())?.notes ?? ''
      const marker = '# Fixture note\n\nSecond line with **bold**.'
      const editNote = async (): Promise<HTMLTextAreaElement | null> => {
        await click($('.project-note-read'))
        await until(() => Boolean($('.project-note-input')), 2000)
        return $<HTMLTextAreaElement>('.project-note-input')
      }
      {
        const area = await editNote()
        await check('clicking the note opens a text box to edit it', Boolean(area))
        setText(area, marker)
        await wait(100)
        // Click away: blur saves.
        await click($('.project-notes .overview-section-header'))
        await check(
          'leaving the box saves the note, says Saved, and shows it as Markdown',
          (await until(
            () => $('.project-note-saved')?.textContent === 'Saved' && !$('.project-note-input'),
            3000
          )) && $('.project-note-read .md-heading--1')?.textContent === 'Fixture note',
          `saved "${$('.project-note-saved')?.textContent}", h1 "${$('.project-note-read .md-heading--1')?.textContent}"`
        )
        await check(
          'the note is in the store, not just on screen',
          (await fixtureProject())?.notes === marker
        )
      }
      {
        // E edits from the keyboard; ⌘S saves without leaving the box. Keys
        // go to the focused element, so take window focus back first: the
        // run showed "window focused: no" here and ⌘S never reached the box.
        await takeFocus()
        $<HTMLElement>('.project-note-read')?.focus()
        await key('e')
        await check(
          'pressing E on the note starts editing',
          await until(() => Boolean($('.project-note-input')), 2000)
        )
        const area = $<HTMLTextAreaElement>('.project-note-input')
        setText(area, `${marker}\n\nAdded with the keyboard.`)
        await wait(100)
        await key('s', ['meta'])
        await check(
          '⌘S saves and keeps the box open',
          await until(
            () =>
              $('.project-note-saved')?.textContent === 'Saved' &&
              Boolean($('.project-note-input')),
            3000
          ),
          `saved "${$('.project-note-saved')?.textContent}", box ${Boolean($('.project-note-input'))}`
        )
        // "Saved" can still be showing from the save before (it lasts 1.8s),
        // so the check above can pass before ⌘S's own write lands. Wait for
        // the store itself.
        let stored = ''
        for (let i = 0; i < 20; i++) {
          stored = (await fixtureProject())?.notes ?? ''
          if (stored.includes('Added with the keyboard.')) break
          await wait(150)
        }
        // Includes, not ends with: once in a full run (30 Nov) two stray "-"
        // keys reached the box after the text, with the window unfocused.
        // The save is what this checks; the stray keys are logged if seen.
        if (!stored.endsWith('Added with the keyboard.'))
          console.warn('notes check: text after the ⌘S line:', JSON.stringify(stored.slice(-20)))
        await check(
          'the ⌘S text reached the store',
          stored.includes('Added with the keyboard.'),
          `store ends "${stored.slice(-40)}"`
        )
        await key('Escape')
        await until(() => !$('.project-note-input'), 2000)
      }
      {
        // It comes back after leaving the project and returning.
        await ctx.goTo('home')
        await wait(300)
        await key('1', ['meta', 'shift'])
        await until(() => Boolean($('.projects-list-screen')), 3000)
        await openProject()
        await check(
          'the note is still there after leaving the project and coming back',
          await until(
            () => $('.project-note-read .md-heading--1')?.textContent === 'Fixture note',
            3000
          ),
          $('.project-note-read')?.textContent ?? 'no note'
        )
        // Put it back as it was.
        const area = await editNote()
        setText(area, original)
        await wait(100)
        await click($('.project-notes .overview-section-header'))
        await until(() => !$('.project-note-input'), 3000)
        await check(
          'the note is restored to what the fixture had',
          (await fixtureProject())?.notes === original
        )
      }

      // 7C — pinned links: add two, reorder, remove both.
      {
        const titles = (): string[] =>
          $$('.project-link-row .project-link-title').map((t) => t.textContent?.trim() ?? '')
        const addLink = async (title: string, url: string): Promise<void> => {
          await click(byText('.project-link-add', 'Add link'))
          await until(() => Boolean($('.project-link-form')), 2000)
          const [t, u] = $$<HTMLInputElement>('.project-link-form input')
          setText(t, title)
          setText(u, url)
          await wait(100)
          await click(byText('.project-link-form button', 'Add'))
          await until(() => titles().includes(title), 3000)
        }
        await addLink('Runbook', 'example.com/runbook')
        await addLink('Dashboard', 'https://example.com/dash')
        const saved = (await fixtureProject())?.pinnedLinks ?? []
        await check(
          'Add link keeps a title and URL (a bare address gets https), in the store',
          titles().join('|') === 'Runbook|Dashboard' &&
            saved.map((l) => l.url).join('|') ===
              'https://example.com/runbook|https://example.com/dash',
          `${titles().join('|')} / ${saved.map((l) => l.url).join('|')}`
        )
        await click($('.project-link-row [aria-label="Move down"]'))
        await until(() => titles()[0] === 'Dashboard', 3000)
        await check(
          'Move down reorders the links and the order is saved',
          titles().join('|') === 'Dashboard|Runbook' &&
            ((await fixtureProject())?.pinnedLinks ?? []).map((l) => l.title).join('|') ===
              'Dashboard|Runbook',
          titles().join('|')
        )
        await click($('.project-link-row [aria-label="Remove Dashboard"]'))
        await until(() => titles().length === 1, 3000)
        await click($('.project-link-row [aria-label="Remove Runbook"]'))
        await until(() => titles().length === 0, 3000)
        await check(
          'Remove deletes a link, and removing both leaves none stored',
          titles().length === 0 && ((await fixtureProject())?.pinnedLinks ?? []).length === 0,
          titles().join('|')
        )
      }

      // 16A — size and age on each worktree card, and the cleanup total.
      {
        await click(
          byText('.cr-disclosure-label', 'Worktrees')?.closest<HTMLElement>('.cr-disclosure-header')
        )
        await until(() => $$('.cr-worktree-card').length > 0, 4000)
        const sizeRe = /^\d+(\.\d)? (KB|MB|GB)$/
        await check(
          'worktree cards show their disk size once it is measured',
          await until(
            () =>
              $$('.cr-worktree-card-size').length > 0 &&
              $$('.cr-worktree-card-size').every((s) => sizeRe.test(s.textContent?.trim() ?? '')),
            20000
          ),
          $$('.cr-worktree-card-size')
            .map((s) => s.textContent)
            .join(', ') || 'no size'
        )
        const cards = $$('.cr-worktree-card')
        await check(
          'every card says how long it has been untouched',
          cards.length > 0 &&
            cards.every((c) =>
              /(touched today|\d+ days? untouched)/.test(
                c.querySelector('.cr-worktree-card-age')?.textContent ?? ''
              )
            ),
          cards.map((c) => c.querySelector('.cr-worktree-card-age')?.textContent).join(' | ')
        )

        await click(byText('.overview-worktrees-actions button', 'Clean up worktrees'))
        await until(() => $$('.wt-cleanup-row').length > 0, 20000)
        // Pick whatever is allowed, so there is something to total.
        const free = $$<HTMLElement>('.wt-cleanup-row').filter(
          (r) =>
            !r.classList.contains('wt-cleanup-row--disabled') &&
            r.getAttribute('aria-checked') !== 'true'
        )
        if (free[0]) await click(free[0])
        const total = (): string => $('.wt-cleanup-destructive')?.textContent?.trim() ?? ''
        await check(
          'the cleanup dialog totals what the picked worktrees free: "Remove 2 · frees 2.4 GB"',
          await until(() => /^Remove \d+ · frees \d+(\.\d)? (KB|MB|GB)$/.test(total()), 20000),
          total() || 'no button'
        )
        await check(
          'each row in the cleanup dialog shows its size',
          $$('.wt-cleanup-row-size').length > 0,
          `${$$('.wt-cleanup-row-size').length} sizes`
        )
        await click(byText('.cr-modal button', 'Cancel'))
        await until(() => !$('.cr-modal'), 2000)
      }

      // 16C — the switch is off by default and saves when flipped. The poller's own
      // removal needs a merged pull request and a worktree a week old, which the
      // fixture cannot make (no GitHub remote, commits dated now): see the rule's
      // checks in scripts/verify-pure-logic.ts.
      {
        await click(
          byText('.cr-disclosure-label', 'Worktree settings')?.closest<HTMLElement>(
            '.cr-disclosure-header'
          )
        )
        const sw = (): HTMLInputElement | null =>
          $<HTMLInputElement>('input[aria-label="Remove merged worktrees after 7 days"]')
        await until(() => Boolean(sw()), 2000)
        await check(
          'auto-tidy is off by default',
          sw()?.checked === false && (await fixtureProject())?.autoTidyMerged !== true
        )
        await click(sw())
        await wait(400)
        await check(
          'flipping it on is saved, and flipping it off again is saved',
          (await fixtureProject())?.autoTidyMerged === true &&
            (await (async () => {
              await click(sw())
              await wait(400)
              return (await fixtureProject())?.autoTidyMerged === false
            })())
        )
        await log(
          'NOTE the poller removing a merged worktree after 7 days: unrunnable, deferred to the user (the fixture has no GitHub remote and cannot age a commit)'
        )
      }
    }
  }
}

export function projectSidebar(h: Harness): Section {
  const { ctx, check } = h
  // ---- Project sidebar: sections, branches and Main ----
  return {
    name: 'Project sidebar',
    run: async () => {
      await takeFocus()
      await ctx.goTo('home')
      await wait(300)
      await key('1', ['meta', 'shift'])
      await until(() => Boolean($('.projects-list-screen')), 3000)
      resetProjectPane()
      // The project sidebar draws into the frame sidebar; an earlier section
      // can leave that hidden, and then the clicks below land nowhere.
      if ($('[aria-label="Show sidebar"]')) {
        await click($('[aria-label="Show sidebar"]'))
      }
      await clickProject('fixture-project')
      await until(() => Boolean($('[data-project-section="overview"]')), 5000)
      const project = (await api.invoke<{ id: string; name: string }[]>('projects:list')).find(
        (p) => p.name === 'fixture-project'
      )
      const editorButtons = (): string[] =>
        $$('.project-detail button')
          .map((b) => b.textContent?.trim() ?? '')
          .filter((t) => /in editor$/i.test(t))
      const section = (id: string): HTMLElement | null => $(`[data-project-section="${id}"]`)

      await check(
        'the sidebar shows the project name, the sections, and the branches under them',
        $('.project-sidebar-name')?.textContent === 'fixture-project' &&
          ['main', 'overview', 'files', 'skills', 'rules'].every((id) => Boolean(section(id))) &&
          (await until(() => $$('[data-session-branch]').length > 0, 6000)),
        $$('[data-project-section]')
          .map((b) => b.getAttribute('data-project-section'))
          .join('|')
      )
      await click(section('overview'))
      await check(
        'Overview shows one "Open project in editor", and the page has no tabs',
        section('overview')?.getAttribute('aria-current') === 'page' &&
          editorButtons().join('|') === 'Open project in editor' &&
          !$('.project-detail-header'),
        editorButtons().join('|')
      )
      await click(section('files'))
      await check(
        'Files swaps the page and Overview goes',
        await until(() => Boolean($('.files-tab')) && !$('.project-overview-header'), 3000),
        `sidebar ${$('[aria-label="Show sidebar"]') ? 'hidden' : 'shown'}; files row ${section('files')?.getBoundingClientRect().width ?? 'missing'}px wide; current ${$('[data-project-section][aria-current="page"]')?.getAttribute('data-project-section') ?? 'none'}`
      )
      await click(section('skills'))
      await check('Skills swaps the page', await until(() => Boolean($('.skills-tab')), 3000))
      await click(section('rules'))
      await check('Rules swaps the page', await until(() => Boolean($('.rules-tab')), 3000))

      await click($('[data-session-branch="fixture/working"]'))
      await check(
        'a branch shows its header and its diff, with one "Open in editor"',
        (await until(
          () =>
            ($('.git-tab-checkout')?.textContent ?? '').includes('fixture/working') &&
            Boolean($('[data-git-diff]')),
          6000
        )) &&
          !$('.files-tab') &&
          editorButtons().join('|') === 'Open in editor',
        editorButtons().join('|')
      )
      await check(
        'the page remembers the branch it was on: leave and come back',
        await (async () => {
          await click($('[aria-label="Back to projects"]'))
          await until(() => Boolean($('.projects-list-screen')), 3000)
          await clickProject('fixture-project')
          return until(
            () =>
              ($('.git-tab-checkout')?.textContent ?? '').includes('fixture/working') &&
              $('[data-session-branch="fixture/working"]')?.getAttribute('aria-current') === 'true',
            6000
          )
        })()
      )

      // Main: the default branch against origin, and its clean copy.
      await click(section('main'))
      await check(
        'Main shows its state in words, in the sidebar and on its page',
        (await until(
          () => Boolean($('[data-main-pane]')) && Boolean($('[data-main-words]')),
          4000
        )) &&
          /up to date|behind origin|local changes/.test(
            section('main')?.querySelector('.project-sidebar-state')?.textContent ?? ''
          ) &&
          editorButtons().join('|') === 'Open clean main in editor',
        `${section('main')?.textContent}; ${editorButtons().join('|')}`
      )
      await click($('[data-main-start-session]'))
      await until(() => Boolean($('[role="dialog"] [data-new-branch-base]')), 4000)
      const sheet = $('[role="dialog"]')
      await check(
        'Start a session from main opens the New session sheet on this project, with the branch it starts from',
        (sheet?.textContent ?? '').includes('fixture-project') &&
          /\S/.test(
            sheet?.querySelector('[data-new-branch-base]')?.getAttribute('data-new-branch-base') ??
              ''
          ),
        `${sheet?.querySelector('[data-new-branch-base]')?.getAttribute('data-new-branch-base')}`
      )
      await key('Escape')
      await until(() => !$('[role="dialog"]'), 1500)
      const updated = await api.invoke<{ ok: boolean }>('main:update', project?.id)
      const status = await api.invoke<{
        clean: { exists: boolean; changes: number; behind: number }
        recent: unknown[]
      } | null>('main:status', project?.id)
      await check(
        "Update makes the clean copy at origin's tip: it exists, has no changes, and is not behind",
        updated.ok &&
          status?.clean.exists === true &&
          status.clean.changes === 0 &&
          status.clean.behind === 0 &&
          (status.recent?.length ?? 0) > 0,
        JSON.stringify(status?.clean)
      )
      const listed = await api.invoke<{ path: string }[]>('worktrees:list', project?.id)
      const branchRows = await api.invoke<{ sessionId: string }[]>(
        'git:sessionBranches',
        project?.id
      )
      await check(
        'the clean copy never shows as a worktree or a branch',
        !listed.some((w) => w.path.endsWith('/_main')) &&
          $$('[data-session-branch]').every((b) => !(b.textContent ?? '').includes('_main')) &&
          branchRows.length > 0,
        listed.map((w) => w.path).join(', ')
      )
    }
  }
}

export function reviewQueue(h: Harness): Section {
  const { ctx, check } = h
  // ---- Review: a cross-project list whose rows open Projects › branch ----
  return {
    name: 'Review queue',
    run: async () => {
      const savedMarks = localStorage.getItem('cr.review.marks')
      // The fixture: Idle session finished with two edited files, a new
      // file, tool folders and a key file. Working session is running (not
      // listed). Ready session has an open pull request (not listed).
      await ctx.goTo('chief')
      window.dispatchEvent(new Event('focus'))
      await until(() => $$('[data-review-group]').length >= 1, 8000)
      const groupIds = (): string[] =>
        $$('[data-review-group]').map((g) => g.getAttribute('data-review-group') ?? '')
      const toReviewHead = (): string =>
        `To review ${$('[data-sidebar-section="chief-review"]')?.getAttribute('data-count') ?? ''}`
      await check(
        'only the finished session with no open pull request is listed',
        groupIds().join(',') === 'fixture-rec-idle',
        groupIds().join(',')
      )
      await check(
        'the Chief tab has no Review tab beside it, and its side panel counts sessions, not files',
        !$$<HTMLElement>('[aria-label="Primary view"] button').some((b) =>
          /^Review/.test(b.textContent?.trim() ?? '')
        ) && /To review 1$/.test(toReviewHead().trim()),
        toReviewHead()
      )
      await check(
        'the row names the project and its files, and the list has no diff pane of its own',
        /fixture-project · 2 files|fixture-project · 3 files/.test(
          $('[data-review-group]')?.textContent ?? ''
        ) &&
          !$('.review-diff') &&
          !$('[data-review-file]') &&
          !$('[data-review-good]'),
        $('[data-review-group]')?.textContent ?? 'no row'
      )
      // A row opens Projects › that branch, one click.
      await click($('[data-review-group="fixture-rec-idle"] [data-review-open]'))
      await until(() => Boolean($('[data-git-review-bar]')), 8000)
      await check(
        'a Review row opens the project on that branch, with its changes',
        Boolean($('.project-detail')) &&
          $('[data-session-branch="fixture/idle"]')?.getAttribute('aria-current') === 'true' &&
          $$('[data-git-file]').length > 0,
        $('.project-detail')?.textContent?.slice(0, 120) ?? 'no project page'
      )
      const toReview = (): HTMLElement | null => $('[data-branch-group="to-review"]')
      await check(
        'the project\'s branch list has a "To review" group at the top, holding the Idle session once',
        /To review 1/.test(toReview()?.textContent ?? '') &&
          toReview()?.querySelectorAll('[data-session-branch]').length === 1 &&
          $$('[data-session-branch="fixture/idle"]').length === 1 &&
          $('[data-branch-group]')?.getAttribute('data-branch-group') === 'to-review',
        toReview()?.textContent ?? 'no group'
      )
      await check(
        "the Changes header gives the session's summary",
        ($('[data-review-summary]')?.textContent ?? '').startsWith('Refunds now come through'),
        $('[data-review-summary]')?.textContent ?? ''
      )
      const names = $$('[data-git-file]')
        .map((f) => f.getAttribute('data-git-file'))
        .join(',')
      await check(
        'the two edited files are listed',
        /README\.md/.test(names) && /src\/index\.js/.test(names),
        names
      )
      // Comment to Claude opens a text box here; sending types into the
      // session's terminal, which the fixture has no pane for.
      await click($('[data-review-comment]'))
      await until(() => Boolean($('.git-review-compose textarea')), 2000)
      await check(
        'Comment to Claude opens a text box with Send',
        Boolean($('.git-review-compose textarea')) && Boolean($('[data-review-send]')),
        $('[data-git-review-bar]')?.textContent ?? 'no bar'
      )
      await click($('[data-review-comment]'))
      // Looks good takes it out of "To review", and Undo brings it back.
      await click($('[data-review-good]'))
      await check(
        'Looks good takes the session out of "To review"',
        await until(() => !toReview() && !$('[data-git-review-bar]'), 3000),
        toReview()?.textContent ?? 'no group'
      )
      await click(byText('.toast-action', 'Undo'))
      await check(
        'Undo puts it back',
        await until(() => Boolean(toReview()) && Boolean($('[data-git-review-bar]')), 3000)
      )
      if (savedMarks === null) localStorage.removeItem('cr.review.marks')
      else localStorage.setItem('cr.review.marks', savedMarks)
    }
  }
}
