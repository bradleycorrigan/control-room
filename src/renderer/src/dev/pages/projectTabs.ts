// Page checks: projectTabs.

import {
  api,
  wait,
  click,
  key,
  typeText,
  until,
  byText,
  resetProjectPane,
  input,
  settle,
  $,
  $$,
  type Section
} from './helpers'
import type { Harness } from './harness'

export function rulesTab(h: Harness): Section {
  const { ctx, check } = h
  // ---- Rules: the ladder, reading, editing, suggestions ----
  return {
    name: 'Rules tab',
    run: async () => {
      await ctx.goTo('home')
      await wait(300)
      await key('1', ['meta', 'shift'])
      await until(() => Boolean($('.projects-list-screen')), 3000)
      resetProjectPane()
      await click(byText('.project-row-name', 'fixture-project'))
      await until(() => Boolean($('.project-detail')), 3000)
      await until(() => Boolean($('[data-project-section="rules"]')), 4000)
      await click($('[data-project-section="rules"]'))
      await until(() => $$('.rules-ladder-row').length >= 2, 5000)
      const rows = (): HTMLElement[] => $$<HTMLElement>('.rules-ladder-row')
      const projectRows = (): HTMLElement[] => rows().filter((r) => r.dataset.rule === 'project')
      const nameOf = (r: HTMLElement): string =>
        r.querySelector('.rules-ladder-name')?.textContent ?? ''
      // The global file lives in the real home folder, so it may or may not be there.
      await check(
        'the ladder lists the project then its folder, with line counts',
        projectRows().map(nameOf).join('|') === 'This project|models/v2' &&
          projectRows().every((r) =>
            /^\d+ lines? · /.test(r.querySelector('.rules-ladder-meta')?.textContent ?? '')
          ),
        rows()
          .map((r) => r.textContent)
          .join(' || ')
      )
      const depths = projectRows().map((r) => r.dataset.depth)
      await check(
        'a folder is indented under the project',
        depths.join(',') === '1,2',
        depths.join(',')
      )
      await until(() => Boolean($('.rules-pane .md-text')), 3000)
      await check(
        'the first rule is selected and reads on the right',
        rows()[0]?.getAttribute('aria-current') === 'true' && Boolean($('.rules-pane .md-text')),
        $('.rules-pane')?.textContent?.slice(0, 80) ?? 'no pane'
      )
      if (rows()[0]?.dataset.rule === 'global')
        await check(
          'the global rule has no Edit button, only a read-only note',
          !byText('.rules-pane button', 'Edit') &&
            ($('.rules-pane-note')?.textContent ?? '').includes('Read only'),
          $('.rules-pane-head')?.textContent ?? ''
        )
      await click(projectRows()[0])
      await until(() => $('.rules-pane-name')?.textContent === 'This project', 2000)
      await until(() => Boolean($('.rules-pane .md-text')), 3000)
      const outline = $$<HTMLElement>('.doc-outline-item').map((b) => b.textContent)
      await check(
        'headings make an outline',
        outline.join('|') === 'Checks|Pages|Copy',
        outline.join('|')
      )
      await check(
        'a project rule shows Edit',
        Boolean(byText('.rules-pane button', 'Edit')),
        $('.rules-pane-head')?.textContent ?? ''
      )
      {
        const heights = [
          $('.rules-tab-toolbar .cr-button--outlined'),
          $('[data-rules-add]'),
          byText('.rules-pane button', 'Edit')
        ].map((b) => Math.round(b?.getBoundingClientRect().height ?? -1))
        await check(
          'the Rules toolbar buttons and the file card Edit button are the same height',
          heights.every((h) => h === heights[0] && h > 0),
          heights.join(',')
        )
      }
      await click(byText('.rules-pane button', 'Edit'))
      await until(() => Boolean($('.rules-editor')), 2000)
      const editor = $<HTMLTextAreaElement>('.rules-editor')
      const before = editor?.value ?? ''
      editor?.focus()
      editor?.setSelectionRange(before.length, before.length)
      await typeText('- Edited by the check')
      await wait(150)
      await key('s', ['meta'])
      await check(
        'saving writes the file and says Saved',
        await until(
          () =>
            !$('.rules-editor') &&
            $$('.toast-message').some((t) => t.textContent?.includes('Saved')) &&
            ($('.rules-pane .md-text')?.textContent ?? '').includes('Edited by the check'),
          4000
        ),
        $('.rules-pane')?.textContent?.slice(0, 120) ?? ''
      )
      // Put the file back so other checks keep their state.
      const restored = await api
        .invoke<{ ok: boolean }>('files:write', 'fixture-project', undefined, 'CLAUDE.md', before)
        .catch(() => ({ ok: false }))
      await check('the original file is restored', restored.ok, 'files:write failed')
      // Suggestions: the fake Haiku's canned list, minus the rule the file already has.
      try {
        localStorage.setItem('cr.rules.dismissed.fixture-project', '[]')
      } catch {
        // Not remembered: the list starts empty anyway.
      }
      await click(byText('.rules-tab-toolbar button', 'Suggest rules'))
      await until(() => $$('[data-suggestion]').length > 0, 6000)
      const texts = (): string[] =>
        $$<HTMLElement>('[data-suggestion] .rules-suggest-text').map((e) => e.textContent ?? '')
      await check(
        'Suggest rules lists suggestions, dropping one the file already has',
        texts().length === 3 &&
          !texts().some((t) => t.includes('already exists')) &&
          ($('[data-suggestion] .rules-suggest-sub')?.textContent ?? '').includes(
            'Said in 3 sessions'
          ),
        texts().join(' | ')
      )
      const first = texts()[0]
      await click(
        $$<HTMLElement>('[data-suggestion]')[0]?.querySelectorAll('button')[1] as HTMLElement
      )
      await until(() => texts().length === 2, 2000)
      await check(
        'Dismiss hides a suggestion',
        texts().length === 2 && !texts().includes(first),
        texts().join(' | ')
      )
      try {
        localStorage.setItem('cr.rules.dismissed.fixture-project', '[]')
      } catch {
        // Nothing to clean.
      }
    }
  }
}

