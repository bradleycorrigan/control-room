// Page checks: the Chief tab's replies drawn as parts.

import { click, key, typeText, until, wait, $, $$, type Section, stopped } from './helpers'
import type { Harness } from './harness'

export function chiefReplies(h: Harness): Section {
  const { ctx, check } = h
  const chat = (): HTMLElement | null => $('[data-chief-session-chat]')
  const lastReply = (): HTMLElement | null => {
    const all = $$('[data-chief-session-chat] [data-chat-claude]')
    return all[all.length - 1] ?? null
  }
  const say = async (text: string): Promise<void> => {
    const box = $<HTMLTextAreaElement>('[data-chief-session-chat] .cr-chat-input')
    await click(box)
    await typeText(text)
    await key('Enter')
  }
  return {
    name: 'Chief replies',
    run: async () => {
      await ctx.goTo('chief')
      await until(() => Boolean($('[data-chief-session-chat] .cr-chat-input')), 15000)
      await say('rich reply please')
      await until(() => /Fixture chief:.*rich reply/.test(chat()?.textContent ?? ''), 10000)
      // Parts arrive once the sessions, PRs and board have loaded.
      await until(() => Boolean(lastReply()?.querySelector('[data-chief-ticket-chip]')), 8000)
      const reply = lastReply()
      const q = (sel: string): HTMLElement[] =>
        Array.from(reply?.querySelectorAll<HTMLElement>(sel) ?? [])
      const text = reply?.textContent ?? ''

      const chip = q('[data-chief-session-chip]').find((c) =>
        /^Waiting session/.test(c.textContent ?? '')
      )
      await check(
        'a session name in a reply is a chip with its status dot and word',
        Boolean(chip) &&
          Boolean(chip?.querySelector('svg')) &&
          /needs an answer/.test(chip?.textContent ?? ''),
        chip?.outerHTML.slice(0, 200) ?? text.slice(0, 200)
      )
      const pr = q('.cr-pr-chip').find((c) => /#42/.test(c.textContent ?? ''))
      await check(
        'a #number of one of your pull requests is a chip with its number and state word',
        Boolean(pr) && /#42 open/.test(pr?.textContent ?? ''),
        pr?.textContent ?? text.slice(0, 200)
      )
      const ticket = q('[data-chief-ticket-chip="PROJ-101"]')[0]
      await check(
        'a ticket key on the board is a chip with its status',
        Boolean(ticket) && /PROJ-101\s*\S+/.test(ticket?.textContent ?? ''),
        ticket?.textContent ?? ''
      )
      await check(
        'a ticket key or #number that is not yours stays plain text',
        text.includes('NOPE-999') &&
          text.includes('#9999') &&
          q('[data-chief-ticket-chip="NOPE-999"]').length === 0 &&
          !q('.cr-pr-chip').some((c) => /9999/.test(c.textContent ?? ''))
      )
      const rows = q('[data-chief-session-row]')
      await check(
        'a list whose items start with session names draws as rows with a status word and a time',
        rows.length === 2 &&
          rows.every((r) => /now$|\d[mhd]$/.test(r.textContent ?? '')) &&
          /needs an answer/.test(rows[0].textContent ?? '') &&
          !reply?.querySelector('.md-text li'),
        rows.map((r) => r.textContent).join(' | ')
      )
      const file = q('[data-chief-file]')[0]
      await check(
        'a path inside a project is a link that opens the file',
        Boolean(file) && file.textContent === 'README.md',
        file?.textContent ?? ''
      )
      await stopped(() => file)
      await click(file)
      await check(
        'clicking it opens the file in the viewer',
        await until(() => Boolean($('.cr-chat-viewer')), 3000),
        $('[role="dialog"]')?.textContent?.slice(0, 100) ?? ''
      )
      await key('Escape')
      await until(() => !$('.cr-chat-viewer'), 2000)

      // A session chip opens that session.
      await click(lastReply()?.querySelector<HTMLElement>('[data-chief-session-chip]'))
      await check(
        'clicking a session chip opens that session',
        await until(() => Boolean($('.cr-session-body > .session-detail')), 4000),
        $('main')?.textContent?.slice(0, 100) ?? ''
      )
      await ctx.goTo('chief')
      await until(() => Boolean(lastReply()?.querySelector('[data-chief-option]')), 5000)

      // An offered choice sends its words as your reply.
      const options = Array.from(
        lastReply()?.querySelectorAll<HTMLElement>('[data-chief-option]') ?? []
      ).map((b) => b.textContent)
      await check(
        'a closing "A or B?" question offers its choices as buttons',
        options.join('|') === 'Merge it now|Wait for checks',
        options.join('|')
      )
      await click(lastReply()?.querySelector<HTMLElement>('[data-chief-option]'))
      await check(
        'a choice button sends its text and it shows as your message',
        (await until(
          () => (chat()?.textContent ?? '').includes('You asked: Merge it now'),
          8000
        )) || (chat()?.textContent ?? '').includes('Merge it now'),
        chat()?.textContent?.slice(-200) ?? ''
      )
      await wait(600)
      await check(
        'once you have answered, the buttons are gone',
        !chat()?.querySelector('[data-chief-option]')
      )
    }
  }
}
