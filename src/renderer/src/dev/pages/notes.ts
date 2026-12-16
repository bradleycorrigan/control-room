// Page checks: notes.

import {
  api,
  wait,
  input,
  click,
  key,
  until,
  byText,
  takeFocus,
  settle,
  openSettingsSection,
  $,
  $$,
  type Section
} from './helpers'
import type { Harness } from './harness'

export function sessionNotes(h: Harness): Section {
  const { setText, ctx, check } = h
  // ---- Session notes (⌘J, [[links]], backlinks, peek, hand-off) ----
  return {
    name: 'Session notes',
    run: async () => {
      // Serial: ⌘J, blur and the sidebar peek need the window to be focused.
      await takeFocus()
      type Listed = {
        key: string
        tmux?: unknown
        record: { id: string; title: string; notes?: string } | null
      }
      const listed = async (): Promise<Listed[]> => api.invoke<Listed[]>('sessions:list')
      await ctx.goTo('home')
      await wait(300)
      await ctx.openFirstSession()
      await until(() => Boolean($('.session-detail-header')), 6000)
      const ownTitle = $('.session-detail-breadcrumb-title')?.textContent?.trim() ?? ''
      const own = (await listed()).find((l) => l.record?.title === ownTitle)
      const other = (await listed()).find(
        // One the app runs in its own pane: a session from another terminal
        // opens as a card, not as a session, so the backlink checks can't use it.
        (l) =>
          l.record &&
          Boolean(l.tmux) &&
          !l.record.title.includes(ownTitle) &&
          l.record.id !== own?.record?.id
      )
      await check(
        'setup: found the open session and another one to link to',
        Boolean(own?.record) && Boolean(other?.record),
        `own "${ownTitle}", other "${other?.record?.title ?? ''}"`
      )
      if (!own?.record || !other?.record) return
      const ownId = own.record.id
      const notesOf = async (id: string): Promise<string> =>
        (await listed()).find((l) => l.record?.id === id)?.record?.notes ?? ''
      await api.invoke('sessions:setNotes', ownId, '')
      await api.invoke('sessions:setNotes', other.record.id, '')

      // ⌘J opens the pane, ready to type, and a second ⌘J closes it.
      await check('no notes pane until asked', !$('[data-session-notes]'))
      await key('j', ['meta'])
      await check(
        '⌘J opens the notes pane with the cursor in an empty note',
        (await until(() => Boolean($('[data-session-notes] .project-note-input')), 3000)) &&
          document.activeElement === $('[data-session-notes] .project-note-input')
      )
      await key('j', ['meta'])
      await check('a second ⌘J closes it', await until(() => !$('[data-session-notes]'), 2000))
      await click($('[data-session-notes-toggle]'))
      await check(
        'the Notes button in the header opens it too',
        await until(() => Boolean($('[data-session-notes] .project-note-input')), 3000)
      )

      // Closing the pane inside the autosave wait must not drop the last words.
      setText($<HTMLTextAreaElement>('[data-session-notes] .project-note-input'), 'quick')
      await key('j', ['meta'])
      await until(() => !$('[data-session-notes]'), 2000)
      await wait(400)
      await check(
        'closing the pane right after typing still saves the text',
        (await notesOf(ownId)) === 'quick',
        `stored "${await notesOf(ownId)}"`
      )
      await api.invoke('sessions:setNotes', ownId, '')
      await ctx.refreshSessions()
      await wait(300)
      await click($('[data-session-notes-toggle]'))
      await until(() => Boolean($('[data-session-notes] .project-note-input')), 3000)

      // Typing saves by itself, with the session.
      const text = `Check [[PROJ-101]] first, then [[${other.record.title}]].\n\n- [[Nobody here]]`
      setText($<HTMLTextAreaElement>('[data-session-notes] .project-note-input'), text)
      // The autosave waits 700ms after the last key; read the store after that.
      await wait(1500)
      await check(
        'typing autosaves the note with the session',
        // Starts with, not equals: in full runs stray keys from the serial
        // lane ("--", "a ") sometimes land after the text in an unfocused
        // window. The save is what this checks.
        ((await notesOf(ownId)) ?? '').startsWith(text),
        `stored "${await notesOf(ownId)}"`
      )
      await key('Escape')
      await until(() => !$('[data-session-notes] .project-note-input'), 2000)
      const chips = (): HTMLElement[] => $$<HTMLElement>('[data-session-notes] .md-wikilink')
      await check(
        'the note reads as Markdown with each [[link]] drawn as a link',
        chips().length === 3 && chips()[0].textContent === 'PROJ-101',
        chips()
          .map((c) => c.textContent)
          .join(' | ')
      )

      // A link to nothing says so and does not navigate.
      await click(chips()[2])
      await check(
        'a [[link]] to no ticket or session says so',
        await until(() => /No session called/.test($('.toast-message')?.textContent ?? ''), 2000)
      )

      // The hand-off note carries the notes.
      const hand = await api.invoke<{ note: string } | null>('sessions:handoffNote', ownId)
      await check(
        'the hand-off note includes the notes',
        Boolean(hand?.note.includes('*Notes*')) &&
          Boolean(hand?.note.includes('Check [[PROJ-101]] first')),
        hand?.note.slice(0, 200) ?? 'no note'
      )

      // A ticket link opens the ticket, whose panel counts the note. Twice:
      // a link to a panel already open keeps it open (it used to toggle it
      // shut, which failed this check whenever an earlier section left the
      // panel open).
      await click(chips()[0])
      await until(
        () => ($('.backlog-drawer')?.getAttribute('aria-label') ?? '').startsWith('PROJ-101'),
        4000
      )
      await click(chips()[0])
      await wait(300)
      await check(
        'clicking [[PROJ-101]] opens that ticket',
        await until(
          () => ($('.backlog-drawer')?.getAttribute('aria-label') ?? '').startsWith('PROJ-101'),
          4000
        ),
        $('.backlog-drawer')?.getAttribute('aria-label') ?? 'no panel'
      )
      await check(
        'the ticket panel says it is mentioned in 1 note',
        await until(
          () => /Mentioned in 1 note$/.test($('.backlog-drawer .note-mentions')?.textContent ?? ''),
          3000
        ),
        $('.backlog-drawer .note-mentions')?.textContent ?? 'none'
      )
      await click($('.backlog-drawer .cr-disclosure-header'))
      await click($(`.backlog-drawer [data-note-mention="${ownId}"]`))
      await check(
        'and the mention opens the session that wrote it',
        await until(
          () => $('.session-detail-breadcrumb-title')?.textContent?.trim() === ownTitle,
          4000
        ),
        $('.session-detail-breadcrumb-title')?.textContent ?? 'no session'
      )

      // [[session name]] opens that session; there, its own notes show the backlink.
      if (!$('[data-session-notes]')) await key('j', ['meta'])
      await until(() => Boolean($('[data-session-notes]')), 3000)
      await click(chips()[1])
      await check(
        'clicking [[session name]] opens that session',
        await until(
          () => $('.session-detail-breadcrumb-title')?.textContent?.trim() === other.record!.title,
          4000
        ),
        $('.session-detail-breadcrumb-title')?.textContent ?? 'no session'
      )
      if (!$('[data-session-notes]')) await key('j', ['meta'])
      await check(
        'that session’s notes pane says it is mentioned in 1 note',
        await until(
          () =>
            /Mentioned in 1 note$/.test(
              $('[data-session-notes] .note-mentions')?.textContent ?? ''
            ),
          3000
        ),
        $('[data-session-notes]')?.textContent ?? 'no pane'
      )

      // The hover peek shows the notes, on a session the sidebar lists as running.
      const asking = (await listed()).find((l) => l.record?.title === 'Waiting session')
      if (asking?.record)
        await api.invoke(
          'sessions:setNotes',
          asking.record.id,
          'See [[PROJ-101]] before **merging**.'
        )
      await ctx.refreshSessions()
      await ctx.goTo('sessions')
      await wait(600)
      if ($('[data-sidebar]')?.hasAttribute('inert')) await click($('[aria-label="Show sidebar"]'))
      await wait(400)
      await click(byText('[aria-label="Sidebar shows"] .cr-segmented__option', 'Projects'))
      await until(() => Boolean($('[data-rail-page="projects"]')))
      const project = (): HTMLElement | null => $('[data-rail-project="fixture-project"]')
      if (!project()?.querySelector('.projects-rail-sessions'))
        await click(project()?.querySelector('.projects-rail-disclosure'))
      const waitingRow = (): HTMLElement | undefined =>
        $$<HTMLElement>('[data-rail-project="fixture-project"] .projects-rail-session').find((b) =>
          /Waiting session/.test(b.textContent ?? '')
        )
      await until(() => Boolean(waitingRow()))
      {
        const r = waitingRow()?.getBoundingClientRect()
        if (r)
          await input({
            type: 'mouseMove',
            x: Math.round(r.left + 40),
            y: Math.round(r.top + r.height / 2)
          })
      }
      await check(
        'pointing at the session in the sidebar shows its notes in the peek',
        await until(
          () =>
            /Notes: See PROJ-101 before merging\./.test(
              $('[data-session-peek]')?.textContent ?? ''
            ),
          2500
        ),
        $('[data-session-peek]')?.textContent ?? 'no peek'
      )
      await input({ type: 'mouseMove', x: 900, y: 600 })
      if (asking?.record) await api.invoke('sessions:setNotes', asking.record.id, '')

      await api.invoke('sessions:setNotes', ownId, '')
      await api.invoke('sessions:setNotes', other.record.id, '')
    }
  }
}