export function skillsTab(h: Harness): Section {
  const { ctx, check } = h
  // ---- Skills: sections, search and usage ----
  return {
    name: 'Skills: sections, search and usage',
    run: async () => {
      await ctx.goTo('home')
      await wait(300)
      await key('1', ['meta', 'shift'])
      await until(() => Boolean($('.projects-list-screen')), 3000)
      resetProjectPane()
      await click(byText('.project-row-name', 'fixture-project'))
      await until(() => Boolean($('.project-detail')), 3000)
      await until(() => Boolean($('[data-project-section="skills"]')), 4000)
      await click($('[data-project-section="skills"]'))
      await until(() => $$('.skill-card').length > 0, 5000)
      const heading = (id: string): string =>
        $(`[data-skills-section="${id}"] .skills-tab-heading`)?.textContent?.trim() ?? ''
      const names = (): string[] => $$('.skill-card').map((c) => c.dataset.skill ?? '')
      const clearSearch = async (): Promise<void> => {
        const n = $<HTMLInputElement>('.skills-tab-search')?.value.length ?? 0
        for (let i = 0; i < n; i++) await key('Backspace')
      }
      await check(
        'Skills shows "This project" then "Everywhere", each with a count',
        /^This project\s*2$/.test(heading('project')) &&
          /^Everywhere\s*1$/.test(heading('global')) &&
          Boolean(
            $('[data-skills-section="project"]')!.compareDocumentPosition(
              $('[data-skills-section="global"]')!
            ) & Node.DOCUMENT_POSITION_FOLLOWING
          ),
        `${heading('project')} | ${heading('global')}`
      )
      const cards = $$<HTMLElement>('.skill-card')
      const tops = cards.slice(0, 2).map((c) => Math.round(c.getBoundingClientRect().top))
      const heights = cards.slice(0, 2).map((c) => Math.round(c.getBoundingClientRect().height))
      await check(
        'skills are cards, two to a row, the same height',
        cards.length === 3 && tops[0] === tops[1] && heights[0] === heights[1],
        `tops ${tops}, heights ${heights}`
      )
      await check(
        'each card says how often the skill ran',
        await until(
          () =>
            $$('[data-skill-usage]').length === 3 &&
            $$('[data-skill-usage]').every((el) =>
              /used in \d+ sessions?|not used in 30 days/.test(el.textContent ?? '')
            ),
          4000
        ),
        $$('[data-skill-usage]')
          .map((el) => el.textContent)
          .join(' | ')
      )
      await click($('.skills-tab-search'))
      await typeText('squash')
      await check(
        'searching skills narrows by description and hides empty sections',
        names().join() === 'tidy-commits' && !$('[data-skills-section="project"]'),
        names().join()
      )
      await clearSearch()
      await typeText('zzzz')
      await check(
        'a search with no match shows an empty state',
        names().length === 0 && Boolean($('.cr-empty-state')),
        names().join()
      )
      await clearSearch()
      await typeText('demo')
      await check(
        'searching by name finds the card',
        names().join() === 'demo-skill',
        names().join()
      )
      await clearSearch()
      await click($('.skill-card[data-skill="demo-skill"]'))
      await check(
        'clicking a skill card opens it in a pane beside the cards, not a dialog',
        await until(
          () => Boolean($('.skills-body--reading .doc-reader--inline .md-text')) && !$('.cr-modal'),
          4000
        ),
        $('.doc-reader')?.textContent?.slice(0, 160) ?? 'no reader opened'
      )
      const pane = $('.doc-reader--inline')
      const cardBox = $('.skill-card')?.getBoundingClientRect()
      const paneBox = pane?.getBoundingClientRect()
      await check(
        'the pane sits to the right of the cards',
        Boolean(cardBox && paneBox && paneBox.left >= cardBox.right),
        `card right ${cardBox?.right}, pane left ${paneBox?.left}`
      )
      const propText = $$('.doc-reader-prop').map((p) => p.textContent ?? '')
      await check(
        'the front matter shows as properties and not as raw text',
        propText.some((t) => t.startsWith('name') && t.includes('demo-skill')) &&
          propText.some((t) => t.startsWith('description')) &&
          !($('.doc-reader .md-text')?.textContent ?? '').includes('description:'),
        propText.join(' | ')
      )
      await check(
        'the reader has an outline of its headings and a Copy button',
        $$('.doc-reader .doc-outline-item').length > 0 &&
          Boolean($('.doc-reader [aria-label="Copy"]')),
        $$('.doc-reader .doc-outline-item')
          .map((b) => b.textContent)
          .join()
      )
      const readerName = (): string => $('.doc-reader--inline .rules-pane-name')?.textContent ?? ''
      const before = readerName()
      await key('Right')
      await until(() => readerName() !== before, 2000)
      const after = readerName()
      await check(
        '→ steps to the next skill in the list',
        after !== before && after !== '',
        `${before} -> ${after}`
      )
      await key('Left')
      await until(() => readerName() === before, 2000)
      await check('← steps back', readerName() === before, readerName())
      await key('Escape')
      await check('Escape closes the pane', await until(() => !$('.doc-reader'), 2000))
    }
  }
}

