// Page checks: the frame sidebar looks and behaves the same on every page that has one.

import { input, key, settle, until, wait, click, byText, $, $$, type Section } from './helpers'
import type { Harness } from './harness'

type Look = { page: string; captionSize: string; captionWeight: string; captionLeft: number | null }

export function sidebarConsistency(h: Harness): Section {
  const { ctx, check } = h
  const sidebar = (): HTMLElement | null => $('[data-sidebar]')
  const rowH = (): number => {
    const v = getComputedStyle(document.documentElement).getPropertyValue('--sidebar-row-h')
    return parseFloat(v) || 30
  }
  const width = (): number => sidebar()?.getBoundingClientRect().width ?? 0
  const drag = async (dx: number): Promise<void> => {
    const handle = $('[data-sidebar] .sidebar-resize-handle')?.getBoundingClientRect()
    if (!handle) return
    const x = Math.round(handle.left + handle.width / 2)
    const y = Math.round(handle.top + handle.height / 2)
    await input({ type: 'mouseMove', x, y })
    await input({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 })
    for (const step of [dx / 4, dx / 2, dx]) {
      await input({
        type: 'mouseMove',
        x: x + step,
        y,
        button: 'left',
        modifiers: ['leftButtonDown']
      })
      await wait(100)
    }
    await input({ type: 'mouseUp', x: x + dx, y, button: 'left', clickCount: 1 })
    await settle()
  }

  /** Where text starts inside an element: its left edge plus its own left padding. */
  const textLeft = (el: Element): number =>
    el.getBoundingClientRect().left + parseFloat(getComputedStyle(el).paddingLeft || '0')
  const px = (n: number): string => n.toFixed(1)

  const looks: Look[] = []

  const measure = async (page: string): Promise<void> => {
    await until(() => Boolean(sidebar()) && !sidebar()?.hasAttribute('inert'), 3000)
    await wait(300)
    const root = sidebar()
    if (!root) {
      await check(`${page}: has a sidebar`, false, 'no [data-sidebar]')
      return
    }
    const rootLeft = root.getBoundingClientRect().left
    // Captions: the shared section title, and the small label over a block of rows.
    const captions = $$<HTMLElement>(
      '[data-sidebar] .projects-rail-title, [data-sidebar] .sidebar-caption-type'
    ).filter((e) => e.getBoundingClientRect().width > 0)
    const caption = captions[0]
    const captionLefts = captions.map((c) => textLeft(c) - rootLeft)
    // Plain rows: a rail row straight in a list, not a tree row, tile or card.
    const plain = $$<HTMLElement>('[data-sidebar] .projects-rail-item').filter(
      (r) =>
        r.getBoundingClientRect().width > 0 &&
        !r.closest('.projects-rail-row') &&
        !r.closest('.projects-rail-footer') &&
        !r.closest('.settings-rail-foot') &&
        !r.classList.contains('artifacts-tile') &&
        !r.classList.contains('backlog-sidebar-item--card') &&
        !r.classList.contains('projects-rail-item--compact')
    )
    const rowLefts = plain.map((r) => textLeft(r) - rootLeft)
    const edge = [...captionLefts, ...rowLefts]
    await check(
      `${page}: captions and rows start at one left edge`,
      edge.length < 2 || Math.max(...edge) - Math.min(...edge) <= 1,
      `captions ${captionLefts.map(px).join(',')}; rows ${rowLefts.map(px).join(',')}`
    )
    const off = plain.filter((r) => Math.abs(r.getBoundingClientRect().height - rowH()) > 1)
    await check(
      `${page}: plain rows are ${rowH()}px tall`,
      plain.length === 0 || off.length === 0,
      `${plain.length} rows; off: ${off.map((r) => `${r.textContent?.trim().slice(0, 14)}=${r.getBoundingClientRect().height}`).join(', ')}`
    )
    const cs = caption ? getComputedStyle(caption) : null
    looks.push({
      page,
      captionSize: cs?.fontSize ?? '',
      captionWeight: cs?.fontWeight ?? '',
      captionLeft: caption ? textLeft(caption) - rootLeft : null
    })

    // Collapse and reopen with the toggle's shortcut, then drag the edge.
    await click($('[aria-label="Hide sidebar"]'))
    const shut = await until(() => Boolean($('.sidebar-column--hidden')), 2000)
    await click($('[aria-label="Show sidebar"]'))
    const open = await until(() => !$('.sidebar-column--hidden'), 2000)
    await check(
      `${page}: the sidebar collapses and comes back`,
      shut && open,
      `shut ${shut}, open ${open}`
    )
    await wait(400)
    const before = width()
    await drag(40)
    const grew = await until(() => width() > before + 20, 2000)
    await check(
      `${page}: dragging its edge resizes the sidebar`,
      grew,
      `before ${Math.round(before)}, after ${Math.round(width())}`
    )
    await drag(-(width() - before))
    await settle()
  }

  return {
    name: 'Sidebar consistency',
    run: async () => {
      await ctx.goTo('sessions')
      await measure('Sessions')

      await ctx.goTo('backlog')
      await until(() => Boolean($('.backlog-sidebar')), 4000)
      await measure('Tickets')

      await ctx.goTo('artifacts')
      await until(() => Boolean($('[data-artifacts-rail]')), 4000)
      await measure('Artifacts')
      const tile = $('[data-artifacts-rail] [data-tile="all"]')
      const tileCount = tile?.querySelector('.artifacts-tile-count')?.getBoundingClientRect()
      const tileHead = tile?.querySelector('.artifacts-tile-head')?.getBoundingClientRect()
      await check(
        'Artifacts tiles: icon and name on one line, the number under it',
        Boolean(tile && tileCount && tileHead) &&
          tileCount!.top >= tileHead!.bottom - 1 &&
          parseFloat(getComputedStyle(tile!.querySelector('.artifacts-tile-count')!).fontSize) >=
            22,
        `head ${tileHead?.bottom}, count ${tileCount?.top}`
      )
      await check(
        'Artifacts tiles shrink to fit: no taller than their content plus padding',
        Boolean(tile) && tile!.getBoundingClientRect().height <= 70,
        `${tile?.getBoundingClientRect().height}px tall`
      )

      await ctx.goTo('settings')
      await until(() => Boolean($('nav[aria-label="Settings sections"]')), 4000)
      await measure('Settings')

      await ctx.goTo('chief')
      await until(() => Boolean($('[data-sidebar] .chief-sidebar')), 4000)
      await measure('Chief')

      // A project's own sidebar.
      await ctx.goTo('home')
      await wait(400)
      await key('1', ['meta', 'shift'])
      await until(() => Boolean($('.projects-list-screen')), 3000)
      await wait(600)
      await click(
        byText('.project-row-name', 'fixture-project')?.closest('.project-row-card') as
          HTMLElement | undefined
      )
      await until(() => Boolean($('.project-sidebar')), 4000)
      await measure('Project')

      // Every page's captions share one size and weight.
      const withCaption = looks.filter((l) => l.captionSize)
      const sizes = new Set(withCaption.map((l) => `${l.captionSize}/${l.captionWeight}`))
      await check(
        'every page’s sidebar captions share one font size and weight',
        withCaption.length >= 4 && sizes.size === 1,
        withCaption.map((l) => `${l.page} ${l.captionSize}/${l.captionWeight}`).join('; ')
      )
      const lefts = withCaption.filter((l) => l.captionLeft !== null).map((l) => l.captionLeft!)
      await check(
        'and start at the same distance from the sidebar’s edge on every page',
        lefts.length >= 4 && Math.max(...lefts) - Math.min(...lefts) <= 1,
        withCaption.map((l) => `${l.page} ${l.captionLeft?.toFixed(1)}`).join('; ')
      )
      await ctx.goTo('home')
    }
  }
}
