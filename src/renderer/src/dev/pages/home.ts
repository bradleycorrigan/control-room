// Page checks: home.

import {
  api,
  wait,
  input,
  click,
  key,
  typeText,
  until,
  byText,
  openSettingsSection,
  log,
  $,
  $$,
  type Section
} from './helpers'
import type { Harness } from './harness'
import type { AppSettings } from '../../../../main/store/types'

export function home(h: Harness): Section {
  const { setText, ctx, check } = h
  // ---- Home ----
  return {
    name: 'Home',
    run: async () => {
      type Line = {
        id: string
        text: string
        done: boolean
        doneAt?: number
        sessionIds: string[]
        ticketKey?: string
        groupId?: string
        createdAt: number
      }
      type Doc = { lines: Line[]; notes: string; carryHandled?: string[]; wrapUpDone?: boolean }
      const pad = (n: number): string => String(n).padStart(2, '0')
      const keyOf = (d: Date): string =>
        `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
      const base = new Date()
      const today = keyOf(base)
      const past = keyOf(new Date(base.getFullYear(), base.getMonth(), base.getDate() - 3))
      const tomorrow = keyOf(new Date(base.getFullYear(), base.getMonth(), base.getDate() + 1))
      const blank: Doc = { lines: [], notes: '' }
      const mk = (id: string, text: string, over: Partial<Line> = {}): Line => ({
        id,
        text,
        done: false,
        sessionIds: [],
        createdAt: 1,
        ...over
      })
      const saveDoc = (date: string, doc: Doc): Promise<boolean> =>
        api.invoke<boolean>('days:save', date, doc)
      const readDoc = (date: string): Promise<Doc> => api.invoke<Doc>('days:get', date)
      const lines = (): HTMLElement[] => $$('[data-day-line]')
      const lineWith = (text: string): HTMLElement | undefined =>
        lines().find((l) => (l.querySelector('.day-line-text')?.textContent ?? '') === text)
      const hoverOn = async (el: HTMLElement | undefined): Promise<void> => {
        if (!el) return
        const r = el.getBoundingClientRect()
        await api.invoke('dev:input', {
          type: 'mouseMove',
          x: Math.round(r.left + 24),
          y: Math.round(r.top + r.height / 2)
        })
        await wait(150)
      }
      const act = async (line: HTMLElement | undefined, label: string): Promise<void> => {
        await hoverOn(line)
        await click(line?.querySelector(`[aria-label="${label}"]`))
      }
      const remount = async (): Promise<void> => {
        await ctx.goTo('sessions')
        await wait(150)
        await ctx.goTo('home')
        await until(() => Boolean($('[data-home-day]')), 3000)
        await wait(300)
      }

      const original = await api.invoke<Partial<AppSettings>>('settings:get')
      const storedProject = localStorage.getItem('home-day-project')
      // No wrap-up card until the check for it: it would sit above the list.
      await api.invoke('settings:set', { homeWrapUp: false, homeChief: false })
      await saveDoc(today, blank)
      await saveDoc(tomorrow, blank)
      await saveDoc(past, {
        lines: [
          mk('p1', 'Review the retry PR', { ticketKey: 'PROJ-102' }),
          mk('p2', 'Tidy the old branches'),
          mk('p3', 'Fix the export', { done: true, ticketKey: 'PROJ-101' })
        ],
        notes: ''
      })
      localStorage.removeItem('home-day-project')
      const sessionsNow =
        await api.invoke<
          { key: string; status: string; record: { id: string; title: string } | null }[]
        >('sessions:list')
      const titleOf = (id: string): string =>
        sessionsNow.find((x) => x.record?.id === id)?.record?.title ?? ''
      const startedIds: string[] = []
      try {
        // A fresh mount, so Home reads the days seeded above.
        await remount()

        // The page itself
        const weekday = base.toLocaleDateString('en-GB', { weekday: 'long' })
        await check(
          'Home shows the date as its heading',
          ($('.day-title')?.textContent ?? '').startsWith(weekday),
          $('.day-title')?.textContent ?? 'no heading'
        )
        const column = $('.day-column')?.getBoundingClientRect()
        await check(
          'the day sits in a readable column, no wider than 760px',
          Boolean(column) && column!.width <= 761 && column!.width > 400,
          `${Math.round(column?.width ?? 0)}px`
        )
        await check(
          'there is no dock column when none is given',
          !$('.chief-dock-panel') && Boolean($('[data-day-standup]'))
        )

        // Carry-over: yesterday's open lines, with Keep and Drop
        const pastWeekday = new Date(
          base.getFullYear(),
          base.getMonth(),
          base.getDate() - 3
        ).toLocaleDateString('en-GB', { weekday: 'long' })
        await check(
          'carry-over lists the earlier day’s unticked lines under its weekday',
          (await until(() => $$('[data-carry-line]').length === 2)) &&
            new RegExp(`From ${pastWeekday}`).test($('[data-day-carry]')?.textContent ?? ''),
          `${$('[data-day-carry]')?.textContent ?? 'no carry-over'}; stored: ${JSON.stringify(await api.invoke('days:latestBefore', today))}`
        )
        await click(byText('[data-carry-line] button', 'Keep'))
        await check(
          'Keep brings a line onto today, with its ticket',
          (await until(() => Boolean(lineWith('Review the retry PR')))) &&
            lineWith('Review the retry PR')?.querySelector('[data-day-key]')?.textContent ===
              'PROJ-102'
        )
        await click(byText('[data-carry-line] button', 'Drop'))
        await check(
          'Drop clears it without adding it, and the section goes',
          (await until(() => !$('[data-day-carry]'))) && !lineWith('Tidy the old branches')
        )

        // Adding lines
        const newInput = (): HTMLInputElement | null =>
          $<HTMLInputElement>('[data-day-input="new"]')
        await click(newInput())
        await typeText('Check the nightly job')
        await key('Enter')
        await check(
          'Enter adds a line and leaves the new line empty',
          Boolean(lineWith('Check the nightly job')) && (newInput()?.value ?? 'x') === ''
        )
        const dotOf = (el: HTMLElement | undefined): string | null =>
          el?.querySelector('[data-day-dot]')?.getAttribute('data-day-dot') ?? null
        await check(
          'a line with no sessions has a hollow dot and no words',
          dotOf(lineWith('Check the nightly job')) === 'none' &&
            !lineWith('Check the nightly job')?.querySelector('[data-day-word]')
        )

        // A ticket key links the ticket, and "Open KEY" opens it
        await click(newInput())
        await typeText('Look at PROJ-101 again')
        await key('Enter')
        const keyed = lineWith('Look at PROJ-101 again')
        await check(
          'a ticket key in the text links that ticket',
          keyed?.querySelector('[data-day-key]')?.textContent === 'PROJ-101'
        )
        const more = async (line: HTMLElement | undefined, label: string): Promise<void> => {
          await hoverOn(line)
          await click(line?.querySelector('[data-day-more]') ?? null)
          await until(() => Boolean(byText('[role="menu"] button', label)), 1500)
          await click(byText('[role="menu"] button', label))
        }
        await more(keyed, 'Open PROJ-101')
        await check(
          'Open PROJ-101 opens the ticket peek',
          await until(
            () => ($('.backlog-drawer')?.getAttribute('aria-label') ?? '').startsWith('PROJ-101'),
            4000
          ),
          $('.backlog-drawer')?.getAttribute('aria-label') ?? 'no panel'
        )
        await key('Escape')
        await until(() => !$('.backlog-drawer'))

        // Ticket: link an existing ticket from the same picker the session header uses
        const plain = lineWith('Check the nightly job')
        await more(plain, 'Ticket…')
        await check(
          'Ticket opens the create-or-link picker',
          await until(() => Boolean($('.backlog-picker')), 2000)
        )
        const existing = $$<HTMLElement>('.backlog-picker [role="option"]').find(
          (o) => o.dataset.value && o.dataset.value !== '__create__'
        )
        const linkedKey = existing?.dataset.value ?? ''
        await click(existing)
        await check(
          'picking an existing ticket puts its key on the row and saves it in the day',
          (await until(
            () =>
              lineWith('Check the nightly job')?.querySelector('[data-day-key]')?.textContent ===
              linkedKey
          )) &&
            (await (async () => {
              await wait(700)
              return (await readDoc(today)).lines.some(
                (l) => l.text === 'Check the nightly job' && l.ticketKey === linkedKey
              )
            })()),
          linkedKey || 'no ticket offered'
        )

        // @ links a session, and the dot and words follow its status
        const waiting = sessionsNow.find((x) => x.record?.id === 'fixture-rec-waiting')
        await click(newInput())
        await typeText('Answer the question')
        await typeText('@')
        await check(
          'typing @ opens a picker over the live sessions',
          await until(() => Boolean($('.backlog-picker')), 2000),
          'no picker'
        )
        await typeText(titleOf('fixture-rec-waiting'))
        await key('Enter')
        await check(
          'picking a session puts it on the line as a chip',
          await until(() => /Waiting session/.test($('[data-day-chip]')?.textContent ?? ''), 2000)
        )
        $<HTMLInputElement>('[data-day-input="new"]')?.focus()
        await key('Enter')
        {
          // The add row stays focused after Enter. It must not fill, or it
          // merges with a highlighted line above into one block.
          const addRow = $('[data-day-input="new"]')?.closest<HTMLElement>('.day-line')
          await until(() => addRow?.contains(document.activeElement) ?? false, 1000)
          const bg = addRow ? getComputedStyle(addRow).backgroundColor : 'no add row'
          await check(
            'the focused add row has no fill of its own',
            bg === 'rgba(0, 0, 0, 0)' || bg === 'transparent',
            `background: ${bg}; focused: ${addRow?.contains(document.activeElement)}`
          )
        }
        const linkedLine = lineWith('Answer the question')
        await check(
          'a line linked to a session that needs an answer shows that dot and word',
          Boolean(waiting) &&
            dotOf(linkedLine) === 'needs_attention' &&
            /needs an answer/.test(linkedLine?.querySelector('[data-day-word]')?.textContent ?? ''),
          `${dotOf(linkedLine)} / ${linkedLine?.querySelector('[data-day-word]')?.textContent ?? 'no words'}`
        )

        // Hover actions: Edit, Done, Delete
        const target = (): HTMLElement | undefined => lineWith('Check the nightly job')
        await hoverOn(target())
        const actions = target()?.querySelector<HTMLElement>('[data-day-actions]')
        await check(
          'hovering a line shows Edit, Done, Delete and a More button, and the title is not clipped',
          Boolean(actions) &&
            actions!.getBoundingClientRect().width > 0 &&
            ['Edit', 'Done', 'Delete', 'More'].every((l) =>
              actions!.querySelector(`[aria-label="${l}"]`)
            ) &&
            actions!.querySelectorAll('button').length === 4 &&
            (() => {
              const t = target()?.querySelector<HTMLElement>('.day-line-text')
              return Boolean(t) && t!.scrollWidth <= t!.clientWidth
            })(),
          `${actions?.querySelectorAll('button').length} buttons`
        )
        await click(actions?.querySelector('[data-day-more]') ?? null)
        await until(() => Boolean($('[role="menu"][aria-label="More for this line"]')), 1500)
        await check(
          'the More menu offers Start session and the ticket action',
          Boolean(byText('[role="menu"] button', 'Start session')) &&
            (Boolean(byText('[role="menu"] button', 'Ticket…')) ||
              /Open [A-Z]+-\d+/.test($('[role="menu"]')?.textContent ?? '')),
          $('[role="menu"]')?.textContent ?? 'no menu'
        )
        await key('Escape')
        await act(target(), 'Edit')
        await until(() => Boolean($('[data-day-input="edit"]')))
        setText($<HTMLInputElement>('[data-day-input="edit"]'), 'Check the weekly job')
        await key('Enter')
        await check(
          'Edit changes the line in place; Enter saves',
          Boolean(lineWith('Check the weekly job')) && !lineWith('Check the nightly job')
        )
        await act(lineWith('Check the weekly job'), 'Edit')
        await until(() => Boolean($('[data-day-input="edit"]')))
        setText($<HTMLInputElement>('[data-day-input="edit"]'), 'Something else')
        // The Escape has to land in the edit box. Under a busy full run the
        // box was sometimes not focused yet, so the key went nowhere.
        $<HTMLInputElement>('[data-day-input="edit"]')?.focus()
        await until(() => document.activeElement === $('[data-day-input="edit"]'), 2000)
        await key('Escape')
        await check(
          'Escape cancels an edit',
          await until(
            () =>
              !$('[data-day-input="edit"]') &&
              Boolean(lineWith('Check the weekly job')) &&
              !lineWith('Something else'),
            3000
          ),
          `edit box open: ${Boolean($('[data-day-input="edit"]'))}; focus: ${document.activeElement?.tagName}`
        )
        await act(lineWith('Check the weekly job'), 'Done')
        await check(
          'Done strikes the line through',
          await until(() =>
            Boolean(lineWith('Check the weekly job')?.classList.contains('day-line--done'))
          )
        )
        await click(lineWith('Check the weekly job')?.querySelector('.day-dot-button'))
        await check(
          'clicking the dot toggles it back',
          await until(() => !lineWith('Check the weekly job')?.classList.contains('day-line--done'))
        )
        {
          // A ticket's key is a Tag: centred on the line, and the row is as tall as one without.
          const plain = lineWith('Check the weekly job')
          const keyed = lineWith('Review the retry PR')
          const tag = keyed?.querySelector<HTMLElement>('[data-day-key]')
          const text = keyed?.querySelector<HTMLElement>('.day-line-text')
          const mid = (e: Element | null | undefined): number => {
            const r = e?.getBoundingClientRect()
            return r ? r.top + r.height / 2 : -999
          }
          await check(
            'a ticket tag is 20 high with radius 6, and its row is as tall as a plain row',
            Boolean(plain && keyed && tag) &&
              Math.round(tag!.getBoundingClientRect().height) === 20 &&
              parseFloat(getComputedStyle(tag!).borderTopLeftRadius) === 6 &&
              Math.abs(
                keyed!.getBoundingClientRect().height - plain!.getBoundingClientRect().height
              ) <= 1,
            `tag ${Math.round(tag?.getBoundingClientRect().height ?? -1)}; keyed row ${Math.round(keyed?.getBoundingClientRect().height ?? -1)}; plain row ${Math.round(plain?.getBoundingClientRect().height ?? -1)}`
          )
          await check(
            'a ticket tag is centred on its line’s text',
            Math.abs(mid(tag) - mid(text)) <= 2,
            `tag middle ${Math.round(mid(tag))}; text middle ${Math.round(mid(text))}`
          )
          // Ticking a line sinks it below the open lines in its list.
          await act(lineWith('Check the weekly job'), 'Done')
          await until(() =>
            Boolean(lineWith('Check the weekly job')?.classList.contains('day-line--done'))
          )
          await wait(150)
          const rows = lines().filter((l) => !l.classList.contains('day-line--new'))
          const lastOpen = rows
            .map((l) => l.classList.contains('day-line--done'))
            .lastIndexOf(false)
          const firstDone = rows.findIndex((l) => l.classList.contains('day-line--done'))
          await check(
            'ticking a line moves it below the open lines',
            firstDone > lastOpen && lineWith('Check the weekly job') === rows[firstDone],
            rows
              .map(
                (l) =>
                  `${l.classList.contains('day-line--done') ? '[x]' : '[ ]'} ${l.querySelector('.day-line-text')?.textContent}`
              )
              .join(' | ')
          )
          await click(lineWith('Check the weekly job')?.querySelector('.day-dot-button'))
          await until(() => !lineWith('Check the weekly job')?.classList.contains('day-line--done'))
        }
        await act(lineWith('Check the weekly job'), 'Delete')
        await check(
          'Delete removes the line, with an Undo toast',
          (await until(() => !lineWith('Check the weekly job'))) &&
            Boolean(byText('.toast button', 'Undo'))
        )
        await click(byText('.toast button', 'Undo'))
        await check(
          'Undo puts it back where it was',
          await until(() => Boolean(lineWith('Check the weekly job')))
        )

        // ⌘↵ adds the line and starts a session linked to it
        await click(newInput())
        await typeText('Look into the slow tests')
        await key('Enter', ['meta'])
        await check(
          '⌘↵ with no remembered project asks which project first',
          await until(() => Boolean($('.backlog-picker')), 3000),
          'no picker'
        )
        await typeText('General')
        await key('Enter')
        const slow = async (): Promise<Line | undefined> =>
          (await readDoc(today)).lines.find((l) => l.text === 'Look into the slow tests')
        await check(
          'the session starts and is linked to the line',
          await (async () => {
            for (let i = 0; i < 40; i++) {
              if ((await slow())?.sessionIds.length) return true
              await wait(250)
            }
            return false
          })(),
          JSON.stringify(await slow())
        )
        startedIds.push(...((await slow())?.sessionIds ?? []))
        await check(
          'the project is remembered',
          localStorage.getItem('home-day-project') === '"general"',
          localStorage.getItem('home-day-project') ?? 'nothing stored'
        )
        // The new session can read "external" until its pane is up, which gives
        // no dot; refresh until it reads as working.
        for (let i = 0; i < 12; i++) {
          await ctx.refreshSessions()
          if (await until(() => dotOf(lineWith('Look into the slow tests')) !== 'none', 700)) break
        }
        await check(
          'the new line takes a dot from its session',
          dotOf(lineWith('Look into the slow tests')) !== 'none',
          `${dotOf(lineWith('Look into the slow tests')) ?? 'no dot'}; linked ${JSON.stringify(
            (await slow())?.sessionIds
          )}; sessions ${(await api.invoke<Array<{ record?: { id: string }; status: string }>>('sessions:list').catch(() => [])).map((s) => `${s.record?.id}:${s.status}`).join(',')}`
        )

        // Mark done?: every linked session is done, and the line waits for you
        const doneRec = 'fixture-rec-done'
        await saveDoc(today, {
          lines: [
            mk('m1', 'Wrap up the export', { sessionIds: [doneRec] }),
            mk('m2', 'Fix the broken deploy', { sessionIds: ['fixture-rec-errored'] }),
            // Its session (the one whose transcript has the pr-links) opened PRs 7 and 8: the standup names the newest.
            mk('m3', 'Reply to Sam', {
              done: true,
              doneAt: 2,
              sessionIds: ['fixture-rec-working']
            }),
            mk('m4', 'Keep the lights on', { sessionIds: ['fixture-rec-working', doneRec] })
          ],
          notes: ''
        })
        await remount()
        const wrapped = lineWith('Wrap up the export')
        await check(
          'when every linked session is done the line offers Mark done?, and stays unticked',
          Boolean(wrapped?.querySelector('[data-day-mark-done]')) &&
            !wrapped?.classList.contains('day-line--done'),
          wrapped?.textContent ?? 'no line'
        )
        {
          // Mark done? sits on the title's line, level with the dot (it was 28px low)
          const mid = (el: Element | null | undefined): number => {
            const r = el?.getBoundingClientRect()
            return r ? r.top + r.height / 2 : NaN
          }
          const dotMid = mid(wrapped?.querySelector('.day-dot-button'))
          const askMid = mid(wrapped?.querySelector('[data-day-mark-done]'))
          await check(
            'Mark done? is level with the line dot',
            Math.abs(dotMid - askMid) <= 1.5,
            `dot ${dotMid.toFixed(1)}, Mark done? ${askMid.toFixed(1)}`
          )
        }
        await check(
          'with one session still working, the most urgent status wins',
          dotOf(lineWith('Keep the lights on')) === 'working' &&
            !lineWith('Keep the lights on')?.querySelector('[data-day-mark-done]'),
          dotOf(lineWith('Keep the lights on')) ?? 'no dot'
        )
        await check(
          'an errored session shows errored, in words',
          dotOf(lineWith('Fix the broken deploy')) === 'errored' &&
            /errored/.test(
              lineWith('Fix the broken deploy')?.querySelector('[data-day-word]')?.textContent ?? ''
            )
        )
        await click(wrapped?.querySelector('[data-day-mark-done]'))
        await check(
          'pressing Mark done? ticks the line',
          await until(() =>
            Boolean(lineWith('Wrap up the export')?.classList.contains('day-line--done'))
          )
        )

        // Groups: a line takes the tab group of its session, or one picked by hand
        {
          const keyOf = (id: string): string =>
            sessionsNow.find((x) => x.record?.id === id)?.key ?? ''
          await ctx.groupSessions([keyOf('fixture-rec-errored')], 'checks', 'green')
          await remount()
          const order = (): string[] =>
            $$('[data-day-line]').map((l) => l.querySelector('.day-line-text')?.textContent ?? '')
          const inGroup = (text: string): boolean =>
            [
              ...($('[data-day-group="check-group"]')?.querySelectorAll('.day-line-text') ?? [])
            ].some((t) => t.textContent === text)
          await check(
            'a line linked to a grouped session sits under that group’s heading, first',
            (await until(
              () => Boolean($('[data-day-group="check-group"] .day-group-head')),
              3000
            )) &&
              inGroup('Fix the broken deploy') &&
              order()[0] === 'Fix the broken deploy',
            order().join(' | ')
          )
          {
            const clear = 'rgba(0, 0, 0, 0)'
            const paint = (el: Element | null): string =>
              el ? getComputedStyle(el).backgroundColor : 'none'
            const left = (sel: string): number =>
              Math.round($(sel)?.getBoundingClientRect().left ?? -1)
            const lines = order().length
            const standard = paint($('[data-day-group="check-group"]'))
            const rest = paint($('.day-group:not([data-day-group])'))
            const dots = [
              left('[data-day-group="check-group"] .day-dot-button'),
              left('.day-group:not([data-day-group]) .day-dot-button')
            ]
            await api.invoke('settings:set', { homeLook: 'terminal' })
            await until(() => Boolean($('[data-term-group="check-group"]')), 3000)
            const term = paint($('[data-term-group="check-group"]'))
            const inside = $$('[data-term-group="check-group"] [data-term-line]').length
            await api.invoke('settings:set', { homeLook: 'standard' })
            await until(() => Boolean($('[data-day-group="check-group"]')), 3000)
            await check(
              'a group sits in its own tinted box in both looks, and the lines after it are outside',
              ![clear, 'none'].includes(standard) &&
                rest === clear &&
                ![clear, 'none'].includes(term) &&
                inside > 0 &&
                inside < lines &&
                dots[0] === dots[1],
              `standard ${standard}, after it ${rest}, terminal ${term} with ${inside} of ${lines}; dots at ${dots.join(' and ')}`
            )
          }
          await hoverOn(lineWith('Keep the lights on'))
          await click(lineWith('Keep the lights on')?.querySelector('[data-day-more]') ?? null)
          await until(() => Boolean($('[role="menu"] [data-day-group-pick]')), 1500)
          await click($('[role="menu"] [data-day-group-pick]'))
          await until(() => Boolean($('.backlog-picker')), 2000)
          {
            // Move the pointer off the line so its hover actions hide, as when
            // the user reaches for the picker. It must stay by the line.
            document.body.dispatchEvent(new MouseEvent('mousemove', { clientX: 1, clientY: 1 }))
            await wait(150)
            const pick = $('.backlog-picker')?.getBoundingClientRect()
            const row = lineWith('Keep the lights on')?.getBoundingClientRect()
            await check(
              'the group picker opens next to its line, not in the window corner',
              Boolean(pick && row) &&
                Math.abs(pick!.top - row!.bottom) < 120 &&
                pick!.left >= row!.left - 40,
              `picker ${Math.round(pick?.left ?? -1)},${Math.round(pick?.top ?? -1)}; line ${Math.round(row?.left ?? -1)},${Math.round(row?.bottom ?? -1)}`
            )
          }
          await click(
            $$('.backlog-picker [role="option"]').find((o) => /checks/.test(o.textContent ?? ''))
          )
          await check(
            'picking a group by hand moves the line under it and saves it',
            (await until(() => inGroup('Keep the lights on'))) &&
              (await (async () => {
                await wait(700)
                return (
                  (await readDoc(today)).lines.find((l) => l.text === 'Keep the lights on')
                    ?.groupId === 'check-group'
                )
              })())
          )
          const all = order().slice().sort().join('|')
          await click(byText('[aria-label="Today order"] button', 'As written'))
          await until(() => !$('.day-group-head'), 2000)
          await check(
            'As written drops the headings and lists the lines in the order you wrote them, ticked ones last',
            !$('.day-group-head') &&
              order().indexOf('Fix the broken deploy') < order().indexOf('Wrap up the export') &&
              order().slice().sort().join('|') === all,
            order().join(' | ')
          )
          await click(byText('[aria-label="Today order"] button', 'Grouped'))
          await check(
            'Grouped brings them back',
            await until(() => Boolean($('.day-group-head')), 2000)
          )
        }

        // Copy for standup
        await click($('[data-day-standup]'))
        await until(() => Boolean($('[data-day-copied]')), 2000)
        const copied = String(await api.invoke('dev:clipboard-text'))
        await check(
          'Copy for standup puts Done, Today and Blocked on the clipboard',
          // One heading per section, then a bullet per line.
          /^Done\n(• .*\n)*• .*Fix the export/m.test(copied) &&
            /^Done\n(• .*\n)*• Wrap up the export$/m.test(copied) &&
            /^Done\n(• .*\n)*• Reply to Sam \(#8\)$/m.test(copied) &&
            !/Wrap up the export \(#/.test(copied) &&
            /^Today\n(• .*\n)*• Fix the broken deploy$/m.test(copied) &&
            /^Blocked\n(• .*\n)*• Fix the broken deploy$/m.test(copied) &&
            !/checks/.test(copied),
          copied.replace(/\n/g, ' / ')
        )
        await check(
          'and a popover shows what was copied',
          /Copied for standup/.test($('.day-copied')?.textContent ?? '') &&
            ($('[data-day-copied]')?.textContent ?? '') === copied
        )
        await key('Escape')
        await ctx.groupSessions([], '', 'green')
        await remount()

        // Notes save as you type
        const notesBox = $<HTMLTextAreaElement>('.day-notes-input')
        await click(notesBox)
        await typeText('call the vendor')
        await wait(900)
        await check(
          'notes are saved as you type',
          (await readDoc(today)).notes.includes('call the vendor'),
          (await readDoc(today)).notes
        )

        // The old lists are still there, folded
        await check(
          'Recent sessions and Your tickets sit folded under the notes',
          Boolean(byText('.day-recent .cr-disclosure-header', 'Recent sessions')) &&
            !$('.day-recent .home-recent')
        )

        // Wrap-up
        await api.invoke('settings:set', { homeWrapUp: true, homeWrapUpTime: '00:00' })
        await check(
          'past the wrap-up time, a Wrapping up card shows how many are done',
          await until(
            () => /Wrapping up\s*·\s*2 of 4 done/.test($('[data-day-wrap]')?.textContent ?? ''),
            3000
          ),
          $('[data-day-wrap]')?.textContent ?? 'no card'
        )
        await click($('[data-day-want]'))
        await typeText('Start the migration')
        // Leave one open line out of tomorrow.
        await click($$<HTMLElement>('[data-day-wrap] input[type="checkbox"]')[0])
        await click(byText('[data-day-wrap] button', 'Save for tomorrow'))
        await check(
          'Save for tomorrow closes the card',
          await until(() => !$('[data-day-wrap]'), 3000)
        )
        const next = await readDoc(tomorrow)
        await check(
          'tomorrow’s list holds the typed line and the lines you kept, not the one you unticked',
          next.lines.some((l) => l.text === 'Start the migration') &&
            next.lines.some((l) => l.text === 'Keep the lights on') &&
            !next.lines.some((l) => l.text === 'Fix the broken deploy'),
          next.lines.map((l) => l.text).join(' | ')
        )
        await api.invoke('settings:set', { homeWrapUp: false })

        // Settings
        await api.invoke('settings:set', { homeWrapUp: true })
        await ctx.goTo('settings')
        await openSettingsSection('Home')
        await check(
          'Settings has a Home section with the wrap-up switch and its time',
          await until(
            () =>
              Boolean($('[aria-label="Offer a wrap-up in the evening"]')) &&
              Boolean($('input[aria-label="Wrap-up time"]')),
            2000
          )
        )
        // ---- Browsing old days ----
        const yesterday = keyOf(new Date(base.getFullYear(), base.getMonth(), base.getDate() - 1))
        await api.invoke('settings:set', {
          homeLook: 'standard',
          homeLayout: 'document',
          homeWrapUp: false,
          homeChief: false
        })
        await saveDoc(yesterday, {
          lines: [
            mk('y1', 'Yesterday plan the cycle'),
            mk('y2', 'Yesterday done thing', { done: true })
          ],
          notes: 'Yesterday note about the retry'
        })
        await saveDoc(today, { lines: [mk('t1', 'Today only line')], notes: '' })
        await remount()
        const todayHeading = $('.day-title')?.textContent ?? ''
        await check(
          'on today there is no Next day button and no Back to today',
          Boolean($('[data-day-prev]')) && !$('[data-day-next]') && !$('[data-day-back-today]')
        )
        await click($('[data-day-prev]'))
        await until(() => Boolean(lineWith('Yesterday plan the cycle')), 2000)
        await check(
          'going back one day shows the previous day’s lines and notes',
          Boolean(lineWith('Yesterday plan the cycle')) &&
            !lineWith('Today only line') &&
            ($('.day-notes-read')?.textContent ?? '').includes('Yesterday note about the retry'),
          lines()
            .map((l) => l.textContent)
            .join(' | ')
        )
        await check(
          'a past day shows its date and a Back to today button',
          ($('.day-title')?.textContent ?? '') !== todayHeading &&
            Boolean($('[data-day-back-today]')) &&
            Boolean($('[data-day-next]'))
        )
        await check(
          'wrap-up and carry-over do not show on a past day',
          !$('[data-day-wrap]') && !$('[data-day-carry]')
        )
        await api.invoke('dev:capture', 'days-past-light')
        await click(lineWith('Yesterday plan the cycle')?.querySelector('.day-dot-button'))
        await wait(900)
        await check(
          'ticking a line on a past day saves to that date',
          (await readDoc(yesterday)).lines[0].done === true &&
            (await readDoc(today)).lines.length === 1 &&
            !(await readDoc(today)).lines[0].done
        )
        await click($('[data-day-next]'))
        await until(() => !$('[data-day-back-today]'), 2000)
        await check(
          'Next day returns to today',
          Boolean(lineWith('Today only line')) &&
            ($('.day-title')?.textContent ?? '') === todayHeading
        )
        await key('[')
        await until(() => Boolean(lineWith('Yesterday plan the cycle')), 2000)
        await check('[ goes back a day', Boolean(lineWith('Yesterday plan the cycle')))
        await key(']')
        await until(() => Boolean(lineWith('Today only line')), 2000)
        await check('] goes forward a day', Boolean(lineWith('Today only line')))
        await click($('[data-day-prev]'))
        await until(() => Boolean(lineWith('Yesterday plan the cycle')), 2000)
        await click($('[data-day-back-today]'))
        await until(() => Boolean(lineWith('Today only line')), 2000)
        await check('Back to today returns to today', !$('[data-day-back-today]'))
        // Keys stay with a text box
        await click($('.day-line--new input, .day-line--new textarea') as HTMLElement | null)
        await typeText('[')
        await check(
          '[ typed in a text box does not change the day',
          Boolean(lineWith('Today only line')) && !$('[data-day-back-today]')
        )
        await key('Escape')
        await saveDoc(yesterday, blank)

        // ---- Notes spacing in the terminal look ----
        await saveDoc(today, {
          lines: [mk('t1', 'Today only line')],
          notes: 'Some notes in the box'
        })
        await api.invoke('settings:set', { homeLook: 'terminal' })
        await until(() => $('[data-home-day]')?.getAttribute('data-home-look') === 'terminal', 2000)
        await remount()
        const readEl = $('.home-screen--term .day-notes-read') as HTMLElement | null
        const padLeft = readEl ? parseFloat(getComputedStyle(readEl).paddingLeft) : 0
        const hintBox = readEl?.querySelector('.day-notes-edit-hint')?.getBoundingClientRect()
        const textBox = readEl?.querySelector('.md-text')?.getBoundingClientRect()
        await check(
          'notes text has at least 8px of inner padding in the terminal look',
          padLeft >= 8,
          `${padLeft}px`
        )
        await check(
          'the edit hint sits under the notes text, not in the corner',
          Boolean(hintBox && textBox) && hintBox!.top >= textBox!.bottom - 1,
          `${hintBox?.top} vs ${textBox?.bottom}`
        )
        await click(readEl)
        await until(() => Boolean($('.home-screen--term .day-notes-input')), 1500)
        const inputEl = $('.home-screen--term .day-notes-input') as HTMLElement | null
        await check(
          'the notes text box has the same padding while editing',
          Boolean(inputEl) && parseFloat(getComputedStyle(inputEl!).paddingLeft) >= 8
        )
        await key('Escape')
        await input({ type: 'mouseMove', x: 2, y: 2 })
        const themeWas = document.documentElement.getAttribute('data-theme') ?? ''
        for (const id of ['claude-code', 'github-light']) {
          document.documentElement.setAttribute('data-theme', id)
          await wait(600)
          await api.invoke('dev:capture', `days-notes-terminal-${id}`)
        }
        await api.invoke('settings:set', { homeLook: 'standard' })
        await wait(400)
        await api.invoke('dev:capture', 'days-notes-standard-github-light')
        await click($('[data-day-prev]'))
        await wait(700)
        await api.invoke('dev:capture', 'days-past-github-light')
        document.documentElement.setAttribute('data-theme', themeWas)
      } finally {
        for (const id of startedIds)
          await api.invoke('sessions:delete', id, { removeWorktree: true, discardChanges: true })
        await ctx.refreshSessions()
        await saveDoc(today, blank)
        await saveDoc(tomorrow, blank)
        await saveDoc(past, blank)
        await api.invoke('settings:set', {
          homeWrapUp: original.homeWrapUp,
          homeWrapUpTime: original.homeWrapUpTime,
          homeChief: true
        })
        if (storedProject === null) localStorage.removeItem('home-day-project')
        else localStorage.setItem('home-day-project', storedProject)
      }
    }
  }
}

export function homeLayouts(h: Harness): Section {
  const { ctx, check } = h
  // ---- Home: the chief beside the day, /ask, Settings, Terminal look, Build your own ----
  return {
    name: 'Home: layouts and looks',
    run: async () => {
      type Line = {
        id: string
        text: string
        done: boolean
        sessionIds: string[]
        createdAt: number
      }
      type Doc = { lines: Line[]; notes: string }
      type Widget = { id: string; kind: string; x: number; y: number; w: number; h: number }
      const pad = (n: number): string => String(n).padStart(2, '0')
      const d0 = new Date()
      const today = `${d0.getFullYear()}-${pad(d0.getMonth() + 1)}-${pad(d0.getDate())}`
      const mk = (id: string, text: string): Line => ({
        id,
        text,
        done: false,
        sessionIds: [],
        createdAt: 1
      })
      const seed = (): Promise<boolean> =>
        api.invoke<boolean>('days:save', today, {
          lines: [
            mk('l1', 'Write the retry test'),
            mk('l2', 'Review the export PR'),
            mk('l3', 'Plan the cycle')
          ],
          notes: ''
        } satisfies Doc)
      const readDoc = (): Promise<Doc> => api.invoke<Doc>('days:get', today)
      const settingsNow = (): Promise<Partial<AppSettings>> => api.invoke('settings:get')
      const remount = async (): Promise<void> => {
        await ctx.goTo('sessions')
        await wait(150)
        await ctx.goTo('home')
        await until(() => Boolean($('[data-home-day]')), 3000)
        await wait(400)
      }
      const box = (kind: string): number[] =>
        ($(`[data-widget="${kind}"]`)?.getAttribute('data-widget-box') ?? '').split(',').map(Number)
      const pointer = (type: string, target: EventTarget, x: number, y: number): void => {
        target.dispatchEvent(
          new PointerEvent(type, {
            bubbles: true,
            cancelable: true,
            clientX: x,
            clientY: y,
            pointerId: 1,
            button: 0
          })
        )
      }
      const centre = (el: Element): { x: number; y: number } => {
        const r = el.getBoundingClientRect()
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
      }

      const original = await settingsNow()
      await api.invoke('settings:set', {
        homeWrapUp: false,
        homeLayout: 'document',
        homeLook: 'standard',
        homeChief: true,
        homeGrid: []
      })
      await api.invoke('inbox:clearAll')
      await seed()
      try {
        await remount()

        // The chief docked on Home
        const colEl = (): HTMLElement | null => $('[data-chief-column]')
        const colWidth = (): number => Math.round(colEl()?.getBoundingClientRect().width ?? 0)
        await check(
          'the window is wide enough to dock the chief',
          window.innerWidth >= 1000,
          `${window.innerWidth}px`
        )
        await check(
          'the chief is docked in its own column on the right of the window frame',
          await until(
            () =>
              colEl()?.getAttribute('data-chief-column') === 'docked' &&
              Boolean($('[data-chief-column] [data-chief-panel="docked"]')),
            2000
          )
        )
        {
          const dock = colEl()?.getBoundingClientRect()
          const col = $('.day-column')?.getBoundingClientRect()
          await check(
            'the column is about a third of the window, never under 340px, and the day stays beside it without overlap',
            Boolean(dock && col) &&
              dock!.left >= col!.right - 1 &&
              colWidth() >= 340 &&
              colWidth() <= Math.round(window.innerWidth / 3) + 40,
            `dock ${Math.round(dock?.left ?? 0)}+${colWidth()}, day ends ${Math.round(col?.right ?? 0)}`
          )
        }
        await click($('[data-chief-column] [data-chief-maximise]'))
        await check(
          'Maximise on the docked chief opens it full screen',
          await until(() => Boolean($('[data-chief-panel="max"]')), 2000)
        )
        await key('Escape')
        await until(() => !$('[data-chief-panel="max"]'), 2000)
        await wait(200)
        await check(
          'Escape goes back to Home with the dock still there and no second panel',
          Boolean($('[data-chief-column] [data-chief-panel="docked"]')) &&
            !$('[data-chief-panel="overlay"]')
        )

        // Drag the inner edge: wider, and the width is a setting.
        {
          const before = colWidth()
          const grip = $('[data-chief-resize]')?.getBoundingClientRect()
          if (grip) {
            const x = Math.round(grip.left + 2)
            const y = Math.round(grip.top + grip.height / 2)
            await input({ type: 'mouseMove', x, y })
            await input({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 })
            for (const dx of [20, 40, 60, 80]) {
              await input({ type: 'mouseMove', x: x - dx, y })
              await wait(40)
            }
            await input({ type: 'mouseUp', x: x - 80, y, button: 'left', clickCount: 1 })
          }
          await until(() => colWidth() > before + 60, 2000)
          const after = colWidth()
          await wait(300)
          const saved = (await api.invoke<{ chiefDockWidth?: number }>('settings:get'))
            .chiefDockWidth
          await check(
            'dragging the left edge widens the chief, and the width is saved in settings',
            after > before + 60 && Math.abs((saved ?? 0) + 8 - after) <= 3,
            `before ${before}, after ${after}, saved ${saved}`
          )
          // Back to where it was for the checks after.
          const back = $('[data-chief-resize]')?.getBoundingClientRect()
          if (back) {
            const x = Math.round(back.left + 2)
            const y = Math.round(back.top + back.height / 2)
            await input({ type: 'mouseMove', x, y })
            await input({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 })
            for (const dx of [20, 40, 60, 80]) {
              await input({ type: 'mouseMove', x: x + dx, y })
              await wait(40)
            }
            await input({ type: 'mouseUp', x: x + 80, y, button: 'left', clickCount: 1 })
          }
          await until(() => Math.abs(colWidth() - before) <= 3, 2000)
        }

        // Collapse to a strip, and back.
        {
          const open = colWidth()
          await click($('[data-chief-dock-toggle]'))
          await check(
            'the title bar toggle folds the chief to a thin strip with its name and the waiting count',
            (await until(() => Boolean($('[data-chief-strip]')), 2000)) &&
              !$('[data-chief-panel="docked"]') &&
              (await until(() => colWidth() < 80, 2000)) &&
              /Chief/.test($('[data-chief-strip]')?.textContent ?? '') &&
              /^\d+$/.test($('[data-chief-strip-count]')?.textContent?.trim() ?? ''),
            `${colWidth()}px; ${$('[data-chief-strip]')?.textContent ?? 'no strip'}`
          )
          await check(
            'the strip’s count is what the chief has waiting, within what the title bar counts',
            Number($('[data-chief-strip-count]')?.textContent?.trim()) <=
              Number($('[data-titlebar-need]')?.getAttribute('data-count') ?? 0)
          )
          await wait(400)
          await check(
            'the folded state is a setting',
            (await api.invoke<{ chiefDockCollapsed?: boolean }>('settings:get'))
              .chiefDockCollapsed === true
          )
          await click($('[data-chief-strip]'))
          await check(
            'clicking the strip opens the chief again at its width',
            (await until(() => Boolean($('[data-chief-panel="docked"]')), 2000)) &&
              (await until(() => Math.abs(colWidth() - open) <= 2, 2000)),
            `${colWidth()} vs ${open}`
          )
        }

        // A window too narrow to dock the chief shows a Chief button instead
        // Two questions from the fixture's waiting session give the chief something to count.
        const asking = (
          (await api.invoke('sessions:list')) as Array<{
            key: string
            record: { id: string; title: string } | null
          }>
        ).find((x) => x.record?.title === 'Waiting session')
        const question = (id: string, at: number): Record<string, unknown> => ({
          id,
          kind: 'question',
          at,
          title: 'Waiting session',
          detail: 'Which colour?',
          sessionKey: asking?.key ?? null,
          sessionId: asking?.record?.id ?? null,
          url: null,
          ticketKey: null,
          prNumber: null,
          read: false,
          cleared: false
        })
        await api.invoke('dev:inbox-seed', [question('narrow-q1', Date.now() - 5000)])
        await until(
          () => /^\d+ waiting/.test($('[data-chief-column] .chief-caption')?.textContent ?? ''),
          3000
        )
        const dockedCount = /^(\d+) needs? you/.exec(
          $('[data-chief-column] .chief-caption')?.textContent ?? ''
        )?.[1]
        {
          // The docked header: the caption stays on one line beside the buttons.
          const cap = $('[data-chief-column] .chief-caption')
          const lh = cap ? parseFloat(getComputedStyle(cap).lineHeight) || 16 : 16
          const capH = cap?.getBoundingClientRect().height ?? 999
          const headH =
            $('[data-chief-column] .chief-header')?.getBoundingClientRect().height ?? 999
          await check(
            'the docked chief caption is one line, with its full text as a tooltip',
            Boolean(cap) &&
              capH <= lh * 1.5 &&
              headH <= 64 &&
              getComputedStyle(cap as Element).whiteSpace === 'nowrap' &&
              (cap?.getAttribute('title') ?? '').length > 0,
            `caption ${Math.round(capH)}px (line ${lh}), header ${Math.round(headH)}px, "${cap?.getAttribute('title') ?? ''}"`
          )
        }
        await api.invoke('dev:window-size', { width: 760, height: 800 })
        try {
          await until(
            () => !$('[data-chief-panel="docked"]') && Boolean($('[data-day-chief]')),
            3000
          )
          await check(
            'on a narrow window the dock goes and a Chief button takes its place',
            !$('[data-chief-panel="docked"]') && Boolean($('[data-day-chief]')),
            `width ${window.innerWidth}`
          )
          await check(
            'the Chief button names how many are waiting',
            Boolean(dockedCount) &&
              ($('[data-day-chief]')?.textContent ?? '').replace(/\s+/g, ' ').trim() ===
                `Chief, ${dockedCount} waiting`,
            `${$('[data-day-chief]')?.textContent ?? 'no button'}; docked said ${dockedCount}`
          )
          // The window resize lands in steps and the header reflows with it, so
          // the button's spot can still be moving when we look. Click it once
          // its box has held still for a quarter second.
          const chiefBox = (): string => {
            const r = $('[data-day-chief]')?.getBoundingClientRect()
            return r ? `${Math.round(r.left)},${Math.round(r.top)},${Math.round(r.width)}` : 'none'
          }
          let lastBox = ''
          let stillSince = 0
          await until(() => {
            const box = chiefBox()
            if (box !== lastBox) {
              lastBox = box
              stillSince = Date.now()
            }
            return box !== 'none' && Date.now() - stillSince >= 250
          }, 3000)
          const boxAtClick = chiefBox()
          await click($('[data-day-chief]'))
          await check(
            'clicking it opens the chief over Home',
            await until(() => Boolean($('[data-chief-panel="overlay"]')), 2000),
            `${$('[data-chief-panel]')?.getAttribute('data-chief-panel') ?? 'no panel'}; button box at click ${boxAtClick}, now ${chiefBox()}; window ${window.innerWidth}`
          )
          await key('Escape')
          await until(() => !$('[data-chief-panel]'), 2000)
          await check(
            'Escape closes it and the button is still there',
            !$('[data-chief-panel]') && Boolean($('[data-day-chief]'))
          )
        } finally {
          await api.invoke('dev:window-size', null)
        }
        await check(
          'wide again, the chief docks and the button goes',
          await until(
            () =>
              Boolean($('[data-chief-column] [data-chief-panel="docked"]')) &&
              !$('[data-day-chief]'),
            3000
          )
        )

        // /ask in Notes
        await click($('.day-notes-input'))
        await typeText('/')
        await check(
          'a / at the start of a Notes line offers the /ask hint',
          await until(() => ($('[data-day-notes-hint]')?.textContent ?? '').includes('/ask'), 1500),
          $('[data-day-notes-hint]')?.textContent ?? 'no hint'
        )
        await typeText('ask what is going on')
        await key('Enter')
        await check(
          'Enter on an /ask line shows the chief’s answer as a card',
          await until(
            () => ($('[data-day-answer]')?.textContent ?? '').includes('Fixture chief'),
            15000
          ),
          $('[data-day-answer]')?.textContent ?? 'no card'
        )
        await typeText('after the ask')
        await wait(900)
        {
          const card = $('[data-day-answer]')
          const above = card?.previousElementSibling as HTMLElement | null
          const below =
            card?.closest('.day-notes-part')?.nextElementSibling?.querySelector('textarea') ?? null
          await check(
            'the answer sits directly under its /ask line, with later notes below it',
            above?.hasAttribute('data-day-notes-read') === true &&
              (above?.textContent ?? '').includes('/ask what is going on') &&
              !$$('[data-day-answer]').some((c) => c !== card) &&
              (below?.value ?? '') === 'after the ask' &&
              (await readDoc()).notes === '/ask what is going on\nafter the ask',
            `${JSON.stringify(above?.textContent)} | ${JSON.stringify(below?.value)} | ${JSON.stringify((await readDoc()).notes)}`
          )
          const cardEl = $('[data-day-answer] .day-answer-text')
          await check(
            'the /ask card reads as Markdown: bold, a list and code, and no session numbers',
            Boolean(cardEl?.querySelector('strong')) &&
              (cardEl?.querySelectorAll('li').length ?? 0) >= 2 &&
              Boolean(cardEl?.querySelector('code')) &&
              !/\*\*|`/.test(cardEl?.textContent ?? '') &&
              !/\(\d+\)|session \d+/i.test(cardEl?.textContent ?? ''),
            cardEl?.innerHTML ?? 'no card text'
          )
          await check(
            'a session title in the answer is a link',
            Boolean(cardEl?.querySelector('[data-chief-session-chip]')),
            cardEl?.textContent ?? ''
          )
        }
        await check(
          'the answer also lands in the chief conversation',
          await until(
            () =>
              $$('[data-chief-column] [data-chief-message="chief"]').some((m) =>
                (m.textContent ?? '').includes('Fixture chief')
              ),
            3000
          )
        )
        await api.invoke('days:save', today, { lines: (await readDoc()).lines, notes: '' })
        await seed()

        // Notes are rich: Markdown when you are not typing, plain text when you are.
        {
          const rich =
            '# Plan\n- [ ] first task\n- [x] second task\n**bold** and *italic* and `code` and [[Waiting session]]'
          await api.invoke('days:save', today, { lines: (await readDoc()).lines, notes: rich })
          await remount()
          await until(() => Boolean($('[data-day-notes-read]')), 3000)
          const read = $('[data-day-notes-read]')
          await check(
            'notes show as Markdown until clicked: a heading, bold, italic, code and a link',
            Boolean(read?.querySelector('h3')) &&
              Boolean(read?.querySelector('strong')) &&
              Boolean(read?.querySelector('em')) &&
              Boolean(read?.querySelector('code')) &&
              Boolean(read?.querySelector('.md-wikilink')) &&
              !$('.day-notes textarea'),
            read?.innerHTML.slice(0, 200) ?? 'no read view'
          )
          const notesHave = async (text: string): Promise<boolean> => {
            for (let i = 0; i < 30; i++) {
              if ((await readDoc()).notes.includes(text)) return true
              await wait(100)
            }
            return false
          }
          const boxes = (): HTMLInputElement[] =>
            $$<HTMLInputElement>('[data-day-notes-read] input.md-task-box')
          await check(
            'check boxes draw for - [ ] and - [x], the second ticked',
            boxes().length === 2 && !boxes()[0].checked && boxes()[1].checked
          )
          await click(boxes()[0])
          await check(
            'clicking a box ticks it and saves the note',
            await notesHave('- [x] first task'),
            (await readDoc()).notes
          )
          await until(() => boxes()[0]?.checked === true, 2000)
          await click(boxes()[0])
          await check(
            'clicking it again unticks it',
            await notesHave('- [ ] first task'),
            (await readDoc()).notes
          )
          await click($('[data-day-notes-read] p'))
          await until(() => Boolean($('.day-notes textarea')), 2000)
          const ta = $<HTMLTextAreaElement>('.day-notes textarea')
          await check(
            'clicking the text edits it as plain Markdown, with no scrollbar and no resize grip',
            ta?.value === rich.replace('- [x] first task', '- [ ] first task') &&
              getComputedStyle(ta!).resize === 'none' &&
              ta!.scrollHeight <= ta!.clientHeight + 1,
            `${JSON.stringify(ta?.value)} ${ta?.scrollHeight}/${ta?.clientHeight}`
          )
          await key('Escape')
          await check(
            'Escape goes back to the Markdown view',
            await until(
              () => Boolean($('[data-day-notes-read]')) && !$('.day-notes textarea'),
              2000
            )
          )
          await api.invoke('days:save', today, { lines: (await readDoc()).lines, notes: '' })
          await seed()
          await remount()
        }

        // Settings › Home
        await ctx.goTo('settings')
        await openSettingsSection('Home')
        await until(() => Boolean($('[aria-label="Home layout"]')), 2000)
        const labels = (): string =>
          $$('.settings-item-label')
            .map((l) => l.textContent?.trim() ?? '')
            .join(' | ')
        await check(
          'Settings › Home has the layout and look as pictures, then the date, the chief, Orbit and the wrap-up',
          $$('[aria-label="Home layout"] [role="radio"]').length === 2 &&
            $$('[aria-label="Home look"] [role="radio"]').length === 2 &&
            labels() ===
              'Date size | Show the chief beside your day | Orbit view | Offer a wrap-up in the evening',
          labels()
        )
        await click($('[aria-label="Home look"] [data-pick="terminal"]'))
        await click(byText('[aria-label="Date size"] button', 'Medium'))
        await wait(300)
        await check(
          'choosing Terminal and a date size is saved',
          (await settingsNow()).homeLook === 'terminal' &&
            (await settingsNow()).homeDateSize === 'medium'
        )
        await openSettingsSection('Chief')
        await check(
          'Settings › Chief has its model, what it shows, and its suggestions',
          labels().startsWith('Model | Shows | Suggest replies, fixes and merges'),
          labels()
        )
        await check(
          'Chief shows has four boxes: questions, errors, ready to ship, every finished turn',
          $$('[data-chief-kind]').length === 4
        )
        await click($('[data-chief-kind="finished"]'))
        await wait(300)
        await check(
          'ticking Every finished turn is saved',
          (await settingsNow()).chiefKinds?.finished === true
        )
        await click($('[data-chief-kind="finished"]'))
        await wait(300)

        // Terminal look
        await ctx.goTo('home')
        await until(() => Boolean($('[data-home-term]')), 3000)
        await wait(300)
        const markers = $$('[data-term-line] .term-marker').map((m) => m.textContent?.trim())
        await check(
          'Terminal look draws the list as [ ] lines under a header line',
          ($('[data-term-header]')?.textContent ?? '').startsWith('──') &&
            markers.length === 3 &&
            markers.every((m) => m === '[ ]'),
          markers.join(' ')
        )
        await check(
          'the chief beside it is text too, with a copy-for-standup key hint in the header',
          Boolean($('[data-home-term-chief]')) &&
            ($('[data-term-copy]')?.textContent ?? '').includes('[c] copy for standup')
        )
        const lineEl = (n: number): HTMLElement | undefined =>
          $$<HTMLElement>('[data-term-line]')[n]
        await click(lineEl(0))
        await key('j')
        await check(
          'j moves to the next line',
          lineEl(1)?.hasAttribute('data-selected') === true &&
            !lineEl(0)?.hasAttribute('data-selected')
        )
        const ticked = lineEl(1)?.querySelector('[data-term-text]')?.textContent
        await key('x')
        await check(
          'x ticks the selected line, which moves below the open ones and stays selected',
          await until(() => {
            const last = $$('[data-term-line]').at(-1)
            return (
              last?.querySelector('.term-marker')?.textContent?.trim() === '[x]' &&
              last.querySelector('[data-term-text]')?.textContent === ticked &&
              last.hasAttribute('data-selected')
            )
          }, 1500),
          $$('[data-term-line]')
            .map((l) => l.textContent)
            .join(' | ')
        )
        await check(
          'the tick is saved to the day',
          await (async () => {
            await wait(700)
            return (await readDoc()).lines[1]?.done === true
          })()
        )
        await key('e')
        await check(
          'e edits the line in place',
          await until(() => Boolean($('[data-term-line] [data-day-input="edit"]')), 1500)
        )
        await key('Escape')
        await click(lineEl(1))
        await key('d')
        await check(
          'd deletes the selected line',
          await until(() => $$('[data-term-line]').length === 2, 1500)
        )
        await click($('[data-day-input="new"]'))
        await typeText('dx')
        await check(
          'keys type into a text box instead of acting on lines',
          $$('[data-term-line]').length === 2 &&
            ($('[data-day-input="new"]') as HTMLInputElement | null)?.value === 'dx'
        )
        await key('Backspace')
        await key('Backspace')
        await $('[data-day-input="new"]')?.blur()
        await click(lineEl(0))
        await key('c')
        await check(
          'c copies the standup',
          await until(() => Boolean($('[data-day-copied]')), 2000)
        )
        await key('Escape')
        const termFont = getComputedStyle($('[data-term-line]')!).fontFamily
        const termGround = getComputedStyle($('.day-page')!).backgroundColor
        await api.invoke('settings:set', { homeLook: 'standard' })

        // Chief on Home off
        await api.invoke('settings:set', { homeChief: false })
        await remount()
        await check(
          'with Chief on Home off there is no dock',
          !$('.chief-dock-panel') &&
            $('[data-chief-column]')?.getAttribute('data-chief-column') === 'closed'
        )
        await api.invoke('settings:set', { homeChief: true })

        // Build your own
        await api.invoke('settings:set', { homeLayout: 'grid', homeGrid: [] })
        await remount()
        await check(
          'an empty grid offers the Planner and Triage presets',
          $$('[data-grid-preset]').length === 2
        )
        await click($('[data-grid-preset="planner"]'))
        await check(
          'Planner puts Today’s list, Notes and the Chief on the grid',
          await until(
            () =>
              Boolean($('[data-widget="today"] [data-day-line]')) &&
              Boolean($('[data-widget="notes"] .day-notes-input')) &&
              Boolean($('[data-widget="chief"] [data-chief-panel="docked"]')),
            2000
          )
        )
        {
          await wait(500)
          const content = $('[data-widget="notes"] .day-widget-content')
          const area = $<HTMLTextAreaElement>('[data-widget="notes"] textarea')
          await check(
            'the notes box sits inside its widget, with no inner scrollbar or resize grip',
            Boolean(area) &&
              area!.getBoundingClientRect().bottom <=
                (content?.getBoundingClientRect().bottom ?? 0) + 1 &&
              area!.scrollHeight <= area!.clientHeight + 1 &&
              getComputedStyle(area!).resize === 'none',
            `box ${Math.round(area?.getBoundingClientRect().height ?? 0)} of ${content?.clientHeight}`
          )
        }
        // The terminal look reaches the grid: mono text, the terminal ground, no cards
        await api.invoke('settings:set', { homeLook: 'terminal' })
        await until(() => $('[data-home-day]')?.getAttribute('data-home-look') === 'terminal', 2000)
        await wait(300)
        {
          const font = (el: Element | null): string => (el ? getComputedStyle(el).fontFamily : '')
          const widgetEl = $('[data-widget="today"]')
          const cs = widgetEl ? getComputedStyle(widgetEl) : null
          await check(
            'with the Terminal look the grid stays a grid',
            $$('[data-widget]').length === 3 && !$('[data-home-term]')
          )
          await check(
            'the grid’s widgets use the terminal’s mono font',
            font($('[data-widget="today"] .day-line-text')) === termFont &&
              font($('[data-widget="notes"] .day-notes-input')) === termFont &&
              font($('[data-widget="chief"] .chief-title')) === termFont,
            `${termFont} vs ${font($('[data-widget="today"] .day-line-text'))}`
          )
          await check(
            'the grid sits on the terminal ground and widgets have no card',
            getComputedStyle($('.day-page')!).backgroundColor === termGround &&
              cs?.borderTopWidth === '0px' &&
              cs?.backgroundColor === 'rgba(0, 0, 0, 0)',
            `${cs?.borderTopWidth} ${cs?.backgroundColor}`
          )
          // The look changes the face and the layout moves things about. The day
          // itself (its title, its size, what's under it) is the same in all four.
          const seen: string[] = []
          for (const homeLayout of ['document', 'grid'] as const)
            for (const homeLook of ['standard', 'terminal'] as const) {
              await api.invoke('settings:set', { homeLayout, homeLook })
              await wait(500)
              const title = $('.day-title')
              const ts = title ? getComputedStyle(title) : null
              seen.push(
                [
                  title?.textContent,
                  ts?.fontSize,
                  ts?.lineHeight,
                  $('.day-subline') ? 'line under it' : 'no line under it'
                ].join(', ')
              )
            }
          await check(
            'the day’s title is the same words and size in every layout and look',
            new Set(seen).size === 1 && seen[0].includes('24px'),
            seen.join(' | ')
          )
          const sizes: string[] = []
          for (const homeDateSize of ['small', 'medium', 'large'] as const) {
            await api.invoke('settings:set', { homeDateSize })
            await wait(300)
            const title = $('.day-title')
            sizes.push(title ? getComputedStyle(title).fontSize : 'none')
          }
          await check(
            'Date size makes the date small, medium or large',
            sizes.join(' ') === '16px 24px 36px',
            sizes.join(' ')
          )
          await api.invoke('settings:set', { homeLayout: 'grid', homeLook: 'terminal' })
          await wait(300)
        }
        await api.invoke('settings:set', { homeLook: 'standard' })
        await wait(300)
        await click($('[data-grid-edit]'))
        await click($('[data-grid-add]'))
        await click($('[data-grid-add-kind="needs"]'))
        await check(
          '+ Add widget adds Needs you to the grid',
          await until(() => Boolean($('[data-widget="needs"] [data-widget-body="needs"]')), 2000)
        )
        await click($('[data-widget="needs"] [data-widget-remove]'))
        await check('× removes a widget', await until(() => !$('[data-widget="needs"]'), 2000))
        await click($('[data-grid-add]'))
        if ($('[data-grid-add-kind="cycle"]')) {
          await click($('[data-grid-add-kind="cycle"]'))
          await until(() => Boolean($('[data-widget-body="cycle"]')), 3000)
          await wait(300)
          const rows = (): HTMLElement[] => $$<HTMLElement>('[data-cycle-item]')
          const lastNotDone = rows().findLastIndex((r) => !r.dataset.cycleDone)
          const firstDone = rows().findIndex((r) => r.dataset.cycleDone)
          await check(
            'This cycle lists done tickets last, each with its status word',
            rows().length > 0 &&
              (firstDone === -1 || firstDone > lastNotDone) &&
              rows().every(
                (r) => (r.querySelector('[data-cycle-status]')?.textContent ?? '') !== ''
              ),
            rows()
              .map((r) => r.dataset.cycleItem)
              .join(',')
          )
          const total = rows().length
          const toggle = $('[data-cycle-hide-done]')
          if (toggle) {
            await click(toggle)
            await check(
              'Hide done leaves the done tickets out and the header says how many are left',
              rows().every((r) => !r.dataset.cycleDone) &&
                /to go/.test($('[data-cycle-head]')?.textContent ?? '') &&
                rows().length < total,
              $('[data-cycle-head]')?.textContent ?? ''
            )
            await click($('[data-cycle-hide-done]'))
          }
          await click($('[data-widget="cycle"] [data-widget-remove]'))
        } else {
          await key('Escape')
        }
        const before = box('notes')
        const todayBox = box('today')
        const todayEl = $('[data-widget="today"]')!.getBoundingClientRect()
        const rowPitch = (todayEl.height + 16) / todayBox[3]
        const handle = $('[data-widget="notes"] [data-widget-handle]')!
        const c = centre(handle)
        pointer('pointerdown', handle, c.x, c.y)
        pointer('pointermove', window, c.x, c.y + rowPitch * 2.1)
        pointer('pointerup', window, c.x, c.y + rowPitch * 2.1)
        await wait(300)
        const after = box('notes')
        await check(
          'dragging a widget by its handle moves it down two rows',
          after[1] === before[1] + 2 && after[0] === before[0],
          `${before.join(',')} → ${after.join(',')}`
        )
        const grip = $('[data-widget="notes"] [data-widget-resize]')!
        const g = centre(grip)
        pointer('pointerdown', grip, g.x, g.y)
        pointer('pointermove', window, g.x, g.y + rowPitch * 1.1)
        pointer('pointerup', window, g.x, g.y + rowPitch * 1.1)
        await wait(300)
        await check(
          'dragging the corner makes it one row taller',
          box('notes')[3] === before[3] + 1,
          box('notes').join(',')
        )
        await click($('[data-grid-edit]'))
        await check(
          'Done leaves edit mode',
          !$('[data-widget-handle]') && $('[data-grid-edit]')?.textContent?.trim() === 'Edit layout'
        )
        const saved = ((await settingsNow()).homeGrid ?? []) as Widget[]
        await check(
          'the arrangement is saved in settings',
          saved.find((w) => w.kind === 'notes')?.y === before[1] + 2
        )
        await remount()
        const kept = saved.find((w) => w.kind === 'notes')!
        await check(
          'the layout is the same after Home is opened again',
          box('notes').join(',') === [kept.x, kept.y, kept.w, kept.h].join(','),
          box('notes').join(',')
        )

        // Outside edit mode a drag does nothing
        {
          const today0 = box('today').join(',')
          const el = $('[data-widget="today"]')!
          const p = centre(el)
          pointer('pointerdown', el, p.x, p.y)
          pointer('pointermove', window, p.x + 200, p.y + 300)
          pointer('pointerup', window, p.x + 200, p.y + 300)
          await wait(250)
          await check(
            'outside Edit layout a widget has no grip and does not move when dragged',
            !$('[data-widget-handle]') &&
              !$('[data-widget-ghost]') &&
              box('today').join(',') === today0
          )
        }

        // Edit layout: grip, ghost, others slide aside, Escape puts it back
        await click($('[data-grid-edit]'))
        await check(
          'Edit layout names what to do and every widget gets a grip and a corner handle',
          Boolean($('[data-grid-hint]')) &&
            $$('[data-widget-handle]').length === $$('[data-widget]').length &&
            $$('[data-widget-resize]').length === $$('[data-widget]').length
        )
        {
          const t0 = box('today').join(',')
          const n0 = box('notes').join(',')
          const grip = $('[data-widget="today"] [data-widget-handle]')!
          const g0 = centre(grip)
          pointer('pointerdown', grip, g0.x, g0.y)
          pointer('pointermove', window, g0.x + 4, g0.y + rowPitch * 3.1)
          await wait(300)
          const held = $('[data-widget="today"]')
          const ghost = $('[data-widget-ghost]')
          await check(
            'mid-drag the widget lifts, a ghost shows the cell it will take and the others make room',
            Boolean(held?.classList.contains('day-widget--held')) &&
              Boolean(ghost) &&
              box('today').join(',') !== t0 &&
              box('notes').join(',') !== n0,
            `today ${t0} -> ${box('today').join(',')}, notes ${n0} -> ${box('notes').join(',')}`
          )
          await key('Escape')
          await wait(300)
          await check(
            'Escape drops the drag where it started and saves nothing',
            !$('[data-widget-ghost]') &&
              box('today').join(',') === t0 &&
              box('notes').join(',') === n0 &&
              !$('.day-widget--held')
          )
          pointer('pointerup', window, g0.x, g0.y)
        }
        {
          const grip = $('[data-widget="notes"] [data-widget-resize]')!
          const g1 = centre(grip)
          pointer('pointerdown', grip, g1.x, g1.y)
          pointer('pointermove', window, g1.x - 3000, g1.y - 3000)
          pointer('pointerup', window, g1.x - 3000, g1.y - 3000)
          await wait(300)
          const [, , w, h] = box('notes')
          await check(
            'shrinking a widget stops at its minimum size',
            w === 2 && h === 2,
            box('notes').join(',')
          )
        }
        await check(
          'no widget’s content is wider than its box',
          $$<HTMLElement>('.day-widget-content').every((c) => c.scrollWidth <= c.clientWidth + 1),
          $$<HTMLElement>('.day-widget-content')
            .filter((c) => c.scrollWidth > c.clientWidth + 1)
            .map((c) => c.parentElement?.getAttribute('data-widget'))
            .join(', ')
        )
        await click($('[data-grid-edit]'))

        // Needs you: sessions waiting on you, then unread ones
        await api.invoke('settings:set', { homeGrid: [] })
        await remount()
        await click($('[data-grid-preset="triage"]'))
        await until(() => Boolean($('[data-widget-body="needs"]')), 2000)
        {
          // A finished session you haven't opened.
          const finished = (
            (await api.invoke('sessions:list')) as Array<{
              key: string
              status: string
              record: { archivedAt?: number } | null
            }>
          ).find((x) => !x.record?.archivedAt && (x.status === 'ready' || x.status === 'done'))
          if (finished) await api.invoke('session:markUnread', finished.key)
          await ctx.refreshSessions()
          await wait(500)
          const list = (await api.invoke('sessions:list')) as Array<{
            key: string
            status: string
            unread: boolean
            record: { archivedAt?: number } | null
          }>
          const wanted = list.filter(
            (x) =>
              !x.record?.archivedAt &&
              (x.status === 'needs_attention' ||
                x.status === 'errored' ||
                ((x.status === 'ready' || x.status === 'done') && x.unread))
          )
          // The heading counts the queue's rows, the same number as the title
          // bar's "N need you". Unread sessions sit below, uncounted.
          const pill = Number($('[data-titlebar-need]')?.getAttribute('data-count') ?? '-1')
          const heading = [
            $('[data-widget-body="needs"] .cr-panel-header__title')?.textContent,
            $('[data-widget-body="needs"] .cr-panel-header__sub')?.textContent
          ]
            .filter(Boolean)
            .join(' · ')
          const queued = $$('[data-needs-item]').filter(
            (r) => r.getAttribute('data-needs-kind') !== 'unread'
          )
          await check(
            'Needs you counts the same rows as the title bar "need you" (none, no number)',
            heading.replace(/\s+/g, ' ').trim() ===
              (pill > 0 ? `Needs you · ${pill}` : 'Needs you') && queued.length === pill,
            `${heading}; title bar ${pill}; rows ${queued.length}`
          )
          const kinds = $$('[data-needs-item]').map((r) => r.getAttribute('data-needs-kind'))
          await check(
            'queue rows come before unread ones',
            kinds.indexOf('unread') === -1 ||
              kinds.findLastIndex((k) => k !== 'unread') < kinds.indexOf('unread'),
            kinds.join(',')
          )
          const unreadOne = wanted.find(
            (x) => (x.status === 'ready' || x.status === 'done') && x.unread
          )
          const asQueueRow = unreadOne ? $(`[data-needs-live="${unreadOne.key}"]`) : null
          if (unreadOne && asQueueRow) {
            await check(
              'an unread session already in the queue shows once, as its queue row',
              !$(`[data-needs-item="${unreadOne.key}"]`)
            )
          } else if (unreadOne) {
            await check(
              'an unread session shows under Needs you',
              Boolean($(`[data-needs-item="${unreadOne.key}"]`))
            )
            await click($(`[data-needs-item="${unreadOne.key}"]`))
            await wait(400)
            await ctx.goTo('home')
            await until(() => Boolean($('[data-widget-body="needs"]')), 3000)
            await wait(300)
            await check(
              'opening it marks it read and it leaves the list',
              !$(`[data-needs-item="${unreadOne.key}"]`)
            )
          } else {
            await check('the fixture has an unread session to show', false, 'none found')
          }
          // A session marked unread by hand shows too, whatever its status
          // (the sidebar dot reads the same flag).
          const manual = (
            (await api.invoke('sessions:list')) as Array<{
              key: string
              status: string
              unread: boolean
              record: { archivedAt?: number } | null
            }>
          ).find(
            (x) =>
              !x.record?.archivedAt &&
              !x.unread &&
              x.status !== 'ready' &&
              x.status !== 'done' &&
              x.status !== 'needs_attention' &&
              x.status !== 'errored'
          )
          if (manual) {
            await api.invoke('session:markUnread', manual.key)
            await ctx.refreshSessions()
            await until(() => Boolean($(`[data-needs-item="${manual.key}"]`)), 3000)
            const mrow = $(`[data-needs-item="${manual.key}"]`)
            await check(
              `a session marked unread by hand (${manual.status}) shows under Needs you with an unread mark`,
              Boolean(mrow) && mrow?.getAttribute('data-needs-kind') === 'unread',
              `status ${manual.status}; Needs you shows ${$$('[data-needs-item]')
                .map((r) => r.getAttribute('data-needs-item'))
                .join(', ')}`
            )
            await click($(`[data-needs-item="${manual.key}"]`))
            await wait(400)
            await ctx.goTo('home')
            await until(() => Boolean($('[data-widget-body="needs"]')), 3000)
            await wait(300)
            await check(
              'opening the hand-marked session takes it out of Needs you',
              !$(`[data-needs-item="${manual.key}"]`)
            )
          } else {
            await check(
              'the fixture has a non-finished session to mark unread',
              false,
              'none found'
            )
          }
        }
      } finally {
        await api.invoke('settings:set', {
          homeWrapUp: original.homeWrapUp,
          homeLayout: 'document',
          homeLook: 'standard',
          homeChief: true,
          homeGrid: [],
          chiefKinds: original.chiefKinds ?? {}
        })
        await api.invoke('days:save', today, { lines: [], notes: '' })
        await api.invoke('inbox:clearAll')
        await ctx.goTo('home')
      }
    }
  }
}

