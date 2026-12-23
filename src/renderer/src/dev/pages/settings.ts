// Page checks: settings.

import {
  api,
  wait,
  click,
  key,
  typeText,
  until,
  byText,
  openSettingsSection,
  $,
  $$,
  type Section
} from './helpers'
import type { Harness } from './harness'
import type { AppSettings } from '../../../../main/store/types'

export function settings(h: Harness): Section {
  const { ctx, check } = h
  // ---- Settings ----
  return {
    name: 'Settings',
    run: async () => {
      await ctx.goTo('settings')
      await wait(600)
      await check(
        'the Settings sidebar is in the frame slot, not inside the main panel',
        Boolean($('[data-sidebar] nav[aria-label="Settings sections"]')) &&
          !$('.main-pane nav[aria-label="Settings sections"]')
      )
      {
        const items = (): string[] =>
          $$('nav[aria-label="Settings sections"] .settings-rail-items .projects-rail-item').map(
            (el) => el.textContent?.trim() ?? ''
          )
        await check(
          'the Settings sidebar lists its twelve sections, under Look, Work and App',
          items().join('|') ===
            'Appearance|Home|Terminal|Chat|Views|Chief|New sessions|Prompts|Editor|Dev containers|Hooks|Health' &&
            $$('nav[aria-label="Settings sections"] .sidebar-caption')
              .map((el) => el.textContent?.trim())
              .join('|') === 'Look|Work|App',
          items().join('|')
        )
        await openSettingsSection('Appearance')
        await check(
          'clicking Appearance shows it and hides Hooks',
          $('.settings-page-title')?.textContent === 'Appearance' && !$('.settings-hooks-state'),
          $('.settings-page-title')?.textContent ?? 'no title'
        )
        // Interface size: the whole window grows, and ⌘− steps it back down.
        // Clicks are placed in page pixels, which are off while the window
        // is zoomed, so the size is put back through the setting, not a click.
        {
          const reset = async (): Promise<void> => {
            await api.invoke('settings:set', { uiZoom: 1 })
            await wait(300)
          }
          await reset()
          const width = window.innerWidth
          await click(byText('[aria-label="Interface size"] button', '125%'))
          await until(() => window.innerWidth < width * 0.85, 2000)
          const grown = window.innerWidth
          await key('-', ['meta'])
          await until(() => window.innerWidth > grown + 10, 2000)
          const stepped = window.innerWidth
          const saved = (await api.invoke<{ uiZoom?: number }>('settings:get')).uiZoom
          await check(
            'Interface size scales the window, and ⌘− steps it down one size',
            Math.abs(grown - width / 1.25) < 4 &&
              Math.abs(stepped - width / 1.1) < 4 &&
              saved === 1.1,
            `width ${width} → ${grown} at 125% → ${stepped} after ⌘−; saved ${saved}`
          )
          await reset()
          await check(
            'back at 100%, the window is its own size again',
            Math.abs(window.innerWidth - width) < 2,
            `width ${width}, now ${window.innerWidth}; saved ${(await api.invoke<{ uiZoom?: number }>('settings:get')).uiZoom}`
          )
        }
        const themeHeader = (): HTMLElement | null => $('.settings-page .cr-disclosure-header')
        await check(
          'the theme list starts closed, with four themes to hand and the current one named and picked',
          themeHeader()?.getAttribute('aria-expanded') === 'false' &&
            !$('[role="radiogroup"][aria-label="Theme"]') &&
            $$('[aria-label="Theme shortlist"] [role="radio"]').length === 4 &&
            $$('[aria-label="Theme shortlist"] [aria-checked="true"]').length === 1 &&
            Boolean(themeHeader()?.querySelector('.settings-theme-hint')?.textContent?.trim())
        )
        await click(themeHeader())
        await check(
          'opening it shows the theme swatches',
          await until(() => $$('[role="radiogroup"][aria-label="Theme"] [role="radio"]').length > 1)
        )

        // A theme of your own: New theme copies the current one, every
        // change shows across the app as a draft, Save keeps it, Delete
        // takes it away and goes back to the theme it started from.
        {
          const root = document.documentElement
          const original = root.getAttribute('data-theme') ?? ''
          const cssVar = (name: string): string =>
            getComputedStyle(root).getPropertyValue(name).trim()
          await click(byText('[data-theme-actions] button', 'New theme'))
          await until(() => Boolean($('[data-theme-editor]')), 2000)
          await check(
            'New theme opens the editor and shows its draft across the app',
            root.getAttribute('data-theme') === 'custom-draft',
            `data-theme ${root.getAttribute('data-theme')}`
          )
          const field = (label: string): HTMLInputElement | null =>
            $<HTMLInputElement>(`[data-theme-editor] [aria-label="${label}"]`)
          // Describe it: Claude (a stand-in here) picks the colours, the
          // name and a moving scene; a layer kind it made up is dropped.
          await click(field('Describe the theme'))
          await typeText('aurora')
          await click(byText('[data-theme-editor] button', 'Make it'))
          await until(
            () =>
              $<HTMLInputElement>('[data-theme-editor] .theme-editor-name')?.value ===
              'Fixture Aurora',
            6000
          )
          // The name box updates a render before the draft theme does.
          await until(
            () =>
              cssVar('--bg') === '#101828' && Boolean($('[data-chat-appearance] [data-backdrop]')),
            3000
          )
          const scene = $('[data-chat-appearance] [data-backdrop]')
          await check(
            'Describe it fills the colours and name, and the scene shows behind the chat preview',
            cssVar('--bg') === '#101828' &&
              Boolean($('[data-theme-scene]')?.textContent?.includes('Floating glow, stars')) &&
              Boolean(scene) &&
              !scene?.hasAttribute('data-still') &&
              (scene?.querySelectorAll('.cr-scene-blob').length ?? 0) === 3 &&
              (scene?.querySelectorAll('.cr-scene-twinkle').length ?? 0) === 2,
            `--bg ${cssVar('--bg')}; scene row "${$('[data-theme-scene]')?.textContent ?? ''}"; backdrop ${scene ? scene.children.length : 'none'}`
          )
          // A background alone: the colours stay, the scene changes.
          await click(field('Describe the background'))
          await typeText('snow')
          await click(byText('[data-theme-editor] button', 'Make background'))
          await until(
            () => Boolean($('[data-theme-scene-note]')?.textContent?.startsWith('Snow')),
            6000
          )
          await check(
            'Make background changes only the background, not the colours',
            Boolean($('[data-theme-scene-claude-note]')?.textContent?.includes('No dragons')) &&
              Boolean($('[data-theme-scene-note]')?.textContent?.startsWith('Snow')) &&
              cssVar('--bg') === '#101828',
            `note "${$('[data-theme-scene-note]')?.textContent ?? ''}"; --bg ${cssVar('--bg')}`
          )
          await click($('[data-theme-scene] [aria-label="Move the scene"]'))
          await check(
            'turning Move off holds the scene still',
            await until(
              () =>
                Boolean($('[data-chat-appearance] [data-backdrop]')?.hasAttribute('data-still')),
              2000
            )
          )
          await click(field('Background colour code'))
          field('Background colour code')?.select()
          await typeText('#203040')
          await until(() => cssVar('--bg') === '#203040', 2000)
          await check(
            'typing a background colour changes the page colour straight away',
            cssVar('--bg') === '#203040',
            `--bg ${cssVar('--bg')}`
          )
          await click($('[data-theme-editor] .theme-editor-name'))
          $<HTMLInputElement>('[data-theme-editor] .theme-editor-name')?.select()
          await typeText('Check theme')
          await click(byText('[data-theme-editor] button', 'Save theme'))
          await until(() => !$('[data-theme-editor]'), 2000)
          const saved = (await api.invoke<AppSettings>('settings:get')).customThemes ?? []
          const id = root.getAttribute('data-theme') ?? ''
          await check(
            'Save keeps the theme, switches to it and lists it under Yours',
            saved.length === 1 &&
              saved[0].name === 'Check theme' &&
              saved[0].scene?.layers.length === 1 &&
              saved[0].scene?.layers[0]?.kind === 'snow' &&
              saved[0].backdropMotion === false &&
              saved[0].bg === '#203040' &&
              id === saved[0].id &&
              cssVar('--bg') === '#203040' &&
              $$('[data-custom-themes] [role="radio"]').some(
                (r) =>
                  Boolean(r.textContent?.includes('Check theme')) &&
                  r.getAttribute('aria-checked') === 'true'
              ),
            `saved ${JSON.stringify(saved.map((t) => [t.id, t.name, t.bg]))}; data-theme ${id}`
          )
          // A picture behind the chat: set through the settings (a file
          // chooser can't be driven here), then read off a chat view's layer.
          const pixel =
            'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='
          await api.invoke('settings:set', {
            customThemes: [{ ...saved[0], scene: undefined, backdrop: pixel, backdropDim: 0.5 }]
          })
          const probe = document.createElement('div')
          probe.className = 'cr-chat'
          document.body.appendChild(probe)
          await until(
            () => getComputedStyle(probe, '::before').backgroundImage.includes('url('),
            2000
          )
          const layer = getComputedStyle(probe, '::before').backgroundImage
          await check(
            "a theme's picture is drawn behind the chat, faded by the theme's background",
            layer.includes('url(') && layer.includes('gradient'),
            layer.slice(0, 80)
          )
          probe.remove()
          await click(byText('[data-theme-actions] button', 'Edit Check theme'))
          await until(() => Boolean($('[data-theme-editor]')), 2000)
          await click(byText('[data-theme-editor] button', 'Delete theme'))
          await until(() => Boolean(byText('.cr-confirm-actions button', 'Delete theme')), 2000)
          await click(byText('.cr-confirm-actions button', 'Delete theme'))
          await until(() => root.getAttribute('data-theme') === original, 2000)
          const left = (await api.invoke<AppSettings>('settings:get')).customThemes ?? []
          await check(
            'Delete removes the theme and goes back to the one it started from',
            root.getAttribute('data-theme') === original &&
              left.length === 0 &&
              !$$('[data-custom-themes] [role="radio"]').length,
            `data-theme ${root.getAttribute('data-theme')}, started ${original}; ${left.length} left`
          )
        }
        await click(themeHeader())

        // Chat: font, size, spacing and your messages' look, shown in the
        // preview here and set on <html> for every chat view.
        {
          await openSettingsSection('Chat')
          const preview = (): HTMLElement | null => $('[data-chat-appearance] .cr-chat-claude')
          await click(byText('[aria-label="Chat font"] button', 'Serif'))
          await click(byText('[aria-label="Chat text size"] button', '17px'))
          await click(byText('[aria-label="Chat spacing"] button', 'Roomy'))
          await click(byText('[aria-label="Your messages"] button', 'Line'))
          await until(() => document.documentElement.getAttribute('data-chat-you') === 'line', 2000)
          const el = preview()
          const style = el ? getComputedStyle(el) : null
          const you = $('[data-chat-appearance] .cr-chat-you')
          const youBorder = you ? getComputedStyle(you).borderTopWidth : 'none'
          await check(
            'the chat settings change the font, size, spacing and your messages, in the preview',
            Boolean(style?.fontFamily.includes('Source Serif')) &&
              style?.fontSize === '17px' &&
              Math.abs(parseFloat(style?.lineHeight ?? '0') - 17 * 1.7) < 0.5 &&
              youBorder === '1px',
            `${style?.fontFamily} ${style?.fontSize}/${style?.lineHeight}; you border ${youBorder}`
          )
          const chat = await api.invoke<AppSettings>('settings:get')
          await check(
            'the chat settings are saved',
            chat.chatFont === 'serif' &&
              chat.chatTextSize === 17 &&
              chat.chatSpacing === 'roomy' &&
              chat.chatYouStyle === 'line',
            JSON.stringify([chat.chatFont, chat.chatTextSize, chat.chatSpacing, chat.chatYouStyle])
          )
          await api.invoke('settings:set', {
            chatFont: 'system',
            chatTextSize: 14,
            chatSpacing: 'comfortable',
            chatWidth: 'medium',
            chatYouStyle: 'bubble'
          })
          await until(() => !document.documentElement.hasAttribute('data-chat-you'), 2000)
        }
      }
      await openSettingsSection('Hooks')
      await check(
        'Settings → Hooks shows its status as a dot and a word',
        Boolean($('[data-hooks-status] svg')) &&
          /^(On|Off|Out of date|Not listening)/.test(
            $('.settings-hooks-state-word')?.textContent?.trim() ?? ''
          ),
        $('[data-hooks-status]')?.textContent ?? 'no status'
      )
      await check(
        'the raw hook config is behind a toggle, closed by default, and opens on click',
        await (async () => {
          const header = $('.settings-hooks-details .cr-disclosure-header')
          if (!header || $('.settings-hooks-details .cr-disclosure-body')) return false
          await click(header)
          return await until(() => Boolean($('.settings-hooks-details .settings-preview')), 2000)
        })()
      )
      // Uninstall asks first (useConfirm) — only checkable with hooks installed, and
      // installing would write the real ~/.claude/settings.json: deferred to the user.

      // Health: the setup dialog's checks, plus hooks, the hook port and Jira.
      await openSettingsSection('Health')
      await until(() => $$('[data-health-row]').length >= 6, 5000)
      {
        const rows = $$('[data-health-row]')
        const ids = rows.map((r) => r.getAttribute('data-health-row'))
        await check(
          'Settings → Health lists tools, editor, hooks, the hook port and Jira',
          ['tmux', 'claude', 'git', 'editor', 'hooks', 'hook-server', 'jira'].every((id) =>
            ids.includes(id)
          ),
          ids.join(',')
        )
        await check(
          'every Health row shows a dot and a word, found, missing or out of date',
          rows.every(
            (r) =>
              Boolean(r.querySelector('.settings-health-state svg')) &&
              /^(Found|Missing|Out of date)$/.test(
                r.querySelector('.settings-health-state')?.textContent?.trim() ?? ''
              )
          ),
          rows.map((r) => r.querySelector('.settings-health-state')?.textContent).join(',')
        )
        await check(
          'a fix button shows only on a row that is not found',
          rows.every(
            (r) =>
              !r.querySelector('.settings-health-action button') ||
              r.getAttribute('data-health-row') === null ||
              r.querySelector('.settings-health-state')?.textContent?.trim() !== 'Found'
          )
        )
        const hooksRow = $('[data-health-row="hooks"]')
        await check(
          'the hooks row offers Install hooks while they are off',
          /Install hooks|Update hooks/.test(hooksRow?.textContent ?? '') ||
            /Found/.test(hooksRow?.textContent ?? ''),
          hooksRow?.textContent ?? 'no hooks row'
        )
      }
      await click(byText('button', 'Check again'))
      await check(
        '“Check again” re-runs the checks and the rows come back',
        await until(
          () =>
            $$('[data-health-row]').length >= 6 &&
            byText('button', 'Check again') !== undefined &&
            !(byText('button', 'Check again') as HTMLButtonElement).disabled,
          5000
        )
      )
      await openSettingsSection('Hooks')
    }
  }
}

