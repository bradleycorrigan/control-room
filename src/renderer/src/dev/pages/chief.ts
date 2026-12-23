// Page checks: chief.

import {
  api,
  wait,
  click,
  key,
  typeText,
  until,
  byText,
  $,
  $$,
  stopped,
  type Section
} from './helpers'
import type { Harness } from './harness'

export function sessionCoordinator(h: Harness): Section {
  const { ctx, check } = h
  // ---- The chief as a real agent: its tab, its tools, its events, delivery ----
  return {
    name: 'Session coordinator',
    run: async () => {
      type Live = {
        key: string
        claudeSessionId: string | null
        record: { id: string; title: string } | null
      }
      type Status = {
        state: string
        claudeSessionId: string | null
        paneId: string | null
        model: string
      }
      type Rpc = {
        status: number
        body: { result?: { content?: { text: string }[]; isError?: boolean } } | null
      }
      const call = async (
        name: string,
        args: object = {}
      ): Promise<{ text: string; error: boolean }> => {
        const r = await api.invoke<Rpc>('dev:chief-mcp', 'tools/call', { name, arguments: args })
        return {
          text: r.body?.result?.content?.map((c) => c.text).join('\n') ?? '',
          error: r.body?.result?.isError === true
        }
      }
      const proposalList = (): Promise<Array<Record<string, unknown>>> =>
        api.invoke('proposals:list')
      // The fixture keeps the chief's proposals off; this section needs the cards.
      await api.invoke('settings:set', { chiefProposals: true })
      await api.invoke('dev:proposals-reset')

      // The tab: Chief replaces Review, and opening it starts the session.
      await ctx.goTo('chief')
      const labels = $$<HTMLElement>('[aria-label="Primary view"] button').map(
        (b) => b.textContent?.trim() ?? ''
      )
      await check(
        'the nav has a Chief tab and no Review tab',
        labels.includes('Chief') && !labels.some((l) => l.startsWith('Review')),
        labels.join(',')
      )
      let status = await api.invoke<Status>('chief:status')
      await until(() => Boolean($('[data-chief-session-chat] .cr-chat-input')), 15000)
      status = await api.invoke<Status>('chief:status')
      await check(
        'the Chief tab shows the chief session as a chat with a message box, on Opus',
        Boolean($('[data-chief-session-chat] .cr-chat-input')) &&
          status.state === 'running' &&
          status.model === 'opus' &&
          Boolean(status.claudeSessionId),
        JSON.stringify(status)
      )
      const chiefId = status.claudeSessionId as string

      // Typing in the tab reaches the session, and its reply shows in the chat.
      const box = $<HTMLTextAreaElement>('[data-chief-session-chat] .cr-chat-input')
      await click(box)
      await typeText('hello chief')
      await key('Enter')
      await check(
        'what you type in the tab lands in the chief session and it answers',
        await until(
          () =>
            /Fixture chief: .*You asked: hello chief/.test(
              $('[data-chief-session-chat]')?.textContent ?? ''
            ),
          10000
        ),
        $('[data-chief-session-chat]')?.textContent?.slice(-200) ?? ''
      )

      // Hidden everywhere else.
      const all = await api.invoke<Live[]>('sessions:list')
      await check(
        'the chief session is not in the session list',
        !all.some((s) => s.claudeSessionId === chiefId),
        all.map((s) => s.claudeSessionId).join(',')
      )
      await ctx.goTo('sessions')
      await wait(400)
      await check(
        'it is not in the Sessions screen either',
        !/Chief/.test(
          $$('.sessions-row, [data-session-row]')
            .map((r) => r.textContent)
            .join('|')
        ) && !($('main, .app-main')?.textContent ?? '').includes(chiefId)
      )
      await ctx.goTo('chief')

      // The MCP server, over real HTTP with the launch's token.
      const noAuth = await api.invoke<Rpc>('dev:chief-mcp', 'tools/list', {}, false)
      await check(
        'the MCP server refuses a wrong token',
        noAuth.status === 401,
        String(noAuth.status)
      )
      const tools = await api.invoke<{ body: { result: { tools: { name: string }[] } } }>(
        'dev:chief-mcp',
        'tools/list',
        {}
      )
      const names = tools.body.result.tools.map((t) => t.name)
      await check(
        'it lists the read, watch and write tools',
        [
          'list_sessions',
          'read_session',
          'session_changes',
          'pr_status',
          'today',
          'tickets',
          'recent_events',
          'watch',
          'send_to_session',
          'answer_question',
          'start_session',
          'merge_prs',
          'ship',
          'clean_up',
          'make_ticket',
          'nudge',
          'close_session'
        ].every((n) => names.includes(n)),
        names.join(',')
      )
      const listed = await call('list_sessions')
      await check(
        'list_sessions answers with the fixture sessions, their status and what they need',
        /Working session/.test(listed.text) &&
          /Waiting session/.test(listed.text) &&
          /needs_attention/.test(listed.text) &&
          !listed.text.includes(chiefId),
        listed.text.slice(0, 200)
      )
      const read = await call('read_session', { session: 'Idle session', messages: 3 })
      await check(
        'read_session returns the conversation of one session',
        read.text.length > 20 && !read.error,
        read.text.slice(0, 200)
      )
      const changes = await call('session_changes', { session: 'Idle session' })
      await check(
        'session_changes lists changed files',
        /README\.md/.test(changes.text),
        changes.text.slice(0, 200)
      )
      const tdy = await call('today')
      const tix = await call('tickets')
      const evs = await call('recent_events')
      const prs = await call('pr_status')
      await check(
        'today, tickets, recent_events and pr_status answer',
        [tdy, tix, evs, prs].every((r) => !r.error && r.text.length > 0),
        [tdy, tix, evs, prs].map((r) => r.text.slice(0, 40)).join(' | ')
      )
      const unknown = await call('read_session', { session: 'no such thing' })
      await check(
        'an unknown session is an error the model can read',
        unknown.error && /No session matches/.test(unknown.text),
        unknown.text
      )

      // Write tools never act: each makes a card and says so.
      const sentBefore = ((await api.invoke('dev:ipc-log')) as Array<{ channel: string }>).filter(
        (e) => e.channel === 'delivery:send' || e.channel === 'sessions:continueWith'
      ).length
      const prop = await call('send_to_session', {
        session: 'Working session',
        text: 'say hello',
        reason: 'A check'
      })
      await check(
        'a write tool says it only proposed',
        /waiting for the user/.test(prop.text) && !prop.error,
        prop.text
      )
      const nudged = await call('nudge', { session: 'Done session', text: 'still there?' })
      await check(
        'nudging a session that finished and waits for you is refused',
        nudged.error && /waits for the user/.test(nudged.text),
        `${nudged.text} | ${listed.text.slice(listed.text.indexOf('Done session') - 60, listed.text.indexOf('Done session') + 260)}`
      )
      const ok = await call('nudge', { session: 'Working session' })
      const closed = await call('close_session', { session: 'Errored session' })
      const started = await call('start_session', {
        project: 'fixture-project',
        prompt:
          'Investigate this alert from Slack: https://example.slack.com/archives/C000/p1234567890123456 . It says the retry job flakes about once an hour. Read the last three runs, find the common cause, and tell me whether the fix is in the job or in the test. Keep it to a short summary.',
        title: 'Retry look'
      })
      const ticket = await call('make_ticket', {
        title: 'Retry flakes',
        description: 'It flakes',
        session: 'Working session'
      })
      const shipped = await call('ship', { session: 'Idle session' })
      const cleaned = await call('clean_up', { session: 'Errored session' })
      const answered = await call('answer_question', {
        session: 'Waiting session',
        answer: 'Yes'
      })
      await check(
        'every write tool makes a proposal',
        [ok, closed, started, ticket, shipped, cleaned, answered].every(
          (r) => /Proposed/.test(r.text) && !r.error
        ),
        [ok, closed, started, ticket, shipped, cleaned, answered]
          .map((r) => r.text.slice(0, 50))
          .join(' | ')
      )
      const props = await proposalList()
      const actions = props.map((p) => p.action as string)
      await check(
        'they are open proposals of the right kinds, none sent',
        ['send', 'nudge', 'close', 'start', 'ticket', 'ship', 'clean-up', 'reply'].every((a) =>
          actions.includes(a)
        ) && props.every((p) => p.state === 'open'),
        actions.join(',')
      )
      const sentAfter = ((await api.invoke('dev:ipc-log')) as Array<{ channel: string }>).filter(
        (e) => e.channel === 'delivery:send' || e.channel === 'sessions:continueWith'
      ).length
      await check('nothing was sent to any session by the tools', sentAfter === sentBefore)
      await check(
        'no proposal nudges a session whose turn it is',
        !props.some(
          (p) =>
            p.action === 'nudge' &&
            ['fixture-rec-idle', 'fixture-rec-done', 'fixture-rec-ready'].includes(
              p.sessionId as string
            )
        )
      )

      // The sidebar's cards: the name in full, the draft in a quote, one row of buttons.
      await ctx.goTo('chief')
      await until(() => $$('[data-chief-proposal-row]').length >= 8, 6000)
      const cards = $$<HTMLElement>('[data-chief-proposal-row]')
      const rect = (el: Element | null): DOMRect => (el ?? document.body).getBoundingClientRect()
      const overlaps = (a: DOMRect, b: DOMRect): boolean =>
        a.left < b.right - 1 && a.right > b.left + 1 && a.top < b.bottom - 1 && a.bottom > b.top + 1
      const sideW = rect($('.chief-sidebar')).width
      await check(
        'the Chief sidebar opens wide enough for cards: about 320px',
        sideW >= 300 && sideW <= 340,
        `${Math.round(sideW)}px`
      )
      const badTitle: string[] = []
      for (const c of cards) {
        const t = c.querySelector<HTMLElement>('.chief-card-title')
        const tr = rect(t)
        const clipped =
          !t || t.scrollWidth > t.clientWidth + 1 || t.scrollHeight > t.clientHeight + 1
        const covered = [...c.querySelectorAll('button')].some(
          (b) => !b.classList.contains('chief-card-title') && overlaps(rect(b), tr)
        )
        if (clipped || covered || getComputedStyle(t as Element).textOverflow === 'ellipsis')
          badTitle.push(
            `${t?.textContent ?? 'no title'}${clipped ? ' clipped' : ''}${covered ? ' covered' : ''}`
          )
      }
      await check(
        'every card shows its session name in full, with no button over it',
        badTitle.length === 0,
        badTitle.join(' | ')
      )
      {
        const headEl = $('[data-sidebar-section="chief-waiting"] .projects-rail-title')
        const headLeft = rect(headEl).left
        const lefts = cards.map((c) => rect(c).left)
        const ctxBelow = cards.every((c) => {
          const t = c.querySelector('.chief-card-title')
          const x = c.querySelector('.chief-message-time')
          return !x || rect(x).top >= rect(t).bottom - 1
        })
        await check(
          'section caption and cards share one left edge (within 1px), and the context sits under the name',
          Boolean(headEl) &&
            cards.length > 0 &&
            lefts.every((l) => Math.abs(l - headLeft) <= 1) &&
            ctxBelow,
          `caption ${headLeft}, cards ${lefts.join(',')}, context below ${ctxBelow}`
        )
        const c0 = cards[0]
        const fs = (el: Element | null): string => {
          const cs = getComputedStyle(el ?? document.body)
          return `${cs.fontSize}/${cs.fontWeight}`
        }
        const lv = [
          fs(c0.querySelector('.chief-card-title')),
          fs(c0.querySelector('.chief-message-time')),
          fs(c0.querySelector('.chief-quote'))
        ]
        await check(
          'three text levels in a card: name 13px/600, context 12px, quote 13px regular',
          lv[0] === '13px/600' && lv[1].startsWith('12px/') && lv[2] === '13px/400',
          lv.join(' ')
        )
      }
      await check(
        'every card has its words in a quote block, in a bordered box',
        cards.every(
          (c) =>
            Boolean(c.querySelector('.chief-quote')) &&
            getComputedStyle(c).borderTopWidth === '1px' &&
            parseFloat(getComputedStyle(c).borderRadius) >= 9
        ),
        cards.map((c) => (c.querySelector('.chief-quote') ? 'q' : 'none')).join(',')
      )
      const badRow: string[] = []
      for (const c of cards) {
        const btns = [...c.querySelectorAll<HTMLElement>('.chief-actions .cr-button')]
        const tops = btns.map((b) => Math.round(rect(b).top))
        const textBottom = Math.max(
          ...[...c.querySelectorAll('.chief-quote, .chief-reason, .chief-quote-more')].map(
            (e) => rect(e).bottom
          )
        )
        const oneRow = btns.length >= 3 && tops.every((x) => Math.abs(x - tops[0]) <= 1)
        const below = btns.every((b) => rect(b).top >= textBottom - 1)
        const inside = btns.every((b) => rect(b).right <= rect(c).right - 8)
        if (!oneRow || !below || !inside)
          badRow.push(
            `${c.getAttribute('data-chief-action')}[${tops.join('/')} ${oneRow} ${below} ${inside}]`
          )
      }
      await check(
        'each card has one row of buttons below its text, inside the card',
        badRow.length === 0,
        badRow.join(' | ')
      )
      const wide = cards.filter((c) => {
        const cr = rect(c)
        return (
          c.scrollWidth > c.clientWidth + 1 ||
          [...c.querySelectorAll('*')].some((e) => rect(e).right > cr.right + 1)
        )
      })
      await check(
        'no card overflows sideways, whatever the draft holds',
        wide.length === 0,
        wide.map((c) => c.getAttribute('data-chief-action')).join(',')
      )
      const startCard = $<HTMLElement>('[data-chief-proposal-row][data-chief-action="start"]')
      const quoteText = startCard?.querySelector('.chief-quote')?.textContent ?? ''
      await check(
        'a web address in a draft is short link text, not the raw run of characters',
        Boolean(startCard?.querySelector('[data-chief-quote-link]')) &&
          !/https?:\/\//.test(quoteText) &&
          /slack\.com/.test(quoteText),
        quoteText.slice(0, 100)
      )
      // Four lines of text plus the quote's own top and bottom padding.
      const quotePad = (el: Element | null): number => {
        if (!el) return 0
        const cs = getComputedStyle(el)
        return parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom)
      }
      const more = startCard?.querySelector<HTMLElement>('[data-chief-quote-more]') ?? null
      const qh = rect(startCard?.querySelector('.chief-quote') ?? null).height
      await check(
        'a long draft stops at four lines with a …more that opens it',
        Boolean(more) && qh <= 4 * 21 + quotePad(startCard?.querySelector('.chief-quote') ?? null),
        `${Math.round(qh)}px, more ${Boolean(more)}`
      )
      await click(more)
      await check(
        '…more shows the whole draft',
        await until(
          () => rect(startCard?.querySelector('.chief-quote') ?? null).height > qh + 10,
          1500
        )
      )
      await click(startCard?.querySelector('[data-chief-quote-more]') ?? null)
      // Every action is on the card: in the row, or in the ⋯ at its end.
      const reach = async (c: HTMLElement, label: string): Promise<boolean> => {
        const inRow = [...c.querySelectorAll('button')].some((b) => b.textContent?.trim() === label)
        if (inRow) return true
        const menu = c.querySelector('.overflow-menu-button')
        if (!menu) return false
        await click(menu)
        await until(() => Boolean(byText('.overflow-menu-item', label)), 1000)
        const found = Boolean(byText('.overflow-menu-item', label))
        await key('Escape')
        return found
      }
      const shipCard = $<HTMLElement>('[data-chief-proposal-row][data-chief-action="ship"]')
      const reachable: string[] = []
      for (const l of ['Ship', 'Edit', 'Skip', 'Review first', 'Open session'])
        if (shipCard && !(await reach(shipCard, l))) reachable.push(l)
      await check(
        'a ship card has Ship, Edit, Skip, See changes and Open session on it',
        reachable.length === 0 && Boolean(shipCard),
        `missing: ${reachable.join(',')}`
      )
      const nudgeCard = $<HTMLElement>('[data-chief-proposal-row][data-chief-action="nudge"]')
      await check(
        'a nudge card has Close session and Open session on it',
        Boolean(nudgeCard) &&
          (await reach(nudgeCard as HTMLElement, 'Close session')) &&
          (await reach(nudgeCard as HTMLElement, 'Open session'))
      )
      await check(
        'every card with a session has its name as a link that opens it',
        cards
          .filter((c) => c.getAttribute('data-chief-action') !== 'start')
          .every((c) => Boolean(c.querySelector('[data-chief-title-link]')))
      )
      // Edit opens the draft in the card itself.
      await click(shipCard?.querySelector('[data-chief-proposal-edit-open]') ?? null)
      await until(() => Boolean(shipCard?.querySelector('[data-chief-proposal-edit]')), 2000)
      await check(
        'Edit opens the draft in a box inside the card, with Save and Cancel',
        Boolean(shipCard?.querySelector('[data-chief-proposal-edit]')) &&
          Boolean(shipCard?.querySelector('[data-chief-proposal-save]')) &&
          !$('[data-chief-detail]'),
        shipCard?.textContent?.slice(0, 80) ?? 'no card'
      )
      await click(byText('[data-chief-proposal-row] button', 'Cancel'))
      // Skip on a card removes it.
      const skipCard = $<HTMLElement>('[data-chief-proposal-row][data-chief-action="clean-up"]')
      const skipId = skipCard?.getAttribute('data-chief-proposal-row')
      await click(skipCard?.querySelector('[data-chief-skip]') ?? null)
      await check(
        'Skip on a card removes it',
        await until(() => !$(`[data-chief-proposal-row="${skipId}"]`), 3000),
        String(skipId)
      )
      // The primary action works from the card: Send delivers to the session and the card goes.
      const sendCard = $<HTMLElement>('[data-chief-proposal-row][data-chief-action="send"]')
      const sendId = sendCard?.getAttribute('data-chief-proposal-row')
      await api.invoke('dev:fake-claude', 'fixture-rec-working', true)
      await click(sendCard?.querySelector('[data-chief-approve]') ?? null)
      await check(
        'the primary button on a card does the action: the card leaves',
        await until(() => !$(`[data-chief-proposal-row="${sendId}"]`), 6000),
        `${sendId}: ${$(`[data-chief-proposal-row="${sendId}"]`)?.textContent ?? 'gone'}`
      )
      await api.invoke('dev:fake-claude', 'fixture-rec-working', false)
      await check(
        'the side panel has a To review section in place of the old tab',
        Boolean($('[data-sidebar-section="chief-review"]'))
      )
      await api.invoke('dev:proposals-reset')

      // Events: nothing for an unwatched finish; a note for a watched one.
      const noteCount = async (): Promise<number> => {
        const t = await api.invoke<{ entries?: { kind: string; text: string }[] } | null>(
          'chat:transcript',
          chiefId
        )
        return (t?.entries ?? []).filter(
          // Notes from the app read as app notes in the chat, not as your messages.
          (e) => e.kind === 'app' && e.text.startsWith('[Control Room]')
        ).length
      }
      // The app's note about the card tapped above goes in first, batched, so
      // it can land late under load: count once the number has stopped moving.
      let before = await noteCount()
      for (let i = 0; i < 8; i++) {
        await wait(1500)
        const n = await noteCount()
        if (n === before && i > 0) break
        before = n
      }
      await api.invoke('dev:chief-event', {
        kind: 'finished',
        title: 'Working session',
        detail: 'done a thing',
        sessionId: 'fixture-rec-working'
      })
      await wait(4500)
      {
        const after = await noteCount()
        await check(
          'an unwatched finish sends the chief nothing',
          after === before,
          `${before} notes before, ${after} after`
        )
      }
      const watched = await call('watch', { session: 'Idle session', event: 'finished' })
      await check('watch says it is watching', /Watching/.test(watched.text), watched.text)
      await api.invoke('dev:chief-event', {
        kind: 'finished',
        title: 'Idle session',
        detail: 'all done',
        sessionId: 'fixture-rec-idle'
      })
      let gotNote = false
      for (let i = 0; i < 80 && !gotNote; i++) {
        gotNote = (await noteCount()) > before
        if (!gotNote) await wait(250)
      }
      await check(
        'a watched session finishing sends the chief a short note',
        gotNote,
        String(await noteCount())
      )

      // Delivery: states for a live session, a reason for a stopped one.
      type D = { state: string; reason?: string; canResume?: boolean }
      const stopped = await api.invoke<D>('delivery:send', 'fixture-rec-stopped', 'are you there')
      await check(
        'a send to a stopped session says it could not deliver, why, and offers Resume',
        stopped.state === 'failed' &&
          /session stopped/.test(stopped.reason ?? '') &&
          stopped.canResume === true,
        JSON.stringify(stopped)
      )
      await api.invoke('dev:fake-claude', 'fixture-rec-done', true)
      const sent = await api.invoke<D>('delivery:send', 'fixture-rec-done', 'say hello')
      await check(
        'a send to a live session is delivered, seen in its transcript',
        sent.state === 'delivered' || sent.state === 'replied',
        JSON.stringify(sent)
      )
      await ctx.goTo('chief')
      // The sidebar card shows the reply in its quote, with Reply and Open session.
      await until(() => Boolean($('[data-chief-thread-row="fixture-rec-done"]')), 20000)
      const threadCard = (id: string): HTMLElement | null => $(`[data-chief-thread-row="${id}"]`)
      await until(
        () => /Fixture heard: say hello/.test(threadCard('fixture-rec-done')?.textContent ?? ''),
        20000
      )
      await check(
        'its reply comes back on the thread card, with Reply and Open session',
        /Fixture heard: say hello/.test(threadCard('fixture-rec-done')?.textContent ?? '') &&
          Boolean(threadCard('fixture-rec-done')?.querySelector('[data-chief-thread-reply]')) &&
          Boolean(threadCard('fixture-rec-done')?.querySelector('.chief-quote')),
        threadCard('fixture-rec-done')?.textContent?.slice(0, 200) ?? 'no card'
      )
      await click(
        threadCard('fixture-rec-done')?.querySelector('[data-chief-thread-reply]') ?? null
      )
      await until(() => Boolean($('[data-chief-thread-input]')), 1500)
      await check(
        'Reply opens a box inside the thread card',
        Boolean(threadCard('fixture-rec-done')?.querySelector('[data-chief-thread-input]'))
      )
      await click(byText('[data-chief-thread-row] button', 'Cancel'))
      const stoppedRow = threadCard('fixture-rec-stopped')
      await check(
        'a failed thread card has Resume and send as its primary button',
        /Resume and send/.test(stoppedRow?.querySelector('.cr-button--filled')?.textContent ?? ''),
        stoppedRow?.textContent ?? 'no card'
      )
      await check(
        'a thread card has Open session',
        (Boolean(stoppedRow) &&
          [...stoppedRow!.querySelectorAll('button')].some(
            (b) => b.textContent?.trim() === 'Open session'
          )) ||
          Boolean(stoppedRow?.querySelector('.overflow-menu-button'))
      )
      // A thread whose session no longer exists is one quiet row with a Dismiss ×.
      await api.invoke('delivery:send', 'no-such-session', 'hello?')
      await until(() => threadCard('no-such-session')?.hasAttribute('data-dead') === true, 6000)
      const goneRow = threadCard('no-such-session')
      const goneButtons = [...(goneRow?.querySelectorAll('button') ?? [])].map(
        (x) => x.getAttribute('aria-label') ?? x.textContent?.trim() ?? ''
      )
      await check(
        'a thread with a deleted session is one dimmed row: "Undeliverable: session deleted", no quote, only Dismiss',
        Boolean(goneRow) &&
          /Deleted session/.test(goneRow?.textContent ?? '') &&
          /Undeliverable: session deleted/.test(goneRow?.textContent ?? '') &&
          !goneRow?.querySelector('.chief-quote') &&
          goneButtons.length === 1 &&
          goneButtons[0] === 'Dismiss' &&
          rect(goneRow).height < 60,
        `${goneRow?.textContent ?? 'no row'} | ${goneButtons.join(',')}`
      )
      await click(goneRow?.querySelector('[data-chief-thread-dismiss]') ?? null)
      await check(
        'Dismiss removes that thread',
        await until(() => !threadCard('no-such-session'), 3000)
      )
      await api.invoke('dev:fake-claude', 'fixture-rec-done', false)

      // One chief everywhere: the docked/⌘K ask goes to the same session.
      const reply = await api.invoke<{ text: string } | null>('chief:ask', 'status please')
      await check(
        'asking the chief from anywhere goes to the one session and returns its reply',
        /Fixture chief: .*You asked: status please/.test(reply?.text ?? ''),
        reply?.text ?? 'null'
      )

      // Restart keeps the conversation.
      const again = await api.invoke<Status>('chief:restart')
      let after = await api.invoke<Status>('chief:status')
      for (let i = 0; i < 40 && after.state !== 'running'; i++) {
        await wait(250)
        after = await api.invoke<Status>('chief:status')
      }
      await check(
        'Restart chief resumes the same session id',
        again.claudeSessionId === chiefId &&
          after.claudeSessionId === chiefId &&
          after.state === 'running',
        JSON.stringify(after)
      )
      await api.invoke('settings:set', { chiefProposals: false })
    }
  }
}

