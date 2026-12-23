// Page checks: artifacts.

import { api, click, key, typeText, until, wait, byText, $, $$, type Section } from './helpers'
import type { Harness } from './harness'

export function artifacts(h: Harness): Section {
  const { ctx, check } = h
  // ---- Artifacts ----
  // Every artifact sessions published or read, plus links you add: a screen
  // of its own, a chooser in the message boxes, and a row on a ticket.
  return {
    name: 'Artifacts',
    run: async () => {
      await ctx.goTo('home')
      await click(byText('.app-titlebar-no-drag .cr-segmented__option', 'Artifacts'))
      // Start from the whole library, in the grid, whatever an earlier run left.
      await until(() => Boolean($('[data-artifacts-rail]')), 3000)
      await click($('[data-artifacts-rail] [data-tile="all"]'))
      await click($('.artifacts-screen [aria-label="Grid view"]'))
      const rows = (): HTMLElement[] => $$('[data-artifact-row]')
      const titles = (): string[] =>
        rows().map((r) => r.querySelector('.sessions-row-title')?.textContent?.trim() ?? '')
      await until(() => rows().length >= 4, 4000)
      await check(
        'the Artifacts tab lists what the session published and what it read',
        ['Gap report', 'Churn plan', 'Funnel report', 'Board pack'].every((t) =>
          titles().includes(t)
        ),
        titles().join(' | ')
      )
      const shared = rows().find((r) => r.textContent?.includes('Board pack'))
      await check(
        'one read through a shared link says it’s shared with you',
        shared?.querySelector('.artifacts-card-audience')?.getAttribute('title') ===
          'Shared with you',
        shared?.textContent ?? 'no Board pack card'
      )
      // A published page with a local copy gets a picture of itself.
      const funnel = (): HTMLElement | undefined =>
        rows().find((r) => r.textContent?.includes('Funnel report'))
      await check(
        'a published page with a local copy shows a picture of itself',
        await until(
          () =>
            funnel()
              ?.querySelector('[data-artifact-thumb]')
              ?.getAttribute('data-artifact-thumb') === 'picture',
          15000
        ),
        funnel()?.querySelector('[data-artifact-thumb]')?.getAttribute('data-artifact-thumb') ??
          'no thumb'
      )
      // A card opens the artifact up close: picture, facts, the session it came from.
      await click(shared)
      await until(() => Boolean($('[data-artifact-preview]')), 2000)
      const preview = $('[data-artifact-preview]')
      await check(
        'a card opens a preview with who can see it and the session it came from',
        Boolean(preview?.textContent?.includes('Shared with you')) &&
          Boolean(preview?.querySelector('.artifacts-row-session')?.textContent?.trim()) &&
          Boolean(byText('[data-artifact-preview] button', 'Open in browser')),
        preview?.textContent?.slice(0, 300) ?? 'no preview'
      )
      await key('Escape')
      await until(() => !$('[data-artifact-preview]'), 2000)
      await click(byText('.sessions-filter-tab', 'Shared with you'))
      await check(
        'Shared with you shows only that one',
        await until(() => titles().join() === 'Board pack', 1500),
        titles().join(' | ')
      )
      await click(byText('.sessions-filter-tab', 'All'))

      // Adding a link someone sent you
      await click(byText('.artifacts-screen button', 'Add link'))
      await until(() => Boolean($('[aria-label="Artifact link"]')), 2000)
      $<HTMLInputElement>('[aria-label="Artifact link"]')?.focus()
      await typeText('https://example.com/x')
      await check(
        'a link that isn’t an artifact is refused before it’s added',
        Boolean(byText('.artifacts-add-error', 'That isn’t a claude.ai artifact link')) &&
          Boolean(byText('.artifacts-add-actions button', 'Add')?.hasAttribute('disabled'))
      )
      $<HTMLInputElement>('[aria-label="Artifact link"]')?.select()
      await typeText('https://claude.ai/artifact/FixtureAddedLink9')
      $<HTMLInputElement>('.artifacts-add [aria-label="Artifact name"]')?.focus()
      await typeText('Pricing model')
      await click(byText('.artifacts-add-actions button', 'Add'))
      await check(
        'an added link joins the list by the name you gave it',
        await until(() => titles().includes('Pricing model'), 3000),
        titles().join(' | ')
      )

      // Renaming one from its menu
      const added = rows().find((r) => r.textContent?.includes('Pricing model'))
      await click(added?.querySelector('.overflow-menu-button'))
      await until(() => Boolean(byText('.overflow-menu-item', 'Rename')), 1500)
      await click(byText('.overflow-menu-item', 'Rename'))
      await until(() => Boolean($('[data-artifact-row] [aria-label="Artifact name"]')), 1500)
      $<HTMLInputElement>('[data-artifact-row] [aria-label="Artifact name"]')?.select()
      await typeText('Lead pricing')
      const typed = $<HTMLInputElement>('[data-artifact-row] [aria-label="Artifact name"]')?.value
      await key('Enter')
      await check(
        'Rename gives it your name',
        await until(() => titles().includes('Lead pricing'), 3000),
        `typed "${typed}", now "${$<HTMLInputElement>('[data-artifact-row] [aria-label="Artifact name"]')?.value ?? '(closed)'}"; ${titles().join(' | ')}`
      )

      // ---- Organising: a side panel like a small file explorer ----
      const rail = (text: string): HTMLElement | undefined =>
        // Tiles are named by aria-label (their text is a count then a label).
        $$<HTMLElement>('[data-artifacts-rail] .projects-rail-item').find(
          (el) => el.getAttribute('aria-label') === text || el.textContent?.trim().startsWith(text)
        )
      const menuOf = async (title: string, item: string): Promise<void> => {
        const card = rows().find((r) => r.textContent?.includes(title))
        await click(card?.querySelector('.overflow-menu-button'))
        await until(() => Boolean(byText('.overflow-menu-item', item)), 1500)
        await click(byText('.overflow-menu-item', item))
      }
      await click($('.artifacts-screen [aria-label="Grid view"]'))

      // Hide one: it leaves the list and waits under Hidden.
      await menuOf('Churn plan', 'Hide')
      await check(
        'Hide takes it off the list and puts it under Hidden',
        await until(() => !titles().includes('Churn plan') && Boolean(rail('Hidden')), 3000),
        titles().join(' | ')
      )
      {
        const items = $<HTMLElement>('[data-artifacts-rail] .projects-rail-items')
        const last = items?.lastElementChild
        const hid = rail('Hidden')
        await check(
          'Hidden is a quiet row pinned at the bottom of the library',
          Boolean(hid) &&
            last === hid?.closest('.artifacts-rail-hidden') &&
            (items?.getBoundingClientRect().bottom ?? 0) -
              (last?.getBoundingClientRect().bottom ?? 0) <
              24,
          `last row: ${last?.textContent?.slice(0, 40)}`
        )
      }
      await click(rail('Hidden'))
      await until(() => titles().join() === 'Churn plan', 2000)
      await menuOf('Churn plan', 'Show again')
      await click(rail('All artifacts'))
      await check(
        'Show again brings it back',
        await until(() => titles().includes('Churn plan') && !rail('Hidden'), 3000),
        titles().join(' | ')
      )

      // Right-click in the library: New folder anywhere, a folder's own menu
      // on a folder.
      {
        const at = $<HTMLElement>('[data-artifacts-rail] .projects-rail-items')
        const r = at?.getBoundingClientRect()
        at?.dispatchEvent(
          new MouseEvent('contextmenu', {
            bubbles: true,
            cancelable: true,
            clientX: (r?.left ?? 0) + 20,
            clientY: (r?.bottom ?? 0) - 4
          })
        )
        await until(() => Boolean(byText('[role="menuitem"]', 'New folder')), 1500)
        await click(byText('[role="menuitem"]', 'New folder'))
        await check(
          'right-clicking the library offers New folder, which names one in place',
          await until(() => Boolean($('[data-artifacts-rail] [aria-label="Folder name"]')), 1500)
        )
        await key('Escape')
        await until(() => !$('[data-artifacts-rail] [aria-label="Folder name"]'), 1500)
      }

      // A new folder from the panel: named in place, then opened.
      await click($('[data-artifacts-rail] [aria-label="New folder"]'))
      await until(() => Boolean($('[data-artifacts-rail] [aria-label="Folder name"]')), 1500)
      await typeText('Reports')
      await key('Enter')
      await check(
        'a new folder is named in place and opened, empty',
        await until(
          () =>
            Boolean(rail('Reports')?.classList.contains('projects-rail-item-selected')) &&
            /Nothing in this folder yet/.test(document.body.textContent ?? ''),
          3000
        ),
        $('[data-artifacts-rail]')?.textContent?.slice(0, 200)
      )
      await click(rail('All artifacts'))
      await until(() => rows().length >= 4, 2000)

      // Into it from the card's menu…
      await menuOf('Gap report', 'Move to folder…')
      await until(() => Boolean($('.backlog-picker-input')), 1500)
      await typeText('Reports')
      await until(() => Boolean(byText('.backlog-picker .backlog-menu-item', 'Reports')), 1500)
      await click(byText('.backlog-picker .backlog-menu-item', 'Reports'))
      // …and by dragging a card onto the folder.
      {
        const card = rows().find((r) => r.textContent?.includes('Funnel report'))
        const target = rail('Reports')?.closest('.projects-rail-row')
        const dt = new DataTransfer()
        card?.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: dt }))
        target?.dispatchEvent(
          new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt })
        )
        target?.dispatchEvent(
          new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt })
        )
      }
      await check(
        'Move to folder and dragging a card both file it, and the folder counts them',
        await until(
          () => rail('Reports')?.querySelector('.projects-rail-count')?.textContent?.trim() === '2',
          3000
        ),
        rail('Reports')?.textContent ?? 'no folder'
      )
      await click(rail('Reports'))
      await check(
        'the folder shows what was filed in it',
        await until(() => titles().sort().join('|') === 'Funnel report|Gap report', 2000),
        titles().join(' | ')
      )
      {
        // The library's tiles select views and show counts.
        const tileOf = (k: string): HTMLElement | null =>
          $(`[data-artifacts-rail] [data-tile="${k}"]`)
        const num = (k: string): string =>
          tileOf(k)?.querySelector('.artifacts-tile-count')?.textContent?.trim() ?? ''
        await click(tileOf('unfiled'))
        await check(
          'the Unfiled tile selects that view and its count matches the list',
          (await until(() => tileOf('unfiled')?.getAttribute('aria-pressed') === 'true', 1500)) &&
            num('unfiled') === String(titles().length),
          `tile ${num('unfiled')}, list ${titles().length}`
        )
        await click(tileOf('all'))
        await check(
          'the All tile selects everything and counts every artifact',
          (await until(() => tileOf('all')?.getAttribute('aria-pressed') === 'true', 1500)) &&
            num('all') === String(rows().length) &&
            Boolean(tileOf('saved')),
          `all ${num('all')}, rows ${rows().length}`
        )
        await click(rail('Reports'))
        // A folder shows a colour swatch, and its colour can be changed from its menu.
        const folderRow = (): HTMLElement | null =>
          rail('Reports')?.closest<HTMLElement>('.artifacts-rail-folder') ?? null
        const colourNow = (): string => folderRow()?.getAttribute('data-folder-colour') ?? ''
        const before = colourNow()
        await check(
          'a folder has a colour swatch and its selected row takes a tint of that colour',
          Boolean(folderRow()?.querySelector('.cr-session-label-swatch')) &&
            Boolean(before) &&
            getComputedStyle(rail('Reports') as HTMLElement).backgroundColor !== 'rgba(0, 0, 0, 0)',
          `colour ${before}`
        )
        const target = before === 'pink' ? 'blue' : 'pink'
        await click(folderRow()?.querySelector('.overflow-menu-button'))
        await until(() => Boolean(byText('.overflow-menu-item', 'Colour')), 1500)
        await click(byText('.overflow-menu-item', 'Colour'))
        await until(
          () => Boolean(byText('[role="menuitem"]', target.charAt(0).toUpperCase())),
          1500
        )
        await click(
          $$<HTMLElement>('[role="menuitem"]').find(
            (el) => el.textContent?.trim() === target[0].toUpperCase() + target.slice(1)
          )
        )
        await check(
          'Colour in the folder menu changes the swatch',
          await until(() => colourNow() === target, 2500),
          `was ${before}, now ${colourNow()}`
        )
        await ctx.goTo('home')
        await ctx.goTo('artifacts')
        await until(() => Boolean(rail('Reports')), 3000)
        await check(
          'the folder colour is still there after the screen reloads',
          colourNow() === target,
          `now ${colourNow()}`
        )
      }
      {
        // A card's folder chip names the folder and stays inside the card.
        // Seen from All: inside the folder itself the chip is left off.
        await click(rail('All artifacts'))
        await until(() => $$('.artifacts-card .artifacts-chip').length > 0, 2000)
        const chips = $$<HTMLElement>('.artifacts-card .artifacts-chip').filter(
          (c) => c.querySelector('.artifacts-chip-text')?.textContent === 'Reports'
        )
        const spill = chips.filter(
          (c) =>
            c.getBoundingClientRect().right >
            (c.closest('.artifacts-card') as HTMLElement).getBoundingClientRect().right - 1
        )
        await check(
          'folder chips on cards name the folder and fit inside the card',
          chips.length > 0 && spill.length === 0,
          `${chips.length} chips, ${spill.length} spill: ${chips.map((c) => c.textContent).join(' | ')}`
        )
        const st = chips[0] ? getComputedStyle(chips[0]) : null
        await check(
          'folder chips are the shared tag: no outline, not monospace',
          Boolean(st) &&
            st!.borderTopWidth === '0px' &&
            !/mono/i.test(st!.fontFamily) &&
            chips[0].classList.contains('cr-tag'),
          `border ${st?.borderTopWidth}, font ${st?.fontFamily}`
        )
        await click(rail('Reports'))
        await until(() => $$('.artifacts-card').length > 0, 2000)
        await wait(200)
        await check(
          'inside a folder its cards drop the chip naming that same folder',
          $$('.artifacts-card').length > 0 &&
            !$$('.artifacts-card .artifacts-chip-text').some((c) => c.textContent === 'Reports'),
          `${$$('.artifacts-card .artifacts-chip').length} chips in Reports`
        )
      }

      // A subfolder: a pill above the list, and its artifacts stay out of
      // the parent's list.
      {
        type Folder = { id: string; name: string }
        type Row = { url: string; title: string | null }
        const folders = await api.invoke<Folder[]>('artifacts:folders')
        const reports = folders.find((f) => f.name === 'Reports')
        const drafts = await api.invoke<Folder | null>(
          'artifacts:folder:create',
          'Drafts',
          reports?.id ?? null
        )
        const list = await api.invoke<Row[]>('artifacts:list')
        const funnel = list.find((r) => (r.title ?? '').includes('Funnel report'))
        if (funnel && drafts) await api.invoke('artifacts:file', [funnel.url], drafts.id)
        await ctx.goTo('home')
        await ctx.goTo('artifacts')
        await until(() => Boolean(rail('Reports')), 3000)
        await click(rail('Reports'))
        await check(
          'a folder shows its subfolders as pills, then only what is filed in it',
          await until(
            () =>
              Boolean($('[data-subfolder="Drafts"]')) && titles().sort().join('|') === 'Gap report',
            3000
          ),
          `pills: ${$$<HTMLElement>('[data-subfolder]')
            .map((p) => p.textContent)
            .join(', ')}; cards: ${titles().join(' | ')}`
        )
        await click($('[data-subfolder="Drafts"]'))
        await check(
          'a subfolder pill opens that folder',
          await until(() => titles().join('|') === 'Funnel report', 3000),
          titles().join(' | ')
        )
        await click(rail('All artifacts'))
        await until(() => Boolean(rail('Reports')), 2000)
        {
          const toggle = rail('Reports')
            ?.closest('[data-artifact-folder]')
            ?.querySelector<HTMLElement>('.projects-rail-disclosure')
          if (toggle?.getAttribute('aria-expanded') === 'false') await click(toggle)
          await until(
            () =>
              Boolean(
                rail('Reports')
                  ?.closest('[data-artifact-folder]')
                  ?.querySelector('.artifacts-rail-kids .projects-rail-item')
              ),
            1500
          )
          const kids = rail('Reports')
            ?.closest('[data-artifact-folder]')
            ?.querySelector<HTMLElement>('.artifacts-rail-kids')
          const guide = kids ? getComputedStyle(kids).borderLeftWidth : ''
          const parentX = rail('Reports')?.getBoundingClientRect().left ?? 0
          const kidX =
            kids?.querySelector<HTMLElement>('.projects-rail-item')?.getBoundingClientRect().left ??
            0
          await check(
            'sub-folders sit under a thin guide line, indented from their parent',
            Boolean(kids) && guide === '1px' && kidX > parentX,
            `guide ${guide}, parent x ${parentX}, child x ${kidX}`
          )
        }
        // Put things back for the checks after.
        if (funnel && reports) await api.invoke('artifacts:file', [funnel.url], reports.id)
        if (drafts) await api.invoke('artifacts:folder:delete', drafts.id)
        await ctx.goTo('home')
        await ctx.goTo('artifacts')
        await until(() => Boolean(rail('Reports')), 3000)
      }

      // A tag: typed in the Tags chooser, shown on the card and in the panel.
      await click(rail('All artifacts'))
      await until(() => rows().length >= 4, 2000)
      await menuOf('Board pack', 'Tags…')
      await until(() => Boolean($('.backlog-picker-input')), 1500)
      await typeText('q4')
      await key('Enter')
      await check(
        'a new tag shows on the card and in the side panel',
        await until(
          () =>
            Boolean(
              rows()
                .find((r) => r.textContent?.includes('Board pack'))
                ?.querySelector('[data-artifact-chip-tag="q4"]')
            ) && Boolean($('[data-artifacts-rail] [data-artifact-tag="q4"]')),
          3000
        ),
        $('[data-artifacts-rail]')?.textContent?.slice(0, 300)
      )
      await click(rail('q4'))
      await check(
        'a tag in the panel shows only what carries it',
        await until(() => titles().join() === 'Board pack', 2000),
        titles().join(' | ')
      )
      await click(rail('All artifacts'))

      // ---- Sort, pick several, gallery, and which session made one ----
      const sortBy = async (word: string): Promise<void> => {
        await click($('[data-artifacts-sort]'))
        await until(() => Boolean(byText('.sessions-sort-item', `Sort by ${word}`)), 1500)
        await click(byText('.sessions-sort-item', `Sort by ${word}`))
      }
      await click($('.artifacts-screen [aria-label="Grid view"]'))
      await until(() => rows().length >= 4, 2000)
      const recentOrder = titles()
      await sortBy('name')
      const nameOrder = titles()
      const sortedNames = [...nameOrder].sort((x, y) =>
        x.localeCompare(y, undefined, { sensitivity: 'base' })
      )
      await check(
        'Sort by name reorders the cards, A to Z',
        nameOrder.join('|') === sortedNames.join('|') &&
          nameOrder.join('|') !== recentOrder.join('|'),
        `recent: ${recentOrder.join(' | ')}; name: ${nameOrder.join(' | ')}`
      )
      await sortBy('recent')
      await check(
        'Sort by recent puts them back',
        await until(() => titles().join('|') === recentOrder.join('|'), 2000),
        titles().join(' | ')
      )

      // ⌘-click two cards: the bar counts them, and Move to folder files both.
      const cardOf = (t: string): HTMLElement | undefined =>
        rows().find((r) => r.querySelector('.sessions-row-title')?.textContent?.trim() === t)
      // The preview files it too: its folder button names the folder after.
      {
        await click(cardOf('Board pack'))
        await until(() => Boolean($('[data-artifact-preview]')), 2000)
        await click($('[data-preview-folder]'))
        await until(() => Boolean(byText('.backlog-picker .backlog-menu-item', 'Reports')), 2000)
        await click(byText('.backlog-picker .backlog-menu-item', 'Reports'))
        await check(
          'the preview’s folder button files the artifact and then names the folder',
          await until(
            () => ($('[data-preview-folder]')?.textContent ?? '').includes('Reports'),
            3000
          ),
          $('[data-preview-folder]')?.textContent ?? 'no button'
        )
        await click($('[data-preview-folder]'))
        await until(() => Boolean(byText('.backlog-picker .backlog-menu-item', 'No folder')), 2000)
        await click(byText('.backlog-picker .backlog-menu-item', 'No folder'))
        await until(
          () => ($('[data-preview-folder]')?.textContent ?? '').includes('Add to folder'),
          3000
        )
        await key('Escape')
        await until(() => !$('[data-artifact-preview]'), 2000)
      }
      await click(cardOf('Churn plan'), ['meta'])
      await click(cardOf('Board pack'), ['meta'])
      const bar = (): HTMLElement | null => $('.cr-selection-bar')
      await check(
        '⌘-click on two cards shows “2 picked” in a bar',
        (await until(() => /2 picked/.test(bar()?.textContent ?? ''), 2000)) &&
          Boolean(byText('.cr-selection-bar button', 'Move to folder…')) &&
          Boolean(byText('.cr-selection-bar button', 'Hide')),
        bar()?.textContent ?? 'no bar'
      )
      {
        // A ticked box keeps its fill and tick: the card's own backing once
        // painted over it.
        const bg = (t: string): string =>
          getComputedStyle(cardOf(t)?.querySelector('.artifacts-card-pick') as Element)
            .backgroundColor
        const unpicked = rows().find((r) => !r.classList.contains('artifacts-card--picked'))
        const emptyBg = unpicked
          ? getComputedStyle(unpicked.querySelector('.artifacts-card-pick') as Element)
              .backgroundColor
          : ''
        await check(
          'a picked card’s box shows its fill, not the empty backing',
          Boolean(emptyBg) &&
            bg('Churn plan') !== emptyBg &&
            Boolean(cardOf('Churn plan')?.querySelector('.cr-pick-check--on svg')),
          `picked ${bg('Churn plan')}, empty ${emptyBg}`
        )
      }
      const inFolder = (t: string): boolean =>
        Boolean(cardOf(t)?.querySelector('.artifacts-chip')?.textContent?.includes('Reports'))
      await click(byText('.cr-selection-bar button', 'Move to folder…'))
      await until(() => Boolean($('.backlog-picker-input')), 1500)
      await typeText('Reports')
      await until(() => Boolean(byText('.backlog-picker .backlog-menu-item', 'Reports')), 1500)
      await click(byText('.backlog-picker .backlog-menu-item', 'Reports'))
      await check(
        'Move to folder in the bar files both picked cards',
        await until(() => inFolder('Churn plan') && inFolder('Board pack'), 3000),
        rows()
          .map((r) => r.textContent?.slice(0, 60))
          .join(' | ')
      )
      // Move them back out: still picked, so the same bar does it.
      await until(() => /2 picked/.test(bar()?.textContent ?? ''), 1500)
      await click(byText('.cr-selection-bar button', 'Move to folder…'))
      await until(() => Boolean(byText('.backlog-picker .backlog-menu-item', 'No folder')), 1500)
      await click(byText('.backlog-picker .backlog-menu-item', 'No folder'))
      await check(
        'moved back out of the folder',
        await until(() => !inFolder('Churn plan') && !inFolder('Board pack'), 3000),
        rows()
          .map((r) => r.textContent?.slice(0, 60))
          .join(' | ')
      )
      await key('Escape')
      await check(
        'Esc clears the picks and the bar goes',
        await until(() => !bar() && !$('[data-picked]'), 2000),
        bar()?.textContent ?? 'no bar'
      )
      // ⇧-click picks the run between two cards.
      await click(rows()[0], ['meta'])
      await click(rows()[2], ['shift'])
      await check(
        '⇧-click picks the cards between',
        await until(() => $$('[data-picked]').length === 3, 2000),
        `${$$('[data-picked]').length} picked`
      )
      await key('Escape')
      await until(() => !bar(), 2000)

      // Gallery: large covers, equal heights, footers in line.
      const gridCover = $('.artifacts-grid .artifacts-cover')?.getBoundingClientRect().height ?? 0
      await click($('.artifacts-screen [aria-label="Gallery view"]'))
      await until(() => $$('.artifacts-card--gallery').length >= 4, 2000)
      const cards = $$('.artifacts-card--gallery')
      const rectOf = (el: Element | null | undefined): DOMRect | undefined =>
        el?.getBoundingClientRect()
      const firstRow = cards.filter((c) => rectOf(c)?.top === rectOf(cards[0])?.top)
      const bigCover = rectOf(cards[0]?.querySelector('.artifacts-cover'))?.height ?? 0
      await check(
        'Gallery shows large covers in 2 or 3 columns',
        cards.length >= 4 &&
          bigCover > gridCover * 1.4 &&
          firstRow.length >= 2 &&
          firstRow.length <= 3,
        `${cards.length} cards, cover ${Math.round(bigCover)}px vs ${Math.round(gridCover)}px, ${firstRow.length} per row`
      )
      await check(
        'Gallery cards share a height and their footers line up',
        new Set(firstRow.map((c) => Math.round(rectOf(c)?.height ?? 0))).size === 1 &&
          new Set(
            firstRow.map((c) =>
              Math.round(rectOf(c.querySelector('.artifacts-card-meta'))?.bottom ?? 0)
            )
          ).size === 1 &&
          Boolean(cards[0]?.querySelector('.artifacts-card-owner')?.textContent?.trim()),
        firstRow.map((c) => Math.round(rectOf(c)?.height ?? 0)).join(',')
      )
      await click($('.artifacts-screen [aria-label="Grid view"]'))

      // The session that made a page, in its preview.
      await until(() => Boolean(cardOf('Funnel report')), 2000)
      await click(cardOf('Funnel report'))
      await until(() => Boolean($('[data-artifact-preview]')), 2000)
      const madeIn = $('[data-artifact-preview] [data-artifact-made-in]')
      await check(
        'a page a fixture session published shows “Made in” that session, with its status',
        Boolean(
          $$('[data-artifact-preview] dt').find((d) => d.textContent === 'Made in') &&
          madeIn?.querySelector('.artifacts-session-status')?.textContent?.trim() &&
          madeIn?.textContent?.trim()
        ),
        madeIn?.textContent ?? 'no Made in row'
      )
      await key('Escape')
      await until(() => !$('[data-artifact-preview]'), 2000)

      // From the keyboard: ⌘→ puts a folder inside the one above it, ⌘← takes it out.
      await click($('[data-artifacts-rail] [aria-label="New folder"]'))
      await until(() => Boolean($('[data-artifacts-rail] [aria-label="Folder name"]')), 1500)
      await typeText('Archive')
      await key('Enter')
      await until(() => Boolean(rail('Archive')), 2000)
      const parentOf = (name: string): string | null =>
        rail(name)
          ?.closest('[data-artifact-folder]')
          ?.parentElement?.closest('[data-artifact-folder]')
          ?.getAttribute('data-artifact-folder') ?? null
      const archiveId = rail('Archive')
        ?.closest('[data-artifact-folder]')
        ?.getAttribute('data-artifact-folder')
      rail('Reports')?.focus()
      await key('Right', ['meta'])
      await check(
        '⌘→ moves a folder into the one above it',
        await until(() => !!archiveId && parentOf('Reports') === archiveId, 3000),
        $('[data-artifacts-rail]')?.textContent?.slice(0, 200)
      )
      rail('Reports')?.focus()
      await key('Left', ['meta'])
      await check(
        '⌘← takes it back out',
        await until(() => Boolean(rail('Reports')) && parentOf('Reports') === null, 3000),
        $('[data-artifacts-rail]')?.textContent?.slice(0, 200)
      )

      // A focused card's keys run its menu's actions: H hides it.
      await click(rail('All artifacts'))
      await until(() => rows().length >= 4, 2000)
      rows()
        .find((r) => r.textContent?.includes('Board pack'))
        ?.focus()
      await key('h')
      await check(
        'H on a focused card hides it',
        await until(() => !titles().includes('Board pack'), 3000),
        titles().join(' | ')
      )
      await click(rail('Hidden'))
      await until(() => titles().join() === 'Board pack', 2000)
      rows()[0]?.focus()
      await key('h')
      await click(rail('All artifacts'))
      await until(() => titles().includes('Board pack'), 3000)

      // On a ticket, beside its sessions and PRs, as a Jira web link
      await ctx.goTo('backlog')
      await until(() => $$('.backlog-row').length > 0, 4000)
      await click($$('.backlog-row')[0])
      await until(() => Boolean($('.backlog-drawer [data-artifact-picker] button')), 3000)
      const addBtn = $('.backlog-drawer [data-artifact-picker] button')
      // A toast from the steps above can sit over it for a few seconds.
      await until(() => {
        const r = addBtn?.getBoundingClientRect()
        const hit = r && document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
        return Boolean(hit && addBtn?.contains(hit))
      }, 8000)
      await click(addBtn)
      await until(() => Boolean($('.backlog-picker-input')), 2000)
      await typeText('Gap')
      await key('Enter')
      await check(
        'Add artifact puts it on the ticket as a row of its own',
        await until(
          () => Boolean(byText('.backlog-drawer [data-ticket-artifact]', 'Gap report')),
          3000
        ),
        $('.backlog-drawer .backlog-work')?.textContent?.slice(0, 200) ?? 'no work list'
      )

      // In the new-session box: the link goes into the message
      await ctx.goTo('composer')
      await until(() => Boolean($('.home-composer-card [data-attach-menu] button')), 3000)
      await click($('.home-composer-card [data-attach-menu] button'))
      await check(
        'the Attach menu offers files and an artifact',
        await until(
          () =>
            Boolean(byText('.cr-popover-item', 'Files…')) && Boolean($('[data-attach-artifact]')),
          2000
        ),
        $('.cr-popover')?.textContent ?? 'no menu'
      )
      await click($('[data-attach-artifact]'))
      await until(() => Boolean($('.backlog-picker-input')), 2000)
      {
        const row = $('[data-attach-artifact]')?.getBoundingClientRect()
        const list = $('.backlog-picker')?.getBoundingClientRect()
        await check(
          'Artifact opens its list beside the menu, and the menu stays open',
          Boolean(row && list) &&
            list!.left >= row!.right - 1 &&
            Math.abs(list!.top - row!.top) < 12 &&
            Boolean($('[data-attach-artifact]')),
          row && list
            ? `row ${Math.round(row.left)}-${Math.round(row.right)},${Math.round(row.top)}; list at ${Math.round(list.left)},${Math.round(list.top)}`
            : `row ${Boolean(row)}, list ${Boolean(list)}`
        )
      }
      await until(() => Boolean($('.backlog-picker-input')), 2000)
      await typeText('Board')
      await until(
        () => /Board pack/.test($('.backlog-picker [role="option"]')?.textContent ?? ''),
        4000
      )
      await key('Enter')
      const chip = (): HTMLElement | null =>
        $('.home-composer-card [data-attachment-source="artifact"]')
      await check(
        'choosing one adds it as a chip under the message, not as text in the box',
        (await until(() => /Board pack/.test(chip()?.textContent ?? ''), 2000)) &&
          !($<HTMLTextAreaElement>('.home-composer-input')?.value ?? '').includes('claude.ai'),
        chip()?.getAttribute('title') ?? 'no chip'
      )
      await check(
        'the chip carries the link that goes into the message on send',
        /Board pack: https:\/\/claude\.ai\/artifact\/FixtureSharedPack01\?sk=/.test(
          chip()?.getAttribute('title') ?? ''
        ),
        chip()?.getAttribute('title') ?? 'no chip'
      )
      await click(chip()?.querySelector<HTMLElement>('button') ?? null)
      await until(() => !chip(), 2000)

      // A Jira ticket from the same menu: a chip, linked when the session starts.
      await click($('.home-composer-card [data-attach-menu] button'))
      await until(() => Boolean($('[data-attach-ticket]')), 2000)
      await click($('[data-attach-ticket]'))
      await until(() => Boolean($('.backlog-picker-input')), 3000)
      await typeText('freshness')
      // The tickets can arrive after the box does; Enter on an empty list picks nothing.
      await until(
        () => /Add freshness checks/.test($('.backlog-picker [role="option"]')?.textContent ?? ''),
        4000
      )
      await key('Enter')
      const ticketChip = (): HTMLElement | null =>
        $('.home-composer-card [data-attachment-source="ticket"]')
      await check(
        'Attach › Jira ticket adds the ticket as a chip, with its link for the message',
        (await until(() => /PROJ-103/.test(ticketChip()?.textContent ?? ''), 2000)) &&
          /PROJ-103 Add freshness checks.*: \S+\/browse\/PROJ-103/.test(
            ticketChip()?.getAttribute('title') ?? ''
          ),
        ticketChip()?.getAttribute('title') ?? $('.cr-popover')?.textContent ?? 'no chip'
      )
      await click(ticketChip()?.querySelector<HTMLElement>('button') ?? null)
      await until(() => !ticketChip(), 2000)
    }
  }
}

