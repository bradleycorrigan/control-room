// Page checks: the Chief page's queue. One row per session, groups in order,
// the keys, and the design rules (one left edge, three text sizes, no side bars).

import { api, click, key, until, wait, $, $$, type Section } from './helpers'
import type { Harness } from './harness'

type Ev = { type: string; sessionId?: string; proposalId?: string }

export function queue(h: Harness): Section {
  const { ctx, check } = h
  const ID = 'fixture-rec-idle'
  const today = (): string => {
    const d = new Date()
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  }
  const events = (): Promise<Ev[]> => api.invoke<Ev[]>('events:day', today())
  const count = async (type: string): Promise<number> =>
    (await events()).filter((e) => e.type === type).length
  const rows = (): HTMLElement[] => $$<HTMLElement>('[data-queue-row]')
  const row = (k: string): HTMLElement | null => $(`[data-queue-row="${k}"]`)
  const selected = (): string | null =>
    $('[data-queue-row][aria-current="true"]')?.getAttribute('data-queue-row') ?? null
  const rank = ['asks', 'review', 'failed', 'draft', 'plan']
  return {
    name: 'Queue view',
    run: async () => {
      await api.invoke('settings:set', { chiefProposals: true })
      await api.invoke('dev:proposals-reset')
      await ctx.goTo('queue')
      await until(() => Boolean($('[data-queue-list]')), 4000)
      await check(
        'the Chief page opens on the queue, with Queue and Chat in its header',
        Boolean($('[data-chief-view="queue"]')) &&
          $$('[role="tab"]').some((t) => t.textContent?.trim() === 'Chat'),
        document.body.textContent?.slice(0, 80) ?? ''
      )
      window.dispatchEvent(new Event('focus'))
      await until(() => Boolean(row(ID)), 8000)
      {
        // The title bar's "N need you" and the queue's Needs you are the same rows.
        await wait(300)
        const bar = Number($('[data-titlebar-need]')?.getAttribute('data-count') ?? -1)
        const listed = $$('[data-queue-group="needs"] [data-queue-row]').length
        await check(
          'the title bar counts the same rows as the queue’s Needs you',
          bar === listed && bar > 0,
          `title bar ${bar}, queue ${listed}`
        )
      }

      // The Idle session finishes with changes, replies in a thread and gets a ship card.
      await api.invoke('dev:fake-claude', ID, true)
      await api.invoke('delivery:send', ID, 'say hello')
      await api.invoke('dev:chief-mcp', 'tools/call', {
        name: 'ship',
        arguments: { session: 'Idle session' }
      })
      const card = await api.invoke<{ id: string } | null>('proposals:add', {
        action: 'ask',
        target: 'queue-card',
        title: 'Queue card',
        what: 'a check',
        payload: 'A question for the chief',
        reason: 'for the queue check',
        covers: []
      })
      await until(
        () => row(card?.id ?? 'none') !== null && row(ID)?.dataset.kind !== undefined,
        8000
      )
      await wait(800)
      const keys = rows().map((r) => r.dataset.queueRow)
      await check(
        'a session with a reply, work to review and a card is one row',
        keys.filter((k) => k === ID).length === 1 && new Set(keys).size === keys.length,
        keys.join(', ')
      )
      const groups = $$<HTMLElement>('[data-queue-group]').map((g) => g.dataset.queueGroup)
      const order = ['needs', 'running', 'snoozed', 'done']
      await check(
        'groups run Needs you, then Running, then Done today',
        groups.join() === order.filter((g) => groups.includes(g)).join() && groups[0] === 'needs',
        groups.join(', ')
      )
      const kinds = $$<HTMLElement>('[data-queue-group="needs"] [data-queue-row]').map(
        (r) => r.dataset.kind ?? ''
      )
      await check(
        'Needs you sorts asks, then to review, then failed, then drafts and plan',
        kinds.length >= 3 &&
          kinds.every((k, i) => i === 0 || rank.indexOf(kinds[i - 1]) <= rank.indexOf(k)),
        kinds.join(', ')
      )
      const running = $$<HTMLElement>('[data-queue-group="running"] [data-queue-row]')
      await check(
        'running rows are dimmed and have no spinner',
        running.length > 0 &&
          running.every(
            (r) =>
              Number(getComputedStyle(r).opacity) < 1 &&
              !r.querySelector('[data-shape="spinner"], .status-dot-working')
          ),
        `${running.length} running`
      )

      // The grid: one left edge for names, three text levels, no bars.
      const names = rows().map((r) =>
        Math.round(r.querySelector('.queue-name')!.getBoundingClientRect().left)
      )
      await check(
        "every row's name starts at the same x",
        names.length > 2 && new Set(names).size === 1,
        names.join(',')
      )
      const sizes = (r: HTMLElement): string[] => [
        ...new Set(
          [...r.querySelectorAll<HTMLElement>('*')]
            .filter((e) => [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent?.trim()))
            .map((e) => getComputedStyle(e).fontSize)
        )
      ]
      const idle = rows().filter((r) => r.getAttribute('aria-current') !== 'true')
      const most = Math.max(...idle.map((r) => sizes(r).length))
      await check('a row uses at most three font sizes', most <= 3, String(most))
      const bars = rows().filter((r) => {
        const s = getComputedStyle(r)
        return parseFloat(s.borderLeftWidth) > 1 || s.boxShadow.includes('inset')
      })
      await check(
        'no row has a bar down its left side',
        bars.length === 0,
        bars.map((r) => r.dataset.queueRow).join(',')
      )
      await check(
        'at most one filled button in the view',
        $$('[data-chief-screen] .cr-button--filled').length <= 1,
        String($$('[data-chief-screen] .cr-button--filled').length)
      )

      // J / K move; Enter opens the review sheet; Escape comes back to the same row.
      const first = selected()
      await key('j')
      const second = selected()
      await key('k')
      await check(
        'J moves the selection down and K moves it back',
        Boolean(first) && Boolean(second) && first !== second && selected() === first,
        `${first} ${second} ${selected()}`
      )
      await check(
        'the selected row shows its primary action with its key',
        $$('[data-queue-primary]').length === 1 && Boolean($('[data-queue-primary] .cr-key')),
        $('[data-queue-primary]')?.textContent ?? 'none'
      )
      await click(row(ID)?.querySelector('.queue-name') ?? null)
      await check('clicking a row selects it', selected() === ID, String(selected()))
      await key('Enter')
      await until(() => Boolean($('[data-session-sheet]')), 4000)
      await check(
        'Enter on a session with changes opens its review sheet',
        Boolean($('[data-session-sheet]')),
        document.body.textContent?.slice(0, 60) ?? ''
      )
      await key('Escape')
      await until(() => !$('[data-session-sheet]'), 3000)
      await check(
        'Escape returns to the queue with the same row selected',
        !$('[data-session-sheet]') && selected() === ID,
        String(selected())
      )

      // E skips a card, Z brings it back.
      const cardId = card?.id ?? ''
      await click(row(cardId)?.querySelector('.queue-name') ?? null)
      const skippedBefore = await count('proposal.skipped')
      const reopenedBefore = await count('proposal.reopened')
      await key('e')
      await until(() => !row(cardId), 3000)
      await check(
        'E on a card row skips it',
        !row(cardId) && (await count('proposal.skipped')) === skippedBefore + 1,
        `${await count('proposal.skipped')} skipped`
      )
      await key('z')
      await until(() => Boolean(row(cardId)), 4000)
      await check(
        'Z brings the card back',
        Boolean(row(cardId)) && (await count('proposal.reopened')) === reopenedBefore + 1,
        `${await count('proposal.reopened')} reopened`
      )

      // S puts a row aside for an hour; Z brings it back.
      await click(row(cardId)?.querySelector('.queue-name') ?? null)
      const snoozedBefore = await count('you.snoozed')
      await key('s')
      await until(() => !$(`[data-queue-group="needs"] [data-queue-row="${cardId}"]`), 3000)
      await click($('[data-queue-filter="snoozed"]'))
      await until(
        () => Boolean($(`[data-queue-group="snoozed"] [data-queue-row="${cardId}"]`)),
        3000
      )
      await check(
        'S hides a row from Needs you and lists it under Snoozed',
        Boolean($(`[data-queue-group="snoozed"] [data-queue-row="${cardId}"]`)) &&
          (await count('you.snoozed')) === snoozedBefore + 1,
        `${await count('you.snoozed')} snoozed events`
      )
      await click($('[data-queue-filter="snoozed"]'))
      await key('z')
      await until(() => Boolean($(`[data-queue-group="needs"] [data-queue-row="${cardId}"]`)), 4000)
      await check(
        'Z brings a snoozed row back to Needs you',
        Boolean($(`[data-queue-group="needs"] [data-queue-row="${cardId}"]`)),
        rows()
          .map((r) => r.dataset.queueRow)
          .join(',')
      )

      // The chat is still there.
      await click($$('[role="tab"]').find((t) => t.textContent?.trim() === 'Chat') ?? null)
      await until(() => Boolean($('[data-chief-view="chat"]')), 3000)
      await check(
        'the Chat view is one tap away',
        Boolean($('[data-chief-view="chat"]')) && Boolean($('[data-chief-session-chat]')),
        document.body.textContent?.slice(0, 60) ?? ''
      )
      await click($$('[role="tab"]').find((t) => t.textContent?.trim() === 'Queue') ?? null)
      await until(() => Boolean($('[data-queue-list]')), 3000)
      await api.invoke('dev:proposals-reset')
    }
  }
}
