// Page checks: the Chief tab's sidebar.

import { api, input, key, settle, until, wait, click, $, $$, type Section } from './helpers'
import type { Harness } from './harness'

export function chiefSidebar(h: Harness): Section {
  const { ctx, check } = h
  const width = (): number => $('[data-sidebar]')?.getBoundingClientRect().width ?? 0
  const drag = async (dxs: number[]): Promise<void> => {
    const handle = $('[data-sidebar] .sidebar-resize-handle')?.getBoundingClientRect()
    if (!handle) return
    const x = Math.round(handle.left + handle.width / 2)
    const y = Math.round(handle.top + handle.height / 2)
    await input({ type: 'mouseMove', x, y })
    await input({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 })
    // Spaced like a hand's drag.
    for (const dx of dxs) {
      await input({
        type: 'mouseMove',
        x: x + dx,
        y,
        button: 'left',
        modifiers: ['leftButtonDown']
      })
      await wait(120)
    }
    await input({ type: 'mouseUp', x: x + dxs[dxs.length - 1], y, button: 'left', clickCount: 1 })
    await settle()
  }
  return {
    name: 'Chief sidebar',
    run: async () => {
      // A new chief on an empty conversation, as on a first launch.
      await api.invoke('dev:chief-reset')
      await ctx.goTo('chief')
      await until(() => Boolean($('[data-chief-screen]')), 4000)
      await until(() => Boolean($('[data-sidebar] .chief-sidebar')), 4000)
      const column = $('[data-sidebar]')
      const sections = column
        ? [...column.querySelectorAll<HTMLElement>('[data-sidebar-section]')]
        : []
      await check(
        'the Chief tab draws its sidebar in the frame column, as Sessions does, with the resize handle',
        Boolean(column) &&
          Boolean(column?.querySelector('.chief-sidebar')) &&
          !$('.chief-screen-side') &&
          Boolean(column?.querySelector('.sidebar-resize-handle')),
        column?.textContent?.slice(0, 120) ?? 'no sidebar column'
      )
      await check(
        'empty sections are left out: no section shows a 0, and "Nothing waiting" shows only when all are empty',
        sections.every((x) => x.getAttribute('data-count') !== '0') &&
          Boolean(column?.querySelector('[data-chief-side-empty]')) ===
            !sections.some((x) => x.getAttribute('data-sidebar-section') !== 'chief-previous'),
        sections
          .map((x) => `${x.getAttribute('data-sidebar-section')}=${x.getAttribute('data-count')}`)
          .join(',')
      )
      await check(
        'it is on the left of the chat',
        ($('[data-sidebar]')?.getBoundingClientRect().right ?? 9999) <=
          ($('.chief-screen-main')?.getBoundingClientRect().left ?? 0) + 24
      )
      await check(
        'the title bar has the show/hide toggle',
        Boolean($('[aria-label="Hide sidebar"]')) || Boolean($('[aria-label="Show sidebar"]'))
      )

      // Drag to resize; the width is remembered across tabs.
      if ($('.sidebar-column--hidden')) await key('b', ['meta'])
      await until(() => !$('.sidebar-column--hidden'), 2000)
      await wait(300)
      const before = width()
      await drag([20, 40, 60, 80])
      await until(() => width() > before + 40, 2000)
      const after = width()
      await check(
        'dragging its edge resizes the sidebar',
        after > before + 40,
        `before ${Math.round(before)}, after ${Math.round(after)}`
      )
      await ctx.goTo('sessions')
      await wait(300)
      await ctx.goTo('chief')
      await until(() => Boolean($('[data-sidebar] .chief-sidebar')), 3000)
      await wait(400)
      await check(
        'the width is kept after switching tabs',
        Math.abs(width() - after) <= 2,
        `${Math.round(width())} vs ${Math.round(after)}`
      )

      // Collapse with the toggle, and back with ⌘B.
      await click($('[aria-label="Hide sidebar"]'))
      await until(() => Boolean($('.sidebar-column--hidden')), 2000)
      await check('the title bar toggle collapses it', Boolean($('.sidebar-column--hidden')))
      await key('b', ['meta'])
      await until(() => !$('.sidebar-column--hidden'), 2000)
      await check('⌘B brings it back', !$('.sidebar-column--hidden'))

      // Put the width back for the sections after this one.
      await drag([-20, -40, -60, -80])
      await wait(300)
      for (let i = 0; i < 3 && Math.abs(width() - before) > 2; i++) {
        const d = Math.round(before - width())
        await drag([Math.round(d / 4), Math.round(d / 2), Math.round((3 * d) / 4), d])
        await wait(300)
      }

      // The empty chat says what the chief can do, and its examples send.
      await until(() => Boolean($('[data-chat-examples]')), 3000)
      const chips = $$('[data-chat-example]')
      await check(
        'an empty chief chat names what it can do, with three example chips',
        /Ask about any session, or tell the chief what to watch\./.test(
          $('.cr-chat-empty')?.textContent ?? ''
        ) &&
          !/session's terminal/.test($('[data-chief-screen]')?.textContent ?? '') &&
          chips.length === 3,
        $('.cr-chat-empty')?.textContent ??
          `no empty state; view ${$('[data-chief-view]')?.getAttribute('data-chief-view') ?? 'none'}, ${$$('.cr-chat-message, [data-chat-entry]').length} messages, chat ${Boolean($('.cr-chat-scroll'))}`
      )
      if (chips[0]) {
        await click(chips[0])
        await until(() => !$('[data-chat-examples]'), 4000)
        await check(
          'clicking a chip sends it',
          await until(
            () =>
              $$('[data-chief-session-chat]').some((c) =>
                (c.textContent ?? '').includes('What needs me right now?')
              ),
            4000
          )
        )
      }
    }
  }
}

