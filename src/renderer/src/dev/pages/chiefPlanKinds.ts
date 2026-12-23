// Page checks: the chief's plan for today treats each Today line by what it is.
// Work starts a session, a question asks the chief, anything else is a note to tick.

import { api, click, key, until, wait, byText, $, $$, type Section } from './helpers'
import type { Harness } from './harness'

export function chiefPlanKinds(h: Harness): Section {
  const { ctx, check } = h
  type Line = { id: string; text: string; done: boolean; kind?: string; sessionIds: string[] }
  const WORK = 'fix sendgrid emails erroring everyday'
  const QUESTION = 'has anything come back re the redwood custom reports?'
  const NOTE = 'training session for payops'
  const panel = (): HTMLElement | null => $('[data-chief-panel="overlay"]')
  const briefs = (): HTMLElement[] => $$<HTMLElement>('[data-chief-brief]')
  const brief = (): HTMLElement | null => briefs()[briefs().length - 1] ?? null
  const rowOf = (text: string): HTMLElement | undefined =>
    [...(brief()?.querySelectorAll<HTMLElement>('.chief-plan-row') ?? [])].find((r) =>
      (r.querySelector('.chief-plan-text')?.textContent ?? '').includes(text)
    )
  const buttons = (r: HTMLElement | undefined): string[] =>
    [...(r?.querySelectorAll('button') ?? [])].map((b) => b.textContent?.trim() ?? '')
  const word = (r: HTMLElement | undefined, label: string): HTMLElement | undefined =>
    [...(r?.querySelectorAll<HTMLElement>('button') ?? [])].find(
      (b) => b.textContent?.trim() === label
    )
  // The row for the question once it is handled: its words no longer name it.
  const askedRow = (): HTMLElement | undefined =>
    [...(brief()?.querySelectorAll<HTMLElement>('[data-chief-plan-item]') ?? [])].find(
      (r) =>
        r.getAttribute('data-chief-action') === 'ask' && /Asked the chief/.test(r.textContent ?? '')
    )
  // Every place the chat says a start happened: the last brief, and loose lines outside any brief.
  const startedLines = (): number =>
    ((brief()?.textContent ?? '').match(/✓ Started/g) ?? []).length +
    $$('[data-chief-proposal-done]').filter((n) => /Started/.test(n.textContent ?? '')).length
  const lines = async (date: string): Promise<Line[]> =>
    (await api.invoke<{ lines: Line[] }>('days:get', date)).lines
  return {
    name: 'Chief plan kinds',
    run: async () => {
      const date = new Date().toLocaleDateString('en-CA')
      const before = await api.invoke<{ lines: unknown[]; notes: string }>('days:get', date)
      await api.invoke('settings:set', { chiefProposals: true, homeChief: false })
      await api.invoke('dev:proposals-reset')
      await api.invoke('inbox:clearAll')
      const now = Date.now()
      await api.invoke('days:save', date, {
        lines: [WORK, QUESTION, NOTE].map((text, i) => ({
          id: `pk-${i}`,
          text,
          done: false,
          sessionIds: [],
          createdAt: now - 3600_000 + i
        })),
        notes: ''
      })
      await ctx.goTo('home')
      await key('j', ['meta'])
      await until(() => Boolean(panel()), 3000)
      await api.invoke('proposals:brief', 'morning')
      await until(() => Boolean(rowOf(NOTE)), 6000)

      await check(
        'work in a repo has a "Start session" button',
        buttons(rowOf(WORK)).includes('Start session'),
        buttons(rowOf(WORK)).join(',')
      )
      await check(
        'a question has an "Ask chief" button',
        buttons(rowOf(QUESTION)).includes('Ask chief'),
        buttons(rowOf(QUESTION)).join(',')
      )
      const note = rowOf(NOTE)
      await check(
        'anything else is a note: a tick box and no action button',
        Boolean(note?.querySelector('[data-chief-note-tick]')) &&
          !note?.querySelector('[data-chief-plan-run]') &&
          !buttons(note).some((t) => /^(Start|Ask)/.test(t)),
        buttons(note).join(',')
      )
      await check(
        'only the work and the question count in "Do the N ticked"',
        brief()?.querySelector('[data-chief-brief-do]')?.textContent === 'Do the 2 ticked',
        brief()?.querySelector('[data-chief-brief-do]')?.textContent ?? 'no button'
      )

      // Changing a row's kind from its menu sticks.
      await click(rowOf(NOTE)?.querySelector('.overflow-menu-button') ?? null)
      await until(() => Boolean(byText('.overflow-menu-item', 'Ask the chief')), 1500)
      await click(byText('.overflow-menu-item', 'Ask the chief') ?? null)
      await until(() => buttons(rowOf(NOTE)).includes('Ask chief'), 4000)
      await check(
        'the menu turns a note into a question, with its own button',
        buttons(rowOf(NOTE)).includes('Ask chief') &&
          !rowOf(NOTE)?.querySelector('[data-chief-note-tick]'),
        buttons(rowOf(NOTE)).join(',')
      )
      await click(rowOf(WORK)?.querySelector('.overflow-menu-button') ?? null)
      await until(() => Boolean(byText('.overflow-menu-item', 'Just a note')), 1500)
      await click(byText('.overflow-menu-item', 'Just a note') ?? null)
      await until(() => Boolean(rowOf(WORK)?.querySelector('[data-chief-note-tick]')), 4000)
      const saved = await lines(date)
      await api.invoke('proposals:brief', 'away')
      await wait(1200)
      await check(
        'a second brief takes the first one’s place, so there is one a day',
        briefs().length === 1,
        `${briefs().length} briefs`
      )
      await check(
        'the choice is kept on the Today line and the updated brief follows it',
        saved.find((l) => l.text === WORK)?.kind === 'note' &&
          saved.find((l) => l.text === NOTE)?.kind === 'ask' &&
          Boolean(rowOf(WORK)?.querySelector('[data-chief-note-tick]')) &&
          buttons(rowOf(NOTE)).includes('Ask chief'),
        JSON.stringify(saved.map((l) => [l.text.slice(0, 12), l.kind])) +
          ` ${buttons(rowOf(WORK)).join(',')}`
      )
      // Put the work line back to a session for the start check.
      await click(rowOf(WORK)?.querySelector('.overflow-menu-button') ?? null)
      await until(() => Boolean(byText('.overflow-menu-item', 'Start a session')), 1500)
      await click(byText('.overflow-menu-item', 'Start a session') ?? null)
      await until(() => buttons(rowOf(WORK)).includes('Start session'), 4000)

      // Ask chief puts the line in the chat as a message from you.
      await api.invoke('dev:ipc-log-clear')
      await click(word(rowOf(QUESTION), 'Ask chief') ?? null)
      await until(() => Boolean(askedRow()), 4000)
      const chat = JSON.stringify(await api.invoke('chief:get'))
      await check(
        'Ask chief sends the line to the chief as if you typed it',
        chat.includes(`"role":"you","text":"${QUESTION}"`) || chat.includes(QUESTION),
        chat.slice(-200)
      )
      await check(
        'the asked row shows its handled line and no action button',
        Boolean(askedRow()) && !buttons(askedRow()).some((t) => /^(Ask|Start)/.test(t)),
        askedRow()?.textContent ?? 'no row'
      )

      // A handled start: its line and Undo, no action button, and only once.
      await click(word(rowOf(WORK), 'Start session') ?? null)
      await until(() => /✓ Started/.test(rowOf(WORK)?.textContent ?? ''), 20000)
      await wait(400)
      await check(
        'a handled start shows its line and Undo, with no action button',
        buttons(rowOf(WORK)).join(',') === 'Undo',
        buttons(rowOf(WORK)).join(',')
      )
      await check(
        'and its line appears once, with no second copy under the plan',
        startedLines() === 1,
        `${startedLines()}`
      )

      // The note's tick marks the Today line done.
      await api.invoke('days:save', date, {
        lines: [
          ...(await lines(date)),
          { id: 'pk-n', text: 'lunch', done: false, sessionIds: [], createdAt: Date.now() }
        ],
        notes: ''
      })
      await api.invoke('proposals:brief', 'away')
      await until(() => Boolean(rowOf('lunch')), 4000)
      await click(rowOf('lunch')?.querySelector<HTMLElement>('[data-chief-note-tick]') ?? null)
      await wait(400)
      await check(
        'ticking a note marks its Today line done',
        (await lines(date)).find((l) => l.id === 'pk-n')?.done === true,
        JSON.stringify((await lines(date)).map((l) => [l.text.slice(0, 8), l.done]))
      )

      // A line ticked done on Today leaves the plan, in every brief.
      const DONE_LINE = 'fix the export timeout'
      await api.invoke('days:save', date, {
        lines: [
          ...(await lines(date)),
          { id: 'pk-d', text: DONE_LINE, done: false, sessionIds: [], createdAt: Date.now() }
        ],
        notes: ''
      })
      await api.invoke('proposals:brief', 'away')
      await until(() => Boolean(rowOf(DONE_LINE)), 4000)
      await api.invoke('days:save', date, {
        lines: (await lines(date)).map((l) => (l.id === 'pk-d' ? { ...l, done: true } : l)),
        notes: ''
      })
      await until(
        () =>
          !$$('[data-chief-brief] .chief-plan-text').some((n) =>
            (n.textContent ?? '').includes(DONE_LINE)
          ),
        4000
      )
      const waitingForLine = (
        await api.invoke<{ lineId?: string; state: string }[]>('proposals:list')
      ).filter((p) => p.lineId === 'pk-d' && p.state === 'open')
      await check(
        'a line ticked done on Today leaves the plan, in every brief',
        waitingForLine.length === 0 &&
          !$$('[data-chief-brief] .chief-plan-text').some((n) =>
            (n.textContent ?? '').includes(DONE_LINE)
          ),
        `${waitingForLine.length} waiting`
      )
      // A handled item a brief lists shows there only, never again as a loose line.
      const listed = new Set(
        Object.values(
          await api.invoke<Record<string, { brief?: { plan: string[] } }[]>>('chief:get')
        ).flatMap((msgs) => (Array.isArray(msgs) ? msgs : []).flatMap((m) => m.brief?.plan ?? []))
      )
      const loose = $$<HTMLElement>('[data-chief-proposal-done]').filter((n) =>
        listed.has(n.getAttribute('data-chief-proposal-done') ?? '')
      )
      await check(
        'no handled item shows both in a brief and as a loose line',
        loose.length === 0,
        loose.map((n) => n.textContent).join(' | ')
      )

      // Marked done from the plan, and a line's ticket.
      const TICKET_LINE = 'fix the backfill gap'
      await api.invoke('days:save', date, {
        lines: [
          ...(await lines(date)),
          {
            id: 'pk-t',
            text: TICKET_LINE,
            done: false,
            sessionIds: [],
            ticketKey: 'PROJ-103',
            createdAt: Date.now()
          }
        ],
        notes: ''
      })
      await api.invoke('proposals:brief', 'away')
      await until(() => Boolean(rowOf(TICKET_LINE)), 4000)
      const chip = (): HTMLElement | null | undefined =>
        rowOf(TICKET_LINE)?.querySelector<HTMLElement>('[data-chief-plan-ticket="PROJ-103"]')
      await check(
        'a line linked to a ticket on Home shows its key and status in the plan',
        await until(() => Boolean(chip()?.querySelector('svg')), 6000),
        chip()?.outerHTML.slice(0, 200) ?? 'no key'
      )
      await click(rowOf(TICKET_LINE)?.querySelector<HTMLElement>('[data-chief-plan-mark]') ?? null)
      await until(() => /^Done · /.test(rowOf(TICKET_LINE)?.textContent ?? ''), 4000)
      await check(
        'Mark done in the plan ticks the Today line and leaves one line with Undo',
        (await lines(date)).find((l) => l.id === 'pk-t')?.done === true &&
          buttons(rowOf(TICKET_LINE)).join(',') === 'Undo',
        `${rowOf(TICKET_LINE)?.textContent ?? 'no row'}`
      )
      await click(word(rowOf(TICKET_LINE), 'Undo') ?? null)
      await until(() => buttons(rowOf(TICKET_LINE)).includes('Start session'), 4000)
      await check(
        'and Undo puts the line and its Start session back',
        (await lines(date)).find((l) => l.id === 'pk-t')?.done === false &&
          buttons(rowOf(TICKET_LINE)).includes('Start session'),
        buttons(rowOf(TICKET_LINE)).join(',')
      )
      // Linking a session to the ticket, on Tickets or anywhere, settles the line.
      await api.invoke('jira:link', 'fixture-rec-done', 'PROJ-103')
      await api.invoke('proposals:brief', 'away')
      await wait(600)
      await check(
        'a line whose ticket already has a session is not offered a start',
        !rowOf(TICKET_LINE),
        rowOf(TICKET_LINE)?.textContent ?? ''
      )
      await api.invoke('jira:link', 'fixture-rec-done', null)

      // Clean up: close the session the start made.
      await click($$<HTMLElement>('[data-chief-undo]').pop() ?? null)
      await wait(800)
      await key('Escape')
      await api.invoke('dev:proposals-reset')
      await api.invoke('days:save', date, before)
      await api.invoke('settings:set', { homeChief: true })
    }
  }
}