export function chief(h: Harness): Section {
  const { ctx, check } = h
  // ---- Chief: one conversation for every session ----
  return {
    name: 'Chief',
    run: async () => {
      type Row = Record<string, unknown>
      const mk = (over: Row): Row => ({
        kind: 'finished',
        at: Date.now(),
        title: 'Row',
        detail: 'detail',
        sessionKey: null,
        sessionId: null,
        url: null,
        ticketKey: null,
        prNumber: null,
        read: false,
        cleared: false,
        ...over
      })
      const panel = (v: string): HTMLElement | null => $(`[data-chief-panel="${v}"]`)
      const item = (id: string): HTMLElement | null => $(`[data-chief-item="${id}"]`)
      const btn = (id: string, text: string): HTMLElement | undefined =>
        $$<HTMLElement>(`[data-chief-item="${id}"] button`).find(
          (b) => b.textContent?.trim() === text
        )
      const titleCount = (): number =>
        Number($('[data-titlebar-need]')?.getAttribute('data-count') ?? 0)
      const notes = (): string[] =>
        $$('[data-chief-message="note"]').map((n) => n.textContent ?? '')
      const dones = (): string[] => $$('[data-chief-done]').map((n) => n.textContent ?? '')
      // A message to a session counts once its thread says it arrived (or was answered).
      const landed = (id: string): boolean =>
        $$('[data-chief-delivery="' + id + '"] [data-delivery-state]').some((x) =>
          ['delivered', 'replied'].includes(x.getAttribute('data-delivery-state') ?? '')
        )
      const live = (await api.invoke('sessions:list')) as Array<{
        key: string
        record: { id: string; title: string } | null
        tmux: { sessionName: string; paneId: string } | null
      }>
      const by = (title: string): (typeof live)[number] | undefined =>
        live.find((x) => x.record?.title === title)
      const waitingS = by('Waiting session')
      const workingS = by('Working session')
      const erroredS = by('Errored session')
      const readyS = by('Ready session')
      const now = Date.now()
      // Midnight, so "today" and "yesterday" hold whatever hour this runs.
      const startOfToday = new Date(new Date().setHours(0, 0, 0, 0)).getTime()
      const todayAt = (msAgo: number): number => Math.max(now - msAgo, startOfToday + 1000)
      const yesterdayAt = startOfToday - 2 * 3600_000
      // The Ready session needs a changed file to count as ready to ship.
      const readme = await api.invoke<{ ok: boolean; content?: string }>(
        'files:read',
        'fixture-project',
        'fixture-rec-ready',
        'README.md'
      )
      await api.invoke(
        'files:write',
        'fixture-project',
        'fixture-rec-ready',
        'README.md',
        `${readme.content ?? ''}chief check\n`
      )
      await api.invoke('inbox:clearAll')
      // This section checks the slide-in panel; the one docked on Home has its own checks.
      // Proposals have their own section; here the feed shows as it always did.
      await api.invoke('settings:set', { homeChief: false, chiefProposals: false })
      await ctx.goTo('home')
      const prRow = (n: number, id: string, over: Row = {}): Row =>
        mk({
          id,
          kind: 'pr',
          at: todayAt(1000 + n),
          title: `Pull request ${n}`,
          detail: 'Checks passing',
          url: `https://github.com/example/app/pull/${n}`,
          prNumber: n,
          sessionKey: readyS?.key ?? null,
          sessionId: 'fixture-rec-ready',
          prReview: 'approved',
          prChecks: 'passing',
          ...over
        })
      await api.invoke(
        'dev:inbox-seed',
        [
          // Two events for one question: one message.
          mk({
            id: 'chief-q0',
            kind: 'question',
            at: todayAt(9000),
            title: 'Waiting session',
            detail: 'Which colour? (first ask)',
            sessionKey: waitingS?.key ?? null,
            sessionId: waitingS?.record?.id ?? null
          }),
          mk({
            id: 'chief-q',
            kind: 'question',
            at: todayAt(6000),
            title: 'Waiting session',
            detail: 'Which colour?',
            sessionKey: waitingS?.key ?? null,
            sessionId: waitingS?.record?.id ?? null
          }),
          mk({
            id: 'chief-e',
            kind: 'failed',
            at: todayAt(5000),
            title: 'Errored session',
            detail: 'Command failed: dbt build exited with code 1',
            sessionKey: erroredS?.key ?? null,
            sessionId: erroredS?.record?.id ?? null
          }),
          mk({
            id: 'chief-r',
            kind: 'finished',
            at: todayAt(4000),
            title: 'Ready session',
            detail: 'Finished its turn',
            sessionKey: null,
            sessionId: 'fixture-rec-ready'
          }),
          mk({
            id: 'chief-w',
            kind: 'question',
            at: todayAt(3000),
            title: 'Working session',
            detail: 'Should I keep going?',
            sessionKey: workingS?.key ?? null,
            sessionId: workingS?.record?.id ?? null
          }),
          // Four pull requests ready to merge. #1654 has three events.
          prRow(1654, 'chief-pr-a1', { at: todayAt(2400) }),
          prRow(1654, 'chief-pr-a2', { at: todayAt(2300), detail: 'Approved' }),
          prRow(1654, 'chief-pr-a3', { at: todayAt(2200) }),
          prRow(1655, 'chief-pr-b'),
          prRow(1656, 'chief-pr-c'),
          prRow(1659, 'chief-pr-d'),
          // Mine, checks pass, waiting on someone else's approval: nothing for me to do.
          prRow(77, 'chief-pr-mine', { prReview: 'required' }),
          // Not the chief's business: a ticket move and a plain finished turn.
          mk({ id: 'chief-t', kind: 'ticket', title: 'PROJ-1 Thing', detail: 'Moved' }),
          mk({
            id: 'chief-f',
            kind: 'finished',
            title: 'Done session',
            detail: 'Finished its turn',
            sessionKey: by('Done session')?.key ?? null,
            sessionId: by('Done session')?.record?.id ?? null
          }),
          // From yesterday: one nobody dealt with, one that was handled.
          mk({
            id: 'chief-old',
            kind: 'question',
            at: yesterdayAt,
            title: 'Yesterday session',
            detail: 'Yesterday’s question',
            sessionKey: 'yesterday-key',
            sessionId: null
          }),
          mk({
            id: 'chief-old-read',
            kind: 'failed',
            at: yesterdayAt - 1000,
            read: true,
            title: 'Old handled session',
            detail: 'Old and handled',
            sessionKey: 'old-handled-key',
            sessionId: null
          })
        ],
        null
      )
      // A pending Claude question with options, for the Waiting session.
      await api.invoke('dev:seed-prompt', {
        session_id: 'fixture-waiting',
        tool_name: 'AskUserQuestion',
        tool_input: {
          questions: [
            {
              question: 'Which colour?',
              header: 'Colour',
              multiSelect: false,
              options: [{ label: 'Red' }, { label: 'Blue' }]
            }
          ]
        }
      })

      await check('the panel is closed to start', !panel('overlay') && !panel('max'))
      await key('j', ['meta'])
      await check(
        '⌘J opens the panel over the current screen',
        await until(() => Boolean(panel('overlay')), 3000),
        'no panel'
      )
      await until(() => Boolean($('[data-chief-prs="merge"]')), 6000)
      {
        const r = panel('overlay')?.getBoundingClientRect()
        await check(
          'the panel sits at the right edge, under the title bar, about 420px wide',
          Boolean(r) &&
            Math.abs(window.innerWidth - r!.right) <= 16 &&
            r!.top >= 56 &&
            r!.width <= 421 &&
            r!.width >= 380,
          r ? `right ${r.right}, top ${r.top}, width ${r.width}` : 'no panel'
        )
      }
      await key('Escape')
      await check('Escape closes it', await until(() => !panel('overlay'), 2000))
      await click($('[data-titlebar-need]'))
      await check(
        'the title bar button opens it too',
        await until(() => Boolean(panel('overlay')), 3000)
      )
      await until(() => Boolean($('[data-chief-prs="merge"]')), 4000)

      await until(() => Boolean(item('chief-r')), 6000)
      const ids = $$('[data-chief-item]').map((e) => e.getAttribute('data-chief-item'))
      await check(
        'one message per piece of work: two events for one question are one message, and tickets and plain finished turns stay out',
        ids.join('|') === 'chief-q|chief-e|chief-r|chief-w',
        ids.join('|')
      )
      const group = $('[data-chief-prs="merge"]')
      await check(
        'four ready pull requests are one message, with every number, once each',
        $$('[data-chief-prs]').length === 1 &&
          /4 pull requests are ready to merge: #1654, #1655, #1656, #1659\. All checks pass\./.test(
            group?.textContent ?? ''
          ),
        group?.textContent ?? 'no group'
      )
      await check(
        'my own pull request that waits on someone’s approval is not shown',
        !/#77/.test($('.chief-thread')?.textContent ?? '')
      )
      await check(
        'a merge group has Merge all as its main action, Pick which and Open pull requests as quiet links',
        Boolean(group?.querySelector('[data-chief-merge]')) &&
          group?.querySelector('[data-chief-merge]')?.textContent === 'Merge all' &&
          Boolean(group?.querySelector('[data-chief-pick]')) &&
          Boolean(group?.querySelector('[data-chief-open-prs]')),
        group?.textContent ?? ''
      )
      {
        const earlier = $('[data-chief-earlier]')
        await check(
          'yesterday’s unhandled item is folded into one "Earlier 1" line at the top, closed, and the handled one is left out',
          Boolean(earlier) &&
            earlier?.textContent === 'Earlier 1' &&
            $('.chief-thread .chief-entry')?.hasAttribute('data-chief-earlier-block') === true &&
            !/Yesterday’s question/.test($('.chief-thread')?.textContent ?? '') &&
            !/Old and handled/.test($('.chief-thread')?.textContent ?? ''),
          earlier?.textContent ?? 'no Earlier line'
        )
        $('.chief-thread')?.scrollTo({ top: 0 })
        await wait(100)
        await click(earlier)
        await check(
          'Earlier expands to show it',
          await until(
            () => /Yesterday’s question/.test($('.chief-thread')?.textContent ?? ''),
            2000
          )
        )
        await click($('[data-chief-earlier]'))
        await check(
          'and folds again',
          await until(
            () => !/Yesterday’s question/.test($('.chief-thread')?.textContent ?? ''),
            2000
          )
        )
      }
      await check(
        // One row per session (the queue's rule), so a session that asked twice counts
        // once. The Queue view section checks the title bar equals the queue's rows;
        // here: the session that asks, the one that failed and the finished one count.
        '“need you” counts the sessions that ask, fail or finish, each once',
        await until(() => titleCount() >= 3, 3000),
        `count ${titleCount()}`
      )
      await check(
        'a question quotes the session, and has one button per option and a quiet Open session',
        /Waiting session/.test(item('chief-q')?.textContent ?? '') &&
          /asks/.test(item('chief-q')?.textContent ?? '') &&
          (item('chief-q')?.textContent ?? '').includes('“Which colour?”') &&
          Boolean(btn('chief-q', 'Red')) &&
          Boolean(btn('chief-q', 'Blue')) &&
          Boolean(btn('chief-q', 'Open session')),
        item('chief-q')?.textContent ?? ''
      )
      await check(
        'an error says what went wrong in one line, with Open session as its main action and Show error beside it',
        (item('chief-e')?.textContent ?? '').includes(
          'Command failed: dbt build exited with code 1'
        ) &&
          Boolean(btn('chief-e', 'Open session')) &&
          Boolean(btn('chief-e', 'Show error')) &&
          !btn('chief-e', 'See changes'),
        item('chief-e')?.textContent ?? ''
      )
      await check(
        'finished work with changes has See changes as its main action',
        Boolean(btn('chief-r', 'See changes')) && Boolean(btn('chief-r', 'Open session')),
        item('chief-r')?.textContent ?? ''
      )
      await click(btn('chief-e', 'Show error'))
      await check(
        'Show error expands the last error text',
        (await until(() => Boolean($('[data-chief-item="chief-e"] .chief-item-error')), 2000)) &&
          Boolean(btn('chief-e', 'Hide error')),
        'no error text'
      )
      await click(btn('chief-e', 'Hide error'))

      // Pick which: one row and one Merge per pull request.
      $('[data-chief-pick]')?.scrollIntoView({ block: 'center' })
      await wait(150)
      await click($('[data-chief-pick]'))
      await check(
        'Pick which lists each pull request with its own Merge',
        (await until(() => $$('[data-chief-merge-one]').length === 4, 2000)) &&
          $$('[data-chief-merge-one]')
            .map((b) => b.getAttribute('data-chief-merge-one'))
            .join() === '1654,1655,1656,1659',
        `${$$('[data-chief-merge-one]').length} rows`
      )
      await click($('[data-chief-pick]'))

      // Quick answer, collapsing to one line.
      await click(btn('chief-q', 'Blue'))
      await until(() => !item('chief-q'), 3000)
      const reply = String(await api.invoke('dev:last-prompt-reply'))
      await check(
        'an option button answers Claude’s question with it',
        reply.includes('"answers":{"Which colour?":"Blue"}'),
        reply
      )
      await check(
        'an answered question collapses to one line',
        dones().includes('✓ Answered Waiting session'),
        dones().join(' | ')
      )

      // Merge all
      await click($('[data-chief-merge]'))
      await check(
        'Merge all merges the four, says so in one line and clears the message',
        (await until(() => notes().some((n) => /✓ Merged 4 pull requests/.test(n)), 8000)) &&
          !$('[data-chief-prs]'),
        `${notes().join(' | ')} / error: ${$('.chief-error')?.textContent ?? 'none'}`
      )

      // Give the Working and Waiting sessions a running program, so a message
      // goes straight into the pane rather than resuming the fixture's fake agent.
      // A stand-in Claude in each pane, so a message sent there reaches a transcript.
      for (const id of ['fixture-rec-working', 'fixture-rec-waiting'])
        await api.invoke('dev:fake-claude', id, true)

      // The box answers the newest question: the Working session's.
      await check(
        'the reply box says who the reply goes to: the session with the newest open question',
        /Replying to Working session/.test($('[data-chief-to]')?.textContent ?? '') &&
          $<HTMLTextAreaElement>('.chief-input')?.placeholder === 'Reply to Working session' &&
          item('chief-w')?.hasAttribute('data-selected') === true,
        $('[data-chief-to]')?.textContent ?? 'no "Replying to" line'
      )
      await stopped(() => $('.chief-input'))
      {
        const box = $('.chief-input')
        const from = box?.getBoundingClientRect()
        await click(box)
        const to = $('.chief-input')?.getBoundingClientRect()
        await check(
          'clicking the reply box puts the cursor in it',
          document.activeElement === $('.chief-input'),
          `same box ${box === $('.chief-input')}; top ${from?.top} then ${to?.top}`
        )
      }
      await typeText('chiefcheck one')
      const sentAt = Date.now()
      await key('Enter')
      await check(
        'one target sends at once, with no confirmation, and posts "Sent to" in the thread',
        (await until(() => landed('fixture-rec-working'), 20000)) && !$('[data-chief-confirm]'),
        `${Date.now() - sentAt}ms: ${$$('[data-chief-message]')
          .map((m) => m.textContent)
          .join(' | ')}`
      )
      await until(() => ($<HTMLTextAreaElement>('.chief-input')?.value ?? '') === '', 20000)
      await check(
        'replying marks the question handled, as one line',
        await until(() => dones().includes('✓ Answered Working session'), 3000),
        dones().join(' | ')
      )

      // @names: the picker, then two targets wait for a yes.
      await typeText('@wait')
      await check(
        'typing @ lists matching sessions',
        await until(
          () => $$('.chief-mention').some((m) => m.textContent === 'Waiting session'),
          2000
        ),
        $$('.chief-mention')
          .map((m) => m.textContent)
          .join('|')
      )
      await key('Enter')
      await typeText('@working-session chiefcheck two')
      await key('Enter')
      await check(
        'two targets show "Send to 2" with the exact message and each target',
        (await until(() => Boolean($('[data-chief-confirm]')), 3000)) &&
          /Send to 2/.test($('.chief-confirm-head')?.textContent ?? '') &&
          $('.chief-confirm-text')?.textContent === 'chiefcheck two' &&
          $$('.chief-confirm-targets li')
            .map((l) => l.textContent)
            .join('|') === 'Waiting session|Working session',
        $('[data-chief-confirm]')?.textContent ?? 'no confirm'
      )
      await wait(1000)
      await check(
        'nothing is sent until you confirm',
        !notes().some((n) => /Sent to Waiting session, Working session/.test(n)) &&
          !$$('[data-chief-message="you"]').some((m) => /chiefcheck two/.test(m.textContent ?? ''))
      )
      await click($('[data-chief-confirm-send]'))
      await check(
        'confirming sends to both, and says so',
        await until(
          () =>
            landed('fixture-rec-waiting') &&
            /chiefcheck two/.test(
              $('[data-chief-delivery="fixture-rec-working"]')?.textContent ?? ''
            ),
          8000
        ),
        notes().join(' | ')
      )

      // No target: a question for the chief, answered from a summary of every session.
      await typeText('how are things')
      await key('Enter')
      await check(
        'a free question gets an answer from the chief, read over every session',
        await until(
          () =>
            $$('[data-chief-message="chief"]').some((m) =>
              /Fixture chief: \d+ sessions/.test(m.textContent ?? '')
            ),
          12000
        ),
        $$('[data-chief-message]')
          .map((m) => m.textContent)
          .join(' | ')
      )
      {
        const answer = $$('[data-chief-message="chief"]').find((m) =>
          /Fixture chief: \d+ sessions/.test(m.textContent ?? '')
        )
        await check(
          'the chief answer in the conversation is Markdown and links the session it names',
          Boolean(answer?.querySelector('strong')) &&
            (answer?.querySelectorAll('li').length ?? 0) >= 2 &&
            Boolean(answer?.querySelector('code')) &&
            Boolean(answer?.querySelector('[data-chief-session-chip]')) &&
            !(answer?.textContent ?? '').includes('**'),
          answer?.innerHTML ?? 'no answer'
        )
      }
      const heard = $$('[data-chief-message="chief"]')
        .map((m) => m.textContent ?? '')
        .join(' ')
      await check(
        'the chief saw more than one session and sent nothing',
        Number(/Fixture chief: (\d+) sessions/.exec(heard)?.[1] ?? 0) >= 5 &&
          !notes().some((n) => /how are things/.test(n)),
        heard
      )
      // Ask for a ticket: a draft first, then the form's own defaults, then a link to the session.
      await click($('.chief-input'))
      await typeText('make a ticket for the stripe refunds rename')
      await key('Enter')
      await check(
        'asking for a ticket shows a draft with the title and Create ticket and Edit, and makes nothing yet',
        (await until(() => Boolean($('[data-chief-ticket-draft]')), 6000)) &&
          $('[data-chief-ticket-title]')?.textContent === 'The stripe refunds rename' &&
          Boolean($('[data-chief-ticket-create]')) &&
          Boolean($('[data-chief-ticket-edit]')),
        $('[data-chief-ticket-draft]')?.textContent ?? 'no draft'
      )
      await click(byText('[data-chief-ticket-draft] button', 'Cancel'))
      await check(
        'Cancel drops the draft',
        await until(() => !$('[data-chief-ticket-draft]'), 2000)
      )
      await click($('.chief-input'))
      await typeText('ticket: fix the colour list @working-session ')
      await key('Enter')
      await until(() => Boolean($('[data-chief-ticket-draft]')), 6000)
      await check(
        'naming a session says the ticket will link to it',
        /will link to Working session/.test($('[data-chief-ticket-draft]')?.textContent ?? ''),
        $('[data-chief-ticket-draft]')?.textContent ?? 'no draft'
      )
      await click($('[data-chief-ticket-create]'))
      await check(
        'Create ticket posts "Created" with the new key as a link',
        await until(
          () =>
            notes().some((n) =>
              /✓ Created [A-Z]+-\d+: Fix the colour list, linked to Working session/.test(n)
            ) && Boolean($('[data-chief-link]')),
          8000
        ),
        notes().join(' | ')
      )
      {
        const key0 = $('[data-chief-link]')?.textContent ?? ''
        const links = await api.invoke<Record<string, string>>('jira:links')
        await check(
          'the new ticket is linked to that session',
          Boolean(workingS?.record) && links[workingS!.record!.id] === key0 && key0 !== '',
          `${key0} vs ${JSON.stringify(links)}`
        )
        await api.invoke('jira:link', workingS!.record!.id, null)
      }

      // Full screen: the left list, filters, and the same conversation.
      await click($('[data-chief-maximise]'))
      await check(
        'maximise opens the chief full screen, with the waiting and handled lists',
        (await until(() => Boolean(panel('max')), 3000)) &&
          !panel('overlay') &&
          /^Needs you \d+$/.test($$('.chief-side-head')[0]?.textContent ?? '') &&
          /^Handled today \d+$/.test($$('.chief-side-head')[1]?.textContent ?? ''),
        $$('.chief-side-head')
          .map((h) => h.textContent)
          .join(' | ')
      )
      await click($('[data-chief-filter="error"]'))
      await check(
        'a filter chip narrows both lists and the thread',
        (await until(() => $$('[data-chief-waiting] .chief-side-row').length === 1, 2000)) &&
          $$('[data-chief-item]').every((e) => e.getAttribute('data-chief-kind') === 'error'),
        `${$$('[data-chief-waiting] .chief-side-row').length} rows`
      )
      await click($('[data-chief-filter="all"]'))
      await until(() => $$('[data-chief-waiting] .chief-side-row').length > 1, 2000)
      await click($('[data-chief-side="chief-e"]'))
      await check(
        'clicking a row in the list jumps to that message',
        await until(() => {
          const r = item('chief-e')?.getBoundingClientRect()
          const t = $('.chief-thread')?.getBoundingClientRect()
          return Boolean(r && t && r.top >= t.top - 1 && r.bottom <= t.bottom + 1)
        }, 2000),
        'not in view'
      )
      await key('Escape')
      await check(
        'Escape in full screen goes back to the panel',
        (await until(() => Boolean(panel('overlay')), 2000)) && !panel('max')
      )
      await click($('[data-chief-maximise]'))
      await until(() => Boolean(panel('max')), 2000)
      await click($('[data-chief-maximise]'))
      await check(
        'the button in full screen goes back to the panel',
        (await until(() => Boolean(panel('overlay')), 2000)) && !panel('max')
      )

      // Nothing left: one line says so.
      await api.invoke('inbox:clearAll')
      await check(
        'with no messages, the list is either what still needs you or All clear, never both',
        await until(
          () =>
            /All clear/.test($('[data-chief-empty]')?.textContent ?? '') !==
            Boolean($('[data-chief-need]')),
          4000
        ),
        $('[data-chief-empty]')?.textContent ?? 'no empty line'
      )
      await key('Escape')
      await check('Escape closes it', await until(() => !panel('overlay'), 2000))

      // Clean up.
      for (const id of ['fixture-rec-working', 'fixture-rec-waiting'])
        await api.invoke('dev:fake-claude', id, false)
      await api.invoke('inbox:clearAll')
      await api.invoke('settings:set', { homeChief: true, chiefProposals: false })
      await api.invoke(
        'files:write',
        'fixture-project',
        'fixture-rec-ready',
        'README.md',
        readme.content ?? ''
      )
    }
  }
}

