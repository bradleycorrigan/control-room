// Page checks: terminal.

import {
  api,
  wait,
  input,
  until,
  click,
  typeText,
  byText,
  openSettingsSection,
  takeFocus,
  $,
  $$,
  type Section
} from './helpers'
import type { Harness } from './harness'
import type { AppSettings } from '../../../../main/store/types'

export function scrollingFullScreenAgent(h: Harness): Section {
  const { openSessionByTitle, check } = h
  return {
    name: 'Scrolling a full-screen agent',
    run: async () => {
      // Claude Code draws in the alternate screen and keeps its own history,
      // so tmux has none: scrolling up only works if the wheel reaches the
      // agent as mouse reports. A stand-in program asks for them the same way
      // (alternate screen, SGR mouse) and prints whatever it receives.
      await openSessionByTitle('Working session')
      await until(() => Boolean($('.xterm-screen')), 6000)
      // A copy in tmux (a drag in the shell, `y` in copy mode) reaches the
      // terminal as a clipboard write (OSC 52), and must land on the Mac's
      // clipboard. A program writing one goes the same way through tmux.
      {
        const mark = `CR-CLIP-${Date.now()}`
        await wait(800)
        await api.invoke(
          'dev:pane-command',
          `printf '\\033]52;c;%s\\007' "$(printf ${mark} | base64)"`
        )
        let got = ''
        for (let i = 0; i < 20 && got !== mark; i++) {
          await wait(200)
          got = String(await api.invoke('dev:clipboard-text'))
        }
        await check(
          'a copy made in tmux lands on the clipboard',
          got === mark,
          `clipboard holds ${JSON.stringify(got.slice(0, 60))}`
        )
      }
      await api.invoke(
        'dev:pane-command',
        'python3 -c \'import os,tty,select,time;w=lambda b:os.write(1,b);w(b"\\x1b[?1049h\\x1b[?1000h\\x1b[?1006hWHEEL-"+b"READY\\r\\n");tty.setraw(0);end=time.time()+8;[w(b"got:"+repr(os.read(0,64)).encode()+b"\\r\\n") for r in iter(lambda: time.time()<end and select.select([0],[],[],0.2), False) if r[0]];w(b"\\x1b[?1000l\\x1b[?1006l\\x1b[?1049l");os.system("stty sane")\''
      )
      const rows = (): string => $('.xterm-rows')?.textContent ?? ''
      await until(() => rows().includes('WHEEL-READY'), 5000)
      await check(
        'the probe is running in the session terminal',
        rows().includes('WHEEL-READY'),
        rows().slice(-300)
      )
      // Switching away and back mounts a fresh terminal onto the PTY that is
      // already attached. tmux set mouse reporting on that client once, at
      // attach, and never says it again, so the new terminal has to be told.
      // Hold a second attach on the pane, as a terminal closed mid-attach
      // used to, so reopening the session joins a PTY that already exists.
      const live = (await api.invoke('sessions:list')) as Array<{
        record: { title: string } | null
        tmux: { sessionName: string; paneId: string } | null
      }>
      const working = live.find((x) => x.record?.title === 'Working session')?.tmux
      if (working) await api.invoke('terminal:attach', working.sessionName, working.paneId, 0)
      await openSessionByTitle('Waiting session')
      await until(() => Boolean($('.xterm-screen')), 6000)
      await wait(600)
      await openSessionByTitle('Working session')
      await until(() => Boolean($('.xterm-screen')), 6000)
      await wait(800)
      const screen = $('.xterm-screen')
      const r = screen?.getBoundingClientRect()
      if (r) {
        const at = { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }
        await input({ type: 'mouseMove', ...at })
        await input({ type: 'mouseWheel', ...at, deltaX: 0, deltaY: 120, wheelTicksY: 1 })
      }
      await until(() => /got:/.test(rows().split('WHEEL-READY').pop() ?? ''), 3000)
      await check(
        'scrolling the wheel over a full-screen agent sends it mouse wheel reports',
        /got:.*<6[45];/.test(rows()),
        rows().slice(-400) || 'terminal empty'
      )
      if (working) await api.invoke('terminal:detach', working.sessionName, working.paneId)
      await wait(8500)
    }
  }
}