export function filesFind(h: Harness): Section {
  const { ctx, check } = h
  // ---- Files: find a file ----
  return {
    name: 'Files: find a file',
    run: async () => {
      await ctx.goTo('home')
      await wait(300)
      await key('1', ['meta', 'shift'])
      await until(() => Boolean($('.projects-list-screen')), 3000)
      resetProjectPane()
      await click(byText('.project-row-name', 'fixture-project'))
      await until(() => Boolean($('.project-detail')), 3000)
      await until(() => Boolean($('[data-project-section="files"]')), 4000)
      await click($('[data-project-section="files"]'))
      await until(() => $$('.files-tab-tree-file').length > 0, 5000)
      await key('p', ['meta'])
      await check(
        '⌘P focuses the file search on the Files tab',
        document.activeElement === $('.files-tab-search-input'),
        document.activeElement?.className ?? 'nothing focused'
      )
      // Letters from the folder and the file name: a path match, not a name match.
      await typeText('skmd')
      await check(
        'typing finds a file deep in a folder, by its path',
        await until(
          () => Boolean($('[data-file-result=".claude/skills/demo-skill/SKILL.md"]')),
          3000
        ),
        $$('[data-file-result]')
          .map((el) => el.dataset.fileResult)
          .join(' | ')
      )
      await key('Escape')
      await check(
        'Escape clears the search and brings the tree back',
        $<HTMLInputElement>('.files-tab-search-input')?.value === '' &&
          !$('.files-tab-search-results') &&
          $$('.files-tab-tree-file').length > 0
      )
      await typeText('index')
      const first = $('[data-file-result]')
      await check(
        'the best match is selected, with its matched letters emphasised',
        first?.dataset.fileResult === 'src/index.js' &&
          first.getAttribute('aria-selected') === 'true' &&
          first.querySelector('.files-tab-hit')?.textContent === 'index',
        first?.outerHTML.slice(0, 200) ?? 'no result'
      )
      await key('Enter')
      await check(
        'Enter opens the file in the viewer',
        await until(() => $('.files-tab-editor-path')?.textContent === 'src/index.js', 3000),
        $('.files-tab-editor-path')?.textContent ?? 'no file open'
      )
      // The editor loads after the path shows, so wait for it before judging.
      await until(() => Boolean($('.files-tab-editor-pane .cm-editor')), 4000)
      await check(
        'the file opens in the code editor, not a plain text box',
        Boolean($('.files-tab-editor-pane .cm-editor')) && !$('.files-tab-textarea'),
        `editor ${Boolean($('.files-tab-editor-pane .cm-editor'))}; textarea ${Boolean($('.files-tab-textarea'))}; pane ${$('.files-tab-editor-pane')?.className ?? 'none'}`
      )
      await key('Escape')
      for (const name of ['orders.sql', 'settings.yml']) {
        await click($('.files-tab-search-input'))
        await typeText(name)
        await key('Enter')
        await until(() => $('.files-tab-editor-path')?.textContent?.endsWith(name) ?? false, 3000)
        await until(() => $$('.files-tab-editor-pane .cm-line span').length > 0, 3000)
        const base = getComputedStyle($('.files-tab-editor-pane .cm-content') as Element).color
        const coloured = $$('.files-tab-editor-pane .cm-line span').filter(
          (el) => getComputedStyle(el).color !== base
        )
        await check(
          `${name} shows syntax colours`,
          coloured.length >= 3,
          `${coloured.length} coloured tokens`
        )
      }
      {
        const panel = $('.files-tab')?.getBoundingClientRect()
        const editor = $('.files-tab-editor-pane .code-editor')?.getBoundingClientRect()
        await check(
          'the editor runs down to the bottom of the Files panel and the panel to the window',
          Boolean(panel && editor) &&
            Math.abs(panel!.bottom - editor!.bottom) < 2 &&
            panel!.bottom > window.innerHeight - 40,
          `panel bottom ${panel?.bottom}; editor bottom ${editor?.bottom}; window ${window.innerHeight}`
        )
        const tree = (): number =>
          Math.round($('.files-tab-tree-pane')?.getBoundingClientRect().width ?? 0)
        const before = tree()
        const grip = $('.files-tab-resize')?.getBoundingClientRect()
        if (grip) {
          const y = Math.round(grip.top + 200)
          const x = Math.round(grip.left + grip.width / 2)
          await input({ type: 'mouseMove', x, y })
          await input({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 })
          await input({ type: 'mouseMove', x: x + 60, y })
          await input({ type: 'mouseUp', x: x + 60, y, button: 'left', clickCount: 1 })
          await settle()
        }
        const after = tree()
        await check(
          'dragging the edge of the file list widens it, and the width is remembered',
          after > before + 30 && localStorage.getItem('files-tab-tree-width') === String(after),
          `before ${before}; after ${after}; saved ${localStorage.getItem('files-tab-tree-width')}`
        )
        // Back to the default so later sections start from the same layout.
        localStorage.setItem('files-tab-tree-width', String(before))
        await check(
          'a tree row carries its full path as a title',
          $$('.files-tab-tree-file').every((el) => Boolean(el.getAttribute('title')))
        )
      }
      await key('Escape')
    }
  }
}