export function chiefProposals(h: Harness): Section {
  const { ctx, check } = h
  // ---- Chief proposals ----
  return {
    name: 'Chief proposals',
    run: async () => {
      type Row = Record<string, unknown>
      type Logged = { channel: string; at: number; args: unknown[] }
      type Prop = {
        id: string
        action: string
        title: string
        state: string
        payload: string
        createdAt: number
        drafted: string
        prs?: Array<{ number: number | null; url: string }>
      }
      const mk = (over: Row): Row => ({
        kind: 'finished',
        at: Date.now(),
        title: 'Row',
        detail: 'detail',
        sessionKey: null,
        sessionId: null,
        url: null,
        ticketKey: null,
        prNumber: null,
        read: false,
        cleared: false,
        ...over
      })
      const panel = (): HTMLElement | null => $('[data-chief-panel="overlay"]')
      const props = (action?: string): HTMLElement[] =>
        $$<HTMLElement>('[data-chief-proposal]').filter(
          (e) => !action || e.getAttribute('data-chief-action') === action
        )
      const propFor = (title: string, action: string): HTMLElement | undefined =>
        props(action).find((e) => (e.textContent ?? '').includes(title))
      const pbtn = (el: HTMLElement | undefined, text: string): HTMLElement | undefined =>
        el &&
        [...el.querySelectorAll<HTMLElement>('button')].find((b) => b.textContent?.trim() === text)
      const titleCount = (): number =>
        Number($('[data-titlebar-need]')?.getAttribute('data-count') ?? 0)
      const lines = (): string[] => $$('[data-chief-proposal-done]').map((n) => n.textContent ?? '')
      const watched = async (): Promise<Logged[]> => api.invoke<Logged[]>('dev:ipc-log')
      const list = async (): Promise<Prop[]> => api.invoke<Prop[]>('proposals:list')
      const live = await api.invoke<
        Array<{
          key: string
          record: { id: string; title: string } | null
          tmux: { sessionName: string; paneId: string } | null
        }>
      >('sessions:list')
      const by = (title: string): (typeof live)[number] | undefined =>
        live.find((x) => x.record?.title === title)
      const waitingS = by('Waiting session')
      const workingS = by('Working session')
      const erroredS = by('Errored session')
      const now = Date.now()
      const startOfToday = new Date(new Date().setHours(0, 0, 0, 0)).getTime()
      const todayAt = (msAgo: number): number => Math.max(now - msAgo, startOfToday + 1000)

      // Setup: proposals on, none kept, the Done session has a change to ship.
      await api.invoke('settings:set', {
        homeChief: false,
        chiefProposals: true,
        chiefNudgeHours: 3
      })
      await api.invoke('dev:proposals-reset')
      await api.invoke('inbox:clearAll')
      await api.invoke('dev:ipc-delay', 'sessions:prMerge', 0)
      const readme = await api.invoke<{ ok: boolean; content?: string }>(
        'files:read',
        'fixture-project',
        'fixture-rec-done',
        'README.md'
      )
      await api.invoke(
        'files:write',
        'fixture-project',
        'fixture-rec-done',
        'README.md',
        `${readme.content ?? ''}chief proposals check\n`
      )
      const today = new Date().toLocaleDateString('en-CA')
      const dayBefore = await api.invoke<{ lines: unknown[]; notes: string }>('days:get', today)
      await api.invoke('days:save', today, {
        lines: [
          {
            id: 'cp-line',
            text: 'Churn book for raoul',
            done: false,
            kind: 'session',
            sessionIds: [],
            createdAt: now - 3600_000
          }
        ],
        notes: 'I edit dotfiles myself.'
      })
      // The gate gives two sessions open pull requests; proposals need the Done
      // session to have none (it is the one that ships), so this section runs without.
      await api.invoke('dev:pr-fixture', false)
      await ctx.goTo('home')
      // A merged pull request for the Done session's branch, in place of gh.
      await api.invoke('dev:branch-prs', {
        'fixture/idle': {
          number: 77,
          state: 'MERGED',
          url: 'https://github.com/example/app/pull/77'
        }
      })
      const prRow = (n: number, id: string, sessionId: string, over: Row = {}): Row =>
        mk({
          id,
          kind: 'pr',
          at: todayAt(1000 + n),
          title: `Pull request ${n}`,
          detail: 'Checks passing',
          url: `https://github.com/example/app/pull/${n}`,
          prNumber: n,
          sessionId,
          prReview: 'approved',
          prChecks: 'passing',
          ...over
        })
      // What the 1659 session said about the order: the hint the merge follows.
      await api.invoke(
        'dev:chat-reply',
        'fixture-idle',
        'Both are ready. Merge #1659 then #1660: 1660 reads the table 1659 adds.'
      )
      await api.invoke(
        'dev:inbox-seed',
        [
          mk({
            id: 'cp-q-wait',
            kind: 'question',
            at: todayAt(9000),
            title: 'Waiting session',
            detail: 'Which colour?',
            sessionKey: waitingS?.key ?? null,
            sessionId: waitingS?.record?.id ?? null
          }),
          mk({
            id: 'cp-q-work',
            kind: 'question',
            at: todayAt(8000),
            title: 'Working session',
            detail: 'Should I keep going?',
            sessionKey: workingS?.key ?? null,
            sessionId: workingS?.record?.id ?? null
          }),
          // The failing check, on the Errored session's pull request.
          prRow(641, 'cp-pr-fail', 'fixture-rec-errored', {
            detail: 'Checks failing',
            prChecks: 'failing',
            prReview: null,
            title: 'Errored session',
            sessionKey: erroredS?.key ?? null
          }),
          // Approved and green: 1660 is the older approval, 1659 comes first by the session's words.
          prRow(1660, 'cp-pr-1660', 'fixture-rec-data-working', { at: todayAt(7000) }),
          prRow(1659, 'cp-pr-1659', 'fixture-rec-idle', { at: todayAt(6000) }),
          // Waiting on someone's approval: nothing for the chief to propose.
          prRow(1700, 'cp-pr-1700', 'fixture-rec-web-working', { prReview: 'required' }),
          mk({
            id: 'cp-fin-done',
            kind: 'finished',
            at: todayAt(4000),
            title: 'Done session',
            detail: 'Finished its turn',
            sessionId: 'fixture-rec-done'
          })
        ],
        null
      )
      await api.invoke('dev:seed-prompt', {
        session_id: 'fixture-waiting',
        tool_name: 'AskUserQuestion',
        tool_input: {
          questions: [
            {
              question: 'Which colour?',
              header: 'Colour',
              multiSelect: false,
              options: [{ label: 'Red' }, { label: 'Blue' }]
            }
          ]
        }
      })
      await api.invoke('dev:ipc-log-clear')
      // Two looks, because the first answer from gh is kept a minute and shown while a new one is fetched.
      window.dispatchEvent(new Event('cr:proposals-rescan'))
      await wait(800)
      window.dispatchEvent(new Event('cr:proposals-rescan'))

      await key('j', ['meta'])
      await check('⌘J opens the panel', await until(() => Boolean(panel()), 3000))
      await check(
        'every source makes its proposal: two replies, a fix, a merge, a ship and a clean-up',
        await until(
          () =>
            props('reply').length === 2 &&
            props('fix').length === 1 &&
            props('merge').length === 1 &&
            props('ship').length === 1 &&
            props('clean-up').length === 1,
          12000
        ),
        props()
          .map((p) => p.getAttribute('data-chief-action'))
          .join(',')
      )
      await check(
        'nothing was sent, merged, shipped or started before a tap',
        (await watched()).length === 0,
        JSON.stringify((await watched()).map((w) => w.channel))
      )
      await check(
        'a pull request waiting on someone else’s approval makes no proposal',
        !/#1700/.test($('.chief-thread')?.textContent ?? '')
      )
      {
        const all = await list()
        const q = all.find((p) => p.action === 'reply' && p.title === 'Waiting session')
        await check(
          'a proposal carries the real time of what it is about, not when it was noticed',
          Boolean(q) && Math.abs(q!.createdAt - todayAt(9000)) < 2000,
          `${q?.createdAt} vs ${todayAt(9000)}`
        )
      }
      await check(
        'a card shows who and what happened, the drafted words in a quote, a reason, and Send, Edit and Skip',
        (() => {
          const el = propFor('Working session', 'reply')
          return (
            Boolean(el) &&
            /asks/.test(el?.textContent ?? '') &&
            Boolean(el?.querySelector('.chief-quote')) &&
            Boolean(el?.querySelector('.chief-reason')) &&
            pbtn(el, 'Send') !== undefined &&
            pbtn(el, 'Edit') !== undefined &&
            pbtn(el, 'Skip') !== undefined
          )
        })(),
        propFor('Working session', 'reply')?.textContent ?? 'no card'
      )
      await check(
        'the model’s draft replaces the template, and a question with choices keeps one of its choices',
        await until(
          () =>
            /^Fixture draft: /.test(
              propFor('Working session', 'reply')?.querySelector('.chief-quote')?.textContent ?? ''
            ) &&
            propFor('Waiting session', 'reply')?.querySelector('.chief-quote')?.textContent ===
              'Red',
          8000
        ),
        props('reply')
          .map((p) => p.querySelector('.chief-quote')?.textContent)
          .join(' | ')
      )
      {
        const merge = props('merge')[0]
        await check(
          'the merge follows the session’s own order (#1659 then #1660), though 1660 was approved first',
          /#1659, then #1660/.test(merge?.querySelector('.chief-quote')?.textContent ?? '') &&
            pbtn(merge, 'Merge both, in order') !== undefined &&
            pbtn(merge, 'See changes') !== undefined &&
            pbtn(merge, 'Edit') === undefined,
          merge?.textContent ?? 'no merge'
        )
        const ship = props('ship')[0]
        await check(
          'a ship says the files and +/−, quotes the commit, and offers Review first',
          /1 file/.test(ship?.textContent ?? '') &&
            /Commit as “Done session”, push, open a PR\./.test(
              ship?.querySelector('.chief-quote')?.textContent ?? ''
            ) &&
            pbtn(ship, 'Ship') !== undefined &&
            pbtn(ship, 'Review first') !== undefined,
          ship?.textContent ?? 'no ship'
        )
      }
      // One count, everywhere.
      const expected = props().length
      await check(
        'the title bar counts the open proposals (and nothing else is waiting)',
        await until(() => titleCount() === expected, 4000),
        `title ${titleCount()} vs ${expected}`
      )
      await check(
        'the chief header says the same number',
        new RegExp(`^${expected} needs? you`).test($('.chief-caption')?.textContent ?? ''),
        $('.chief-caption')?.textContent ?? ''
      )
      await key('Escape')
      await until(() => !panel(), 2000)
      await ctx.goTo('home')
      await until(() => Boolean($('.day-subline')), 3000)
      // Home reads the same queue as the title bar, so it says the title bar's number.
      await check(
        'Home says what the title bar says',
        new RegExp(`^${titleCount()} need you`).test($('.day-subline')?.textContent ?? ''),
        `${$('.day-subline')?.textContent ?? ''}; title ${titleCount()}`
      )
      await key('m')
      await check(
        'and Orbit’s centre',
        (await until(() => Boolean($('[data-orbit-centre]')), 3000)) &&
          Number($('[data-orbit-centre]')?.getAttribute('data-count')) === expected,
        $('[data-orbit-centre]')?.getAttribute('data-count') ?? 'no centre'
      )
      await key('m')
      await until(() => !$('[data-orbit]'), 2000)

      // Skip and Undo: a pass is one line, and comes back.
      await key('j', ['meta'])
      await until(() => Boolean(panel()), 3000)
      await until(() => props('clean-up').length === 1, 4000)
      await click(pbtn(propFor('Idle session', 'clean-up'), 'Skip'))
      await check(
        'Skip turns it into one line with Undo, and runs nothing',
        (await until(() => lines().some((l) => /Skipped · Idle session/.test(l)), 3000)) &&
          props('clean-up').length === 0 &&
          (await watched()).length === 0,
        lines().join(' | ')
      )
      await check(
        // The Idle session still has work to review, so its row stays: skipping one
        // of its cards doesn't change what needs you.
        'skipping one card of a session that still needs review keeps its row, and the count',
        await until(() => titleCount() === expected, 3000),
        `${titleCount()}`
      )
      await click($('[data-chief-undo]'))
      await check(
        'Undo puts it back',
        (await until(() => props('clean-up').length === 1, 3000)) && titleCount() === expected,
        `${props('clean-up').length}`
      )
      // Clean-up and ship are skipped for the rest of the run: both change the fixture's folders.
      await click(pbtn(propFor('Idle session', 'clean-up'), 'Skip'))
      await click(pbtn(propFor('Done session', 'ship'), 'Skip'))
      await until(() => props('clean-up').length === 0 && props('ship').length === 0, 3000)

      // Edit: inline, then Send sends exactly the edited words.
      for (const id of ['fixture-rec-working', 'fixture-rec-waiting', 'fixture-rec-errored'])
        await api.invoke('dev:fake-claude', id, true)
      await click(pbtn(propFor('Working session', 'reply'), 'Edit'))
      await check(
        'Edit opens the words in a box, in place',
        await until(() => Boolean($('[data-chief-proposal-edit]')), 2000)
      )
      {
        const box = $<HTMLTextAreaElement>('[data-chief-proposal-edit]')
        box?.focus()
        box?.select()
        await typeText('Yes, keep going. Skip the slow tests.')
        await click($('[data-chief-proposal-save]'))
      }
      await check(
        'Save shows the edited words in the quote, still unsent',
        (await until(
          () =>
            propFor('Working session', 'reply')?.querySelector('.chief-quote')?.textContent ===
            'Yes, keep going. Skip the slow tests.',
          3000
        )) && (await watched()).length === 0,
        propFor('Working session', 'reply')?.textContent ?? ''
      )
      await click(pbtn(propFor('Working session', 'reply'), 'Send'))
      await check(
        'Send sends exactly those words to the session, and collapses to a line',
        (await until(() => lines().some((l) => /✓ Sent to Working session/.test(l)), 20000)) &&
          (await watched()).some(
            (w) =>
              w.channel === 'delivery:send' && w.args[1] === 'Yes, keep going. Skip the slow tests.'
          ),
        `${lines().join(' | ')} / ${JSON.stringify((await watched()).map((w) => [w.channel, w.args[1]]))}`
      )

      // Send on a question with choices answers the prompt itself.
      await click(pbtn(propFor('Waiting session', 'reply'), 'Send'))
      await until(() => lines().some((l) => /Waiting session/.test(l) && /Red/.test(l)), 6000)
      const reply = String(await api.invoke('dev:last-prompt-reply'))
      await check(
        'a reply that is one of the choices answers Claude’s own question',
        reply.includes('"answers":{"Which colour?":"Red"}') &&
          lines().some((l) => /✓ Answered Waiting session: Red/.test(l)),
        `${reply} / ${lines().join(' | ')}`
      )

      // ⌘K: an instruction becomes a proposal.
      await key('Escape')
      await until(() => !panel(), 2000)
      await key('k', ['meta'])
      await until(() => Boolean($('.command-palette')), 3000)
      await typeText('merge 1700')
      await check(
        '⌘K "merge 1700" offers to ask the chief, not to merge',
        await until(
          () => /Ask the chief to merge #1700/.test($('.command-palette')?.textContent ?? ''),
          3000
        ),
        $('.command-palette')?.textContent?.slice(0, 200) ?? ''
      )
      await key('Enter')
      await until(() => Boolean(panel()), 3000)
      const typedMerge = (): HTMLElement | undefined =>
        props('merge').find((p) =>
          /Merge #1700\./.test(p.querySelector('.chief-quote')?.textContent ?? '')
        )
      await check(
        'the instruction becomes a merge proposal in the feed, and nothing merged',
        (await until(() => Boolean(typedMerge()), 6000)) &&
          !(await watched()).some((w) => w.channel === 'sessions:prMerge'),
        props('merge')
          .map((p) => p.textContent)
          .join(' | ')
      )
      await click(pbtn(typedMerge(), 'Skip'))
      await until(() => !typedMerge(), 3000)

      // Approve all: the confirm lists exactly what will run; nothing runs until it is accepted.
      const before = (await watched()).length
      // Anything else open (a ship offered for leftover changes, say) is passed, so only the fix and the merge are listed.
      for (const extra of props().filter(
        (p) => !['fix', 'merge'].includes(p.getAttribute('data-chief-action') ?? '')
      )) {
        await click(pbtn(extra, 'Skip'))
      }
      await until(() => props().length === 2, 4000)
      const listed = props().length
      await check(
        'the header offers Approve all with the number of open proposals (two: the fix and the merge)',
        $('[data-chief-approve-all]')?.textContent === `Approve all ${listed}` && listed === 2,
        `${$('[data-chief-approve-all]')?.textContent ?? 'no button'} / ${listed}`
      )
      await click($('[data-chief-approve-all]'))
      await check(
        'it asks first, naming each proposal, and runs nothing yet',
        (await until(() => Boolean($('[data-chief-approve-confirm]')), 2000)) &&
          $$('[data-chief-approve-item]').length === listed &&
          (await watched()).length === before,
        `${$$('[data-chief-approve-item]').length} listed vs ${listed}`
      )
      await click(byText('[data-chief-approve-confirm] button', 'Cancel'))
      await check(
        'Cancel runs nothing',
        (await until(() => !$('[data-chief-approve-confirm]'), 2000)) &&
          (await watched()).length === before
      )
      await api.invoke('dev:ipc-delay', 'sessions:prMerge', 1500)
      await click($('[data-chief-approve-all]'))
      await until(() => Boolean($('[data-chief-approve-confirm]')), 2000)
      // A new question arrives while the list is open: it is not in the list, so it does not run.
      await api.invoke(
        'dev:inbox-seed',
        [
          mk({
            id: 'cp-q-late',
            kind: 'question',
            at: Date.now(),
            title: 'Waiting session',
            detail: 'A late question?',
            sessionKey: waitingS?.key ?? null,
            sessionId: waitingS?.record?.id ?? null
          })
        ],
        null
      )
      // Let the new question settle (it shifts the box) before pressing.
      await wait(800)
      await click($('[data-chief-approve-all-go]'))
      const t0 = Date.now()
      await wait(700)
      {
        const merges = (await watched()).filter((w) => w.channel === 'sessions:prMerge')
        await check(
          'merge order waits: 700ms in, the first merge is held and the second has not started',
          merges.length === 1 && String(merges[0].args[1]).endsWith('/pull/1659'),
          `${JSON.stringify(merges.map((m) => m.args[1]))} / ${JSON.stringify(
            (await list()).map((p) => [p.action, p.state, (p as { result?: string }).result])
          )} / confirm open: ${Boolean($('[data-chief-approve-confirm]'))}`
        )
      }
      await check(
        'the second merge starts after the first lands, and the line says both',
        await until(() => lines().some((l) => /Merged #1659, #1660/.test(l)), 12000),
        lines().join(' | ')
      )
      await until(() => lines().some((l) => /✓ Sent to Errored session/.test(l)), 12000)
      {
        const log2 = await watched()
        const merges = log2.filter((w) => w.channel === 'sessions:prMerge')
        await check(
          '#1659 then #1660, the second started more than a second after the first',
          merges.length === 2 &&
            String(merges[1].args[1]).endsWith('/pull/1660') &&
            merges[1].at - merges[0].at >= 1000,
          JSON.stringify(merges.map((m) => [m.args[1], m.at - t0]))
        )
        const sentFix = log2.some(
          (w) => w.channel === 'delivery:send' && /Checks failed on #641/.test(String(w.args[1]))
        )
        await check(
          'Approve all ran only the two listed: the fix went to the session, and nothing was shipped or cleaned up',
          sentFix &&
            !log2.some((w) =>
              ['sessions:commitPush', 'sessions:ship', 'git:cleanup'].includes(w.channel)
            ),
          log2.map((w) => w.channel).join(',')
        )
        await check(
          'the question that came in while the list was open is still waiting for its own tap',
          props('reply').some((p) => /Waiting session/.test(p.textContent ?? '')) &&
            !log2.some((w) => w.channel === 'prompts:answer' && log2.indexOf(w) > 3),
          props('reply')
            .map((p) => p.textContent)
            .join(' | ')
        )
      }
      await api.invoke('dev:ipc-delay', 'sessions:prMerge', 0)

      // The log: everything sent for you, with the words.
      await click($('.chief-header .overflow-menu-button'))
      await click(byText('.overflow-menu-list button', 'Log of what was sent'))
      await check(
        'the log lists what was sent, when, to where, with the exact words',
        (await until(() => Boolean($('[data-chief-log]')), 3000)) &&
          /Merged #1659, #1660/.test($('[data-chief-log]')?.textContent ?? '') &&
          /Yes, keep going\. Skip the slow tests\./.test(
            $('[data-chief-log]')?.textContent ?? ''
          ) &&
          /Answered Waiting session: Red/.test($('[data-chief-log]')?.textContent ?? ''),
        $('[data-chief-log]')?.textContent?.slice(0, 300) ?? 'no log'
      )
      await click($('[data-chief-log-back]'))
      await until(() => !$('[data-chief-log]'), 2000)

      // The brief: what happened, then a plan; only what is ticked runs.
      // Put the two skipped ones back, so the plan has something to untick.
      const undoOf = (re: RegExp): HTMLElement | undefined =>
        $$<HTMLElement>('[data-chief-proposal-done]')
          .find((l) => re.test(l.textContent ?? ''))
          ?.querySelector<HTMLElement>('[data-chief-undo]') ?? undefined
      await click(undoOf(/Skipped · Done session/))
      await click(undoOf(/Skipped · Idle session/))
      await until(() => props('clean-up').length === 1 && props('ship').length === 1, 4000)
      // A fresh question for the Working session gives the plan a reply to tick.
      await api.invoke(
        'dev:inbox-seed',
        [
          mk({
            id: 'cp-q-work2',
            kind: 'question',
            at: Date.now(),
            title: 'Working session',
            detail: 'And the second table?',
            sessionKey: workingS?.key ?? null,
            sessionId: workingS?.record?.id ?? null
          })
        ],
        null
      )
      await until(() => props('reply').some((p) => /second table/.test(p.textContent ?? '')), 6000)
      await api.invoke('dev:ipc-log-clear')
      await click($('.chief-header .overflow-menu-button'))
      await click(byText('.overflow-menu-list button', 'Brief me'))
      await check(
        'Brief me writes a brief: what happened, then a plan of tickable items',
        (await until(() => Boolean($('[data-chief-brief]')), 6000)) &&
          ($('[data-chief-brief-lines]')?.textContent ?? '').length > 0 &&
          $$('[data-chief-plan-item]').length >= 4,
        $('[data-chief-brief]')?.textContent?.slice(0, 300) ?? 'no brief'
      )
      {
        const brief = $('[data-chief-brief]')
        const start = $$('[data-chief-plan-item]').find((i) =>
          /Churn book for raoul/.test(i.textContent ?? '')
        )
        await check(
          'a Today line with no session is in the plan as a start',
          Boolean(start) && /Start/.test(start?.textContent ?? ''),
          brief?.textContent ?? ''
        )
        // Untick everything but replies and the start: ships and clean-ups change the fixture's folders.
        let unticked = 0
        for (const item of $$<HTMLElement>('[data-chief-plan-item]')) {
          if (['reply', 'start'].includes(item.getAttribute('data-chief-action') ?? '')) continue
          const box = item.querySelector<HTMLElement>('[data-chief-plan-tick]')
          if (box) {
            await click(box)
            unticked++
          }
        }
        const total = $$('[data-chief-plan-item]').length
        await check(
          'unticking the ships and the clean-up changes the button to the number left',
          await until(
            () => $('[data-chief-brief-do]')?.textContent === `Do the ${total - unticked} ticked`,
            2000
          ),
          `${$('[data-chief-brief-do]')?.textContent ?? 'no button'} / ${$$<HTMLElement>(
            '[data-chief-plan-item]'
          )
            .map(
              (i) =>
                `${i.querySelector<HTMLInputElement>('[data-chief-plan-tick]')?.checked ? '[x]' : '[ ]'} ${i.textContent}`
            )
            .join(' | ')}`
        )
        await check(
          'nothing has run yet',
          (await watched()).length === 0,
          (await watched()).map((w) => w.channel).join(',')
        )
        await click($('[data-chief-brief-do]'))
        await check(
          'Do the ticked runs the ticked ones: the reply is sent and the session is started',
          await until(
            () =>
              $$('[data-chief-plan-item]').some((i) =>
                /✓ Started Churn book for raoul/.test(i.textContent ?? '')
              ),
            20000
          ),
          $('[data-chief-plan]')?.textContent ?? ''
        )
        const log3 = await watched()
        await check(
          'and not the two that were unticked',
          log3.some((w) => w.channel === 'delivery:send') &&
            log3.some((w) => w.channel === 'sessions:create') &&
            !log3.some((w) =>
              ['sessions:commitPush', 'sessions:ship', 'git:cleanup'].includes(w.channel)
            ),
          log3.map((w) => `${w.channel}:${String(w.args[1]).slice(0, 40)}`).join(',')
        )
        const day = await api.invoke<{ lines: Array<{ id: string; sessionIds: string[] }> }>(
          'days:get',
          today
        )
        const startedId = (await list()).find((p) => p.action === 'start')
        await check(
          'the new session is linked to its Today line',
          Boolean(startedId) &&
            (day.lines.find((l) => l.id === 'cp-line')?.sessionIds.length ?? 0) === 1,
          JSON.stringify(day.lines)
        )
        await click($('[data-chief-plan] [data-chief-undo]'))
        await wait(800)
        await check(
          'Undo on the start closes the session it made',
          (await watched()).some((w) => w.channel === 'sessions:archive'),
          (await watched()).map((w) => w.channel).join(',')
        )
      }

      // A nudge for an idle session: Send, or close it.
      await api.invoke('settings:set', { chiefNudgeHours: 0.0001 })
      await check(
        'a session idle past the setting gets a nudge, with Send and Close session',
        await until(() => {
          const n = props('nudge')[0]
          return (
            Boolean(n) && pbtn(n, 'Send') !== undefined && pbtn(n, 'Close session') !== undefined
          )
        }, 8000),
        props('nudge')
          .map((p) => p.textContent)
          .join(' | ')
      )
      await api.invoke('settings:set', { chiefNudgeHours: 3 })
      await check(
        'with the setting back at 3 hours it goes away',
        await until(() => props('nudge').length === 0, 6000),
        `${props('nudge').length}`
      )

      // Review first opens Projects at that branch.
      await click(pbtn(propFor('Done session', 'ship'), 'Review first'))
      await check(
        'Review first opens the project’s Git view, on that session’s branch',
        (await until(() => Boolean($('.project-detail')) && !panel(), 4000)) &&
          Object.entries(localStorage).some(
            ([k, v]) => k.startsWith('cr:project-branch:') && v === '"fixture-rec-done"'
          ),
        $('.project-detail')?.className ?? 'no project page'
      )

      // Turned off in Settings, the proposals go and the feed is as it was.
      await api.invoke('settings:set', { chiefProposals: false })
      await key('j', ['meta'])
      await until(() => Boolean(panel()), 3000)
      await check(
        'with proposals off there are none in the feed',
        await until(() => props().length === 0, 3000),
        `${props().length}`
      )
      await api.invoke('settings:set', { chiefProposals: false })

      // A squash merge leaves a branch's own commits off the default branch. When
      // the branch still ends on the merged pull request's last commit, GitHub has
      // them all, so Clean up must not refuse it for "unpushed commits".
      {
        const branches = await api.invoke<
          Array<{ sessionId: string; branch: string; unpushed: number | null }>
        >('git:sessionBranches', 'fixture-project')
        const sq = branches.find((b) => (b.unpushed ?? 0) > 0)
        if (sq) {
          const tip = await api.invoke<string | null>(
            'dev:branch-tip',
            'fixture-project',
            sq.branch
          )
          const pr = (headRefOid: string | null): Record<string, unknown> => ({
            [sq.branch]: {
              number: 88,
              state: 'MERGED',
              url: 'https://github.com/example/app/pull/88',
              headRefOid
            }
          })
          await api.invoke('dev:branch-prs', pr(tip))
          const same = await api.invoke<{ ok: boolean; unpushed?: number; inMergedPr?: boolean }>(
            'git:cleanupPreview',
            sq.sessionId
          )
          await check(
            "clean-up: a squash-merged branch that ends on its pull request's last commit has nothing unpushed",
            same.ok && same.unpushed === 0 && same.inMergedPr === true,
            `${sq.branch} (${sq.unpushed} ahead, tip ${tip}): ${JSON.stringify(same)}`
          )
          await api.invoke('dev:branch-prs', pr('0'.repeat(40)))
          const newer = await api.invoke<{ ok: boolean; unpushed?: number; inMergedPr?: boolean }>(
            'git:cleanupPreview',
            sq.sessionId
          )
          await check(
            'clean-up: a branch with commits after its merged pull request still counts them as unpushed',
            newer.ok && newer.unpushed === sq.unpushed && newer.inMergedPr === false,
            `${sq.branch}: ${JSON.stringify(newer)}`
          )
        } else {
          await check('the fixture has a session branch with unpushed commits', false, 'none found')
        }
      }

      // Clean up.
      await key('Escape')
      for (const id of ['fixture-rec-working', 'fixture-rec-waiting', 'fixture-rec-errored'])
        await api.invoke('dev:fake-claude', id, false)
      await api.invoke('dev:branch-prs', null)
      await api.invoke('dev:pr-fixture', true)
      await api.invoke('dev:proposals-reset')
      await api.invoke('inbox:clearAll')
      await api.invoke('days:save', today, dayBefore)
      await api.invoke('settings:set', { homeChief: true })
      await api.invoke(
        'files:write',
        'fixture-project',
        'fixture-rec-done',
        'README.md',
        readme.content ?? ''
      )
    }
  }
}
