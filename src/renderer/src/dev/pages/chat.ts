// Page checks: chat.

import { fileManager } from '../../lib/platform'
import { api, wait, click, key, typeText, until, byText, $, $$, type Section } from './helpers'
import type { Harness } from './harness'

export function chatView(h: Harness): Section {
  const { openSessionByTitle, check } = h
  // ---- Scrolling a full-screen agent ----
  // ---- Chat view ----
  // The same session as a conversation: its transcript, Claude's prompts
  // answered from cards, and the switch back to the terminal. The prompts
  // are seeded as the hook server would hold them; the reply each answer
  // sends is read back.
  return {
    name: 'Chat view',
    run: async () => {
      await openSessionByTitle('Waiting session')
      await click(byText('.session-detail-actions .cr-segmented__option', 'Chat'))
      await until(() => Boolean($('[data-chat-view] [data-chat-you]')), 4000)
      // Scrolled up to read, the view stays put and offers the way back.
      {
        const scroller = $<HTMLElement>('.cr-chat-scroll')
        const prev = scroller?.style.maxHeight ?? ''
        if (scroller) scroller.style.maxHeight = '160px'
        await until(() => (scroller?.scrollHeight ?? 0) > (scroller?.clientHeight ?? 0) + 40, 1500)
        await until(
          () =>
            !!scroller && scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop < 2,
          1500
        )
        if (scroller) scroller.scrollTop = 0
        await check(
          'scrolling up stops following and shows Latest',
          await until(() => Boolean($('.cr-chat-jump')), 1500),
          `scrollTop ${scroller?.scrollTop} of ${scroller?.scrollHeight}`
        )
        // Reading mid-conversation, a message above you changing size
        // (one coming into view, an image loading, old ones trimmed) leaves
        // the one you're reading where it is.
        {
          const rows = scroller ? ([...scroller.children] as HTMLElement[]) : []
          const [above, reading] = rows
          const box = scroller?.getBoundingClientRect().top ?? 0
          if (scroller && reading)
            scroller.scrollTop = reading.getBoundingClientRect().top - box + scroller.scrollTop + 2
          // The browser picks what to hold still, and holds it, as it draws. A
          // busy background window can take longer than a fixed wait to draw.
          const drawn = (): Promise<void> =>
            Promise.race([
              new Promise<void>((r) =>
                requestAnimationFrame(() => requestAnimationFrame(() => r()))
              ),
              wait(3000)
            ])
          await drawn()
          await wait(100)
          const before = reading?.getBoundingClientRect().top ?? 0
          const spacer = document.createElement('div')
          spacer.style.height = '60px'
          above?.append(spacer)
          await drawn()
          await wait(100)
          const after = reading?.getBoundingClientRect().top ?? 0
          spacer.remove()
          await wait(100)
          await check(
            'growth above the message you are reading does not move it',
            !!reading && Math.abs(after - before) < 2,
            `rows ${rows.length}; moved ${Math.round(after - before)}px; scrollTop ${scroller?.scrollTop} of ${scroller?.scrollHeight}`
          )
        }
        await click($('.cr-chat-jump'))
        await check(
          'Latest goes back to the bottom',
          await until(
            () =>
              !!scroller &&
              scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop < 50 &&
              !$('.cr-chat-jump'),
            3000
          ),
          `scrollTop ${scroller?.scrollTop} of ${scroller?.scrollHeight}`
        )
        if (scroller) scroller.style.maxHeight = prev
      }
      const you = $('[data-chat-you]')?.textContent ?? ''
      const work = $<HTMLElement>('[data-chat-work]')
      const summary = work?.querySelector<HTMLElement>('.cr-chat-work-summary')
      const replies = (): string[] =>
        $$<HTMLElement>('[data-chat-claude]').map((c) => c.textContent ?? '')
      await check(
        'Chat folds a turn’s work to one line, and shows Claude’s reply in full under it',
        you.includes('Clean up the worktrees') &&
          /^Worked for \d/.test(summary?.textContent ?? '') &&
          /1 read · 1 edited · 2 ran/.test(summary?.textContent ?? '') &&
          /1 failed/.test(summary?.textContent ?? '') &&
          $$('[data-chat-tools] .cr-chat-tool').length === 0 &&
          replies().length === 4 &&
          replies()[0].includes('Two of the branches have merged'),
        `you "${you}"; work "${summary?.textContent}"; ${$$('[data-chat-tools] .cr-chat-tool').length} tool rows showing; replies ${JSON.stringify(replies())}`
      )
      await click(summary ?? null)
      await until(() => $$('[data-chat-work] .cr-chat-tool').length === 4, 2000)
      const toolRows = $$<HTMLElement>('[data-chat-work] .cr-chat-tool')
      await check(
        'opened, it shows Claude’s note and each step; a command says what it does, not how',
        Boolean(work?.querySelector('[data-chat-claude]')?.textContent?.includes('I’ll list')) &&
          toolRows[0]?.textContent === 'List the worktrees' &&
          !toolRows[0]?.querySelector('.cr-chat-tool-label') &&
          toolRows[1]?.querySelector('.cr-chat-tool-label')?.textContent === 'Ran' &&
          /^gh pr list/.test(toolRows[1]?.querySelector('.cr-chat-tool-detail')?.textContent ?? ''),
        toolRows.map((r) => r.textContent).join(' | ')
      )
      await check(
        'a failed tool call says so, and an edit shows lines added and removed',
        toolRows[1]?.dataset.failed === 'true' &&
          /failed/.test(toolRows[1]?.textContent ?? '') &&
          /\+8.*−3/.test(toolRows[2]?.textContent ?? ''),
        toolRows.map((r) => r.textContent).join(' | ')
      )
      await click(toolRows[1] ?? null)
      await check(
        'opening a command shows the whole of it, cd and all',
        await until(
          () =>
            ($('.cr-chat-tool-full')?.textContent ?? '').startsWith('cd /fixture/repo && gh pr'),
          2000
        ),
        $('.cr-chat-tool-full')?.textContent ?? 'no full command'
      )

      // Tool rows: one glyph of their kind each, and an edit is a diff under its row.
      {
        const kinds = toolRows.map((r) => r.dataset.toolKind)
        const glyphs = toolRows.map((r) =>
          [...r.querySelectorAll('svg[data-tool-glyph]')].map((g) =>
            g.getAttribute('data-tool-glyph')
          )
        )
        await check(
          'each tool row has one glyph, of its kind',
          kinds.join(',') === 'run,run,edit,read' &&
            glyphs.every((g, i) => g.length === 1 && g[0] === kinds[i]),
          `kinds ${kinds.join(',')}; glyphs ${JSON.stringify(glyphs)}`
        )
        const tallyKinds = $$('[data-chat-work] [data-chat-tally] svg[data-tool-glyph]').map((g) =>
          g.getAttribute('data-tool-glyph')
        )
        await check(
          'the tally line uses the same glyphs',
          tallyKinds.join(',') === 'read,edit,run',
          tallyKinds.join(',')
        )
        const tint = (el: Element | null): number[] =>
          (getComputedStyle(el as Element).backgroundColor.match(/[\d.]+/g) ?? [])
            .slice(0, 3)
            .map(Number)
        const diff = $<HTMLElement>('[data-chat-diff]')
        const shownLines = (): number => $$('[data-chat-diff] .cr-chat-diff-line').length
        const del = diff?.querySelector('.cr-chat-diff-line[data-diff="del"]') ?? null
        const add = diff?.querySelector('.cr-chat-diff-line[data-diff="add"]') ?? null
        const same = diff?.querySelector('.cr-chat-diff-line[data-diff="same"]') ?? null
        await check(
          'an Edit shows as a diff: removed lines tinted red, added green, mono',
          Boolean(del && add && same) &&
            getComputedStyle(same!).backgroundColor === 'rgba(0, 0, 0, 0)' &&
            tint(del)[0] > tint(del)[1] &&
            tint(add)[1] > tint(add)[0] &&
            /Menlo|mono/i.test(getComputedStyle(diff!).fontFamily) &&
            diff!.querySelector('.cr-chat-diff-text')?.textContent === 'a',
          `del ${del && getComputedStyle(del).backgroundColor}; add ${add && getComputedStyle(add).backgroundColor}; font ${diff && getComputedStyle(diff).fontFamily}`
        )
        await check(
          'a long diff folds to 6 lines with Show all N lines',
          shownLines() === 6 && Boolean(byText('.cr-chat-diff-more', 'Show all 9 lines')),
          `${shownLines()} lines; ${$('.cr-chat-diff-more')?.textContent}`
        )
        await click(byText('.cr-chat-diff-more', 'Show all 9 lines'))
        await check(
          'Show all opens the whole diff',
          shownLines() === 9 && Boolean(byText('.cr-chat-diff-more', 'Show less')),
          `${shownLines()} lines`
        )
        await click($('.cr-chat-diff-more'))
      }
      // A file path is a link. This worktree has no changes, so the file
      // opens read-only in a viewer, at the line Claude read from.
      {
        const links = $$<HTMLElement>('[data-chat-work] [data-chat-file-link]')
        await check(
          'a Read and an Edit show their path as a link',
          links.length === 2 &&
            /CLAUDE\.md:5$/.test(links[1].textContent ?? '') &&
            (links[1].title ?? '').startsWith('/'),
          links.map((l) => `${l.textContent} (${l.title})`).join(' | ')
        )
        await click(links[1] ?? null)
        await until(() => Boolean($('.cr-chat-viewer [data-code-editor]')), 3000)
        await wait(300)
        const viewer = $<HTMLElement>('.cr-chat-viewer')
        await check(
          'a file outside the diff opens read-only in a viewer, at the line it was read from',
          Boolean(viewer) &&
            (viewer?.textContent ?? '').includes('Ln 5,') &&
            viewer?.querySelector('.cm-content')?.getAttribute('aria-readonly') === 'true' &&
            !$('[role="dialog"][aria-label="Diff"]') &&
            !/save/.test(viewer?.querySelector('.code-editor-keys')?.textContent ?? ''),
          `status: ${viewer?.querySelector('.code-editor-status')?.textContent}; dialog diff ${Boolean($('[role="dialog"][aria-label="Diff"]'))}`
        )
        await key('Escape')
        await until(() => !$('.cr-chat-viewer'), 2000)
        // The view settles back to the foot before the next click aims at it.
        await wait(400)
      }

      const times = $$<HTMLTimeElement>('[data-chat-view] .cr-chat-time')
      const send = $<HTMLButtonElement>('.cr-chat-send')
      await check(
        'each message carries its time, and Send waits for something to send',
        times.length >= 4 &&
          times.every((t) => /\d/.test(t.textContent ?? '')) &&
          send?.disabled === true,
        `${times.length} times; send disabled ${send?.disabled}`
      )
      // A long paste folds to its first lines, and its file shows as a chip,
      // not as the "Attached files" words.
      const paste = $$<HTMLElement>('[data-chat-you]')[1]
      const pasteBubble = paste?.querySelector<HTMLElement>('.cr-chat-you')
      await check(
        'a long paste folds, with a way to see it all, and its file is a chip',
        pasteBubble?.dataset.clamped === 'true' &&
          /Show all 25 lines/.test(paste?.textContent ?? '') &&
          paste?.querySelector('.cr-attachment-chip')?.textContent === 'cleanup-plan.md' &&
          !(paste?.textContent ?? '').includes('Attached files'),
        `clamped ${pasteBubble?.dataset.clamped}; ${paste?.textContent?.slice(-160)}`
      )
      // The fold ends on a whole line: nothing of the seventh line shows
      // under it (it did, in the bubble's padding).
      {
        const text = pasteBubble?.querySelector<HTMLElement>('.cr-chat-you-text')
        const line = text ? parseFloat(getComputedStyle(text).lineHeight) : NaN
        const shown = text?.getBoundingClientRect().height ?? NaN
        const pad = pasteBubble
          ? parseFloat(getComputedStyle(pasteBubble).paddingTop) +
            parseFloat(getComputedStyle(pasteBubble).paddingBottom)
          : NaN
        await check(
          'a folded message ends on a whole line',
          Math.abs(shown - 6 * line) < 1.5 &&
            Math.abs((pasteBubble?.getBoundingClientRect().height ?? 0) - shown - pad) < 1.5,
          `text ${shown}px for 6 lines of ${line}px; bubble ${pasteBubble?.getBoundingClientRect().height}px, padding ${pad}px`
        )
      }
      // Bring the button to the middle of the conversation first: near the
      // foot it can sit under the message box, and a click would miss it.
      byText('.cr-chat-you-more', 'Show all 25 lines')?.scrollIntoView({ block: 'center' })
      await wait(150)
      await click(byText('.cr-chat-you-more', 'Show all 25 lines'))
      await check(
        'Show all opens the whole paste',
        pasteBubble?.dataset.clamped === undefined,
        `clamped ${pasteBubble?.dataset.clamped}`
      )
      // Code you pasted between ``` draws as a code block, not as the
      // backticks; the words after it stay text in the bubble.
      {
        const coded = $$<HTMLElement>('[data-chat-you]').find((m) => m.querySelector('.md-code'))
        const code = coded?.querySelector('.md-code')?.textContent ?? ''
        const words = coded?.querySelector('.cr-chat-you-part')?.textContent ?? ''
        await check(
          'code between ``` in your message draws as a code block',
          code.startsWith('case\n   when merged') &&
            !code.includes('```') &&
            words === 'can this be simpler?' &&
            // `simpler` in backticks draws as inline code, not as the backticks.
            coded?.querySelector('.cr-chat-you-part code')?.textContent === 'simpler' &&
            Boolean(coded?.querySelector('.md-code-copy')),
          `code ${JSON.stringify(code)}; words ${JSON.stringify(words)}`
        )
      }
      // A pasted screenshot shows as a thumbnail; a day divider marks the
      // day the conversation began.
      await until(() => Boolean($('[data-chat-view] .cr-chat-image img')), 3000)
      const thumb = $<HTMLImageElement>('[data-chat-view] .cr-chat-image img')
      await check(
        'a pasted image shows in your message, and days are divided',
        Boolean(thumb?.src.startsWith('data:image/png')) &&
          $$('[data-chat-view] .cr-chat-day').length === 1 &&
          /Today/.test($('[data-chat-view] .cr-chat-day')?.textContent ?? ''),
        `image ${thumb?.src.slice(0, 22) ?? 'none'}; dividers ${$$('[data-chat-view] .cr-chat-day')
          .map((d) => d.textContent)
          .join(', ')}`
      )
      // Typing as React hears it: the value set the way an input sets it,
      // then the input event.
      const fill = (el: HTMLInputElement | HTMLTextAreaElement | null, value: string): void => {
        if (!el) return
        const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement : HTMLInputElement
        Object.getOwnPropertyDescriptor(proto.prototype, 'value')?.set?.call(el, value)
        el.dispatchEvent(new Event('input', { bubbles: true }))
      }
      // "/" in the message box lists the commands that answer in the chat.
      fill($<HTMLTextAreaElement>('.cr-chat-input'), '/co')
      await until(() => Boolean($('.cr-chat-slash')), 2000)
      const slashItems = $$('.cr-chat-slash-name').map((n) => n.textContent)
      await check(
        'typing / lists the matching commands',
        slashItems.includes('/compact') && !slashItems.includes('/clear'),
        slashItems.join(', ') || 'no menu'
      )
      await click($('.cr-chat-slash-item'))
      await check(
        'picking one puts it in the box, ready for more',
        $<HTMLTextAreaElement>('.cr-chat-input')?.value === `${slashItems[0]} ` &&
          !$('.cr-chat-slash'),
        `box "${$<HTMLTextAreaElement>('.cr-chat-input')?.value}"`
      )
      fill($<HTMLTextAreaElement>('.cr-chat-input'), '')

      // ↑ and ↓ in the box step through what you've sent, as in a shell:
      // ↑ goes further back each time, ↓ comes forward to an empty box.
      {
        const box = (): HTMLTextAreaElement | null => $<HTMLTextAreaElement>('.cr-chat-input')
        const mine = $$('[data-chat-view] .cr-chat-you-text').length
        box()?.focus()
        await key('Up')
        const newest = box()?.value ?? ''
        await key('Up')
        const older = box()?.value ?? ''
        await key('Down')
        const back = box()?.value ?? ''
        await key('Down')
        const empty = box()?.value ?? ''
        await check(
          '↑ steps back through every message you sent, ↓ comes forward to an empty box',
          mine >= 2 &&
            newest !== '' &&
            older !== '' &&
            older !== newest &&
            back === newest &&
            empty === '',
          `${mine} of yours; ↑ "${newest.slice(0, 30)}", ↑ "${older.slice(0, 30)}", ↓ "${back.slice(0, 30)}", ↓ "${empty.slice(0, 30)}"`
        )
        fill(box(), '')
      }

      // Send shows the message at once, looking sent, and clears the box:
      // delivering it to the terminal takes over a second. (A shell comment,
      // so the fixture's shell pane does nothing with it.)
      {
        fill($<HTMLTextAreaElement>('.cr-chat-input'), '# instant send check')
        await wait(50)
        const pressed = performance.now()
        await click($('.cr-chat-send'))
        const shown = await until(() => Boolean($('[data-chat-outgoing] .cr-chat-you')), 300)
        const after = Math.round(performance.now() - pressed)
        const bubble = $<HTMLElement>('[data-chat-outgoing]')
        await check(
          'a sent message shows straight away, not faded, and the box clears',
          shown &&
            bubble?.dataset.chatOutgoing === 'sent' &&
            getComputedStyle(bubble.querySelector('.cr-chat-you')!).opacity === '1' &&
            $<HTMLTextAreaElement>('.cr-chat-input')?.value === '',
          `shown ${shown} after ${after}ms; state ${bubble?.dataset.chatOutgoing}; box "${$<HTMLTextAreaElement>('.cr-chat-input')?.value}"`
        )
      }

      // ⌘F finds in the conversation.
      await key('f', ['meta'])
      await until(() => Boolean($('.cr-chat-find-input')), 2000)
      fill($<HTMLInputElement>('.cr-chat-find-input'), 'worktree')
      await until(() => /of/.test($('.cr-chat-find-count')?.textContent ?? ''), 2000)
      const findCount = $('.cr-chat-find-count')?.textContent ?? ''
      await check(
        '⌘F finds every match in the conversation and counts them',
        /^\d+ of ([3-9]|\d\d+)$/.test(findCount),
        findCount || 'no find bar'
      )
      await click($('.cr-chat-find [aria-label="Close find (Esc)"]'))

      // A code block in Claude's reply copies whole from its corner.
      const codeCopy = $<HTMLElement>('[data-chat-claude] .md-code-copy')
      await click(codeCopy?.querySelector('button') ?? null)
      await until(() => codeCopy?.dataset.copied === 'true', 2000)
      await check(
        'a code block in Claude’s reply has a copy button that copies it',
        codeCopy?.dataset.copied === 'true' &&
          Boolean($('[data-chat-claude] .cr-chat-claude-tools button')),
        `copied ${codeCopy?.dataset.copied}; button ${Boolean(codeCopy)}`
      )

      // Links in a reply open in the browser; a table draws as a table.
      {
        const links = $$<HTMLAnchorElement>('[data-chat-claude] a.md-link')
        const hrefs = links.map((a) => a.getAttribute('href'))
        await check(
          'links in a reply are clickable, bare or in [words](link)',
          hrefs.includes('https://example.com/report') &&
            hrefs.includes('https://example.com/pr/3'),
          hrefs.join(', ') || 'no links'
        )
        const table = $<HTMLTableElement>('[data-chat-claude] table.md-table')
        const heads = [...(table?.querySelectorAll('th') ?? [])].map((t) => t.textContent)
        await check(
          'a markdown table in a reply draws as a table',
          heads.join('|') === 'Branch|State' && table?.querySelectorAll('tbody tr').length === 2,
          table ? `heads ${heads.join('|')}` : 'no table'
        )
      }

      // Each reply can be forked from: the conversation up to there.
      {
        const replies = $$<HTMLElement>('[data-chat-view] > .cr-chat-scroll > [data-chat-claude]')
        const forks = replies.filter((r) => r.querySelector('[data-chat-fork]'))
        await check(
          'each reply has Fork from here',
          replies.length > 0 && forks.length === replies.length,
          `${forks.length} of ${replies.length} replies`
        )
      }

      await api.invoke('dev:seed-prompt', {
        session_id: 'fixture-waiting',
        tool_name: 'Bash',
        tool_input: { command: 'git branch -D fixture/chat-check' }
      })
      await until(() => Boolean($('[data-prompt="permission"]')), 3000)
      const card = $('[data-prompt="permission"]')
      await check(
        'a permission prompt shows as a card with the command, in the attention colour and words',
        (card?.textContent ?? '').includes('git branch -D fixture/chat-check') &&
          (card?.textContent ?? '').includes('Needs an answer'),
        card?.textContent ?? 'no card'
      )
      await click(byText('[data-prompt="permission"] .cr-button', 'Allow'))
      await until(() => !$('[data-prompt="permission"]'), 3000)
      const allowed = String(await api.invoke('dev:last-prompt-reply'))
      await check(
        'Allow answers Claude and the card goes',
        !$('[data-prompt="permission"]') && allowed.includes('"behavior":"allow"'),
        allowed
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
      await until(() => Boolean($('[data-prompt="question"]')), 3000)
      const answerButton = (): HTMLButtonElement | null =>
        byText('[data-prompt="question"] .cr-button', 'Answer') as HTMLButtonElement | null
      await check(
        'Answer waits until every question has one',
        answerButton()?.disabled === true,
        `disabled ${answerButton()?.disabled}`
      )
      await click(byText('[data-prompt="question"] .cr-chat-option-label', 'Blue'))
      await click(answerButton())
      await until(() => !$('[data-prompt="question"]'), 3000)
      const answered = String(await api.invoke('dev:last-prompt-reply'))
      await check(
        'picking an option answers Claude’s question with it',
        answered.includes('"answers":{"Which colour?":"Blue"}'),
        answered
      )

      // A choice Claude Code draws itself (a tool's own confirmation) fires no
      // hook, so the card comes from the pane. The shell prints one, then
      // reads a line and prints the keys it got.
      {
        const live = (await api.invoke('sessions:list')) as Array<{
          record: { title: string } | null
          tmux: { paneId: string } | null
        }>
        const pane = live.find((x) => x.record?.title === 'Waiting session')?.tmux?.paneId ?? ''
        const choiceCard = (): HTMLElement | null => $('[data-prompt="terminal"]')
        await api.invoke(
          'dev:pane-command',
          `clear; printf '%s\\n' '● Artifact(delete "VerOps v2 Plan" · https://claude.ai/artifact/…)' '  ⎿ Waiting…' '────────────────────' ' Permanently delete "VerOps v2 Plan"?' '' ' ❯ No' '   Yes' '' ' Esc to cancel · Tab to amend'; read -r k; printf 'GOT:%s\\n' "$(printf %s "$k" | od -An -c | tr -d ' ')"`
        )
        await until(() => Boolean(choiceCard()), 6000)
        const buttons = (): HTMLElement[] => $$<HTMLElement>('[data-prompt="terminal"] .cr-button')
        const marked = buttons().find((b) => b.getAttribute('aria-current') === 'true')
        await check(
          'a choice drawn in the terminal shows as a card with its question and options, the current one marked',
          (choiceCard()?.textContent ?? '').includes('Permanently delete "VerOps v2 Plan"?') &&
            buttons()
              .map((b) => b.textContent)
              .join('|') === 'No|Yes' &&
            marked?.textContent === 'No' &&
            !$('[data-prompt="permission"]'),
          choiceCard()?.textContent ?? 'no card'
        )
        await click(byText('[data-prompt="terminal"] .cr-button', 'Yes'))
        let screen = ''
        // Up to 10s: the pane redraws slowly when the other shards are busy.
        for (let i = 0; i < 100 && !/GOT:/.test(screen); i++) {
          await wait(100)
          screen = String(await api.invoke('session:pane', pane, 0))
        }
        await check(
          'Yes sends Down then Enter to the terminal',
          /GOT:033(\[|O)B\s/.test(screen) && !/GOT:\S*033(\[|O)A/.test(screen),
          screen.slice(-300)
        )
        await api.invoke('dev:pane-command', 'clear')
        await check(
          'the card goes once the dialog is off the terminal',
          await until(() => !choiceCard(), 6000),
          choiceCard()?.textContent ?? ''
        )

        // Work left running after the turn, as Claude Code's status bar
        // counts it under the input box.
        const left = (): HTMLElement | null => $('[data-chat-background]')
        await api.invoke(
          'dev:pane-command',
          `clear; printf '%s\\n' '✻ Worked for 2m · 1 shell still running' '────────────────────' '❯ ' '────────────────────' '  ⏵⏵ auto mode on · 1 shell · ← 1 agent · ↓ to manage'`
        )
        await until(() => Boolean(left()), 6000)
        await check(
          'shells still running after the turn show under the conversation, not the session’s own agent',
          (left()?.textContent ?? '').includes('1 shell still running') &&
            !(left()?.textContent ?? '').includes('agent'),
          left()?.textContent ?? 'no line'
        )
        await api.invoke('dev:pane-command', 'clear')
        await check(
          'the line goes once nothing is running',
          await until(() => !left(), 6000),
          left()?.textContent ?? ''
        )
      }

      await click(byText('.session-detail-actions .cr-segmented__option', 'Terminal'))
      await until(() => Boolean($('.xterm-screen')), 6000)
      await check(
        'Terminal brings the terminal back',
        Boolean($('.xterm-screen')) && !$('[data-chat-view]'),
        $('[data-chat-view]') ? 'chat still showing' : 'no terminal'
      )

      // While Claude works, each note it writes on the way shows in full, like
      // a reply, with one line for the steps between two notes.
      await openSessionByTitle('Working session')
      await click(byText('.session-detail-actions .cr-segmented__option', 'Chat'))
      const notes = (): HTMLElement[] =>
        $$<HTMLElement>('[data-chat-view] > .cr-chat-scroll > [data-chat-claude]')
      const noteOf = (words: string): HTMLElement | undefined =>
        notes().find((n) => (n.textContent ?? '').includes(words))
      await until(() => Boolean(noteOf('status tests')), 4000)
      await check(
        'while Claude works, its note shows in full above the steps, not folded into a line',
        Boolean(noteOf('status tests')) &&
          !/[*`]/.test(noteOf('status tests')?.textContent ?? '') &&
          Boolean($('[data-chat-work][data-live]')),
        notes()
          .map((n) => n.textContent)
          .join(' | ') || 'no notes'
      )
      // Every kind of tool has its own glyph; opened, the working session's
      // steps show all seven.
      {
        for (const line of $$('[data-chat-work] .cr-chat-work-summary')) {
          line.scrollIntoView({ block: 'center' })
          await wait(200)
          await click(line)
        }
        await until(() => Boolean($('[data-chat-work] .cr-chat-tools-more')), 2000)
        for (const more of $$('[data-chat-work] .cr-chat-tools-more')) {
          more.scrollIntoView({ block: 'center' })
          await wait(200)
          await click(more)
        }
        const kinds = new Set(
          $$<HTMLElement>('[data-chat-work] .cr-chat-tool').map((r) => r.dataset.toolKind)
        )
        await check(
          'tool rows show a glyph for each of the seven kinds',
          ['read', 'edit', 'run', 'search', 'web', 'agent', 'other'].every((k) => kinds.has(k)) ||
            ['read', 'edit', 'search', 'web', 'agent', 'other'].every((k) => kinds.has(k)),
          [...kinds].join(',')
        )
        // A file path opens read-only in a viewer, at the line.
        const links = $$<HTMLElement>('[data-chat-work] [data-chat-file-link]')
        const at = (name: string): HTMLElement | null =>
          links.find((l) => (l.textContent ?? '').includes(name)) ?? null
        // With every step open the chat is taller than the window: bring the
        // link to the middle, or the click lands off the page.
        const showLink = async (name: string): Promise<void> => {
          at(name)?.scrollIntoView({ block: 'center' })
          await wait(200)
        }
        await showLink('status.js')
        await click(at('status.js'))
        await until(() => Boolean($('.cr-chat-viewer [data-code-editor]')), 4000)
        await wait(300)
        const editor = $<HTMLElement>('.cr-chat-viewer [data-code-editor]')
        await check(
          'a path in a tool row opens in the file viewer, at its line',
          editor?.dataset.codeEditor === 'src/engine/status.js' &&
            (editor?.textContent ?? '').includes('Ln 3,'),
          `${editor?.dataset.codeEditor}: ${editor?.querySelector('.code-editor-status')?.textContent}`
        )
        await key('Escape')
        await until(() => !$('.cr-chat-viewer'), 2000)
        // An edit has no line number of its own: the line is where its new text sits.
        await showLink('index.js')
        await click(at('index.js'))
        await until(() => Boolean($('.cr-chat-viewer [data-code-editor]')), 4000)
        await wait(300)
        const edited = $<HTMLElement>('.cr-chat-viewer [data-code-editor]')
        await check(
          'an Edit’s path opens its file at the first line it changed',
          edited?.dataset.codeEditor === 'src/index.js' &&
            (edited?.textContent ?? '').includes('Ln 2,'),
          `${edited?.dataset.codeEditor}: ${edited?.querySelector('.code-editor-status')?.textContent}`
        )
        await key('Escape')
        await until(() => !$('.cr-chat-viewer'), 2000)
      }

      // Two more notes with a step after each: every one stays on screen, the
      // step Claude is on is named, and the turn folds once it ends.
      {
        const said = (text: string): object => ({
          type: 'assistant',
          message: { role: 'assistant', content: [{ type: 'text', text }] }
        })
        const ran = (id: string, description: string): object => ({
          type: 'assistant',
          message: {
            role: 'assistant',
            content: [
              { type: 'tool_use', id, name: 'Bash', input: { command: 'pwd', description } }
            ]
          }
        })
        await api.invoke('dev:chat-lines', 'fixture-working', [
          said('Checkpoint one: the parser drops empty lines.'),
          ran('dev-check-1', 'Run the parser tests'),
          said('Checkpoint two: fixed, now checking the callers.'),
          ran('dev-check-2', 'Look for other callers')
        ])
        const lines = (): string[] =>
          $$<HTMLElement>('[data-chat-work][data-live] .cr-chat-work-headline').map(
            (h) => h.textContent ?? ''
          )
        await until(() => lines().join() === 'Look for other callers', 6000)
        await check(
          'every note stays on screen, and only the newest line says what Claude is doing',
          Boolean(noteOf('status tests') && noteOf('Checkpoint one') && noteOf('Checkpoint two')) &&
            lines().join() === 'Look for other callers',
          `${notes().length} notes; lines ${lines().join(' | ')}`
        )
        // Opening the steps above left the chat scrolled up, which holds the turn open.
        if ($('.cr-chat-jump')) await click($('.cr-chat-jump'))
        await until(() => !$('.cr-chat-jump'), 3000)
        await api.invoke('dev:set-fixture-status', 'working.json', 'idle')
        await check(
          'the turn folds to one line once Claude stops',
          await until(() => !noteOf('Checkpoint one') && !$('[data-chat-work][data-live]'), 8000),
          `${notes().length} notes; ${$$('[data-chat-work][data-live]').length} live lines`
        )
        await api.invoke('dev:set-fixture-status', 'working.json', 'busy')
        await until(() => Boolean($('[data-chat-working]') && noteOf('Checkpoint two')), 8000)
        const scroller = $<HTMLElement>('.cr-chat-scroll')
        const tall = scroller?.style.maxHeight ?? ''
        if (scroller) {
          scroller.style.maxHeight = '160px'
          await wait(300)
          scroller.scrollTop = 0
          await wait(300)
        }
        await api.invoke('dev:set-fixture-status', 'working.json', 'idle')
        await until(() => !$('[data-chat-working]'), 8000)
        await wait(600)
        await check(
          'scrolled up to read, the turn stays open when Claude stops',
          Boolean(noteOf('Checkpoint one')),
          `${notes().length} notes; scrollTop ${scroller?.scrollTop} of ${scroller?.scrollHeight}`
        )
        await click($('.cr-chat-jump'))
        await check(
          'and folds once you go back to the latest',
          await until(() => !noteOf('Checkpoint one'), 4000),
          `${notes().length} notes`
        )
        if (scroller) scroller.style.maxHeight = tall
        await api.invoke('dev:set-fixture-status', 'working.json', 'busy')
        await until(() => Boolean($('[data-chat-working]')), 8000)
      }

      // While Claude works, a message you send joins a queue above the box:
      // held by the app until Claude finishes, so you can change or drop it.
      {
        await check(
          'the working session is working',
          Boolean($('[data-chat-working]')),
          'no working line'
        )
        const input = (): HTMLTextAreaElement | null => $<HTMLTextAreaElement>('.cr-chat-input')
        const queued = (): string[] =>
          $$('[data-chat-queued-item] .cr-chat-queue-text').map((q) => q.textContent ?? '')
        fill(input(), '# queue check one')
        await wait(50)
        await click($('.cr-chat-send'))
        fill(input(), '# queue check two')
        await wait(50)
        await click($('.cr-chat-send'))
        await until(() => queued().length === 2, 2000)
        const panel = $<HTMLElement>('[data-chat-queue]')
        const composer = $<HTMLElement>('.cr-chat-composer-row')
        {
          // Same width and edges as the message box, not edge to edge.
          const q = panel?.getBoundingClientRect()
          const box = $<HTMLElement>('.cr-chat-composer')?.getBoundingClientRect()
          await check(
            'the queue lines up with the message box',
            Boolean(q && box) &&
              Math.abs(q!.left - box!.left) < 2 &&
              Math.abs(q!.right - box!.right) < 2,
            `queue ${Math.round(q?.left ?? 0)}–${Math.round(q?.right ?? 0)}, box ${Math.round(box?.left ?? 0)}–${Math.round(box?.right ?? 0)}`
          )
        }
        await check(
          'sending while Claude works queues the messages above the box, undelivered',
          queued().join('|') === '# queue check one|# queue check two' &&
            Boolean(
              panel &&
              composer &&
              panel.getBoundingClientRect().bottom <= composer.getBoundingClientRect().top + 1
            ) &&
            !$('[data-chat-outgoing]') &&
            input()?.value === '',
          `queued ${JSON.stringify(queued())}; outgoing ${Boolean($('[data-chat-outgoing]'))}`
        )
        await click($('[data-chat-queued-item] .cr-chat-queue-text'))
        await until(() => Boolean($('.cr-chat-queue-edit')), 1500)
        fill($<HTMLTextAreaElement>('.cr-chat-queue-edit'), '# queue check one, edited')
        await key('Enter')
        await until(() => !$('.cr-chat-queue-edit'), 1500)
        await check(
          'clicking a queued message edits it in place, and Enter saves',
          queued()[0] === '# queue check one, edited' && queued().length === 2,
          JSON.stringify(queued())
        )
        await click($$('[data-chat-queue-remove]')[1] ?? null)
        await until(() => queued().length === 1, 1500)
        await check(
          'the cross removes a queued message',
          queued().join('|') === '# queue check one, edited',
          JSON.stringify(queued())
        )
        await click($('[data-chat-queue-remove]'))
        await until(() => !$('[data-chat-queue]'), 1500)
        await check(
          'with nothing left the queue goes, and nothing was sent',
          !$('[data-chat-queue]') && !$('[data-chat-outgoing]'),
          'queue or outgoing still showing'
        )
      }
      {
        // A reply that arrives while you watch phases in word by word and
        // is fully shown within a second; code stays one piece. The queue
        // checks above moved to another session: back to the waiting one.
        await openSessionByTitle('Waiting session')
        await click(byText('.session-detail-actions .cr-segmented__option', 'Chat'))
        await until(() => Boolean($('[data-chat-view] [data-chat-claude]')), 4000)
        await wait(1600)
        const before = $$('[data-chat-claude]').length
        await api.invoke(
          'dev:chat-reply',
          'fixture-waiting',
          'Done. I removed the two merged worktrees and kept the rest.\n\n```\ngit worktree list\n```'
        )
        const fresh = (): HTMLElement | undefined =>
          $$<HTMLElement>('[data-chat-claude]').length > before
            ? $$<HTMLElement>('[data-chat-claude]').at(-1)
            : undefined
        await until(() => Boolean(fresh()), 6000)
        const where = $$<HTMLElement>('[data-chat-view] *').find(
          (e) =>
            e.childElementCount === 0 && (e.textContent ?? '').includes('removed the two merged')
        )
        const words = fresh()?.querySelectorAll('.md-text span.cr-reveal') ?? []
        const delays = [...words].map((w) => parseFloat((w as HTMLElement).style.animationDelay))
        await check(
          'a new reply phases in word by word, in order',
          words.length >= 10 && delays.every((d, i) => i === 0 || d >= delays[i - 1]),
          `${words.length} words, delays ${delays.slice(0, 5).join(',')}; found in ${where?.parentElement?.closest('[class]')?.className ?? 'nowhere'}; chat ends "${($('.cr-chat-scroll')?.textContent ?? '').slice(-160)}"; count ${before}->${$$('[data-chat-claude]').length}; new ${fresh()?.dataset.new}, reveal ${fresh()?.dataset.reveal}, reduced ${matchMedia('(prefers-reduced-motion: reduce)').matches}, md ${Boolean(fresh()?.querySelector('.md-text'))}, text "${fresh()?.textContent?.slice(0, 40)}"`
        )
        await check(
          'code in a new reply is not split into words',
          !fresh()?.querySelector('pre .cr-reveal, .md-code-wrap .cr-reveal'),
          fresh()?.querySelector('pre')?.innerHTML.slice(0, 80) ?? 'no code'
        )
        await wait(1300)
        const hidden = [...(fresh()?.querySelectorAll<HTMLElement>('.cr-reveal') ?? [])].filter(
          (w) => getComputedStyle(w).opacity !== '1'
        )
        await check(
          'the whole reply is showing within about a second',
          hidden.length === 0,
          `${hidden.length} pieces still fading`
        )
        {
          // A command you run with ! in the terminal: shown on your side
          // with its output behind a button, and it ends Claude's turn, so
          // the reply before it stays a reply when Claude works again.
          await api.invoke('dev:chat-lines', 'fixture-waiting', [
            {
              type: 'assistant',
              message: {
                role: 'assistant',
                content: [
                  {
                    type: 'tool_use',
                    id: 'dev-shell-t1',
                    name: 'Bash',
                    input: { command: 'ls', description: 'List files' }
                  }
                ]
              }
            },
            {
              type: 'assistant',
              message: {
                role: 'assistant',
                content: [{ type: 'text', text: 'Should I go ahead with the shell check report?' }]
              }
            },
            {
              type: 'user',
              message: {
                role: 'user',
                content: '<bash-input>omni documents create "Shell check"</bash-input>'
              }
            },
            {
              type: 'user',
              message: {
                role: 'user',
                content:
                  '<bash-stdout>{"identifier": "5ad28c1d"}\nALTER USER x SET RSA_PUBLIC_KEY=1;\nfingerprint:\nMIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAMIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAMIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAMIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAMIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAMIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAMIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAMIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA\nok\ndone</bash-stdout><bash-stderr>warning: key reused</bash-stderr>'
              }
            },
            {
              type: 'user',
              message: { role: 'user', content: '<bash-input>seq 60</bash-input>' }
            },
            {
              type: 'user',
              message: {
                role: 'user',
                content:
                  '<bash-stdout>line 1\nline 2\nline 3\nline 4\nline 5\nline 6\nline 7\nline 8\nline 9\nline 10\nline 11\nline 12\nline 13\nline 14\nline 15\nline 16\nline 17\nline 18\nline 19\nline 20\nline 21\nline 22\nline 23\nline 24\nline 25\nline 26\nline 27\nline 28\nline 29\nline 30\nline 31\nline 32\nline 33\nline 34\nline 35\nline 36\nline 37\nline 38\nline 39\nline 40\nline 41\nline 42\nline 43\nline 44\nline 45\nline 46\nline 47\nline 48\nline 49\nline 50\nline 51\nline 52\nline 53\nline 54\nline 55\nline 56\nline 57\nline 58\nline 59\nline 60</bash-stdout><bash-stderr></bash-stderr>'
              }
            },
            {
              type: 'assistant',
              message: {
                role: 'assistant',
                content: [
                  {
                    type: 'tool_use',
                    id: 'dev-shell-t2',
                    name: 'Bash',
                    input: { command: 'pwd', description: 'Show folder' }
                  }
                ]
              }
            }
          ])
          const shellRow = (): HTMLElement | null => $('[data-chat-view] [data-chat-shell]')
          await until(() => Boolean(shellRow()), 6000)
          const reply = $$<HTMLElement>('[data-chat-claude]').find((e) =>
            (e.textContent ?? '').includes('shell check report')
          )
          await check(
            'a ! command shows on your side, and the reply before it stays a full reply',
            Boolean(shellRow()?.textContent?.includes('omni documents create "Shell check"')) &&
              Boolean(reply) &&
              !reply?.closest('[data-chat-work], .cr-chat-work'),
            `shell "${shellRow()?.textContent ?? 'none'}"; reply ${reply ? 'shown' : 'missing'}`
          )
          const blocks = (): HTMLElement[] => $$<HTMLElement>('[data-chat-shell-output]')
          await until(() => blocks().length === 3, 3000)
          const [short, errs, long] = blocks()
          const col = $<HTMLElement>('[data-chat-view] .cr-chat-scroll')
          await check(
            'short ! output is already open, with its error output marked',
            Boolean(short?.textContent?.includes('ALTER USER')) &&
              Boolean(errs?.textContent?.includes('error output')) &&
              Boolean(errs?.textContent?.includes('key reused')),
            blocks()
              .map((x) => x.textContent?.slice(0, 40))
              .join(' | ')
          )
          const shown = long?.querySelector('pre')?.textContent?.split('\n').length ?? 0
          await check(
            'a 60 line output shows 25 lines and "Show all 60 lines"',
            shown === 25 && Boolean(byText('[data-chat-shell] button', 'Show all 60 lines')),
            `${shown} lines shown`
          )
          const pre = short?.querySelector('pre')
          await check(
            'a long unbroken line stays inside the chat column',
            Boolean(pre && col) &&
              (pre as HTMLElement).getBoundingClientRect().right <=
                (col as HTMLElement).getBoundingClientRect().right + 1 &&
              (col as HTMLElement).scrollWidth <= (col as HTMLElement).clientWidth + 1,
            `pre right ${pre?.getBoundingClientRect().right}, column ${col?.getBoundingClientRect().right}, scrollW ${col?.scrollWidth}/${col?.clientWidth}`
          )
          await click(short?.querySelector('.cr-chat-shell-copy button'))
          const got = String(await api.invoke('dev:clipboard-text'))
          await check(
            'the copy button copies the whole output',
            got.includes('ALTER USER') && got.includes('MIIBIjANBg'),
            got.slice(0, 60)
          )
          await click(byText('[data-chat-shell] button', 'Show all 60 lines'))
          await check(
            'Show all opens the other 35 lines',
            (long?.querySelector('pre')?.textContent?.split('\n').length ?? 0) === 60,
            ''
          )
        }
        {
          // A session's own background: Background… in its menu, picked
          // from ready-made scenes or described, shown behind its chat.
          await click($('[aria-label="More actions"]'))
          await click(byText('.session-detail-menu button', 'Background…'))
          await until(() => Boolean($('[data-session-backdrop]')), 3000)
          await click($('[data-backdrop-option="rain"]'))
          const sheets = (): HTMLElement[] =>
            $$<HTMLElement>('[data-chat-view][data-own-backdrop] [data-backdrop] .cr-scene-fall')
          await until(() => sheets().length === 2, 6000)
          const layer = $<HTMLElement>('[data-chat-view] [data-backdrop]')
          const timing = sheets()[0] ? getComputedStyle(sheets()[0]).animationTimingFunction : ''
          await check(
            'picking Rain draws it behind this session’s chat, in steps, fading at the edges',
            sheets().length === 2 &&
              timing.startsWith('steps(') &&
              Boolean(layer && getComputedStyle(layer).maskImage.includes('linear-gradient')),
            `sheets ${sheets().length}; timing ${timing}; mask ${layer ? getComputedStyle(layer).maskImage.slice(0, 40) : 'none'}`
          )
          await click($('[aria-label="Describe a background"]'))
          await typeText('snow')
          await click(byText('[data-session-backdrop] button', 'Make it'))
          await until(
            () => $('[data-backdrop-option="scene"]')?.getAttribute('aria-checked') === 'true',
            6000
          )
          await check(
            'Describe one makes a background alone and picks it, dropping a made-up layer',
            Boolean($('[data-session-backdrop-status]')?.textContent?.includes('No dragons yet')) &&
              $('[data-backdrop-option="scene"]')?.textContent?.includes('snow') === true &&
              (await until(
                () =>
                  $$('[data-chat-view] [data-backdrop] .cr-scene-layer').length === 1 &&
                  $$('[data-chat-view] [data-backdrop] .cr-scene-fall').length === 2,
                6000
              )),
            `status "${$('[data-session-backdrop-status]')?.textContent ?? ''}"; chosen "${$('[aria-checked="true"][data-backdrop-option]')?.textContent ?? 'none'}"; layers ${$$('[data-chat-view] [data-backdrop] .cr-scene-layer').length}`
          )
          await click($('[data-backdrop-option="pets"]'))
          const walkers = (): HTMLElement[] =>
            $$<HTMLElement>('[data-chat-view] [data-backdrop] .cr-scene-walk')
          await until(() => walkers().length === 4, 6000)
          await check(
            'Pets walks four pixel pets across the chat, in steps, two frames each',
            walkers().length === 4 &&
              walkers().every((w) => w.querySelectorAll('.cr-scene-frame').length === 2) &&
              getComputedStyle(walkers()[0]).animationTimingFunction.startsWith('steps('),
            `walkers ${walkers().length}`
          )
          await click($('[data-backdrop-option="theme"]'))
          await check(
            'Same as theme takes the session’s own background away again',
            await until(() => !$('[data-chat-view][data-own-backdrop]'), 6000)
          )
          await key('Escape')
          await until(() => !$('[data-session-backdrop]'), 2000)
        }
        {
          // A file path in Claude's reply gets Reveal in Finder and Open when
          // it exists; a missing one stays plain code. Main records the call
          // instead of opening Finder while the gate runs.
          const state0 = await api.invoke<{ sample: string }>('dev:path-actions')
          const real = state0.sample
          const missing = '/no/such/folder/reveal-check.md'
          const count = $$('[data-chat-claude]').length
          const sent = await api.invoke(
            'dev:chat-reply',
            'fixture-waiting',
            `Saved at \`${real}\` and not at \`${missing}\`.`
          )
          await until(() => $$('[data-chat-claude]').length > count, 6000)
          const reply = (): HTMLElement | undefined => $$<HTMLElement>('[data-chat-claude]').at(-1)
          const pathOf = (p: string): HTMLElement | undefined =>
            [...(reply()?.querySelectorAll<HTMLElement>('code') ?? [])].find(
              (c) => c.textContent === p
            )
          await until(
            () => Boolean(pathOf(real)?.closest('.md-path')?.querySelector('.md-path-actions')),
            3000
          )
          await wait(300)
          const realWrap = pathOf(real)?.closest('.md-path')
          const labels = [...(realWrap?.querySelectorAll('.md-path-action') ?? [])].map(
            (b) => b.textContent
          )
          await check(
            'a path that exists in a reply gets Show in Finder and Open',
            labels.join('|') === `Show in ${fileManager}|Open`,
            `sent ${sent}; chat ends "${($('.cr-chat-scroll')?.textContent ?? '').slice(-200)}"; labels ${JSON.stringify(labels)}; replies ${count} to ${$$('[data-chat-claude]').length}; last "${reply()?.textContent?.slice(0, 120)}"; code parents ${JSON.stringify([...(reply()?.querySelectorAll('code') ?? [])].map((c) => c.parentElement?.className))}`
          )
          await check(
            'a path that does not exist stays plain code',
            Boolean(pathOf(missing)) &&
              !pathOf(missing)?.closest('.md-path')?.querySelector('.md-path-action'),
            `missing path in ${pathOf(missing)?.parentElement?.className ?? 'nowhere'}`
          )
          const actions = realWrap?.querySelector<HTMLElement>('.md-path-actions')
          await check(
            'the actions stay hidden until hover or focus',
            Boolean(actions) && getComputedStyle(actions!).opacity === '0',
            `opacity ${actions ? getComputedStyle(actions).opacity : 'none'}`
          )
          await click(byText('.md-path-action', `Show in ${fileManager}`))
          await wait(300)
          const after = await api.invoke<{
            last: { action: string; path: string } | null
          }>('dev:path-actions')
          await check(
            'Show in Finder asks main to reveal that path',
            after.last?.action === 'reveal' && after.last.path === real,
            JSON.stringify(after.last)
          )
          await click(byText('.md-path-action', 'Open'))
          await wait(300)
          const opened = await api.invoke<{
            last: { action: string; path: string } | null
          }>('dev:path-actions')
          await check(
            'Open asks main to open that path',
            opened.last?.action === 'open' && opened.last.path === real,
            JSON.stringify(opened.last)
          )
        }
        {
          // Send, then Claude starts working before the transcript has your
          // message: the reply above must stay put, not fold into a work
          // line for a second (seen in a screen recording, 30 Nov).
          const replies = (): number =>
            $$('[data-chat-view] > .cr-chat-scroll > [data-chat-claude]').length
          const shownBefore = replies()
          const box = $<HTMLTextAreaElement>('.cr-chat-input')
          box?.focus()
          fill(box, 'thanks, carry on')
          await wait(100)
          await key('Enter')
          await api.invoke('dev:set-fixture-status', 'waiting.json', 'busy')
          let least = shownBefore
          for (let i = 0; i < 12; i++) {
            least = Math.min(least, replies())
            await wait(250)
          }
          await check(
            'after Send, Claude’s last reply stays shown while the new turn starts',
            shownBefore > 0 && least === shownBefore,
            `replies ${shownBefore} before, as few as ${least} after`
          )
          await api.invoke('dev:set-fixture-status', 'waiting.json', 'waiting')
          // And Claude's answer to it still shows up.
          await api.invoke('dev:chat-reply', 'fixture-waiting', 'Carrying on with the cleanup now.')
          await check(
            'a reply that arrives after you send still shows',
            await until(
              () =>
                $$<HTMLElement>('[data-chat-claude]').some((c) =>
                  (c.textContent ?? '').includes('Carrying on with the cleanup')
                ),
              6000
            ),
            `${$$('[data-chat-claude]').length} replies; chat ends "${($('.cr-chat-scroll')?.textContent ?? '').slice(-120)}"`
          )
        }
        {
          // A session whose transcript has nothing yet (just started) shows
          // the prompt it was started with, not "No messages yet".
          // Just started: no transcript yet. The ready session's is moved
          // aside before its chat opens, then put back.
          await api.invoke('dev:hide-transcript', 'fixture-ready', true)
          await openSessionByTitle('Ready session')
          await click(byText('.session-detail-actions .cr-segmented__option', 'Chat'))
          await until(() => Boolean($('[data-chat-view]')), 4000)
          await check(
            'a fresh session shows the prompt it started with while Claude starts',
            await until(
              () =>
                ($('[data-chat-start]')?.textContent ?? '').includes(
                  'Fixture session — no real prompt.'
                ) && !$('.cr-chat-empty'),
              3000
            ),
            $('[data-chat-view]')?.textContent?.slice(0, 120) ?? 'no chat'
          )
          await api.invoke('dev:hide-transcript', 'fixture-ready', false)
          await openSessionByTitle('Waiting session')
          await click(byText('.session-detail-actions .cr-segmented__option', 'Chat'))
          await until(() => Boolean($('[data-chat-view] [data-chat-claude]')), 4000)
        }
        await check(
          'replies already there when the chat opened do not animate',
          $$('[data-chat-claude]')
            .slice(0, before)
            .every((c) => !c.querySelector('.cr-reveal'))
        )
      }
      await click(byText('.session-detail-actions .cr-segmented__option', 'Terminal'))
      await until(() => Boolean($('.xterm-screen')), 6000)
    }
  }
}

export function unsentMessages(h: Harness): Section {
  const { openSessionByTitle, check } = h
  // ---- Unsent messages ----
  // A message whose Claude never started stays in the chat with a way to send it again.
  return {
    name: 'Unsent messages',
    run: async () => {
      type Unsent = { id: string; sessionId: string; state: string }
      const held = (): Promise<Unsent[]> => api.invoke<Unsent[]>('unsent:list')
      for (const m of await held()) await api.invoke('unsent:drop', m.id)
      await openSessionByTitle('Waiting session')
      await click(byText('.session-detail-actions .cr-segmented__option', 'Chat'))
      await until(() => Boolean($('[data-chat-view] [data-chat-you]')), 4000)
      await api.invoke('dev:unsent', 'fixture-rec-waiting', 'unsentcheck keep me')
      const row = (): HTMLElement | null => $('[data-chat-view] [data-unsent="failed"]')
      await until(() => Boolean(row()), 3000)
      await check(
        'a message Claude never got stays in the chat, says why, and offers Try again and Copy',
        /unsentcheck keep me/.test(row()?.textContent ?? '') &&
          /Not sent: Claude didn’t start/.test(row()?.textContent ?? '') &&
          Boolean(row()?.querySelector('[data-unsent-retry]')) &&
          Boolean(byText('[data-unsent] button', 'Copy')),
        row()?.textContent ?? 'no row'
      )
      await check(
        'a pop-up says so too, wherever you are',
        await until(
          () =>
            $$('.toast-message').some((t) =>
              /Couldn’t send your message to Waiting session/.test(t.textContent ?? '')
            ),
          3000
        ),
        $$('.toast-message')
          .map((t) => t.textContent)
          .join(' | ')
      )
      await click(row()?.querySelector<HTMLElement>('[aria-label="Discard this message"]') ?? null)
      await check(
        'the cross drops it',
        (await until(() => !row(), 3000)) && (await held()).length === 0,
        row()?.textContent ?? 'still kept'
      )
    }
  }
}

export function savedMessages(h: Harness): Section {
  const { openSessionByTitle, ctx, check } = h
  // ---- Saved messages ----
  // A star on a chat message, the strip of a session's saved messages above
  // its chat, and Artifacts › Saved messages with every one of them.
  return {
    name: 'Saved messages',
    run: async () => {
      type Saved = { id: string; name?: string; role: string; sessionTitle: string }
      const saved = (): Promise<Saved[]> => api.invoke<Saved[]>('saved:list')
      // Start clean, in case an earlier run left some behind.
      for (const m of await saved()) await api.invoke('saved:remove', m.id)
      await openSessionByTitle('Waiting session')
      await click(byText('.session-detail-actions .cr-segmented__option', 'Chat'))
      await until(() => Boolean($('[data-chat-view] [data-chat-you]')), 4000)
      const scroller = $<HTMLElement>('.cr-chat-scroll')
      const stars = (sel: string): HTMLElement[] => $$(`${sel} [data-save-star]`)

      await check(
        'with nothing saved there is no strip and no star is lit',
        !$('[data-saved-strip]') && $$('[data-save-star][data-pressed]').length === 0
      )

      // Star your message and Claude's last reply.
      await click(stars('[data-chat-you]')[0] ?? null)
      await check(
        'starring your message lights the star and shows a chip in the strip',
        await until(
          () =>
            !!stars('[data-chat-you]')[0]?.hasAttribute('data-pressed') &&
            $$('[data-saved-chip]').length === 1,
          2000
        ),
        `chips ${$$('[data-saved-chip]').length}`
      )
      await check(
        'the chip is named by the start of the message',
        ($('[data-saved-chip]')?.textContent ?? '').includes('Clean up the worktrees'),
        $('[data-saved-chip]')?.textContent ?? 'no chip'
      )
      const replies = stars('[data-chat-claude]')
      await click(replies[replies.length - 1] ?? null)
      await check(
        'starring Claude’s reply adds a second chip',
        await until(() => $$('[data-saved-chip]').length === 2, 2000),
        `chips ${$$('[data-saved-chip]').length}`
      )

      // A chip scrolls the chat to its message.
      const inView = (el: HTMLElement | null): boolean => {
        if (!el || !scroller) return false
        const r = el.getBoundingClientRect()
        const s = scroller.getBoundingClientRect()
        return r.top >= s.top - 2 && r.bottom <= s.bottom + 2
      }
      const prev = scroller?.style.maxHeight ?? ''
      if (scroller) scroller.style.maxHeight = '160px'
      await wait(200)
      if (scroller) scroller.scrollTop = scroller.scrollHeight
      await wait(200)
      const mine = $<HTMLElement>('[data-chat-you][data-entry-id]')
      const wasInView = inView(mine)
      await click(
        $$<HTMLElement>('[data-saved-chip]').find((c) =>
          (c.textContent ?? '').includes('Clean up the worktrees')
        ) ?? null
      )
      await check(
        'clicking the chip scrolls the chat to that message and lights it',
        await until(() => inView(mine) && mine?.hasAttribute('data-flash') === true, 3000),
        `in view before ${wasInView}; now ${inView(mine)}; flash ${mine?.hasAttribute('data-flash')}`
      )
      if (scroller) scroller.style.maxHeight = prev

      // The page under Artifacts.
      await ctx.goTo('home')
      await click(byText('.app-titlebar-no-drag .cr-segmented__option', 'Artifacts'))
      await until(() => Boolean($('[data-artifacts-rail]')), 3000)
      const savedItem = (): HTMLElement | undefined =>
        $<HTMLElement>('[data-artifacts-rail] [data-tile="saved"]') ?? undefined
      await check(
        'the Artifacts panel has Saved messages with a count of 2',
        savedItem()?.querySelector('.projects-rail-count')?.textContent?.trim() === '2',
        savedItem()?.textContent ?? 'no item'
      )
      await click(savedItem())
      await until(() => $$('[data-saved-card]').length === 2, 3000)
      const cards = (): HTMLElement[] => $$('[data-saved-card]')
      await check(
        'it lists both, with the session title and who said each',
        cards().length === 2 &&
          cards().every((c) => (c.textContent ?? '').includes('Waiting session')) &&
          cards().some((c) => c.querySelector('.saved-card-who')?.textContent === 'You') &&
          cards().some((c) => c.querySelector('.saved-card-who')?.textContent === 'Claude'),
        cards()
          .map((c) => c.textContent?.slice(0, 80))
          .join(' | ')
      )
      const field = (): HTMLElement | null => $('[aria-label="Search saved messages"]')
      await click(field())
      await typeText('zzzz-nothing')
      await check(
        'search narrows the list',
        await until(() => cards().length === 0, 1500),
        `${cards().length} cards`
      )
      await key('Escape')
      await until(() => cards().length === 2, 1500)
      await click(field())
      await typeText('waiting')
      await check(
        'search matches the session title',
        await until(() => cards().length === 2, 1500),
        `${cards().length} cards`
      )
      await key('Escape')
      await until(() => cards().length === 2, 1500)

      // Rename sticks.
      const yours = (): HTMLElement | undefined =>
        cards().find((c) => c.querySelector('.saved-card-who')?.textContent === 'You')
      await click(yours()?.querySelector<HTMLElement>('[data-saved-name]') ?? null)
      await typeText('Cleanup ask')
      await key('Enter')
      await check(
        'naming a message saves the name',
        (await until(
          () => yours()?.querySelector('[data-saved-name]')?.textContent?.trim() === 'Cleanup ask',
          2000
        )) && (await saved()).some((m) => m.name === 'Cleanup ask'),
        yours()?.textContent?.slice(0, 80)
      )

      // A click on the message shows all of it; its button goes to the chat.
      const reader = (): HTMLElement | null => $('[data-saved-reader]')
      const readerOpen = (): HTMLElement | null => $('[data-saved-reader-open]')
      await click(yours()?.querySelector<HTMLElement>('[data-saved-text]') ?? null)
      await check(
        'clicking a saved message shows the whole message',
        (await until(() => Boolean(readerOpen()), 3000)) &&
          ($('[data-saved-reader-text]')?.textContent ?? '').includes('Clean up the worktrees') &&
          readerOpen()?.textContent === 'Open chat',
        reader()?.textContent ?? 'no reader'
      )
      await click(readerOpen())
      await check(
        'Open chat opens the chat at that message',
        await until(() => {
          const el = $<HTMLElement>('[data-chat-view] [data-chat-you][data-entry-id]')
          const sc = $<HTMLElement>('.cr-chat-scroll')
          if (!el || !sc) return false
          const r = el.getBoundingClientRect()
          const s = sc.getBoundingClientRect()
          return r.top >= s.top - 2 && r.bottom <= s.bottom + 2
        }, 4000),
        $('[data-chat-view]') ? 'chat open, message not in view' : 'chat did not open'
      )
      await check(
        'the strip names the chip by the name you gave',
        $$('[data-saved-chip]').some((c) => (c.textContent ?? '').includes('Cleanup ask')),
        $$('[data-saved-chip]')
          .map((c) => c.textContent)
          .join(' | ')
      )

      // A message whose session was deleted, worktree and branch included:
      // still readable, and its chat comes back in one click.
      await api.invoke('saved:toggle', 'fixture-claude-deleted', {
        id: 'gone-1',
        role: 'assistant',
        text: '## Done\n\nThe export reads from the **orders** model now.',
        at: '2020-01-01T09:00:00.000Z'
      })
      await ctx.goTo('home')
      await click(byText('.app-titlebar-no-drag .cr-segmented__option', 'Artifacts'))
      await until(() => Boolean(savedItem()), 3000)
      await click(savedItem())
      // The stars above went through the window's own copy; this one didn't.
      await api.invoke('saved:list')
      const gone = (): HTMLElement | undefined =>
        cards().find((c) => c.dataset.savedCard === 'gone-1')
      await click(yours()?.querySelector<HTMLElement>('[data-saved-name]') ?? null)
      await typeText('Cleanup ask again')
      await key('Enter')
      await until(() => Boolean(gone()), 3000)
      await click(gone()?.querySelector<HTMLElement>('[data-saved-open]') ?? null)
      await check(
        'a deleted session’s message says what its chat reopens on',
        (await until(() => readerOpen()?.textContent === 'Reopen chat', 3000)) &&
          (reader()?.textContent ?? '').includes('new copy of main') &&
          Boolean(reader()?.querySelector('strong')),
        reader()?.textContent ?? 'no reader'
      )
      await click(readerOpen())
      await check(
        'Reopen chat brings a deleted session back, in its chat',
        await until(
          () =>
            !reader() &&
            Boolean($('[data-chat-view]')) &&
            ($('.session-detail')?.textContent ?? '').includes('Deleted session'),
          30000
        ),
        `${reader()?.textContent ?? 'reader closed'}; ${$('.session-detail')?.textContent?.slice(0, 120) ?? 'no session'}`
      )
      await api.invoke('sessions:delete', 'fixture-rec-deleted', {
        removeWorktree: true,
        discardChanges: true
      })
      await api.invoke('saved:remove', 'fixture-claude-deleted:gone-1')
      await ctx.refreshSessions()

      // Remove from the page: gone from the strip and the star.
      await ctx.goTo('home')
      await click(byText('.app-titlebar-no-drag .cr-segmented__option', 'Artifacts'))
      await until(() => Boolean(savedItem()), 3000)
      await click(savedItem())
      await until(() => cards().length === 2, 3000)
      await click(yours()?.querySelector<HTMLElement>('[data-saved-remove]') ?? null)
      await check(
        'Remove takes the card off the page',
        (await until(() => cards().length === 1, 2000)) && (await saved()).length === 1,
        `${cards().length} cards`
      )
      await openSessionByTitle('Waiting session')
      await click(byText('.session-detail-actions .cr-segmented__option', 'Chat'))
      await until(() => Boolean($('[data-chat-view] [data-chat-you]')), 4000)
      await check(
        'removed, the star is unlit and the strip holds one chip',
        !stars('[data-chat-you]')[0]?.hasAttribute('data-pressed') &&
          $$('[data-saved-chip]').length === 1,
        `chips ${$$('[data-saved-chip]').length}`
      )
      // Unstar the last one from the chat: the strip goes.
      await click($$<HTMLElement>('[data-chat-claude] [data-save-star][data-pressed]')[0] ?? null)
      await check(
        'unstarring the last message removes the strip',
        (await until(() => !$('[data-saved-strip]'), 2000)) && (await saved()).length === 0,
        `${(await saved()).length} saved`
      )
      // Sessions open in the terminal again for the sections after this one.
      sessionStorage.setItem('cr-session-view', 'terminal')
      await ctx.goTo('home')
    }
  }
}

export function messageSearch(h: Harness): Section {
  const { ctx, check } = h
  // ---- Message search ----
  // ⌘K finds what was said in any session, and opens the chat at that
  // message. Tool output is never searched.
  return {
    name: 'Message search',
    run: async () => {
      // The Waiting session has your "Clean up the worktrees whose branches
      // have merged." The word "quokka" is only in a tool's output.
      type Found = { total: number; hits: { sessionTitle: string; role: string }[] }
      const search = (q: string): Promise<Found> => api.invoke<Found>('search:messages', q, 8)
      const openPalette = async (): Promise<void> => {
        await key('k', ['meta'])
        await until(() => Boolean($('.command-palette-input')))
      }
      const closePalette = async (): Promise<void> => {
        for (let i = 0; i < 3 && $('.command-palette-input'); i++) await key('Escape')
      }
      const section = (): HTMLElement | null => $('[data-palette-section="messages"]')
      sessionStorage.setItem('cr-session-view', 'terminal')
      await ctx.goTo('home')
      await wait(400)

      // Reading it straight from main first, so a miss below is told apart.
      const found = await search('whose branches')
      await check(
        'main finds the message and names its session',
        found.total >= 1 && found.hits.some((h) => h.sessionTitle === 'Waiting session'),
        JSON.stringify(found)
      )

      await openPalette()
      await typeText('whose branches')
      await check(
        'typing words from a message shows a Messages result with the session title',
        await until(
          () =>
            ($('.command-palette-message-title')?.textContent ?? '') === 'Waiting session' &&
            section()?.querySelector('.command-palette-heading')?.textContent?.trim() ===
              'Messages',
          3000
        ),
        $$('.command-palette-heading')
          .map((h) => h.textContent?.trim())
          .join(', ')
      )
      const row = (): HTMLElement | null => $('.command-palette-message')
      await check(
        'it says who said it and shows the snippet',
        (row()?.querySelector('.command-palette-message-meta')?.textContent ?? '').startsWith(
          'You'
        ) &&
          (row()?.querySelector('.command-palette-snippet')?.textContent ?? '').includes(
            'Clean up'
          ),
        row()?.textContent ?? 'no row'
      )
      await check(
        'the matched words are highlighted in the snippet',
        [...(row()?.querySelectorAll('.command-palette-snippet-match') ?? [])]
          .map((m) => m.textContent?.toLowerCase())
          .join() === 'whose,branches',
        row()?.innerHTML ?? ''
      )

      // Enter opens the session in Chat at that message.
      for (
        let i = 0;
        i < 12 && !$('.command-palette-item-highlighted.command-palette-message');
        i++
      )
        await key('ArrowDown')
      await check(
        'arrow keys reach the message',
        Boolean($('.command-palette-item-highlighted.command-palette-message'))
      )
      await key('Enter')
      const target = (): HTMLElement | null =>
        $$<HTMLElement>('[data-chat-view] [data-chat-you][data-entry-id]').find((e) =>
          (e.textContent ?? '').includes('whose branches')
        ) ?? null
      const inView = (el: HTMLElement | null): boolean => {
        const sc = $<HTMLElement>('.cr-chat-scroll')
        if (!el || !sc) return false
        const r = el.getBoundingClientRect()
        const s = sc.getBoundingClientRect()
        return r.top >= s.top - 2 && r.bottom <= s.bottom + 2
      }
      await check(
        'Enter opens that session in Chat with the message in view and lit',
        await until(() => inView(target()) && target()?.hasAttribute('data-flash') === true, 4000),
        $('[data-chat-view]') ? 'chat open, message not lit' : 'chat did not open'
      )
      await check('the palette closed', !$('.command-palette-input'))

      // A click does the same.
      sessionStorage.setItem('cr-session-view', 'terminal')
      await ctx.goTo('home')
      await wait(400)
      await openPalette()
      await typeText('whose branches')
      await until(() => Boolean(row()), 3000)
      await click(row())
      await check(
        'clicking a message opens the chat at it',
        await until(() => inView(target()), 4000),
        $('[data-chat-view]') ? 'chat open, message not in view' : 'chat did not open'
      )

      // Words only in tool output find nothing; under 3 characters is not searched.
      sessionStorage.setItem('cr-session-view', 'terminal')
      await ctx.goTo('home')
      await wait(400)
      const tool = await search('quokka')
      await check('main does not search tool output', tool.total === 0, JSON.stringify(tool))
      await openPalette()
      await typeText('quokka')
      await wait(900)
      await check('typing a word only in tool output shows no Messages section', !section())
      await closePalette()
      await openPalette()
      const short = await search('wh')
      await typeText('wh')
      await wait(900)
      await check(
        'under 3 characters shows no Messages section',
        !section() && short.total === 0 && short.hits.length === 0,
        JSON.stringify(short)
      )
      await closePalette()
      sessionStorage.setItem('cr-session-view', 'terminal')
      await ctx.goTo('home')
    }
  }
}

export function chatDroppedImage(h: Harness): Section {
  const { openSessionByTitle, check } = h
  // ---- Chat dropped image ----
  // A file listed under a message shows as its picture when it is an image
  // that still exists; a missing image and a text file stay chips.
  return {
    name: 'Chat dropped image',
    run: async () => {
      await openSessionByTitle('Done session')
      await click(byText('.session-detail-actions .cr-segmented__option', 'Chat'))
      await until(() => Boolean($('[data-chat-view] [data-chat-you]')), 4000)
      const msg = (): HTMLElement | null =>
        $$<HTMLElement>('.cr-chat-you-wrap').find((w) =>
          w.textContent?.includes('broken layout')
        ) ?? null
      await until(() => Boolean(msg()?.querySelector('.cr-chat-image img')), 4000)
      await wait(300)
      const img = msg()?.querySelector<HTMLImageElement>('.cr-chat-image img')
      const chips = [...(msg()?.querySelectorAll('.cr-attachment-chip') ?? [])]
      const names = chips.map((c) => c.textContent)
      await check(
        'a dropped image that exists shows as a picture',
        !!img && img.src.startsWith('data:image/png;base64,') && img.naturalWidth > 0,
        `src ${img?.src.slice(0, 30)}; message ${msg()?.textContent?.slice(0, 80)}`
      )
      await check(
        'the dropped image has no chip; a missing image and a text file keep theirs',
        names.length === 2 &&
          names.includes('gone-screenshot.png') &&
          names.includes('layout-notes.txt'),
        `chips ${JSON.stringify(names)}`
      )
      await click(byText('.session-detail-actions .cr-segmented__option', 'Terminal'))
    }
  }
}