export function artifactPinning(h: Harness): Section {
  const { ctx, check } = h
  // ---- Artifact pinning ----
  // Pinned artifacts get a place of their own and, in the core view, a line
  // above a divider. Pins are kept in the app's own file, so they survive a
  // reload; the section clears them at the end.
  return {
    name: 'Artifact pinning',
    run: async () => {
      type Row = { url: string; title: string | null; pinnedAt: string | null }
      const unpinAll = async (): Promise<void> => {
        for (const r of await api.invoke<Row[]>('artifacts:list'))
          if (r.pinnedAt) await api.invoke('artifacts:pin', r.url, false)
      }
      await unpinAll()
      await ctx.goTo('home')
      await click(byText('.app-titlebar-no-drag .cr-segmented__option', 'Artifacts'))
      await until(() => Boolean($('[data-artifacts-rail]')), 3000)
      const rail = (text: string): HTMLElement | undefined =>
        // Tiles are named by aria-label (their text is a count then a label).
        $$<HTMLElement>('[data-artifacts-rail] .projects-rail-item').find(
          (el) => el.getAttribute('aria-label') === text || el.textContent?.trim().startsWith(text)
        )
      await click(rail('All artifacts'))
      await click($('.artifacts-screen [aria-label="Grid view"]'))
      const rows = (): HTMLElement[] => $$('[data-artifact-row]')
      const titleOf = (r: HTMLElement): string =>
        r.querySelector('.sessions-row-title')?.textContent?.trim() ?? ''
      const titles = (): string[] => rows().map(titleOf)
      await until(() => rows().length >= 4, 4000)
      const total = rows().length
      const countOf = (t: string): number => titles().filter((x) => x === t).length
      const pinnedTitles = (): string[] =>
        $$<HTMLElement>('[data-artifacts-pinned] [data-artifact-row]').map(titleOf)
      const railCount = (text: string): string | undefined =>
        rail(text)?.querySelector('.projects-rail-count')?.textContent?.trim()
      await check(
        'with nothing pinned there is no Pinned item or line',
        !rail('Pinned') && !$('[data-artifacts-pinned]'),
        $('[data-artifacts-rail]')?.textContent?.slice(0, 200)
      )

      // Pin from the card's menu.
      const menuOf = async (title: string, item: string): Promise<void> => {
        const card = rows().find((r) => titleOf(r) === title)
        await click(card?.querySelector('.overflow-menu-button'))
        await until(() => Boolean(byText('.overflow-menu-item', item)), 1500)
        await click(byText('.overflow-menu-item', item))
      }
      await menuOf('Gap report', 'Pin')
      await check(
        'Pin in the card menu pins it, and Pinned appears in the panel with a count',
        await until(() => railCount('Pinned') === '1', 3000),
        $('[data-artifacts-rail]')?.textContent?.slice(0, 200)
      )

      // The core view: the pinned card above a divider, and not repeated below.
      await until(() => pinnedTitles().join() === 'Gap report', 3000)
      const line = $('[data-artifacts-pinned]')
      const divider = $('.artifacts-pinned-divider')
      const grid = $('.artifacts-grid')
      await check(
        'on All artifacts the pinned card sits in a line above a divider, with the rest below',
        pinnedTitles().join() === 'Gap report' &&
          Boolean(line && divider && grid) &&
          Boolean(line!.compareDocumentPosition(divider!) & Node.DOCUMENT_POSITION_FOLLOWING) &&
          Boolean(divider!.compareDocumentPosition(grid!) & Node.DOCUMENT_POSITION_FOLLOWING),
        `pinned: ${pinnedTitles().join(' | ')}; divider ${Boolean(divider)}; grid ${Boolean(grid)}`
      )
      await check(
        'the pinned card is not repeated below, and the rest still show',
        countOf('Gap report') === 1 && rows().length === total,
        `${countOf('Gap report')} Gap report; ${rows().length} of ${total}: ${titles().join(' | ')}`
      )
      await check(
        'a pinned card carries a pin mark',
        Boolean($('[data-artifacts-pinned] [data-artifact-pin-mark]'))
      )

      // The Pinned place lists only pinned items.
      await click(rail('Pinned'))
      await check(
        'the Pinned place lists only what is pinned',
        await until(() => titles().join() === 'Gap report', 3000),
        titles().join(' | ')
      )

      // Unpin restores everything.
      await menuOf('Gap report', 'Unpin')
      await click(rail('All artifacts'))
      await check(
        'Unpin takes the line and the Pinned item away and restores the list',
        await until(
          () =>
            !rail('Pinned') &&
            !$('[data-artifacts-pinned]') &&
            rows().length === total &&
            countOf('Gap report') === 1,
          3000
        ),
        `${rows().length} of ${total}; ${titles().join(' | ')}`
      )

      // Pin two from the selection bar.
      await click(
        rows().find((r) => titleOf(r) === 'Churn plan'),
        ['meta']
      )
      await click(
        rows().find((r) => titleOf(r) === 'Board pack'),
        ['meta']
      )
      await until(() => /2 picked/.test($('.cr-selection-bar')?.textContent ?? ''), 2000)
      await click(byText('.cr-selection-bar button', 'Pin'))
      await check(
        'Pin in the selection bar pins both picked artifacts',
        await until(
          () =>
            [...pinnedTitles()].sort().join('|') === 'Board pack|Churn plan' &&
            railCount('Pinned') === '2' &&
            !$('.cr-selection-bar'),
          3000
        ),
        `pinned: ${pinnedTitles().join(' | ')}; ${$('[data-artifacts-rail]')?.textContent?.slice(0, 200)}`
      )

      // Pins survive a reload of the list.
      await ctx.goTo('home')
      await ctx.goTo('artifacts')
      await until(() => Boolean(rail('Pinned')), 3000)
      await check(
        'pins are still there after the list is read again',
        await until(() => pinnedTitles().length === 2, 3000),
        `pinned: ${pinnedTitles().join(' | ')}`
      )

      // Clean up.
      await unpinAll()
      await ctx.goTo('home')
      await ctx.goTo('artifacts')
      await until(() => rows().length >= 4, 3000)
      await check(
        'the pins are cleared at the end',
        await until(() => !rail('Pinned') && !$('[data-artifacts-pinned]'), 3000),
        $('[data-artifacts-rail]')?.textContent?.slice(0, 200)
      )
    }
  }
}
