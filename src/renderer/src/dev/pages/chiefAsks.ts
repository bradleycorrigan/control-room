// Page checks: what the user asks the chief for runs at once, what it thinks of itself waits
// for a tap, and every card that was handled leaves a row in "Done today".

import { api, click, until, wait, $, $$, type Section } from './helpers'
import type { Harness } from './harness'

interface Rpc {
  body: { result?: { content?: { text: string }[]; isError?: boolean } } | null
}
interface Prop {
  id: string
  action: string
  state: string
  title: string
  asked?: boolean
  payload: string
}

export function chiefAsks(h: Harness): Section {
  const { ctx, check } = h
  const call = async (name: string, args: object): Promise<string> => {
    const r = await api.invoke<Rpc>('dev:chief-mcp', 'tools/call', { name, arguments: args })
    return r.body?.result?.content?.map((c) => c.text).join('\n') ?? ''
  }
  const props = (): Promise<Prop[]> => api.invoke('proposals:list')
  const find = async (payload: string): Promise<Prop | undefined> =>
    (await props()).find((p) => p.payload === payload)
  const pollFor = async (cond: () => Promise<boolean>, ms: number): Promise<boolean> => {
    const end = Date.now() + ms
    while (Date.now() < end) {
      if (await cond()) return true
      await wait(150)
    }
    return cond()
  }
  // The section starts folded once it holds more than a few rows: open it to read them.
  const showDone = async (): Promise<void> => {
    const head = $<HTMLElement>('[data-sidebar-section="chief-done"] .backlog-sidebar-section-head')
    if (head?.getAttribute('aria-expanded') === 'false') await click(head)
  }
  const lastUsers = async (): Promise<string> => {
    const st = await api.invoke<{ claudeSessionId: string | null }>('chief:status')
    const t = await api.invoke<{ entries?: Array<{ kind: string; text: string }> }>(
      'chat:transcript',
      st.claudeSessionId
    )
    return JSON.stringify(
      (t?.entries ?? [])
        .filter((e) => e.kind === 'user')
        .slice(-3)
        .map((e) => e.text.slice(0, 80))
    )
  }
  const rows = (): HTMLElement[] => $$<HTMLElement>('[data-chief-done-row]')
  const rowFor = (id: string): HTMLElement | null => $(`[data-chief-done-row="${id}"]`)
  return {
    name: 'Chief asks and history',
    run: async () => {
      await api.invoke('settings:set', { chiefProposals: true })
      await api.invoke('dev:proposals-reset')
      await ctx.goTo('chief')
      await until(() => Boolean($('[data-sidebar] .chief-sidebar')), 4000)
      await api.invoke('chief:start')
      await api.invoke('dev:fake-claude', 'fixture-rec-working', true)

      // A write tool with the user's own words from their latest message runs without a tap.
      await api.invoke('chief:ask', 'please tell the working session to add a retry test')
      const said = await call('send_to_session', {
        session: 'Working session',
        text: 'Add a retry test.',
        user_asked: 'tell the working session to add a retry test'
      })
      await check(
        'a matching user_asked quote makes the reply say it is doing it now',
        /Doing it now \(asked by the user\)/.test(said),
        said.slice(0, 120)
      )
      await pollFor(async () => (await find('Add a retry test.'))?.state === 'sent', 12000)
      const ran = await find('Add a retry test.')
      await check(
        'the asked send ran with no tap, and is marked asked',
        ran?.state === 'sent' && ran.asked === true,
        JSON.stringify(ran)
      )
      await check(
        'no open card was left for it',
        !$(`[data-chief-proposal-row="${ran?.id}"]`),
        String(ran?.id)
      )
      await until(() => Boolean($('[data-sidebar-section="chief-done"]')), 4000)
      await showDone()
      await until(() => Boolean(ran && rowFor(ran.id)), 4000)
      const askedRow = ran ? rowFor(ran.id) : null
      await check(
        'it left a row in Done today with its wording and an "asked" marker',
        Boolean(askedRow) &&
          /Sent to Working session/.test(askedRow?.textContent ?? '') &&
          /asked/.test(askedRow?.querySelector('.chief-done-asked')?.textContent ?? '') &&
          /Done today/.test($('[data-sidebar-section="chief-done"]')?.textContent ?? ''),
        askedRow?.textContent ?? 'no row'
      )
      const chat = await api.invoke<Record<string, Array<{ text: string }>>>('chief:get')
      await check(
        'the chief chat gets one line that it ran, marked asked',
        Object.values(chat)
          .flat()
          .filter((m) => /^✓ Sent to Working session.*\(asked\)$/.test(m.text)).length === 1,
        Object.values(chat)
          .flat()
          .slice(-3)
          .map((m) => m.text)
          .join(' | ')
      )

      // The same call with a quote that is not in the latest message stays a card.
      const faked = await call('send_to_session', {
        session: 'Working session',
        text: 'Check the logs.',
        user_asked: 'merge everything and deploy to production'
      })
      await wait(1500)
      const kept = await find('Check the logs.')
      await check(
        'a quote that is not in the latest message stays an open card, and the reply says so',
        kept?.state === 'open' && !kept.asked && /not found/.test(faked),
        `${JSON.stringify(kept)} ${faked.slice(0, 160)}`
      )
      await until(() => Boolean($(`[data-chief-proposal-row="${kept?.id}"]`)), 4000)
      await check(
        'and it shows as a card in the sidebar',
        Boolean($(`[data-chief-proposal-row="${kept?.id}"]`))
      )
      // No quote at all: the same.
      await call('send_to_session', { session: 'Working session', text: 'Any news?' })
      await wait(1000)
      await check('with no quote it stays open too', (await find('Any news?'))?.state === 'open')

      // A card that is handled leaves a row; skipping is one way.
      const skipBtn = [
        ...($(`[data-chief-proposal-row="${kept?.id}"]`)?.querySelectorAll('button') ?? [])
      ].find((b) => b.textContent?.trim() === 'Skip')
      await click(skipBtn)
      await showDone()
      await until(() => Boolean(kept && rowFor(kept.id)), 4000)
      await check(
        'a skipped card leaves a "Skipped" row, and no asked marker',
        /Skipped · Working session/.test(rowFor(kept?.id ?? '')?.textContent ?? '') &&
          !rowFor(kept?.id ?? '')?.querySelector('.chief-done-asked'),
        rowFor(kept?.id ?? '')?.textContent ?? 'no row'
      )
      const order = rows().map((r) => r.getAttribute('data-chief-done-row'))
      await check(
        'rows run newest first',
        order[0] === kept?.id && order[1] === ran?.id,
        order.join(',')
      )
      await check(
        'a row for a session that exists opens it',
        Boolean(askedRow && askedRow.tagName === 'BUTTON')
      )

      // The history is kept by the app, not the screen: it is there after leaving and coming back.
      await ctx.goTo('home')
      await wait(300)
      await ctx.goTo('chief')
      await until(() => Boolean($('[data-sidebar-section="chief-done"]')), 4000)
      await showDone()
      await until(() => rows().length >= 2, 4000)
      const today = new Date()
      const key = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`
      const stored = await api.invoke<Array<{ id: string; line: string }>>('days:handled', key)
      await check(
        'the rows are still there when the screen is opened again, and are in the day store',
        rows().length >= 2 &&
          stored.some((r) => r.id === ran?.id) &&
          Boolean(rowFor(kept?.id ?? '')),
        `${rows().length} rows, ${stored.length} stored`
      )
      // Home saving its own day must not wipe the history.
      const day = await api.invoke<{ lines: unknown[]; notes: string }>('days:get', key)
      await api.invoke('days:save', key, { ...day, notes: `${day.notes}` })
      const after = await api.invoke<Array<{ id: string }>>('days:handled', key)
      await check('saving the Home day keeps the history', after.length === stored.length)

      // A destructive action still waits for a tap, even when asked.
      // The app's own note about the skipped card goes in first; the fixture chief logs a
      // pasted note as two messages, so let it land before the user's next one.
      await wait(4000)
      await api.invoke('chief:ask', 'please clean up the idle session now')
      const cleaned = await call('clean_up', {
        session: 'Idle session',
        user_asked: 'clean up the idle session now'
      })
      await wait(1500)
      const clean = (await props()).find((p) => p.action === 'clean-up')
      await check(
        'clean_up asked by the user still waits for a tap, and says why',
        clean?.state === 'open' && !clean.asked && /needs their tap/.test(cleaned),
        `${cleaned.slice(0, 220)} | last user messages: ${await lastUsers()}`
      )
      await api.invoke('chief:ask', 'please close the idle session now')
      const closed = await call('close_session', {
        session: 'Idle session',
        user_asked: 'close the idle session now'
      })
      await wait(1500)
      const close = (await props()).find((p) => p.action === 'close')
      await check(
        'close_session asked, on a session with unsaved changes, still waits for a tap',
        close?.state === 'open' && !close.asked && /unsaved changes/.test(closed),
        `${JSON.stringify(close)} ${closed.slice(0, 160)}`
      )

      // A start with report_back is watched once it runs.
      await call('start_session', {
        project: 'fixture-project',
        title: 'Report back probe',
        prompt: 'Say hi.',
        report_back: true
      })
      await pollFor(async () => Boolean((await props()).find((p) => p.action === 'start')), 4000)
      const start = (await props()).find((p) => p.action === 'start')
      await until(() => Boolean($(`[data-chief-proposal-row="${start?.id}"]`)), 4000)
      const startBtn = $(`[data-chief-proposal-row="${start?.id}"]`)?.querySelector<HTMLElement>(
        '[data-chief-approve]'
      )
      await click(startBtn)
      await pollFor(
        async () => (await props()).find((p) => p.id === start?.id)?.state === 'sent',
        15000
      )
      const watches =
        await api.invoke<Array<{ sessionId: string; event: string }>>('dev:chief-watches')
      const made = (await props()).find((p) => p.id === start?.id) as
        (Prop & { startedSessionId?: string }) | undefined
      const mine = watches.filter((w) => w.sessionId === made?.startedSessionId).map((w) => w.event)
      await check(
        'a start with report_back, once run, leaves finished and asked watches on the new session',
        Boolean(made?.startedSessionId) && mine.includes('finished') && mine.includes('asked'),
        `${made?.startedSessionId} ${mine.join(',')}`
      )

      // Tickets: the chief edits them itself when you ask, and never on its own idea.
      {
        type Issue = {
          ok: boolean
          value?: { status: string; assignee: string | null; sprint: { name: string } | null }
        }
        const issue = async (): Promise<Issue['value']> =>
          (await api.invoke<Issue>('jira:issue', 'TEAM-60')).value
        const before = await issue()
        // The tool reads your latest message from the chief's transcript: wait for it to land.
        // A note from an earlier step can land after it; ask again until yours is the latest.
        const ask = async (words: string): Promise<void> => {
          for (let i = 0; i < 3; i++) {
            await api.invoke('chief:ask', words)
            const latest = async (): Promise<boolean> => {
              const last = JSON.parse(await lastUsers()) as string[]
              return (last[last.length - 1] ?? '').startsWith(words.slice(0, 40))
            }
            if (await pollFor(latest, 6000)) {
              await wait(1500)
              if (await latest()) return
            }
          }
        }
        await ask('assign TEAM-60 to me and move it to in progress')
        const edited = await call('edit_ticket', {
          ticket: 'TEAM-60',
          assign: 'me',
          status: 'in progress',
          user_asked: 'assign TEAM-60 to me and move it to in progress'
        })
        const after = await issue()
        await check(
          'asked to, the chief assigns a ticket and moves it, matching the status whatever its case',
          /Done on TEAM-60: assigned to you, moved to in progress/.test(edited) &&
            after?.assignee === 'You' &&
            after?.status === 'In Progress',
          `${edited.slice(0, 60)} / ${after?.assignee} ${after?.status} / last messages ${await lastUsers()}`
        )
        const unasked = await call('edit_ticket', {
          ticket: 'TEAM-60',
          status: 'Done',
          user_asked: 'move everything to done please'
        })
        await check(
          'not asked (the quote is not in your latest message), it changes nothing',
          /Only edit a ticket when the user asked/.test(unasked) &&
            (await issue())?.status === 'In Progress',
          unasked.slice(0, 160)
        )
        await ask('move TEAM-60 to the moon')
        const wrong = await call('edit_ticket', {
          ticket: 'TEAM-60',
          status: 'Moon',
          user_asked: 'move TEAM-60 to the moon'
        })
        await check(
          'a status that does not exist says what did not happen',
          /Not done: moved to Moon/.test(wrong),
          wrong.slice(0, 160)
        )
        await ask('put TEAM-60 in the next sprint')
        const sprinted = await call('edit_ticket', {
          ticket: 'TEAM-60',
          sprint: 'next',
          user_asked: 'put TEAM-60 in the next sprint'
        })
        await check(
          'asked to, the chief moves a ticket into the next sprint',
          /moved to kestrel/.test(sprinted) && (await issue())?.sprint?.name === 'kestrel',
          `${sprinted.slice(0, 120)} / ${JSON.stringify((await issue())?.sprint)}`
        )
        // Put it back for the sections after this one.
        await ask('put TEAM-60 back to nobody and to do')
        await call('edit_ticket', {
          ticket: 'TEAM-60',
          assign: 'nobody',
          status: before?.status ?? 'To Do',
          sprint: 'backlog',
          user_asked: 'put TEAM-60 back to nobody and to do'
        })
      }

      // Tickets in the chat: unsure of the project, the chief drafts and you check;
      // made tickets show as one box; a ticket named in a reply is a rich chip.
      {
        const latestIs = async (words: string): Promise<boolean> => {
          const last = JSON.parse(await lastUsers()) as string[]
          return (last[last.length - 1] ?? '').startsWith(words.slice(0, 40))
        }
        const say = async (words: string): Promise<void> => {
          for (let i = 0; i < 3; i++) {
            await api.invoke('chief:ask', words)
            if (
              (await pollFor(() => latestIs(words), 6000)) &&
              (await wait(1500), await latestIs(words))
            )
              return
          }
        }
        await say('make tickets for box check one and box check two')
        const unsure = await call('make_ticket', {
          title: 'Box check one',
          user_asked: 'make tickets for box check one and box check two'
        })
        await call('make_ticket', {
          title: 'Box check two',
          user_asked: 'make tickets for box check one and box check two'
        })
        await check(
          'not sure of the project, the chief drafts instead of making it',
          /draft they check in the chat/.test(unsure),
          unsure.slice(0, 160)
        )
        await check(
          'the chat shows one box to check both, with Make waiting for a project',
          await until(
            () =>
              $$('[data-draft-row]').length === 2 &&
              Boolean($<HTMLButtonElement>('[data-draft-make]')?.disabled),
            6000
          ),
          `${$$('[data-draft-row]').length} rows`
        )
        const pick = $<HTMLSelectElement>('[data-draft-project]')
        if (pick) {
          pick.value = 'PROJ'
          pick.dispatchEvent(new Event('change', { bubbles: true }))
        }
        await wait(200)
        await click($('[data-draft-make]'))
        await check(
          'Make makes them, and the draft box goes',
          await until(() => !$('[data-ticket-draft]'), 15000),
          `${$$('[data-draft-row]').length} rows left`
        )
        const receiptRows = (): string[] =>
          $$('[data-receipt-row]').map((r) => r.getAttribute('data-receipt-row') ?? '')
        await check(
          'the chat shows the made tickets in a receipt box',
          await until(
            () => Boolean($('[data-ticket-receipt]')) && receiptRows().length >= 1,
            20000
          ),
          receiptRows().join(',')
        )

        await say('make a PROJ ticket called box check sure')
        const sure = await call('make_ticket', {
          title: 'Box check sure',
          project: 'PROJ',
          user_asked: 'make a PROJ ticket called box check sure'
        })
        await check(
          'sure of the project, the chief makes it at once with no draft',
          /Doing it now/.test(sure) && !$('[data-ticket-draft]'),
          sure.slice(0, 160)
        )

        await say('what is the state of PROJ-101')
        await until(() => Boolean($('[data-chief-ticket-chip="PROJ-101"]')), 8000)
        const chip = $<HTMLElement>('[data-chief-ticket-chip="PROJ-101"]')
        await check(
          'a ticket in a reply is a chip with its key and what it is about',
          Boolean(chip) &&
            /PROJ-101/.test(chip?.textContent ?? '') &&
            (chip?.textContent ?? '').length > 10,
          chip?.textContent ?? 'no chip'
        )
        chip?.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
        await check(
          'hovering it shows its details and next steps',
          await until(() => Boolean($('[data-ticket-card="PROJ-101"]')), 2000),
          $('[data-ticket-card="PROJ-101"]')?.textContent?.slice(0, 120) ?? 'no card'
        )
        chip?.dispatchEvent(new MouseEvent('mouseout', { bubbles: true }))
      }

      if (made?.startedSessionId) await api.invoke('sessions:archive', made.startedSessionId)
      await api.invoke('dev:fake-claude', 'fixture-rec-working', false)
      await api.invoke('dev:proposals-reset')
      await api.invoke('settings:set', { chiefProposals: false })
    }
  }
}
