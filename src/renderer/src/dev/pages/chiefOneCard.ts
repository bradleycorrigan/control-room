// Page checks: a session with a reply, work to review and a drafted action is one card.

import { api, click, key, until, wait, byText, $, $$, type Section } from './helpers'
import type { Harness } from './harness'

export function chiefOneCard(h: Harness): Section {
  const { ctx, check } = h
  const ID = 'fixture-rec-idle'
  // Every sidebar element that stands for this session, whatever kind of card it is.
  const everywhere = (): HTMLElement[] =>
    $$<HTMLElement>(
      `[data-chief-session-card="${ID}"], [data-chief-thread-row="${ID}"], [data-review-group="${ID}"], [data-chief-proposal-row][data-chief-action="ship"]`
    )
  const card = (): HTMLElement | null => $(`[data-chief-session-card="${ID}"]`)
  const sectionOf = (el: Element | null): string =>
    el?.closest('[data-sidebar-section]')?.getAttribute('data-sidebar-section') ?? 'none'
  const count = (id: string): number =>
    Number($(`[data-sidebar-section="${id}"]`)?.getAttribute('data-count') ?? 0)
  const rowsIn = (id: string): number =>
    $$(`[data-sidebar-section="${id}"] [role="listitem"]`).length
  // Presses a card's button: in the row, else in its ⋯ menu.
  const press = async (c: HTMLElement | null, label: string): Promise<boolean> => {
    const direct = [...(c?.querySelectorAll('button') ?? [])].find(
      (b) => b.textContent?.trim() === label
    )
    if (direct) {
      await click(direct)
      return true
    }
    const menu = c?.querySelector('.overflow-menu-button')
    if (!menu) return false
    await click(menu)
    await until(() => Boolean(byText('.overflow-menu-item', label)), 1000)
    const item = byText('.overflow-menu-item', label)
    if (!item) return false
    await click(item)
    return true
  }
  const sections = ['chief-waiting', 'chief-threads', 'chief-review']
  return {
    name: 'Chief one card',
    run: async () => {
      await api.invoke('settings:set', { chiefProposals: false })
      await api.invoke('dev:proposals-reset')
      await ctx.goTo('chief')
      await until(() => Boolean($('[data-sidebar] .chief-sidebar')), 4000)
      window.dispatchEvent(new Event('focus'))
      await until(() => Boolean($(`[data-review-group="${ID}"]`)), 8000)
      const reviewBefore = count('chief-review')

      // The Idle session finished with changes, and now replies in a thread.
      await api.invoke('dev:fake-claude', ID, true)
      await api.invoke('delivery:send', ID, 'say hello')
      await until(() => /Fixture heard: say hello/.test(card()?.textContent ?? ''), 20000)
      await until(() => everywhere().length === 1, 4000)
      const first = card()
      await check(
        'a session with a thread reply and work to review shows once across the sections',
        everywhere().length === 1 && Boolean(first),
        everywhere()
          .map((e) => `${sectionOf(e)}:${(e.textContent ?? '').slice(0, 90)}`)
          .join(' | ')
      )
      await check(
        'with no draft it sits in Threads, and To review no longer lists it',
        sectionOf(first) === 'chief-threads' &&
          !$(`[data-sidebar-section="chief-review"] [data-review-group="${ID}"]`),
        `${sectionOf(first)}, review ${count('chief-review')} (was ${reviewBefore})`
      )
      const ctxLine = first?.querySelector('.chief-message-time')?.textContent ?? ''
      await check(
        'its context line merges the facts: "replied · N files, +a −r · time"',
        /^replied · \d+ files?, \+\d+ −\d+ · /.test(ctxLine),
        ctxLine
      )
      const filled0 = first?.querySelectorAll('.cr-button--filled') ?? []
      await check(
        'its quote is the reply; Review is the one filled button, with Reply beside it',
        /Fixture heard: say hello/.test(first?.querySelector('.chief-quote')?.textContent ?? '') &&
          filled0.length === 1 &&
          /^Review$/.test(filled0[0]?.textContent?.trim() ?? '') &&
          Boolean(first?.querySelector('[data-chief-thread-reply]')),
        first?.textContent?.slice(0, 160) ?? 'no card'
      )
      await check(
        'section counts count sessions: each count equals its cards',
        sections
          .filter((id) => $(`[data-sidebar-section="${id}"]`))
          .every((id) => count(id) === rowsIn(id)),
        sections.map((id) => `${id} ${count(id)}/${rowsIn(id)}`).join(', ')
      )

      // Review opens the sheet over the Chief.
      await click(first?.querySelector('[data-chief-review]') ?? null)
      await until(() => Boolean($('[data-session-sheet]')), 4000)
      await check(
        'Review on the card opens the review sheet over the Chief',
        Boolean($('[data-session-sheet]')) && !$('.project-detail'),
        document.body.textContent?.slice(0, 80) ?? ''
      )
      await key('Escape')
      await until(() => !$('[data-session-sheet]'), 2000)

      await api.invoke('settings:set', { chiefProposals: true })
      // A drafted ship for the same session joins the card, which moves up to Waiting on you.
      const out = await api.invoke<{ body?: { result?: { content?: { text: string }[] } } }>(
        'dev:chief-mcp',
        'tools/call',
        { name: 'ship', arguments: { session: 'Idle session' } }
      )
      const said = out.body?.result?.content?.map((c) => c.text).join('') ?? ''
      await until(() => sectionOf(card()) === 'chief-waiting', 6000)
      await check(
        'a draft for the same session joins it: still one card, now in Waiting on you',
        everywhere().length === 1 &&
          sectionOf(card()) === 'chief-waiting' &&
          count('chief-waiting') === rowsIn('chief-waiting'),
        `${said.slice(0, 60)} | ${everywhere().map(sectionOf).join(',')}`
      )
      const merged = card()
      const filled = merged?.querySelectorAll('.cr-button--filled') ?? []
      await check(
        "the draft's own action is the first and only filled button, then Reply and Review",
        filled.length === 1 &&
          /^Ship$/.test(filled[0].textContent?.trim() ?? '') &&
          merged?.querySelectorAll('.chief-actions button')[0] === filled[0] &&
          Boolean(merged?.querySelector('[data-chief-thread-reply]')) &&
          Boolean(merged?.querySelector('[data-chief-review]')),
        merged?.querySelector('.chief-actions')?.textContent ?? 'no card'
      )
      await check(
        'its quote is still the latest reply, not the draft',
        /Fixture heard: say hello/.test(merged?.querySelector('.chief-quote')?.textContent ?? '')
      )

      // Skip clears the draft and the thread; the work is still to review, as one plain row.
      const pressed = await press(merged, 'Skip')
      await until(() => !card(), 4000)
      await until(() => Boolean($(`[data-review-group="${ID}"]`)), 4000)
      const props = await api.invoke<Array<{ action: string; state: string }>>('proposals:list')
      await check(
        'Skip on the card clears the draft and the thread, and leaves the work in To review',
        pressed &&
          !card() &&
          !$(`[data-chief-thread-row="${ID}"]`) &&
          !$('[data-chief-proposal-row][data-chief-action="ship"]') &&
          sectionOf($(`[data-review-group="${ID}"]`)) === 'chief-review' &&
          everywhere().length === 1 &&
          !props.some((p) => p.action === 'ship' && p.state === 'open'),
        `${pressed} ${everywhere().map(sectionOf).join(',')} ${JSON.stringify(props)}`
      )

      await api.invoke('dev:fake-claude', ID, false)
      await api.invoke('dev:proposals-reset')
      await api.invoke('settings:set', { chiefProposals: false })
      await wait(200)
    }
  }
}
