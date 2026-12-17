// Page checks: the button scale on Tickets. Filter pills are 24 high and round,
// status chips are 20 high with radius 6, and one toolbar row has one height.

import {
  api,
  click,
  byText,
  key,
  typeText,
  until,
  wait,
  settle,
  $,
  $$,
  type Section
} from './helpers'
import type { Harness } from './harness'

const size = (el: Element): { h: number; r: number } => {
  const cs = getComputedStyle(el)
  return {
    h: Math.round(el.getBoundingClientRect().height),
    r: parseFloat(cs.borderTopLeftRadius)
  }
}

const describe = (els: Element[]): string =>
  els
    .map((e) => {
      const s = size(e)
      return `${e.className.toString().split(' ')[0]} ${s.h}/${s.r}`
    })
    .join(', ') || 'none'

export function buttonScaleScreens(h: Harness): Section {
  const { ctx, check } = h
  return {
    name: 'Button scale screens',
    run: async () => {
      await ctx.goTo('home')
      await wait(400)
      await click(byText('.app-titlebar-no-drag .cr-segmented__option', 'Tickets'))
      await wait(900)
      await click($('[aria-label="List view"]'))
      await settle()

      // The toolbar: whose-tickets tabs, Filter / Display, the view toggle.
      const toolbar = [
        ...$$('.backlog-filter-tabs .backlog-filter'),
        ...$$('.backlog-filter-menus .backlog-menu-button'),
        ...$$('.backlog-view-toggle')
      ]
      const heights = new Set(toolbar.map((e) => size(e).h))
      await check(
        'the Tickets toolbar row has one height, 28',
        toolbar.length >= 5 && heights.size === 1 && heights.has(28),
        describe(toolbar)
      )
      const toggleOptions = $$('.backlog-view-option')
      await check(
        'the view toggle options are 24 high with radius 6',
        toggleOptions.length === 2 &&
          toggleOptions.every((e) => size(e).h === 24 && size(e).r === 6),
        describe(toggleOptions)
      )

      // A clickable filter chip: typing with nothing focused starts the ticket filter.
      await click($('.backlog-title'))
      await key('f')
      await typeText('resh')
      await until(() => Boolean($('[data-ticket-filter]')), 2000)
      const pills = $$('.backlog-active-chip')
      await check(
        'a clickable filter chip is 24 high and fully round',
        pills.length > 0 && pills.every((e) => size(e).h === 24 && size(e).r >= 100),
        describe(pills)
      )
      await key('Escape')

      // Status chips: a session linked to a ticket gives a chip on the row and one
      // in the ticket panel.
      await api.invoke('jira:link', 'fixture-rec-ready', 'PROJ-101')
      await ctx.goTo('home')
      await wait(400)
      await click(byText('.app-titlebar-no-drag .cr-segmented__option', 'Tickets'))
      await wait(900)
      await click($('[aria-label="List view"]'))
      await until(() => Boolean($('.backlog-session-chip')), 3000)
      await click($('.backlog-row[data-issue="PROJ-101"]'))
      await until(() => Boolean($('.backlog-drawer')), 2000)
      await wait(400)
      const tags = $$('.backlog-state-chip, .backlog-comment-tag, .backlog-session-chip')
      await check(
        'every status chip is 20 high with radius 6',
        tags.length >= 2 && tags.every((e) => size(e).h === 20 && size(e).r === 6),
        describe(tags)
      )
      await api.invoke('jira:link', 'fixture-rec-ready', null)
    }
  }
}