export function terminalSettings(h: Harness): Section {
  const { openSessionByTitle, ctx, check } = h
  // ---- Terminal settings ----
  return {
    name: 'Terminal settings',
    run: async () => {
      // Settings › Appearance › Terminal: the look applies to the running
      // terminal, and the extras (marks, quick keys, background) appear.
      await openSessionByTitle('Working session')
      await until(() => Boolean($('.xterm-screen')), 6000)
      await wait(800)
      await api.invoke('settings:set', {
        terminalFont: 'jetbrains',
        terminalLineHeight: 1.2,
        terminalPadding: 'roomy',
        terminalCursor: 'bar',
        terminalMarks: true,
        terminalQuickKeys: true,
        terminalBackdrop: true
      })
      const xterm = (): HTMLElement | null => $<HTMLElement>('.terminal-surface .xterm')
      await until(() => xterm() !== null && getComputedStyle(xterm()!).paddingTop === '20px', 4000)
      const rowsEl = $<HTMLElement>('.xterm-rows')
      await until(
        () => (rowsEl ? getComputedStyle(rowsEl).fontFamily : '').includes('JetBrains'),
        4000
      )
      await check(
        'the terminal takes the font, padding and cursor from Settings without reconnecting',
        getComputedStyle(xterm()!).paddingTop === '20px' &&
          (rowsEl ? getComputedStyle(rowsEl).fontFamily : '').includes('JetBrains') &&
          $('.terminal-xterm')?.getAttribute('data-cursor') === 'bar',
        `padding ${xterm() ? getComputedStyle(xterm()!).paddingTop : 'none'}; font ${rowsEl ? getComputedStyle(rowsEl).fontFamily.slice(0, 60) : 'none'}; cursor ${$('.terminal-xterm')?.getAttribute('data-cursor')}`
      )
      await check(
        'Loose spacing uses the block-glyph font made for it, so tables and the logo join up',
        (rowsEl ? getComputedStyle(rowsEl).fontFamily : '').includes(
          'CR Terminal Blocks jetbrains 120'
        ),
        `font ${rowsEl ? getComputedStyle(rowsEl).fontFamily.slice(0, 60) : 'none'}`
      )
      await check(
        'with Background on, the terminal draws no background of its own',
        Boolean(
          $('.terminal-frame-body[data-term-backdrop] .terminal-surface[data-transparent]')
        ) &&
          getComputedStyle($('.terminal-surface .xterm-viewport')!).backgroundColor ===
            'rgba(0, 0, 0, 0)',
        getComputedStyle($('.terminal-surface .xterm-viewport')!).backgroundColor
      )
      const strip = (): string => $('[data-terminal-marks-strip]')?.textContent ?? ''
      const bodyHeight = (): number =>
        $('.terminal-frame-body')?.getBoundingClientRect().height ?? -1
      // None of yours yet: the strip still holds its place, so a message
      // turning up (or scrolling away) never changes the terminal's height.
      await api.invoke('dev:pane-command', 'clear && tmux clear-history')
      await until(() => strip().includes('Nothing yet'), 6000)
      const emptyHeight = bodyHeight()
      await check(
        'Mark your messages keeps its strip with none of yours yet',
        strip().includes('Nothing yet') &&
          Boolean($('[data-terminal-marks-strip] [aria-label="Your previous message"]:disabled')),
        `strip "${strip()}"`
      )
      // Two messages of yours, as Claude Code echoes them, with output
      // between, enough to push the first out of view.
      await api.invoke(
        'dev:pane-command',
        "clear; printf '> first fixture ask\\n'; seq 1 80; printf '> second fixture ask\\n'; seq 1 3"
      )
      // The first message is found by a second scan of the scrollback, so
      // wait for both marks before anything reads the count.
      await until(
        () =>
          strip().includes('second fixture ask') &&
          strip().includes('2 of 2') &&
          $$('[data-terminal-marks] .terminal-marks-tick').length === 2,
        15000
      )
      await check(
        'the terminal keeps its height when your first message is found',
        Math.abs(bodyHeight() - emptyHeight) < 1,
        `empty ${emptyHeight}; with marks ${bodyHeight()}`
      )
      await check(
        'Mark your messages shows the latest of yours over the terminal, and marks both',
        strip().includes('second fixture ask') &&
          strip().includes('2 of 2') &&
          $$('[data-terminal-marks] .terminal-marks-tick').length === 2,
        `strip "${strip()}"; ticks ${$$('[data-terminal-marks] .terminal-marks-tick').length}`
      )
      await click($('[data-terminal-marks-strip] [aria-label="Your previous message"]'))
      await until(() => strip().includes('first fixture ask'), 3000)
      await check(
        '⌥↑ scrolls back to your previous message',
        strip().includes('first fixture ask') && strip().includes('1 of 2'),
        strip()
      )
      await click($('[data-terminal-marks-strip] [aria-label="Your next message"]'))
      await click(byText('[data-quick-keys] button', '/compact'))
      const rows = (): string => $('.xterm-rows')?.textContent ?? ''
      await until(() => rows().includes('/compact'), 3000)
      await check(
        'a quick key types its command into the terminal, without running it',
        rows().includes('/compact') && !rows().includes('command not found'),
        rows().slice(-200)
      )
      // Your own commands on the bar, and your skills under Skills.
      await api.invoke('settings:set', { terminalQuickCommands: ['/review', '/compact'] })
      await until(() => Boolean($('[data-quick-command="/review"]')), 3000)
      await check(
        'the keys bar shows the commands you chose, and only those',
        Boolean($('[data-quick-command="/review"]')) && !$('[data-quick-command="/clear"]'),
        $$('[data-quick-command]')
          .map((b) => b.getAttribute('data-quick-command'))
          .join(',')
      )
      await click($('[data-quick-skills]'))
      await until(() => $$('.skills-menu [data-skill]').length > 0, 4000)
      // The menu settles into place before it takes a click.
      await wait(300)
      // The fixture's release-notes skill has a long description: it is cut
      // short, and the menu never scrolls sideways.
      const skillsMenu = $<HTMLElement>('.skills-menu')
      await check(
        'Skills fits the menu: long descriptions are cut short, no sideways scroll',
        Boolean(skillsMenu) && skillsMenu!.scrollWidth <= skillsMenu!.clientWidth,
        `scrollWidth ${skillsMenu?.scrollWidth}; clientWidth ${skillsMenu?.clientWidth}`
      )
      const skill = $('.skills-menu [data-skill]')?.getAttribute('data-skill') ?? ''
      await click($('.skills-menu [data-skill]'))
      await until(() => rows().includes(`/${skill}`), 3000)
      await check(
        'Skills lists your skills, and picking one types it into the terminal',
        skill !== '' && rows().includes(`/${skill}`),
        `skill "${skill}"; ${rows().slice(-160)}`
      )
      // The same choices, previewed in Settings before opening a session.
      await ctx.goTo('settings')
      await openSettingsSection('Appearance')
      await until(() => Boolean($('[data-terminal-preview]')), 3000)
      const preview = $<HTMLElement>('[data-terminal-preview] .terminal-preview-text')
      await check(
        'Settings previews the terminal in the chosen font, padding and cursor, with its extras',
        Boolean(preview && getComputedStyle(preview).fontFamily.includes('JetBrains')) &&
          preview !== null &&
          getComputedStyle(preview).paddingTop === '20px' &&
          $('[data-terminal-preview] .terminal-preview-cursor')?.getAttribute('data-cursor') ===
            'bar' &&
          Boolean($('[data-terminal-preview] [data-terminal-marks-strip]')) &&
          Boolean($('[data-terminal-preview] [data-quick-keys]')),
        preview ? getComputedStyle(preview).fontFamily.slice(0, 60) : 'no preview'
      )
      await click($('[aria-label="Add a command to the keys bar"]'))
      await typeText('/pr-comments')
      await click(byText('[data-quick-commands-editor] button', 'Add'))
      let savedCommands: string[] = []
      for (let i = 0; i < 15 && !savedCommands.includes('/pr-comments'); i++) {
        await wait(200)
        savedCommands = (await api.invoke<AppSettings>('settings:get')).terminalQuickCommands ?? []
      }
      await check(
        'a command added in Settings is saved to the bar',
        savedCommands.includes('/pr-comments'),
        savedCommands.join(',')
      )
      // Settings lists its sections in the sidebar: opening Settings opens
      // it, and leaving puts it back as it was.
      await ctx.goTo('sessions')
      await wait(300)
      await click($('[aria-label="Hide sidebar"]'))
      const hiddenFirst = await until(() => Boolean($('[aria-label="Show sidebar"]')), 2000)
      await ctx.goTo('settings')
      await until(() => Boolean($('[aria-label="Hide sidebar"]')), 2000)
      const shownInSettings = Boolean($('[aria-label="Hide sidebar"]'))
      await ctx.goTo('sessions')
      await until(() => Boolean($('[aria-label="Show sidebar"]')), 2000)
      await check(
        'opening Settings shows the sidebar, and leaving hides it again',
        shownInSettings && Boolean($('[aria-label="Show sidebar"]')),
        `in Settings: ${shownInSettings ? 'shown' : 'hidden'}; back on Sessions: ${$('[aria-label="Show sidebar"]') ? 'hidden' : 'shown'}; hide button before: ${hiddenFirst}`
      )
      await click($('[aria-label="Show sidebar"]'))
      await openSessionByTitle('Working session')

      await api.invoke('dev:pane-command', 'clear')
      await api.invoke('settings:set', {
        terminalFont: 'system',
        terminalLineHeight: 1,
        terminalPadding: 'none',
        terminalCursor: 'block',
        terminalMarks: false,
        terminalQuickKeys: false,
        terminalBackdrop: false,
        terminalQuickCommands: ['/model', '/compact', '/clear']
      })
      await until(() => !$('[data-quick-keys]'), 3000)
    }
  }
}