export function editorAndSetup(h: Harness): Section {
  const { openSessionByTitle, ctx, check } = h
  // ---- Editor and setup ----
  return {
    name: 'Editor and setup',
    run: async () => {
      await ctx.goTo('settings')
      await wait(600)
      await openSettingsSection('Editor')
      const options = (): HTMLElement[] =>
        $$('[role="radiogroup"][aria-label="Editor"] [role="radio"]')
      await until(() => options().length > 0, 4000)
      const words = (): string[] => options().map((o) => o.textContent?.trim() ?? '')
      const picked = (): string =>
        options()
          .find((o) => o.getAttribute('aria-checked') === 'true')
          ?.textContent?.trim() ?? ''
      await check(
        'Settings › Editor lists the editors found plus your own command, with Cursor picked',
        words().at(-1)?.startsWith('Another editor') === true && picked().startsWith('Cursor'),
        `${words().join(' | ')}; picked: ${picked()}`
      )
      await click(byText('[role="radiogroup"][aria-label="Editor"] [role="radio"]', 'Another'))
      await until(() => Boolean($('input[aria-label="Editor command"]')), 2000)
      const saved = await api.invoke<{ editor: string | null; editorCommand: string }>(
        'settings:get'
      )
      await check(
        'picking your own command saves it and shows the command box',
        saved.editor === 'custom' &&
          saved.editorCommand.includes('{folder}') &&
          Boolean($('input[aria-label="Editor command"]')),
        JSON.stringify(saved)
      )
      await openSessionByTitle('Working session')
      await check(
        'the session header names the chosen editor',
        await until(
          () => Boolean($('.session-detail-folder[aria-label="Open in your editor"]')),
          2000
        ),
        $('.session-detail-folder')?.getAttribute('aria-label') ?? 'no folder button'
      )
      await api.invoke('settings:set', { editor: 'cursor' })
      await check(
        'switching back to Cursor renames it straight away',
        await until(() => Boolean($('.session-detail-folder[aria-label="Open in Cursor"]')), 2000),
        $('.session-detail-folder')?.getAttribute('aria-label') ?? 'no folder button'
      )
      await click($('.session-detail-header [aria-label^="Close tab"]'))
      await wait(300)

      // The title bar menu: grid and shortcuts moved in from the bar, plus Settings and the data folder.
      await click($('.app-titlebar-menu-button'))
      await until(() => $$('.app-titlebar-menu-item').length > 0, 2000)
      const menu = $$('.app-titlebar-menu-item').map(
        (b) => b.querySelector('span')?.textContent?.trim() ?? ''
      )
      await check(
        'the title bar menu holds Updates, the grid, keyboard shortcuts, Settings and the data folder',
        menu.join('|').replace(/^Updates[^|]*\|/, '') ===
          'Show grid|Keyboard shortcuts|Settings|Open data folder' && /^Updates/.test(menu[0]),
        menu.join('|')
      )
      await key('Escape')
      // The setup dialog, from Settings: three steps, and Done marks it finished.
      await ctx.goTo('settings')
      await until(() => Boolean(byText('.settings-rail-foot button', 'Run setup again')), 2000)
      await click(byText('.settings-rail-foot button', 'Run setup again'))
      // The editor choice fills in after the editors are looked for: wait for it too.
      await until(
        () =>
          $$('.setup-tool').length > 0 &&
          Boolean($('.setup-dialog [role="radiogroup"][aria-label="Editor"]')),
        4000
      )
      const titles = $$('.setup-dialog .cr-step-title').map((t) => t.textContent ?? '')
      const tools = $$('.setup-tool-name').map((t) => t.textContent ?? '')
      await check(
        'setup shows Tools, Editor and Claude hooks, and checks tmux, git and claude',
        titles.join('|') === 'Tools|Editor|Claude hooks' &&
          tools.join('|') === 'tmux|git|claude' &&
          Boolean($('.setup-dialog [role="radiogroup"][aria-label="Editor"]')),
        `steps: ${titles.join('|')}; tools: ${tools.join('|')}`
      )
      await api.invoke('settings:set', { setupCompletedAt: null })
      await click(byText('.setup-dialog button', 'Done'))
      await until(() => !$('.setup-dialog'), 2000)
      const after = await api.invoke<{ setupCompletedAt: number | null }>('settings:get')
      await check(
        'Done closes setup and marks it finished',
        !$('.setup-dialog') && typeof after.setupCompletedAt === 'number',
        `dialog open: ${Boolean($('.setup-dialog'))}; setupCompletedAt: ${after.setupCompletedAt}`
      )
    }
  }
}

