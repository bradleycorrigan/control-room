// Page checks: the review sheet over the Chief.

import { api, click, key, typeText, until, wait, $, $$, type Section } from './helpers'
import type { Harness } from './harness'

export function reviewSheet(h: Harness): Section {
  const { ctx, check } = h
  return {
    name: 'Review sheet',
    run: async () => {
      await ctx.goTo('chief')
      await wait(600)
      const sheet = (): HTMLElement | null => $('[data-session-sheet]')
      const seeChanges = (id: string): void => {
        window.dispatchEvent(new CustomEvent('cr:see-changes', { detail: id }))
      }

      // From the Chief tab, See changes opens the sheet, not Projects.
      seeChanges('fixture-rec-idle')
      await until(() => Boolean(sheet()), 4000)
      await check(
        'See changes from the Chief tab opens the review sheet, not Projects',
        Boolean(sheet()) && !$('.project-detail'),
        document.body.textContent?.slice(0, 80) ?? ''
      )
      await until(() => $$('[data-sheet-said] [data-chat-claude]').length > 0, 6000)
      await check(
        "the left column shows the session's last message in the chat's own renderer",
        ($('[data-sheet-said] [data-chat-claude]')?.textContent ?? '').trim().length > 0 &&
          /You asked: /.test($('[data-sheet-said]')?.textContent ?? ''),
        $('[data-sheet-said]')?.textContent?.slice(0, 120) ?? 'no left column'
      )
      await until(() => $$('[data-session-sheet] [data-git-file]').length > 0, 8000)
      await until(() => $$('[data-session-sheet] [data-git-diff] .diff-line').length > 0, 6000)
      await check(
        'the right column lists the changed files and shows a diff, with no commit box',
        $$('[data-session-sheet] [data-git-file]').length > 0 &&
          $$('[data-session-sheet] [data-git-diff] .diff-line').length > 0 &&
          !sheet()?.querySelector('.git-tab-commit:not([hidden])'),
        sheet()?.querySelector('.git-changes')?.textContent?.slice(0, 120) ?? 'no files'
      )
      await check(
        'Ship (primary), Put aside and Clean up are in the footer',
        Boolean($('[data-sheet-ship]')) &&
          Boolean($('[data-sheet-aside]')) &&
          Boolean($('[data-sheet-cleanup]')) &&
          $('[data-sheet-ship]')?.className.includes('filled') === true,
        sheet()?.querySelector('.session-sheet-foot')?.textContent ?? 'no footer'
      )
      const r = sheet()?.getBoundingClientRect()
      await check(
        'the sheet sits 24px from the right and bottom edges',
        Boolean(r) &&
          Math.round(window.innerWidth - (r?.right ?? 0)) === 24 &&
          Math.round(window.innerHeight - (r?.bottom ?? 0)) === 24,
        JSON.stringify(r)
      )

      // Esc closes it and the Chief is still showing.
      await key('Escape')
      await check('Esc closes the sheet', await until(() => !sheet(), 2000), 'sheet still open')
      await check(
        'the Chief tab is still the view',
        !$('.project-detail') && Boolean($('[data-chief-session-chat]')),
        document.querySelector('[aria-label="Primary view"] [aria-current]')?.textContent ?? 'none'
      )

      // It belongs to the page it opened on.
      seeChanges('fixture-rec-idle')
      await until(() => Boolean(sheet()), 4000)
      await ctx.goTo('sessions')
      await check(
        'going to another page closes it',
        await until(() => !sheet(), 3000),
        'still open'
      )
      await ctx.goTo('chief')
      await wait(600)

      // A reply from the sheet reaches the session and closes the sheet.
      await api.invoke('dev:fake-claude', 'fixture-rec-working', true)
      seeChanges('fixture-rec-working')
      await until(() => Boolean($('[data-sheet-reply]')), 4000)
      await click($('[data-sheet-reply]'))
      await typeText('sheetcheck hello')
      await key('Enter')
      await check(
        'sending a reply closes the sheet',
        await until(() => !sheet(), 20000),
        sheet()?.querySelector('[data-sheet-status]')?.textContent ?? 'closed'
      )
      const live = (await api.invoke('sessions:list')) as Array<{
        claudeSessionId: string | null
        record: { id: string } | null
      }>
      const cid = live.find((l) => l.record?.id === 'fixture-rec-working')?.claudeSessionId
      let landed = false
      for (let i = 0; i < 40 && !landed; i++) {
        const t = await api.invoke<{ entries?: { kind: string; text?: string }[] } | null>(
          'chat:transcript',
          cid
        )
        landed = Boolean(
          t?.entries?.some((e) => e.kind === 'user' && /sheetcheck hello/.test(e.text ?? ''))
        )
        if (!landed) await wait(500)
      }
      await check('the reply reached the session (fake claude transcript)', landed, String(cid))
      await api.invoke('dev:fake-claude', 'fixture-rec-working', false)
    }
  }
}