type ChiefStatus = { state: string; claudeSessionId: string | null }
type Entry = { kind: string; text?: string }

export function chiefFreshStart(h: Harness): Section {
  const { ctx, check } = h
  const status = (): Promise<ChiefStatus> => api.invoke<ChiefStatus>('chief:status')
  const tool = async (name: string, args: Record<string, unknown>): Promise<string> => {
    const r = await api.invoke<{ body?: { result?: { content?: { text: string }[] } } }>(
      'dev:chief-mcp',
      'tools/call',
      { name, arguments: args }
    )
    return r.body?.result?.content?.map((c) => c.text).join('\n') ?? ''
  }
  const userText = async (id: string): Promise<string> => {
    const t = await api.invoke<{ entries?: Entry[] } | null>('chat:transcript', id)
    return (
      (t?.entries ?? [])
        // The new day's prompt comes from the app, so it reads as an app note.
        .filter((e) => e.kind === 'user' || e.kind === 'app')
        .map((e) => e.text ?? '')
        .join('\n---\n')
    )
  }
  return {
    name: 'Chief fresh start',
    run: async () => {
      await api.invoke('dev:chief-reset')
      await ctx.goTo('chief')
      let st = await status()
      for (let i = 0; i < 40 && st.state !== 'running'; i++) {
        await wait(500)
        st = await status()
      }
      const day1 = st.claudeSessionId ?? ''
      await check('the chief is running on day one', st.state === 'running' && Boolean(day1))

      // Something to carry over: two notes, a watch, and a line in day one's chat.
      const noted1 = await tool('remember', { text: 'Always say which project a session is in' })
      const noted2 = await tool('remember', { text: 'Brad reviews PRs after lunch' })
      await tool('watch', { session: 'Working session', event: 'finished' })
      await check(
        'remember adds a line each time it is called',
        /Noted: - Always say which project/.test(noted1) &&
          /Noted: - Brad reviews PRs/.test(noted2),
        `${noted1} | ${noted2}`
      )
      await api.invoke('chief:ask', 'What is on today?')
      await wait(1500)

      // The next morning: the first use starts a new session.
      await api.invoke('dev:chief-advance-day', 24)
      await ctx.goTo('sessions')
      await wait(300)
      await ctx.goTo('chief')
      let day2 = ''
      for (let i = 0; i < 90 && (!day2 || day2 === day1); i++) {
        await wait(500)
        st = await status()
        if (st.state === 'running') day2 = st.claudeSessionId ?? ''
      }
      await check(
        'a new day starts a new chief session',
        Boolean(day2) && day2 !== day1,
        `${day1} -> ${day2}`
      )

      // Its first prompt: the old chief's handover, the notes, the watch.
      let first = ''
      for (let i = 0; i < 60 && !/Fixture handover/.test(first); i++) {
        await wait(500)
        first = day2 ? await userText(day2) : ''
      }
      await check(
        "the new chief's first prompt carries the old chief's handover",
        /Fixture handover: watching Working session/.test(first),
        first.slice(0, 300)
      )
      await check(
        'and both standing notes, in order',
        first.indexOf('Always say which project a session is in') > -1 &&
          first.indexOf('Brad reviews PRs after lunch') >
            first.indexOf('Always say which project a session is in'),
        first.slice(0, 600)
      )
      await check(
        'and the watch carried over',
        /Watches that carried over: "Working session" \(finished\)/.test(first),
        first.slice(0, 600)
      )

      // Previous days lists yesterday, and opens read only.
      await until(() => Boolean($('[data-sidebar-section="chief-previous"]')), 4000)
      await check(
        'Previous days starts folded',
        !$('[data-chief-previous]') &&
          $('[data-sidebar-section="chief-previous"] [aria-expanded]')?.getAttribute(
            'aria-expanded'
          ) === 'false'
      )
      await click($('[data-sidebar-section="chief-previous"] [aria-expanded]'))
      await until(() => Boolean($('[data-chief-previous]')), 2000)
      const rows = $$('[data-chief-previous]')
      const y = new Date(Date.now() - 4 * 3_600_000)
      const yesterday = new Date(y.getFullYear(), y.getMonth(), y.getDate()).toLocaleDateString(
        [],
        { weekday: 'short', day: 'numeric', month: 'short' }
      )
      await check(
        'Previous days lists yesterday in the sidebar',
        rows.length === 1 && (rows[0].textContent ?? '').includes(yesterday),
        `${rows.map((r) => r.textContent).join(' | ')} (expected ${yesterday})`
      )
      await click(rows[0])
      await until(
        () => ($('[data-chief-session-chat]')?.textContent ?? '').includes('What is on today?'),
        5000
      )
      await check(
        "clicking it shows that day's conversation, read only",
        ($('[data-chief-session-chat]')?.textContent ?? '').includes('What is on today?') &&
          !$('[data-chief-session-chat] .cr-chat-composer') &&
          Boolean($('[data-chief-back]')),
        $('[data-chief-session-chat]')?.textContent?.slice(0, 160) ?? 'no chat'
      )
      await click($('[data-chief-back]'))
      await until(() => !$('[data-chief-previous-day]'), 2000)
      await check(
        'Back to today returns to the live chat',
        !$('[data-chief-previous-day]') && Boolean($('[data-chief-session-chat] .cr-chat-composer'))
      )

      // An update that changes the chief's tools starts it fresh the same day,
      // so it can use them now, not tomorrow.
      await api.invoke('dev:chief-stale-build')
      await ctx.goTo('sessions')
      await wait(300)
      await ctx.goTo('chief')
      let day3 = ''
      for (let i = 0; i < 90 && (!day3 || day3 === day2); i++) {
        await wait(500)
        st = await status()
        if (st.state === 'running') day3 = st.claudeSessionId ?? ''
      }
      let firstAfter = ''
      for (let i = 0; i < 60 && !/was updated/.test(firstAfter); i++) {
        await wait(500)
        firstAfter = day3 ? await userText(day3) : ''
      }
      await check(
        'after an update the chief starts fresh the same day, told why, with the handover',
        Boolean(day3) &&
          day3 !== day2 &&
          /Control Room was updated/.test(firstAfter) &&
          /Handover from earlier today's chief/.test(firstAfter),
        `${day2} -> ${day3}: ${firstAfter.slice(0, 200)}`
      )
    }
  }
}