export function promptSnippets(h: Harness): Section {
  const { openSessionByTitle, ctx, check } = h
  // ---- Prompt snippets and templates ----
  return {
    name: 'Prompt snippets and templates',
    run: async () => {
      type Entry = { id: string; kind: string; name: string; text: string }
      const original = (await api.invoke<{ promptLibrary: Entry[] }>('settings:get')).promptLibrary
      const fill = (el: HTMLInputElement | HTMLTextAreaElement | null, value: string): void => {
        if (!el) return
        const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement : HTMLInputElement
        Object.getOwnPropertyDescriptor(proto.prototype, 'value')?.set?.call(el, value)
        el.dispatchEvent(new Event('input', { bubbles: true }))
      }
      const dialogField = (label: string): HTMLInputElement | HTMLTextAreaElement | null =>
        $<HTMLInputElement | HTMLTextAreaElement>(`.prompt-dialog [aria-label="${label}"]`)
      const prompt = (): HTMLTextAreaElement | null =>
        $<HTMLTextAreaElement>('.home-composer-input')
      const row = (name: string): HTMLElement | null => $(`[data-prompt-row="${name}"]`)
      try {
        // Settings: the starting points that ship, then a snippet made and edited.
        await api.invoke('settings:set', { promptLibrary: original })
        await ctx.goTo('settings')
        await openSettingsSection('Prompts')
        await check(
          'Settings › Prompts lists the starting templates',
          await until(() => Boolean(row('Find a bug') && row('Review my branch'))),
          $$('[data-prompt-row]')
            .map((r) => r.dataset.promptRow)
            .join(', ')
        )
        await click(byText('[data-prompts="snippet"] button', 'Add snippet'))
        await until(() => Boolean($('[data-prompt-dialog="snippet"]')), 2000)
        fill(dialogField('Name'), 'pr summary')
        fill(dialogField('Text'), 'Summarise this pull request in three lines.')
        await settle()
        await click(byText('.prompt-dialog button', 'Save snippet'))
        await check(
          'a new snippet is saved, its name safe to type after ;',
          await until(() => Boolean(row('pr-summary')), 3000),
          $$('[data-prompt-row]')
            .map((r) => r.dataset.promptRow)
            .join(', ')
        )
        await click($('[aria-label="Edit pr-summary"]'))
        await until(() => Boolean($('[data-prompt-dialog]')), 2000)
        fill(dialogField('Text'), 'Summarise this pull request in two lines.')
        await settle()
        await click(byText('.prompt-dialog button', 'Save'))
        await check(
          'editing a snippet changes its text',
          await until(() => (row('pr-summary')?.textContent ?? '').includes('two lines'), 3000),
          row('pr-summary')?.textContent ?? 'no row'
        )

        // Home: a template fills the prompt, model, thinking and plan mode together.
        // Templates live in the box's Snippets menu now, not as chips under it.
        await ctx.goTo('composer')
        await check('no template chips under the box', !$('[data-home-templates]'))
        const openMenu = async (): Promise<void> => {
          await until(() => Boolean($('[data-prompt-menu] [aria-label="Snippets"]')), 3000)
          await click($('[data-prompt-menu] [aria-label="Snippets"]'))
          await until(() => Boolean($('[data-manage-prompts]')), 2000)
        }
        await openMenu()
        await click($('[data-template="Review my branch"]'))
        await check(
          'a template fills the prompt and sets its thinking level',
          (prompt()?.value ?? '').startsWith('Review the changes') &&
            ($('[data-composer-options]')?.getAttribute('aria-label') ?? '').includes('High'),
          `${prompt()?.value?.slice(0, 30)}; ${$('[data-composer-options]')?.getAttribute('aria-label')}`
        )
        await openMenu()
        await click($('[data-template="Find a bug"]'))
        await check(
          'a template can switch plan mode on',
          (await until(() => Boolean($('[data-composer-chip="plan"]')), 2000)) &&
            (prompt()?.value ?? '').startsWith('Find the cause'),
          prompt()?.value?.slice(0, 30) ?? ''
        )

        // Home: ";" opens the snippet list, Enter inserts.
        prompt()?.focus()
        fill(prompt(), 'Please ;pr')
        await settle()
        await check(
          'typing ; in Home’s box lists matching snippets',
          (await until(() => Boolean($('[data-snippet-picker]')), 2000)) &&
            ($('.snippet-picker-name')?.textContent ?? '') === ';pr-summary',
          $('[data-snippet-picker]')?.textContent ?? 'no list'
        )
        await key('Enter')
        await check(
          'Enter inserts the snippet where ;name was',
          prompt()?.value === 'Please Summarise this pull request in two lines.' &&
            !$('[data-snippet-picker]'),
          `box "${prompt()?.value}"`
        )

        // Home: the Snippets button inserts too, and saves the box as a template.
        fill(prompt(), '')
        await settle()
        await click($('[data-prompt-menu] [aria-label="Snippets"]'))
        await until(() => Boolean($('[data-snippet="pr-summary"]')), 2000)
        await click($('[data-snippet="pr-summary"]'))
        await check(
          'the Snippets button inserts a snippet',
          prompt()?.value === 'Summarise this pull request in two lines.',
          `box "${prompt()?.value}"`
        )
        await click($('[data-prompt-menu] [aria-label="Snippets"]'))
        await until(() => Boolean($('[data-save-as="template"]')), 2000)
        await click($('[data-save-as="template"]'))
        await until(() => Boolean($('[data-prompt-dialog="template"]')), 2000)
        await check(
          'Save as template starts from the box’s prompt',
          dialogField('Prompt')?.value === 'Summarise this pull request in two lines.',
          dialogField('Prompt')?.value ?? 'no dialog'
        )
        fill(dialogField('Name'), 'PR digest')
        await settle()
        // ⌘⏎ in the dialog saves it. It must not also start the session the
        // box behind it would start.
        dialogField('Name')?.focus()
        await key('Enter', ['meta'])
        await check(
          'a saved template shows in the Snippets menu',
          await (async () => {
            await openMenu()
            const there = Boolean($('[data-template="PR digest"]'))
            await key('Escape')
            return there
          })(),
          $$('[data-template]')
            .map((t) => t.dataset.template)
            .join(', ')
        )
        await check(
          '⌘⏎ in the dialog does not start the session behind it',
          !$('[data-prompt-dialog]') &&
            prompt()?.value === 'Summarise this pull request in two lines.',
          `dialog ${Boolean($('[data-prompt-dialog]'))}; box "${prompt()?.value}"`
        )

        // Chat: the same ";" list.
        await openSessionByTitle('Waiting session')
        await click(byText('.session-detail-actions .cr-segmented__option', 'Chat'))
        await until(() => Boolean($('.cr-chat-input')), 4000)
        const chat = (): HTMLTextAreaElement | null => $<HTMLTextAreaElement>('.cr-chat-input')
        chat()?.focus()
        fill(chat(), ';pr')
        await check(
          'typing ; in the chat box lists matching snippets',
          await until(() => Boolean($('[data-snippet-picker]')), 2000),
          $('[data-snippet-picker]')?.textContent ?? 'no list'
        )
        await key('Tab')
        await check(
          'Tab inserts the snippet in the chat box',
          chat()?.value === 'Summarise this pull request in two lines.' &&
            !$('[data-snippet-picker]'),
          `box "${chat()?.value}"`
        )
        fill(chat(), '')
        await settle()

        // Settings: delete asks first, then removes.
        await ctx.goTo('settings')
        await openSettingsSection('Prompts')
        await click($('[aria-label="Delete PR digest"]'))
        await click(byText('.cr-confirm-actions button', 'Delete template'))
        await check(
          'deleting a template asks, then removes it',
          await until(() => !row('PR digest'), 3000),
          $$('[data-prompt-row]')
            .map((r) => r.dataset.promptRow)
            .join(', ')
        )

        // The Snippets menu deletes too (× on the row), and links to Settings.
        await ctx.goTo('composer')
        await until(() => Boolean($('[data-prompt-menu] [aria-label="Snippets"]')), 3000)
        await click($('[data-prompt-menu] [aria-label="Snippets"]'))
        await until(() => Boolean($('[data-snippet="pr-summary"]')), 2000)
        await click($('[aria-label="Delete pr-summary"]'))
        await until(() => Boolean(byText('.cr-confirm-actions button', 'Delete snippet')), 2000)
        await click(byText('.cr-confirm-actions button', 'Delete snippet'))
        await settle()
        await click($('[data-prompt-menu] [aria-label="Snippets"]'))
        await until(() => Boolean($('[data-manage-prompts]')), 2000)
        await check(
          'the Snippets menu deletes a snippet with its ×',
          !$('[data-snippet="pr-summary"]'),
          $$('[data-snippet]')
            .map((s) => s.dataset.snippet)
            .join(', ')
        )
        await click($('[data-manage-prompts]'))
        await check(
          'Manage snippets and templates opens Settings › Prompts',
          await until(() => Boolean($('[data-prompts="snippet"]')), 3000)
        )
        // From another Settings section, Manage switches to Prompts.
        await openSettingsSection('Views')
        await ctx.goTo('composer')
        await openMenu()
        await click($('[data-manage-prompts]'))
        await check(
          'Manage opens Settings › Prompts even from another section',
          await until(() => Boolean($('[data-prompts="template"]')), 3000)
        )
      } finally {
        await api.invoke('settings:set', { promptLibrary: original })
      }
    }
  }
}
