// Page checks: many cards of one action from the chief show as one batch card.

import { api, click, until, wait, byText, $, $$, type Section } from './helpers'
import type { Harness } from './harness'

interface Ev {
  type: string
  proposalId?: string
}
interface Prop {
  id: string
  action: string
  state: string
}

export function chiefBatch(h: Harness): Section {
  const { ctx, check } = h
  const seed = (action: string, n: number): Promise<string[]> =>
    api.invoke<string[]>('dev:proposals-seed-batch', action, n)
  const batch = (): HTMLElement | null => $('[data-chief-batch][data-chief-batch-state="open"]')
  const runCard = (): HTMLElement | null => $('[data-chief-batch][data-chief-batch-state="done"]')
  const singles = (): HTMLElement[] =>
    $$<HTMLElement>('[data-chief-proposal-row][data-chief-action="close"]')
  const waiting = (): number =>
    Number($('[data-sidebar-section="chief-waiting"]')?.getAttribute('data-count') ?? 0)
  // Cards that are not ours (a drafted ship from the fixture may be waiting too).
  const others = (): number =>
    $$('[data-sidebar-section="chief-waiting"] [role="listitem"]').filter(
      (e) => e.getAttribute('data-chief-action') !== 'close'
    ).length
  const go = (): HTMLElement | null => $('[data-chief-batch-go]')
  const ticks = (): HTMLInputElement[] => $$<HTMLInputElement>('[data-chief-batch-tick]')
  const today = (): string => {
    const d = new Date()
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  }
  const reset = async (): Promise<void> => {
    await api.invoke('dev:proposals-reset')
    await seed('close', 0)
  }
  return {
    name: 'Batch cards for the chief',
    run: async () => {
      await api.invoke('settings:set', { chiefProposals: true })
      await reset()
      await ctx.goTo('chief')
      await until(() => Boolean($('[data-sidebar] .chief-sidebar')), 4000)

      // Five closes from the chief in one go: one card, counted once.
      const ids = await seed('close', 5)
      await until(() => Boolean(batch()) && ticks().length === 5, 6000)
      const title = batch()?.querySelector('.chief-card-title')?.textContent ?? ''
      await check(
        'five closes from the chief are one batch card, "Close 5 sessions", not five cards',
        Boolean(batch()) && /^Close 5 sessions$/.test(title) && singles().length === 0,
        `${title} | singles ${singles().length}`
      )
      await check(
        'Waiting on you counts the batch once',
        waiting() === others() + 1 && singles().length === 0,
        `count ${waiting()}, others ${others()}`
      )
      {
        // The queue shows the same batch as one row, not five.
        await ctx.goTo('queue')
        await until(() => Boolean($('[data-queue-list]')), 4000)
        const rowTitles = $$('[data-queue-row]').map((r) => r.textContent ?? '')
        const batchRows = rowTitles.filter((t) => /Close 5 sessions/.test(t)).length
        const singleRows = rowTitles.filter(
          (t) => /Batch session \d/.test(t) && !/Close 5 sessions/.test(t)
        ).length
        await check(
          'the queue shows the batch as one row, not a row per card',
          batchRows === 1 && singleRows === 0,
          `${batchRows} batch rows, ${singleRows} single rows`
        )
        await ctx.goTo('chief')
        await until(() => Boolean(batch()) && ticks().length === 5, 4000)
      }
      await check(
        'it lists each session with a ticked box, and one filled button "Close 5"',
        ticks().length === 5 &&
          ticks().every((t) => t.checked) &&
          /^Close 5$/.test(go()?.textContent?.trim() ?? '') &&
          batch()?.querySelectorAll('.cr-button--filled').length === 1,
        `${ticks().length} ticks, ${go()?.textContent}`
      )

      // Untick one: the button follows.
      const left = ticks()[2]
      const leftId = left?.closest('[data-chief-batch-row]')?.getAttribute('data-chief-batch-row')
      await click(left ?? null)
      await until(() => /^Close 4$/.test(go()?.textContent?.trim() ?? ''), 2000)
      await check(
        'unticking a row makes the button "Close 4"',
        /^Close 4$/.test(go()?.textContent?.trim() ?? ''),
        go()?.textContent ?? 'no button'
      )

      // Run it: four events, ticks, the unticked one left as a single card.
      await click(go())
      await until(() => Boolean(runCard()), 15000)
      await wait(300)
      const events = (await api.invoke<Ev[]>('events:day', today())).filter(
        (e) => e.type === 'proposal.ran' && e.proposalId && ids.includes(e.proposalId)
      )
      await check(
        'Close 4 runs the four ticked cards through main: four proposal.ran events',
        events.length === 4 && !events.some((e) => e.proposalId === leftId),
        `${events.length} events`
      )
      const marks = $$('[data-chief-batch-mark="ok"]')
      await check(
        'each ticked row is marked ✓ on the card',
        marks.length === 4 && /Closed 4 sessions/.test(runCard()?.textContent ?? ''),
        `${marks.length} marks | ${runCard()?.querySelector('.chief-card-title')?.textContent}`
      )
      const props = await api.invoke<Prop[]>('proposals:list')
      await until(() => singles().length === 1, 3000)
      await check(
        'the unticked one is still open, as a single card',
        singles().length === 1 &&
          singles()[0].getAttribute('data-chief-proposal-row') === leftId &&
          props.find((p) => p.id === leftId)?.state === 'open',
        `${singles().length} singles`
      )
      await check(
        'Waiting on you now counts that one card',
        waiting() === others() + 1,
        `count ${waiting()}, others ${others()}`
      )
      await click($('[data-chief-batch-dismiss]'))
      await until(() => !runCard(), 2000)
      await check('Dismiss clears the finished card', !runCard())

      // Show as single cards splits a batch.
      await reset()
      await seed('close', 5)
      await until(() => Boolean(batch()) && ticks().length === 5, 6000)
      // The sidebar can redraw while a late card arrives and close the menu: open it again.
      for (let i = 0; i < 3 && batch(); i++) {
        await click(batch()?.querySelector('.overflow-menu-button') ?? null)
        await until(() => Boolean(byText('.overflow-menu-item', 'Show as single cards')), 1500)
        await click(byText('.overflow-menu-item', 'Show as single cards'))
        await until(() => !batch(), 1500)
      }
      await until(() => singles().length === 5, 3000)
      await check(
        '"Show as single cards" turns it into five cards, counted five',
        !batch() && singles().length === 5 && waiting() === others() + 5,
        `${singles().length} singles, count ${waiting()}`
      )

      // Two stay single; a long batch folds after eight rows.
      await reset()
      await seed('close', 2)
      await until(() => singles().length === 2, 4000)
      await check('two closes stay two cards', !batch() && singles().length === 2)
      await reset()
      await seed('close', 10)
      await until(() => /^Show all 10$/.test($('[data-chief-batch-more]')?.textContent ?? ''), 6000)
      const shown = $$('[data-chief-batch-row]').length
      const more = $('[data-chief-batch-more]')
      await check(
        'ten rows show eight, with "Show all 10"',
        shown === 8 && /^Show all 10$/.test(more?.textContent?.trim() ?? ''),
        `${shown} rows, ${more?.textContent}`
      )
      await click(more)
      await until(() => $$('[data-chief-batch-row]').length === 10, 2000)
      await check('Show all lists all ten', $$('[data-chief-batch-row]').length === 10)

      // Skip all skips every card in it.
      await click($('[data-chief-batch-skip]'))
      await until(() => !batch(), 4000)
      // The card goes as soon as one is left, a moment before that last one is skipped.
      let after: Prop[] = []
      for (let i = 0; i < 20; i++) {
        after = await api.invoke<Prop[]>('proposals:list')
        if (after.every((p) => p.state !== 'open')) break
        await wait(100)
      }
      await check(
        'Skip all skips all ten and the card goes',
        !batch() &&
          after.filter((p) => p.action === 'close' && p.state === 'skipped').length === 10,
        after.map((p) => p.state).join()
      )

      await reset()
      await wait(200)
    }
  }
}