export function homeLeftovers(h: Harness): Section {
  const { ctx, check } = h
  // ---- Home leftovers: widgets sized to content, long titles, This cycle, Needs you, focus ring ----
  return {
    name: 'Home: leftovers',
    run: async () => {
      type Line = {
        id: string
        text: string
        done: boolean
        sessionIds: string[]
        createdAt: number
      }
      const pad = (n: number): string => String(n).padStart(2, '0')
      const d0 = new Date()
      const today = `${d0.getFullYear()}-${pad(d0.getMonth() + 1)}-${pad(d0.getDate())}`
      const long =
        'Backfill the partner metrics after the warehouse migration so every dashboard stops showing gaps for the March and April cohorts'
      const mk = (id: string, text: string): Line => ({
        id,
        text,
        done: false,
        sessionIds: [],
        createdAt: 1
      })
      const settingsNow = (): Promise<Partial<AppSettings>> => api.invoke('settings:get')
      const remount = async (): Promise<void> => {
        await ctx.goTo('sessions')
        await wait(150)
        await ctx.goTo('home')
        await until(() => Boolean($('[data-home-day]')), 3000)
        await wait(500)
      }
      const rect = (kind: string): DOMRect | undefined =>
        $(`[data-widget="${kind}"]`)?.getBoundingClientRect()
      const original = await settingsNow()
      const themeBefore = document.documentElement.getAttribute('data-theme') ?? 'tokyo-night'
      await api.invoke('settings:set', {
        homeWrapUp: false,
        homeLayout: 'grid',
        homeLook: 'standard',
        homeChief: true,
        homeGrid: [
          { id: 'a', kind: 'today', x: 0, y: 0, w: 2, h: 6 },
          { id: 'b', kind: 'cycle', x: 2, y: 0, w: 2, h: 6 },
          { id: 'c', kind: 'notes', x: 0, y: 6, w: 2, h: 3 },
          { id: 'd', kind: 'needs', x: 2, y: 6, w: 2, h: 4 },
          { id: 'e', kind: 'saved', x: 0, y: 9, w: 2, h: 4 }
        ]
      })
      await api.invoke('inbox:clearAll')
      await api.invoke('days:save', today, {
        lines: [mk('l1', long), mk('l2', 'Review the export PR'), mk('l3', 'Plan the cycle')],
        notes: 'Short note.'
      })
      try {
        await api.invoke('dev:jira-filler', 10)
        await remount()
        await wait(500)

        // Sized to content
        const rowPx = 88
        const gapPx = 16
        const maxOf = (rows: number): number => rows * rowPx + (rows - 1) * gapPx
        const saved = rect('saved')
        await check(
          'an empty widget collapses to its header and one quiet line',
          Boolean(saved) && saved!.height < 130 && saved!.height > 60,
          `saved ${Math.round(saved?.height ?? 0)}px, empty line ${Boolean($('[data-widget="saved"] .day-widget-empty'))}`
        )
        const notes = rect('notes')
        await check(
          'a short note does not fill its 3-row widget',
          Boolean(notes) && notes!.height < maxOf(3) - 30,
          `notes ${Math.round(notes?.height ?? 0)}px of ${maxOf(3)}`
        )
        const ends = $$<HTMLElement>('[data-widget]').map((w) => ({
          kind: w.dataset.widget,
          r: w.getBoundingClientRect()
        }))
        const overlapping = ends.filter((a, i) =>
          ends.some(
            (b, j) =>
              j > i &&
              a.r.left < b.r.right - 1 &&
              b.r.left < a.r.right - 1 &&
              a.r.top < b.r.bottom - 1 &&
              b.r.top < a.r.bottom - 1
          )
        )
        await check(
          'no widget overlaps another, and none is taller than its saved size',
          overlapping.length === 0 &&
            ends.every((e) => e.r.height <= maxOf(6) + 1) &&
            (rect('notes')?.height ?? 0) <= maxOf(3) + 1 &&
            (rect('needs')?.height ?? 0) <= maxOf(4) + 1,
          overlapping.map((o) => o.kind).join(',')
        )
        await check(
          'the widget below slides up under the one above',
          Math.abs((rect('notes')?.top ?? 0) - ((rect('today')?.bottom ?? 0) + gapPx)) <= 2,
          `${Math.round(rect('notes')?.top ?? 0)} vs ${Math.round((rect('today')?.bottom ?? 0) + gapPx)}`
        )
        // Edit layout still shows the saved sizes
        await click($('[data-grid-edit]'))
        await wait(500)
        await check(
          'Edit layout shows each widget at its saved size',
          Math.abs((rect('notes')?.height ?? 0) - maxOf(3)) <= 2 &&
            Math.abs((rect('saved')?.height ?? 0) - maxOf(4)) <= 2,
          `${Math.round(rect('notes')?.height ?? 0)} / ${Math.round(rect('saved')?.height ?? 0)}`
        )
        await click($('[data-grid-edit]'))
        await wait(500)

        // Long titles wrap and the hover actions do not cover them
        {
          const line = $$<HTMLElement>('[data-widget="today"] [data-day-line]').find((l) =>
            (l.querySelector('.day-line-text')?.textContent ?? '').startsWith('Backfill')
          )
          const text = line?.querySelector<HTMLElement>('.day-line-text')
          const before = line?.getBoundingClientRect().height ?? 0
          await check(
            'a long Today title wraps onto more lines and is not clipped',
            Boolean(text) &&
              before > 44 &&
              text!.scrollHeight <= text!.clientHeight + 1 &&
              text!.scrollWidth <= text!.clientWidth + 1,
            `row ${Math.round(before)}px, text ${text?.clientHeight}/${text?.scrollHeight}`
          )
          if (line && text) {
            const r = line.getBoundingClientRect()
            await input({
              type: 'mouseMove',
              x: Math.round(r.left + 24),
              y: Math.round(r.top + r.height / 2)
            })
            await wait(200)
            const actions = line.querySelector<HTMLElement>('[data-day-actions]')
            const a = actions?.getBoundingClientRect()
            const t = text.getBoundingClientRect()
            await check(
              'the hover actions sit beside a long title, not over it, and the row keeps its height',
              Boolean(a) &&
                a!.width > 0 &&
                t.right <= a!.left + 1 &&
                Math.abs(line.getBoundingClientRect().height - before) <= 1,
              `text right ${Math.round(t.right)}, actions left ${Math.round(a?.left ?? 0)}, row ${Math.round(line.getBoundingClientRect().height)} vs ${Math.round(before)}`
            )
            await input({ type: 'mouseMove', x: 2, y: 2 })
          }
        }

        // This cycle at volume
        {
          await until(() => $$('[data-cycle-item]').length > 0, 3000)
          const rows = $$<HTMLElement>('[data-cycle-item]')
          await check(
            'This cycle rows stay one line each and show an assignee and a status dot and word',
            rows.length >= 3 &&
              rows.every(
                (r) =>
                  r.getBoundingClientRect().height < 48 &&
                  Boolean(r.querySelector('.backlog-avatar')) &&
                  Boolean(r.querySelector('[data-cycle-status] .day-w-status-dot')) &&
                  (r.querySelector('[data-cycle-status]')?.textContent ?? '').trim() !== ''
              ),
            `${rows.length} rows, heights ${rows.map((r) => Math.round(r.getBoundingClientRect().height)).join(',')}`
          )
          const chipped = rows.filter(
            (r) => r.querySelector('[data-cycle-pr]') || r.querySelector('[data-cycle-session]')
          )
          await log(
            `This cycle: ${chipped.length} of ${rows.length} rows carry a PR or session chip`
          )
          await check(
            'a row with a pull request or linked session shows a chip that stays inside the row',
            chipped.length > 0 &&
              chipped.every((r) => {
                const rr = r.getBoundingClientRect()
                return [...r.querySelectorAll<HTMLElement>('.day-w-chip')].every(
                  (c) => c.getBoundingClientRect().right <= rr.right + 1
                )
              }),
            `${chipped.length} chipped`
          )
          await check(
            'no cycle row is wider than its widget',
            $$<HTMLElement>('[data-widget="cycle"] .day-widget-content').every(
              (c) => c.scrollWidth <= c.clientWidth + 1
            )
          )
        }

        // Needs you on the shared parts
        await check(
          'Needs you uses the shared header, captions and list rows',
          Boolean($('[data-widget-body="needs"] .cr-panel-header')) &&
            // The Unread caption shows only when there are unread rows.
            Boolean($('[data-widget-body="needs"] .cr-caption')) ===
              Boolean($('[data-needs-kind="unread"]')) &&
            $$('[data-needs-item].cr-list-row').length === $$('[data-needs-item]').length &&
            $$('[data-needs-item]').length > 0
        )

        // Focus ring: none after a mouse click, there on Tab
        {
          await ctx.goTo('sessions')
          await wait(200)
          const home = $('.cr-tab--home')
          await click(home)
          await wait(250)
          const ring = (el: Element | null): boolean => {
            if (!el) return false
            const cs = getComputedStyle(el)
            return (
              (cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) > 0) ||
              (cs.boxShadow !== 'none' && /\d+px/.test(cs.boxShadow))
            )
          }
          const active = document.activeElement
          const withRing = (el: Element | null): boolean =>
            ring(el) && Boolean(el?.matches(':focus-visible'))
          await check(
            'after a mouse click on the Home tab there is no focus ring',
            document.documentElement.dataset.input === 'mouse' &&
              !(active?.matches('.cr-tab--home') && ring(active)),
            `input ${document.documentElement.dataset.input}, active ${active?.className}`
          )
          await key('Tab')
          await wait(200)
          const next = document.activeElement
          await check(
            'Tab switches back to keyboard mode, and the focused control shows its ring when the window has focus',
            document.documentElement.dataset.input === 'keyboard' &&
              (withRing(next) || !document.hasFocus()),
            `input ${document.documentElement.dataset.input}, on ${next?.tagName}.${String(next?.className).slice(0, 40)}`
          )
        }

        await ctx.goTo('home')
        await input({ type: 'mouseMove', x: 2, y: 2 })
        await wait(900)
        // Pictures of the grid with realistic content, for comparing with the drawings
        for (const [id, tag] of [
          ['tokyo-night', 'dark'],
          ['github-light', 'light']
        ]) {
          document.documentElement.setAttribute('data-theme', id)
          await wait(700)
          await api.invoke('dev:capture', `home-leftovers-${tag}`)
        }
      } finally {
        document.documentElement.setAttribute('data-theme', themeBefore)
        await api.invoke('dev:jira-filler', 0)
        await api.invoke('settings:set', {
          homeWrapUp: original.homeWrapUp ?? false,
          homeLayout: original.homeLayout ?? 'document',
          homeLook: original.homeLook ?? 'standard',
          homeChief: original.homeChief ?? true,
          homeGrid: []
        })
        await api.invoke('days:save', today, { lines: [], notes: '' })
        await ctx.goTo('home')
      }
    }
  }
}

