// Page checks: finishing a ticket, the Cycle view, the cycle recap, and small windows.

import { api, wait, click, until, key, byText, $, $$, type Section } from './helpers'
import type { Harness } from './harness'

interface BoardAnswer {
  value: {
    issues: { key: string; status: string; sprint: { id: number; state: string } | null }[]
    sprints: { id: number; startDate?: string; endDate?: string }[]
  }
}

export function ticketViews(h: Harness): Section {
  const { refreshTickets, groupBy, ctx, check, row } = h
  return {
    name: 'Ticket views',
    run: async () => {
      const load = async (): Promise<BoardAnswer['value']> =>
        ((await api.invoke('jira:board', true)) as BoardAnswer).value
      // Other sections may have moved the blocked ticket out of the cycle.
      await api.invoke('jira:sprint', 'TEAM-201', 1)
      await api.invoke('jira:move', 'TEAM-201', 'Blocked/Waiting')
      const before = await load()
      const sprint = before.sprints.find((s) => s.id === 1)
      const day = 86_400_000
      await api.invoke('dev:jira-sprint-patch', 1, {
        startDate: new Date(Date.now() - 8 * day).toISOString(),
        endDate: new Date(Date.now() + 4 * day).toISOString()
      })
      await ctx.goTo('home')
      await wait(300)
      await ctx.goTo('backlog')
      await wait(900)
      await refreshTickets()
      await click($('[aria-label="List view"]'))
      await groupBy('Status')

      // ---- Finishing from the row ----
      const statusOf = async (k: string): Promise<string> =>
        (await load()).issues.find((i) => i.key === k)?.status ?? ''
      const was = await statusOf('PROJ-101')
      await click(row('PROJ-101')?.querySelector('.backlog-status-circle'))
      await check(
        'a click on the status circle finishes the ticket, and it stays in view as done just now',
        (await until(() => Boolean($('[data-done-now] [data-issue="PROJ-101"]')), 2000)) &&
          (await statusOf('PROJ-101')) === 'Done' &&
          !$('.backlog-drawer'),
        await statusOf('PROJ-101')
      )
      await click($('[data-done-now] [data-issue="PROJ-101"] .backlog-status-circle'))
      await until(() => !$('[data-done-now]'), 2000)
      await wait(300)
      await check(
        'a second click puts it back where it was',
        (await statusOf('PROJ-101')) === was && !$('[data-done-now]'),
        `${await statusOf('PROJ-101')}, was ${was}`
      )
      await click(row('PROJ-101')?.querySelector('.backlog-status-circle'))
      await until(() => Boolean(byText('.toast button', 'Undo')), 2000)
      await click(byText('.toast button', 'Undo'))
      await until(() => !$('[data-done-now]'), 2000)
      await wait(300)
      await check(
        'and so does Undo on the message',
        (await statusOf('PROJ-101')) === was,
        await statusOf('PROJ-101')
      )

      // ---- Epic colours ----
      const colours = new Set(
        $$<HTMLElement>('.backlog-row .backlog-epic-mark').map(
          (el) => getComputedStyle(el).backgroundColor
        )
      )
      await check('each epic has its own colour', colours.size >= 2, [...colours].join(' | '))

      // ---- The Cycle view ----
      await click($('[aria-label="Cycle view"]'))
      await until(() => $$('.cycle-lane--ticket').length > 0, 3000)
      const inCycle = before.issues.filter((i) => i.sprint?.id === 1)
      await check(
        'the Cycle view has a lane per ticket in the cycle, with bars and a line for today',
        $$('.cycle-lane--ticket').length === inCycle.length &&
          (await until(() => $$('.cycle-track .cycle-bar').length >= 3, 3000)) &&
          Boolean($('.cycle-today-line')) &&
          $$('.cycle-day--today').length === 1,
        `${$$('.cycle-lane--ticket').length} lanes of ${inCycle.length}, ${$$('.cycle-track .cycle-bar').length} bars`
      )
      await check(
        'a blocked ticket says since when',
        await until(
          () =>
            /Blocked since \w{3} \d/.test(
              $('.cycle-lane--ticket[data-issue="TEAM-201"]')?.textContent ?? ''
            ),
          3000
        ),
        $('.cycle-lane--ticket[data-issue="TEAM-201"]')?.textContent ?? 'no lane'
      )
      await click($('.cycle-lane--ticket[data-issue="PROJ-102"] .cycle-lane-title'))
      await check(
        'a click on a lane opens its ticket',
        await until(
          () => ($('.backlog-drawer')?.getAttribute('aria-label') ?? '').startsWith('PROJ-102'),
          2000
        )
      )
      await key('Escape')
      await until(() => !$('.backlog-drawer'), 2000)

      // ---- A small window, with a real number of tickets ----
      await click($('[aria-label="List view"]'))
      await api.invoke('dev:jira-filler', 60)
      await refreshTickets()
      await api.invoke('dev:window-size', { width: 900, height: 800 })
      await wait(600)
      const pane = (): DOMRect | undefined => $('.backlog')?.getBoundingClientRect()
      const outside = (sel: string): string[] => {
        const box = pane()
        return $$<HTMLElement>(sel)
          .filter((el) => {
            const r = el.getBoundingClientRect()
            return r.width > 0 && box && (r.right > box.right + 1 || r.left < box.left - 1)
          })
          .map((el) => el.getAttribute('aria-label') ?? el.textContent ?? el.className)
      }
      const narrowest = (): number =>
        Math.min(...$$('.backlog-row-summary').map((el) => el.getBoundingClientRect().width))
      const spilled = [
        ...outside('.backlog-header button'),
        ...outside('.backlog-row .backlog-cell--avatar')
      ]
      await check(
        'at 900 wide every header control and row fits, and titles stay readable',
        spilled.length === 0 && narrowest() >= 120,
        `outside: ${[...new Set(spilled)].slice(0, 5).join(', ')}; narrowest title ${Math.round(narrowest())}px`
      )
      await click(row('PROJ-102'))
      await until(() => Boolean($('.backlog-drawer')), 2000)
      await wait(300)
      await check(
        'and opening a ticket there does not squeeze the list behind it',
        narrowest() >= 120,
        `narrowest title ${Math.round(narrowest())}px`
      )
      await key('Escape')
      await until(() => !$('.backlog-drawer'), 2000)
      await api.invoke('dev:window-size', null)
      await api.invoke('dev:jira-filler', 0)
      await refreshTickets()
      await wait(400)

      // ---- Everything done: the notice, then the recap ----
      for (const i of inCycle) await api.invoke('jira:move', i.key, 'Done')
      await refreshTickets()
      await check(
        'when everything in the cycle is done, Tickets says it is clear',
        await until(
          () => /is clear, \d+ days? early/.test($('[data-cycle-clear]')?.textContent ?? ''),
          3000
        ),
        $('[data-cycle-clear]')?.textContent ?? 'no notice'
      )
      await click(byText('[data-cycle-clear] button', 'See the recap'))
      const recap = (): string => $('[data-cycle-recap]')?.textContent ?? ''
      await check(
        'and the recap says how many finished and who by, with the cycle still to complete',
        await until(
          () =>
            recap().includes(`${inCycle.length} of ${inCycle.length} finished`) &&
            /Who finished what/.test(recap()) &&
            /Copy for Slack/.test(recap()) &&
            /Complete honey-buzzard/.test(recap()),
          2000
        ),
        recap()
      )
      await key('Escape')
      await until(() => !$('[data-cycle-recap]'), 2000)

      for (const i of inCycle) await api.invoke('jira:move', i.key, i.status)
      await api.invoke('dev:jira-sprint-patch', 1, {
        startDate: sprint?.startDate,
        endDate: sprint?.endDate
      })
      await refreshTickets()
    }
  }
}