export function terminalFocusRing(h: Harness): Section {
  const { openSessionByTitle, check } = h
  // ---- Terminal focus ring (serial: it reads window focus) ----
  return {
    name: 'Terminal focus ring',
    run: async () => {
      await takeFocus()
      await openSessionByTitle('Working session')
      await until(() => Boolean($('.terminal-surface')), 6000)
      {
        // Focus: ring and label, released by Esc Esc.
        await click($('.terminal-surface'))
        // Both at once: the exact state the check is about.
        const focusLabel = (): string => $('.terminal-frame-focus-label')?.textContent ?? ''
        const shown = await until(
          () =>
            Boolean($('.terminal-frame-body-focused')) &&
            /^Typing to agent · Esc Esc to release$/.test(focusLabel()),
          3000
        )
        await check(
          'focusing the terminal shows the typing label (no outline)',
          shown &&
            getComputedStyle($('.terminal-frame-body-focused') as Element, '::after').boxShadow ===
              'none',
          `ring ${Boolean($('.terminal-frame-body-focused'))}, label "${focusLabel()}", read-only ${Boolean($('.terminal-frame-notice, .pane-output'))}, active ${document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.tagName}`
        )
        await input({ type: 'keyDown', keyCode: 'Escape' })
        await input({ type: 'keyUp', keyCode: 'Escape' })
        await input({ type: 'keyDown', keyCode: 'Escape' })
        await input({ type: 'keyUp', keyCode: 'Escape' })
        await until(() => !$('.terminal-frame-body-focused'), 2000)
        await check(
          'Esc Esc releases the terminal: the label goes',
          !$('.terminal-frame-body-focused') && !$('.terminal-frame-focus-label')
        )
      }
    }
  }
}