export function devContainers(h: Harness): Section {
  const { ctx, check } = h
  // ---- Dev containers ----
  return {
    name: 'Dev containers',
    run: async () => {
      // Setup, so this runs alone: its checks read the Settings screen, which
      // the Settings section leaves open.
      await ctx.goTo('settings')
      await wait(600)
      // The fixture project has a devcontainer.json and the fixture's settings
      // point at a stand-in CLI (scripts/fixtures/build-fixture.ts), so the toggle
      // can work there. General (the home folder) has no devcontainer.json.
      {
        const byDefault = (): HTMLInputElement | null =>
          $<HTMLInputElement>('[aria-label="Start sessions in a dev container"]')
        // The toggle is a row in the composer's Options menu.
        const toggle = (): HTMLElement | null =>
          $('[data-composer-options-menu] [data-option="container"]')
        const toggleOn = (): boolean => toggle()?.getAttribute('aria-checked') === 'true'
        const openOptions = async (): Promise<void> => {
          if (!$('[data-composer-options-menu]')) await click($('[data-composer-options]'))
          await until(() => Boolean($('[data-composer-options-menu]')), 2000)
        }
        const original = await api.invoke<{
          devContainerByDefault: boolean
          devContainerRunCommand: string
        }>('settings:get')
        await openSettingsSection('Dev containers')
        await check(
          'Settings has "Start sessions in a dev container", off to begin with',
          Boolean(byDefault()) && byDefault()!.checked === false,
          byDefault() ? `checked ${byDefault()!.checked}` : 'no setting'
        )
        await check(
          'Settings shows the dev container commands, which you can change',
          Boolean(
            $('[data-settings-dev-containers] textarea[aria-label="Command that starts the agent"]')
          ) &&
            /\{agent\}/.test(
              $<HTMLTextAreaElement>(
                '[data-settings-dev-containers] textarea[aria-label="Command that starts the agent"]'
              )?.value ?? ''
            )
        )
        await check(
          'Settings says whether the dev container can show, with the CLI found on the fixture',
          /^Ready\./.test($('[data-settings-dev-status]')?.textContent ?? '')
        )

        await check(
          'Settings has the address a container reaches this Mac on, host.docker.internal by default',
          $<HTMLInputElement>(
            '[data-settings-dev-containers] textarea[aria-label="This Mac\'s address from inside a container"]'
          )?.value === 'host.docker.internal'
        )
        await openSettingsSection('Hooks')
        await check(
          'Settings → Hooks says hooks are optional and offers the dev container hooks to copy',
          /optional/.test($('[data-settings-container-hooks]')?.textContent ?? '') &&
            Boolean(byText('.settings-actions button', 'Copy dev container hooks'))
        )

        // Home's composer starts on General each time Home opens, so the project
        // is picked again after every trip to Settings.
        const pickFixtureProject = async (): Promise<void> => {
          if (/fixture/.test($('.home-project-chip')?.textContent ?? '')) return
          if ($('.home-project-chip')) await click($('[aria-label="Clear project"]'))
          await click($('.home-add-project-pill'))
          await until(() => Boolean(byText('.home-composer-popover-item', 'fixture-project')))
          await click(byText('.home-composer-popover-item', 'fixture-project'))
        }

        await ctx.goTo('composer')
        await wait(400)
        const hadProject = Boolean($('.home-project-chip'))
        await pickFixtureProject()
        await openOptions()
        await check(
          'the composer shows a dev container toggle in a project with a devcontainer.json',
          await until(() => Boolean(toggle()), 3000),
          toggle()?.getAttribute('aria-label') ?? 'no toggle'
        )
        await check(
          'the toggle is a checkable row in Options, with a container icon',
          toggle()?.getAttribute('role') === 'menuitemcheckbox' &&
            Boolean(toggle()?.querySelector('svg')),
          toggle()?.getAttribute('role') ?? 'no toggle'
        )
        await check(
          'the toggle starts off, as the Settings default is off',
          /Dev container/.test(toggle()?.textContent ?? '') && !toggleOn(),
          toggle()?.textContent ?? 'no toggle'
        )
        await check(
          'the row says what it does',
          /dev container, not on this (Mac|computer)/.test(toggle()?.getAttribute('title') ?? ''),
          toggle()?.getAttribute('title') ?? 'no title'
        )

        await click(toggle())
        await check(
          'clicking the toggle turns it on, and a chip shows it',
          await until(() => toggleOn() && Boolean($('[data-composer-chip="container"]')), 2000),
          toggle()?.getAttribute('aria-checked') ?? 'no toggle'
        )
        await click(toggle())
        await check('clicking it again turns it back off', await until(() => !toggleOn(), 2000))
        await key('Escape')

        await ctx.goTo('settings')
        await wait(400)
        await openSettingsSection('Dev containers')
        await click(byDefault())
        await check(
          'the dev container default turns on from Settings',
          await until(() => byDefault()?.checked === true)
        )
        await ctx.goTo('composer')
        await wait(400)
        await pickFixtureProject()
        await check(
          'with the Settings default on, it starts on, shown as a chip beside Options',
          await until(() => Boolean($('[data-composer-chip="container"]')), 3000),
          $('.home-composer-toggles')?.textContent ?? 'no composer'
        )
        await openOptions()
        await check(
          'and its row in Options is checked',
          await until(() => Boolean(toggle()) && toggleOn(), 3000),
          toggle()?.getAttribute('aria-checked') ?? 'no toggle'
        )
        await api.invoke('settings:set', { devContainerByDefault: false })

        await api.invoke('settings:set', {
          devContainerRunCommand:
            'no-such-devcontainer-cli exec --workspace-folder {folder} {agent}'
        })
        await check(
          'with no dev container CLI found, the toggle is gone',
          await until(() => !toggle(), 3000),
          toggle()?.getAttribute('aria-label') ?? ''
        )
        await api.invoke('settings:set', {
          devContainerRunCommand: original.devContainerRunCommand
        })
        await until(() => Boolean(toggle()), 3000)

        await click($('[aria-label="Clear project"]'))
        await openOptions()
        await check(
          'with no devcontainer.json (General), the toggle is gone',
          await until(
            () => !toggle() && /General/.test($('.home-composer')?.textContent ?? ''),
            3000
          ),
          toggle()?.getAttribute('aria-label') ?? ''
        )
        if (hadProject) {
          await click($('.home-add-project-pill'))
          await until(() => Boolean(byText('.home-composer-popover-item', 'fixture-project')))
          await click(byText('.home-composer-popover-item', 'fixture-project'))
        }
        await api.invoke('settings:set', {
          devContainerByDefault: original.devContainerByDefault
        })
      }
    }
  }
}
