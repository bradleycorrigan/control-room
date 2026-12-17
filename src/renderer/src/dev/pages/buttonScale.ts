// Page checks: the one button scale (heights 24 / 28 / 32, Pill round, Tag 6).

import { wait, until, $, $$, type Section } from './helpers'
import type { Harness } from './harness'

const SCALE = [24, 28, 32]

export function buttonScale(h: Harness): Section {
  const { ctx, check, openRecent } = h
  const heights = (els: Element[]): number[] =>
    els.map((e) => Math.round(e.getBoundingClientRect().height))
  /** One row: every control a height from the scale, and all the same height. */
  const oneHeight = (name: string, els: Element[]): { ok: boolean; why: string } => {
    const hs = heights(els)
    const ok = hs.length > 0 && hs.every((n) => SCALE.includes(n)) && new Set(hs).size === 1
    return { ok, why: `${name}: ${hs.join(', ') || 'none found'}` }
  }
  return {
    name: 'Button scale',
    run: async () => {
      await ctx.goTo('sessions')
      await until(() => Boolean($('.sessions-filter-tab')), 4000)
      await wait(300)
      const tabs = $$('.sessions-filter-tabs > .sessions-filter-tab')
      const toolbar = [$('.sessions-sort-button'), $('.sessions-view-toggle')].filter(
        (e): e is HTMLElement => Boolean(e)
      )
      const filters = [...tabs, $('.sessions-search'), $('[data-sessions-filter-button]')].filter(
        (e): e is HTMLElement => Boolean(e)
      )
      const a = oneHeight('sort, view toggle', toolbar)
      await check('the Sessions toolbar is one height from the scale', a.ok, a.why)
      const b = oneHeight('status tabs, search, Filter', filters)
      await check('the Sessions filter row is one height from the scale', b.ok, b.why)
      const tag = $('.sessions-main .cr-tag')
      await check(
        'a Tag is 6px round',
        Boolean(tag) && parseFloat(getComputedStyle(tag!).borderTopLeftRadius) === 6,
        tag ? getComputedStyle(tag).borderTopLeftRadius : 'no .cr-tag on Sessions'
      )

      await ctx.openFirstSession()
      await until(() => Boolean($('.session-detail-header')), 6000)
      await wait(300)
      const actions = [
        $('.session-detail-actions .cr-segmented'),
        ...$$('.session-detail-actions .cr-icon-button')
      ].filter((e): e is HTMLElement => Boolean(e))
      const c = oneHeight('Chat/Terminal, icon buttons', actions)
      await check('the session header controls are one height from the scale', c.ok, c.why)
      const create = $('.session-detail-ticket--create:not(.session-detail-pr-create)')
      if (create) {
        const d = oneHeight('Create or link ticket', [create])
        await check(
          'the header ticket button is a small (24) button',
          d.ok && d.why.endsWith('24'),
          d.why
        )
      }
      const more = $('.cr-pr-chip-more')
      if (more) {
        const d = oneHeight('+N chip', [more])
        await check('the "+N" PR chip is 20, like the PR chip', d.why.endsWith('20'), d.why)
      }

      await ctx.goTo('home')
      await openRecent()
      await until(() => Boolean($('.cr-pill')), 4000)
      const pill = $('.cr-pill')
      await check(
        'a Pill is round (999) and 24 tall',
        Boolean(pill) &&
          parseFloat(getComputedStyle(pill!).borderTopLeftRadius) >= 999 &&
          Math.round(pill!.getBoundingClientRect().height) === 24,
        pill
          ? `${getComputedStyle(pill).borderTopLeftRadius}, ${pill.getBoundingClientRect().height}px`
          : 'no .cr-pill on Home'
      )
    }
  }
}
