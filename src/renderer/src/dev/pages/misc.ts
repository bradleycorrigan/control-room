// Page checks: misc.

import {
  click,
  until,
  wait,
  key,
  byText,
  openSettingsSection,
  $,
  $$,
  type Section
} from './helpers'
import type { Harness } from './harness'
import { themes } from '../../theme/themes'

export function screenCrashes(h: Harness): Section {
  const { ctx, check } = h
  // ---- A screen that crashes ----
  return {
    name: 'A screen that crashes',
    run: async () => {
      await ctx.goTo('home')
      await ctx.crashScreen()
      await check(
        'a screen that crashes shows what happened and a way back, with the app still running',
        await until(() => Boolean($('.screen-boundary')) && Boolean($('.app-titlebar-no-drag'))),
        $('.screen-boundary')?.textContent?.slice(0, 80) ?? 'no message'
      )
      const crashButton = (text: string): HTMLElement | null =>
        $$<HTMLElement>('.screen-boundary button').find((b) => b.textContent?.trim() === text) ??
        null
      await check(
        'the error screen offers Details, Copy details, Open log and Reload',
        ['Details', 'Copy details', 'Open log', 'Reload'].every((t) => crashButton(t)),
        $$('.screen-boundary button')
          .map((b) => b.textContent)
          .join(' | ')
      )
      await click(crashButton('Details'))
      await check(
        'Details unfolds the error message',
        await until(
          () => $('.screen-boundary-detail')?.textContent?.includes('test crash') === true,
          1500
        ),
        $('.screen-boundary-detail')?.textContent?.slice(0, 80) ?? 'no details'
      )
      await click(crashButton('Reload'))
      await check(
        'Reload brings the screen back',
        await until(() => !$('.screen-boundary') && Boolean($('.main-pane')?.children.length)),
        $('.screen-boundary')?.textContent?.slice(0, 80) ?? 'screen back'
      )
      await ctx.crashScreen()
      await until(() => Boolean($('.screen-boundary')), 2000)
      await ctx.goTo('sessions')
      await check(
        'and moving to another screen clears it',
        await until(() => !$('.screen-boundary') && Boolean($('.sessions-view')))
      )
    }
  }
}

export function claudeCodeTheme(h: Harness): Section {
  const { ctx, check } = h
  // ---- Claude Code theme ----
  return {
    name: 'Claude Code theme',
    run: async () => {
      const root = document.documentElement
      const token = (name: string): string =>
        getComputedStyle(root).getPropertyValue(name).trim().toLowerCase()
      const original = root.getAttribute('data-theme') ?? ''
      // Settings names each theme card by its title.
      const originalName = themes.find((t) => t.id === original)?.name ?? original
      await ctx.goTo('settings')
      await wait(600)
      await openSettingsSection('Appearance')
      const themeHeader = (): HTMLElement | null => $('.settings-page .cr-disclosure-header')
      if (themeHeader()?.getAttribute('aria-expanded') === 'false') await click(themeHeader())
      await until(() => $$('[role="radiogroup"][aria-label="Theme"] [role="radio"]').length > 1)
      const card = (name: string): HTMLElement | undefined =>
        $$('[role="radiogroup"][aria-label="Theme"] [role="radio"]').find(
          (r) => (r.title ?? '') === name
        )
      await check(
        'Settings lists a "Claude Code" theme under Dark',
        card('Claude Code')?.closest('.theme-card-group')?.querySelector('h3')?.textContent ===
          'Dark'
      )
      await click(card('Claude Code'))
      await check(
        'picking it switches the app to the Claude Code theme',
        await until(() => root.getAttribute('data-theme') === 'claude-code', 2000),
        `data-theme ${root.getAttribute('data-theme')}`
      )
      await check(
        "the accent is Claude's clay orange, and the terminal gets its warm ANSI palette",
        token('--accent') === '#d97757' &&
          /^#[0-9a-f]{6}$/.test(token('--term-ansi-1')) &&
          token('--term-ansi-1') === '#e5766b' &&
          token('--term-ansi-2') === '#8fbf6e',
        `accent ${token('--accent')}, red ${token('--term-ansi-1')}, green ${token('--term-ansi-2')}`
      )
      await check(
        'the terminal background is warm and dark, not blue-black',
        (() => {
          const hex = token('--term-bg') || token('--bg')
          const [r, , b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
          return r >= b && r < 60
        })(),
        `bg ${token('--term-bg') || token('--bg')}`
      )
      // The command palette lists it as well.
      await key('k', ['meta'])
      await until(() => Boolean($('.command-palette-input')))
      await click(byText('.command-palette-item-label', 'Change theme…'))
      await until(() => Boolean($('[data-palette-section="themes"]')), 2000)
      await check(
        '⌘K › Change theme… lists Claude Code, marked current',
        Boolean(
          $$('[data-palette-section="themes"] .command-palette-item').find(
            (i) =>
              (i.textContent ?? '').includes('Claude Code') &&
              (i.textContent ?? '').includes('current')
          )
        )
      )
      await key('Escape')
      await key('Escape')
      await until(() => !$('.command-palette-input'), 2000)
      // Put the theme back for the sections after this one.
      const back = $$('[role="radiogroup"][aria-label="Theme"] [role="radio"]').find(
        (r) => r.title === originalName
      )
      if (back) await click(back)
      await check(
        'the original theme is back after the check',
        await until(() => root.getAttribute('data-theme') === original, 2000),
        `now ${root.getAttribute('data-theme')}, was ${original}`
      )
    }
  }
}
