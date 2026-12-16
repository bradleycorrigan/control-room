// Page checks: the title bar at narrow window widths.

import { api, key, settle, until, wait, $, $$, type Section } from './helpers'
import type { Harness } from './harness'

export function titleBarLayout(h: Harness): Section {
  const { ctx, check } = h
  // Every control on the bar that takes room: the toggle, each tab, and the right side.
  const boxes = (): { name: string; r: DOMRect }[] => {
    const out: { name: string; r: DOMRect }[] = []
    const add = (name: string, el: Element | null): void => {
      const r = el?.getBoundingClientRect()
      if (el && r && r.width > 0 && r.height > 0) out.push({ name, r })
    }
    $$('.app-titlebar-sidebar-slot button').forEach((e) => add('sidebar toggle', e))
    $$('[aria-label="Primary view"] button').forEach((e) => add(`tab ${e.textContent?.trim()}`, e))
    $$('.app-titlebar-right > *').forEach((e, i) => add(`right ${i}: ${e.className}`, e))
    return out
  }
  const overlaps = (): string[] => {
    const all = boxes()
    const bad: string[] = []
    for (let i = 0; i < all.length; i++)
      for (let j = i + 1; j < all.length; j++) {
        const a = all[i].r
        const b = all[j].r
        if (
          a.left < b.right - 0.5 &&
          b.left < a.right - 0.5 &&
          a.top < b.bottom &&
          b.top < a.bottom
        )
          bad.push(`${all[i].name} / ${all[j].name}`)
      }
    return bad
  }
  return {
    name: 'Title bar layout',
    run: async () => {
      await ctx.goTo('home')
      const folds: number[] = []
      for (const width of [1400, 1100, 900]) {
        await api.invoke('dev:window-size', { width, height: 800 })
        await until(() => Math.abs(window.innerWidth - width) <= 2, 3000)
        await wait(400)
        await settle()
        const tabs = $$<HTMLElement>('[aria-label="Primary view"] button')
        const clipped = tabs
          .filter((t) => t.scrollWidth > t.clientWidth + 1)
          .map((t) => t.textContent?.trim())
        const bar = $('.app-titlebar')?.getBoundingClientRect()
        const outside = boxes()
          .filter((b) => bar && (b.r.right > bar.right + 0.5 || b.r.left < bar.left - 0.5))
          .map((b) => b.name)
        const fold = Number($('.app-titlebar-right')?.getAttribute('data-fold') ?? -1)
        folds.push(fold)
        await check(
          `at ${width}px every tab label is fully visible`,
          tabs.length === 6 && clipped.length === 0 && Math.abs(window.innerWidth - width) <= 2,
          `window ${window.innerWidth}; ${tabs.length} tabs; clipped: ${clipped.join(', ') || 'none'}`
        )
        const lastTab = tabs[tabs.length - 1]?.getBoundingClientRect()
        const firstRight = $('.app-titlebar-right > *')?.getBoundingClientRect()
        await check(
          `at ${width}px nothing in the title bar overlaps, and nothing runs off the bar`,
          overlaps().length === 0 &&
            outside.length === 0 &&
            Boolean(lastTab && firstRight && lastTab.right <= firstRight.left),
          `overlaps: ${overlaps().join('; ') || 'none'}; outside: ${outside.join(', ') || 'none'}; last tab right ${Math.round(lastTab?.right ?? 0)}, right side left ${Math.round(firstRight?.left ?? 0)}; fold ${fold}`
        )
        await check(
          `at ${width}px the Search button still opens the palette`,
          await (async () => {
            $<HTMLElement>('.app-titlebar-search-button')?.click()
            const open = await until(() => Boolean($('.command-palette-backdrop')), 2000)
            if (open) {
              await key('Escape')
              await until(() => !$('.command-palette-backdrop'), 2000)
            }
            return open
          })()
        )
      }
      await check(
        'the bar folds more as the window narrows, never less',
        folds[0] <= folds[1] && folds[1] <= folds[2] && folds[2] >= 1,
        `folds at 1400, 1100, 900: ${folds.join(', ')}`
      )
      await api.invoke('dev:window-size', null)
      await until(() => window.innerWidth > 1000, 3000)
    }
  }
}
