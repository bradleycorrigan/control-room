// Page checks: cycles.

import { api, wait, click, until, key, byText, $, $$, type Section } from './helpers'
import type { Harness } from './harness'

export function currentCycleCompletes(h: Harness): Section {
  const { refreshTickets, ctx, check } = h
  // ---- A current cycle Jira completes by itself ----
  return {
    name: 'A current cycle Jira completes by itself',
    run: async () => {
      await api.invoke('dev:jira-sprint-patch', 1, { autoComplete: true, leftoversTo: null })
      await ctx.goTo('backlog')
      await wait(400)
      await refreshTickets()
      await click($('[aria-label="Plan kestrel"]'))
      const note = (): string =>
        $('[data-cycle-strip="current"] .cycle-strip-note')?.textContent ?? ''
      await check(
        'with auto-complete on and its leftovers going elsewhere, planning says so and offers to fix it',
        await until(() => /completes honey-buzzard automatically.*not kestrel/.test(note()), 3000),
        note()
      )
      await click(byText('[data-cycle-strip="current"] .cycle-strip-link', 'Send them to kestrel'))
      await check(
        'Send them to kestrel points Jira’s auto-complete at it',
        await until(() => /move to kestrel\./.test(note()), 3000),
        note()
      )
      await click(byText('.planning-bar button', 'Done planning'))
      await until(() => !$('.planning-bar'))
      await api.invoke('dev:jira-sprint-patch', 1, {
        autoComplete: false,
        leftoversTo: undefined
      })
      await refreshTickets()
    }
  }
}

export function emptyDuplicateCycle(h: Harness): Section {
  const { refreshTickets, ctx, check } = h
  // ---- An empty duplicate cycle, as Jira's Complete leaves behind ----
  return {
    name: "An empty duplicate cycle, as Jira's Complete leaves behind",
    run: async () => {
      const nowDate = new Date()
      const todayUtc = Date.UTC(
        nowDate.getUTCFullYear(),
        nowDate.getUTCMonth(),
        nowDate.getUTCDate()
      )
      await api.invoke('jira:createSprint', {
        boardId: 1,
        // As Jira makes it: right after the pre-made kestrel.
        name: 'kestrel 2',
        // A fortnight from where kestrel ends (12 days out at 17:00 UTC, as the
        // fixture shifts its own dates to today).
        startDate: new Date(todayUtc + 12 * 86_400_000 + 17 * 3_600_000).toISOString(),
        endDate: new Date(todayUtc + 26 * 86_400_000 + 17 * 3_600_000).toISOString()
      })
      await ctx.goTo('backlog')
      await wait(400)
      await refreshTickets()
      await click($('[aria-label="Plan kestrel"]'))
      const dupe = (): HTMLElement | undefined =>
        $$('.backlog-group').find((g) =>
          /kestrel 2/.test(g.querySelector('.backlog-group-title')?.textContent ?? '')
        )
      await until(() => Boolean(dupe()), 3000)
      // Its own link: the real next cycle can have one too, once it's empty.
      await click(
        [...(dupe()?.querySelectorAll<HTMLElement>('.cycle-strip-link') ?? [])].find((l) =>
          l.textContent?.startsWith('Delete cycle')
        )
      )
      await click(byText('.cr-confirm-actions button', 'Delete cycle'))
      await check(
        'an empty upcoming cycle can be deleted from planning',
        await until(() => !dupe(), 3000),
        `${dupe()?.textContent?.slice(0, 80) ?? ''}; links: ${$$('.cycle-strip-link')
          .map((l) => l.textContent)
          .join(', ')}`
      )
      await click(byText('.planning-bar button', 'Done planning'))
      await until(() => !$('.planning-bar'))
    }
  }
}

export function completingCycle(h: Harness): Section {
  const { setSelect, groupBy, ctx, check } = h
  // ---- Completing a cycle (last: it closes the fixture's current cycle) ----
  return {
    name: "Completing a cycle (last: it closes the fixture's current cycle)",
    run: async () => {
      await ctx.goTo('backlog')
      await wait(600)
      await check(
        'a current cycle past its end date asks to be completed',
        await until(() => /honey-buzzard/.test($('[data-cycle-ended]')?.textContent ?? '')),
        $('[data-cycle-ended]')?.textContent ?? 'no prompt'
      )
      await click(byText('[data-cycle-ended] button', 'Complete it'))
      const dialogRow = (key: string): HTMLElement | null =>
        $(`.complete-cycle-row[data-issue="${key}"]`)
      const destOf = (key: string): HTMLElement | null =>
        dialogRow(key)?.querySelector<HTMLElement>('.cr-select') ?? null
      await check(
        'the review lists every unfinished ticket, each going to the next cycle unless changed',
        (await until(() => Boolean(dialogRow('PROJ-101')))) &&
          destOf('PROJ-101')?.textContent?.trim() === 'kestrel' &&
          !dialogRow('PROJ-104'),
        $$('.complete-cycle-row')
          .map((r) => `${r.dataset.issue}→${r.querySelector('.cr-select')?.textContent}`)
          .join(', ')
      )
      await setSelect(destOf('PROJ-102'), 'backlog')
      const dest102 = destOf('PROJ-102')?.dataset.value
      // Ticked by default (cycles run back to back); untick it here so the
      // no-cycle-running prompt gets a turn.
      const startBox = $<HTMLInputElement>('.complete-cycle-start input')
      const startTicked = Boolean(startBox?.checked)
      if (startBox?.checked) await click(startBox)
      await click(byText('.complete-cycle-actions button', 'Complete honey-buzzard'))
      await until(() => !$('.complete-cycle'), 4000)
      await check(
        '"Start the next cycle" is ticked by default, and with it unticked, Tickets offers to start it',
        startTicked &&
          (await until(() => /kestrel/.test($('[data-no-cycle]')?.textContent ?? ''), 3000)),
        `ticked ${startTicked}; ${$('[data-no-cycle]')?.textContent ?? 'no prompt'}`
      )
      await check(
        'completing a cycle opens its recap: what finished, what carries over, and planning the next',
        await until(() => {
          const recap = $('[data-cycle-recap]')?.textContent ?? ''
          return /finished/.test(recap) && /Carrying over/.test(recap) && /Plan kestrel/.test(recap)
        }, 2000),
        $('[data-cycle-recap]')?.textContent ?? 'no recap'
      )
      await key('Escape')
      await until(() => !$('[data-cycle-recap]'), 2000)
      await click(byText('[data-no-cycle] button', 'Start kestrel'))
      await click(byText('.cr-confirm-actions button', 'Start kestrel'))
      await until(() => !$('[data-no-cycle]'), 3000)
      await groupBy('Cycle')
      const lane = (id: string, key: string): boolean =>
        Boolean($(`.backlog-group[data-lane="${id}"] [data-issue="${key}"]`))
      await check(
        'completing moves each ticket where chosen, closes the cycle and starts the next',
        !$('.complete-cycle') &&
          !$('[data-cycle-ended]') &&
          /kestrel/.test($('.backlog-group[data-lane="current"]')?.textContent ?? '') &&
          lane('current', 'PROJ-101') &&
          lane('backlog', 'PROJ-102'),
        `${$$('.backlog-group')
          .map(
            (g) =>
              `${g.dataset.lane}: ${Array.from(g.querySelectorAll<HTMLElement>('[data-issue]'))
                .map((i) => i.dataset.issue)
                .join(',')}`
          )
          .join(' | ')}; 102 set to ${dest102}; dialog ${Boolean($('.complete-cycle'))}`
      )
      await groupBy('Status')
    }
  }
}
