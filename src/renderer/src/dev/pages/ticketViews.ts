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
      const now = (await load()).issues
      const inCycle = now.filter((i) => i.sprint?.id === 1)
      const closedDone = $('[data-cycle-group="done"] .backlog-group-toggle')
      if (closedDone) await click(closedDone)
      await check(
        'the Cycle view has a row per ticket in the cycle, with bars and how long a ticket usually takes',
        $$('.cycle-lane--ticket').length === inCycle.length &&
          (await until(() => $$('.cycle-spent .cycle-bar').length >= 2, 3000)) &&
          (await until(
            () => /Usually \d+ days?/.test($('[data-cycle-usual]')?.textContent ?? ''),
            3000
          )),
        `${$$('.cycle-lane--ticket').length} rows of ${inCycle.length}, ${$$('.cycle-spent .cycle-bar').length} bars, ${$('[data-cycle-usual]')?.textContent}`
      )
      const groupOf = (k: string): string =>
        $(`.cycle-lane--ticket[data-issue="${k}"]`)
          ?.closest('[data-cycle-group]')
          ?.getAttribute('data-cycle-group') ?? 'none'
      await check(
        'a blocked ticket waits on others and says for how long',
        groupOf('TEAM-201') === 'others' &&
          /Blocked for (\d+ days?|under a day)/.test(
            $('.cycle-lane--ticket[data-issue="TEAM-201"]')?.textContent ?? ''
          ),
        `${groupOf('TEAM-201')}: ${$('.cycle-lane--ticket[data-issue="TEAM-201"]')?.textContent ?? 'no row'}`
      )
      await api.invoke('jira:link', 'fixture-rec-waiting', 'PROJ-101')
      await api.invoke('jira:link', 'fixture-rec-ready', 'PROJ-102')
      await ctx.goTo('home')
      await wait(300)
      await ctx.goTo('backlog')
      await wait(600)
      await click($('[aria-label="Cycle view"]'))
      const rowText = (k: string): string =>
        $(`.cycle-lane--ticket[data-issue="${k}"]`)?.textContent ?? 'no row'
      await check(
        'a waiting session or a failed check puts a ticket under Needs you, with the way in',
        (await until(() => groupOf('PROJ-101') === 'you' && groupOf('PROJ-102') === 'you', 6000)) &&
          /Open session/.test(rowText('PROJ-101')) &&
          /1 check failed.*Open PR/.test(rowText('PROJ-102')),
        `${groupOf('PROJ-101')}: ${rowText('PROJ-101')} | ${groupOf('PROJ-102')}: ${rowText('PROJ-102')}`
      )
      await api.invoke('jira:link', 'fixture-rec-waiting', null)
      await api.invoke('jira:link', 'fixture-rec-ready', null)
      await ctx.goTo('home')
      await wait(300)
      await ctx.goTo('backlog')
      await wait(600)
      await click($('[aria-label="Cycle view"]'))
      await until(() => groupOf('PROJ-102') !== 'you' && groupOf('PROJ-102') !== 'none', 4000)
      const figures = $('.cycle-facts')?.textContent ?? ''
      await click(byText('.backlog-sidebar button', 'Unassigned'))
      await wait(400)
      await check(
        'the figures at the top follow the filter',
        ($('.cycle-facts')?.textContent ?? '') !== figures &&
          ($('.cycle-facts')?.textContent ?? '').includes(`of ${$$('.cycle-lane--ticket').length}`),
        `${figures} | ${$('.cycle-facts')?.textContent ?? ''}`
      )
      await click(byText('.backlog-sidebar button', 'Everyone'))
      await wait(400)
      await click($('.cycle-lane--ticket[data-issue="PROJ-102"] .cycle-lane-title'))
      await check(
        'a click on a lane opens its ticket',
        await until(
          () => ($('.backlog-drawer')?.getAttribute('aria-label') ?? '').startsWith('PROJ-102'),
          2000
        )
      )

      // ---- Changing status with the ticket open: nothing jumps ----
      const first = await statusOf('PROJ-102')
      const widths = (): string =>
        $$('.ticket-path-step')
          .map((el) => Math.round(el.getBoundingClientRect().width))
          .join(',')
      const top = (sel: string): number => Math.round($(sel)?.getBoundingClientRect().top ?? -1)
      const cycleRow = '.cycle-lane--ticket[data-issue="PROJ-102"]'
      const step = (name: string): HTMLElement | undefined =>
        $$<HTMLElement>('button.ticket-path-step').find((el) => el.textContent?.startsWith(name))
      const was0 = { widths: widths(), top: top(cycleRow), group: groupOf('PROJ-102') }
      const to = first === 'In Progress' ? 'To Do' : 'In Progress'
      await click(step(to))
      await until(() => ($('.ticket-path [aria-current]')?.textContent ?? '').startsWith(to), 2000)
      await wait(400)
      await check(
        'a status change keeps every step the same width and the row where it was',
        new Set(
          widths()
            .split(',')
            .map((w) => Math.round(Number(w) / 2))
        ).size === 1 &&
          widths() === was0.widths &&
          top(cycleRow) === was0.top &&
          (await statusOf('PROJ-102')) === to,
        `${was0.widths} at ${was0.top}, then ${widths()} at ${top(cycleRow)}, ${await statusOf('PROJ-102')}`
      )
      await key('Escape')
      await until(() => !$('.backlog-drawer'), 2000)
      await check(
        'and it moves to its new group when the ticket closes',
        await until(() => groupOf('PROJ-102') !== was0.group, 2000),
        `${was0.group}, then ${groupOf('PROJ-102')}`
      )
      await api.invoke('jira:move', 'PROJ-102', first)
      await refreshTickets()

      // The list does the same.
      await click($('[aria-label="List view"]'))
      await until(() => Boolean(row('PROJ-102')), 2000)
      await click(row('PROJ-102'))
      await until(() => $$('.ticket-path-step').length > 0, 2000)
      const lane = (): string =>
        row('PROJ-102')?.closest('[data-lane]')?.getAttribute('data-lane') ?? 'none'
      const from = { lane: lane(), top: Math.round(row('PROJ-102')!.getBoundingClientRect().top) }
      await click(step(to))
      await until(() => ($('.ticket-path [aria-current]')?.textContent ?? '').startsWith(to), 2000)
      await wait(400)
      const during = {
        lane: lane(),
        top: Math.round(row('PROJ-102')?.getBoundingClientRect().top ?? -1)
      }
      await key('Escape')
      await until(() => !$('.backlog-drawer'), 2000)
      await check(
        'the list holds the row still too, then moves it when the ticket closes',
        during.lane === from.lane &&
          during.top === from.top &&
          (await until(() => lane() !== from.lane, 2000)),
        `${JSON.stringify(from)}, open ${JSON.stringify(during)}, closed ${lane()}`
      )
      await api.invoke('jira:move', 'PROJ-102', first)
      await refreshTickets()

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
      await click(byText('[data-cycle-recap] button', 'Day by day'))
      await check(
        'the recap opens the cycle day by day',
        await until(() => $$('[data-calendar-issue] .cycle-bar').length >= 2, 2000),
        `${$$('[data-calendar-issue]').length} rows`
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