export function homeFlourishes(h: Harness): Section {
  const { openRecent, ctx, check } = h
  // ---- Home flourishes ----
  return {
    name: 'Home flourishes',
    run: async () => {
      // The lists Home used to be made of, now folded under the notes: recent
      // sessions with their filters, and ticket cards with their PR chip. The
      // fixture has waiting sessions, and PROJ-102 is yours, in review, with an
      // open PR and a session named after it.
      {
        // Give one of your open tickets a session, so there is a link to read,
        // then land on a fresh Home (it reads the links when it opens).
        await api.invoke('jira:link', 'fixture-rec-ready', 'PROJ-101')
        await ctx.refreshSessions()
        await ctx.goTo('sessions')
        await openRecent()
        await until(() => $$('[data-home-ticket]').length > 0, 6000)
        const cards = $$('.session-card')
        await check('Home shows recent session cards', cards.length > 0, `${cards.length}`)
        const titleStyle = cards[0]?.querySelector('.session-card-title')
        await check(
          'card titles wrap to two lines rather than cutting off at one',
          Boolean(titleStyle) && getComputedStyle(titleStyle!).webkitLineClamp === '2'
        )
        await check(
          'Home filters are there (Unread, Your turn)',
          Boolean(
            byText('.home-recent-filters .cr-pill', 'Unread') &&
            byText('.home-recent-filters .cr-pill', 'Your turn')
          )
        )
        await click(byText('.home-recent-filters .cr-pill', 'Your turn'))
        await check(
          'the Your turn filter narrows Recent sessions to those waiting on you',
          await until(() =>
            Boolean(
              $('.home-recent-filters .cr-pill--active')
                ?.textContent?.trim()
                .startsWith('Your turn')
            )
          )
        )
        // Put the filter back: it is remembered between runs.
        const yourTurn = byText('.home-recent-filters .cr-pill--active', 'Your turn')
        if (yourTurn) await click(yourTurn)

        // PR status arrives after the cards render, so wait for it.
        const findPrCard = (): HTMLElement | undefined =>
          $$<HTMLElement>('[data-home-ticket]').find((c) =>
            Boolean(c.querySelector('.cr-ticket-card-pr'))
          )
        await until(() => Boolean(findPrCard()), 4000)
        const prCard = findPrCard()
        const chip = prCard?.querySelector<HTMLElement>('.cr-ticket-card-pr')
        await check(
          'a ticket card with a pull request shows the PR chip',
          Boolean(chip && /^PR (open|merged)$/.test(chip.textContent?.trim() ?? '')),
          prCard ? `${prCard.dataset.homeTicket}: ${chip?.textContent}` : 'no card with a PR'
        )

        await api.invoke('jira:link', 'fixture-rec-ready', null)
      }
    }
  }
}
