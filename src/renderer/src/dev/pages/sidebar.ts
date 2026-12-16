// Page checks: sidebar.

import { api, wait, click, key, until, byText, $, $$, type Section } from './helpers'
import type { Harness } from './harness'

export function sidebarOpenTabs(h: Harness): Section {
  const { openSessionByTitle, ctx, check } = h
  // ---- The sidebar: on the frame, two pages, stopped sessions folded ----
  return {
    name: 'Sidebar: open tabs and projects',
    run: async () => {
      await ctx.goTo('sessions')
      await wait(600)
      const sidebar = (): HTMLElement | null => $('[data-sidebar]')
      if (sidebar()?.hasAttribute('inert')) await click($('[aria-label="Show sidebar"]'))
      await wait(400)
      const pageButton = (label: string): HTMLElement | undefined =>
        byText('[aria-label="Sidebar shows"] .cr-segmented__option', label)

      // Projects: stopped sessions fold into one row per project.
      await click(pageButton('Projects'))
      await until(() => Boolean($('[data-rail-page="projects"]')))
      const project = (): HTMLElement | null => $('[data-rail-project="fixture-project"]')
      if (!project()?.querySelector('.projects-rail-sessions'))
        await click(project()?.querySelector('.projects-rail-disclosure'))
      const statuses = (): string[] =>
        $$('[data-rail-project="fixture-project"] .projects-rail-session-status').map(
          (e) => e.textContent?.trim() ?? ''
        )
      const stoppedRow = (): HTMLElement | null => $('[data-rail-stopped="fixture-project"]')
      await check(
        'a project lists only running sessions, its stopped ones folded into one row',
        await until(
          () =>
            statuses().length > 0 &&
            !statuses().includes('stopped') &&
            /^\d+ stopped$/.test(stoppedRow()?.textContent?.trim() ?? '')
        ),
        `${statuses().join(', ')} | ${stoppedRow()?.textContent ?? 'no stopped row'}`
      )
      await click(stoppedRow())
      await check(
        'the stopped row opens to show them',
        await until(() => statuses().includes('stopped')),
        statuses().join(', ')
      )
      await click(stoppedRow())
      await check('and folds them away again', await until(() => !statuses().includes('stopped')))
      await click(project()?.querySelector('.projects-rail-disclosure'))

      // Pointing at a session that's asking something shows the question.
      await click(project()?.querySelector('.projects-rail-disclosure'))
      const waitingRow = (): HTMLElement | undefined =>
        $$<HTMLElement>('[data-rail-project="fixture-project"] .projects-rail-session').find((b) =>
          /Waiting session/.test(b.textContent ?? '')
        )
      await until(() => Boolean(waitingRow()))
      {
        const r = waitingRow()?.getBoundingClientRect()
        if (r)
          await api.invoke('dev:input', {
            type: 'mouseMove',
            x: Math.round(r.left + 40),
            y: Math.round(r.top + r.height / 2)
          })
      }
      await check(
        'pointing at a waiting session in the sidebar peeks at its question',
        await until(() => /Asking/.test($('[data-session-peek]')?.textContent ?? ''), 2000),
        $('[data-session-peek]')?.textContent ?? 'no peek'
      )
      await api.invoke('dev:input', { type: 'mouseMove', x: 900, y: 600 })
      await check('and moving off closes it', await until(() => !$('[data-session-peek]')))
      // A session with no question still peeks: its latest reply, or says there's none.
      {
        const ready = $$<HTMLElement>(
          '[data-rail-project="fixture-project"] .projects-rail-session'
        ).find((b) => /Ready session/.test(b.textContent ?? ''))
        const r = ready?.getBoundingClientRect()
        if (r)
          await api.invoke('dev:input', {
            type: 'mouseMove',
            x: Math.round(r.left + 40),
            y: Math.round(r.top + r.height / 2)
          })
        await check(
          'a session that isn’t asking anything peeks too, with its latest reply',
          await until(
            () =>
              /Last reply:|Nothing said yet|Last:/.test(
                $('[data-session-peek]')?.textContent ?? ''
              ),
            2000
          ),
          $('[data-session-peek]')?.textContent ?? 'no peek'
        )
        await api.invoke('dev:input', { type: 'mouseMove', x: 900, y: 600 })
        await until(() => !$('[data-session-peek]'))
      }
      const workingTitle = $$<HTMLElement>(
        '[data-rail-project="fixture-project"] .projects-rail-session-title'
      ).find((t) => /Working session/.test(t.textContent ?? ''))
      await check(
        'a working session’s title shimmers',
        Boolean(workingTitle?.classList.contains('cr-working-title'))
      )
      await click(project()?.querySelector('.projects-rail-disclosure'))

      // Open: the open tabs, down the sidebar.
      await openSessionByTitle('Working session')
      await click(pageButton('Open'))
      const activeTab = (): HTMLElement | null => $('[data-rail-page="open"] .open-tab--active')
      await check(
        'the Open page lists the open tabs, the one on screen marked',
        await until(() => /Working session/.test(activeTab()?.textContent ?? '')),
        $('[data-rail-page="open"]')?.textContent?.slice(0, 200) ?? 'no Open page'
      )
      await click($('[data-open-tabs-home]'))
      await check(
        'All sessions at the top goes back to the list',
        await until(() => Boolean($('.cr-sessions-home:not(.cr-sessions-home--behind)')))
      )

      // A group on the Open page is one tinted container: no line down its
      // side, the tab you are on raised inside it.
      await openSessionByTitle('Ready session')
      {
        const stripTab = (): HTMLElement | undefined =>
          $$<HTMLElement>('.cr-tab:not(.cr-tab--home)').find((t) =>
            /Ready session/.test(t.textContent ?? '')
          )
        const menuAction = async (label: string): Promise<void> => {
          stripTab()?.dispatchEvent(
            new MouseEvent('contextmenu', {
              bubbles: true,
              cancelable: true,
              clientX: (stripTab()?.getBoundingClientRect().left ?? 0) + 20,
              clientY: (stripTab()?.getBoundingClientRect().top ?? 0) + 10
            })
          )
          await until(() => Boolean(byText('.cr-tab-menu .cr-popover-item', label)), 2000)
          await click(byText('.cr-tab-menu .cr-popover-item', label))
        }
        await menuAction('Add to new group')
        await until(() => Boolean($('.cr-tab-group-input')), 2000)
        await key('Enter')
        await wait(300)
        await click(pageButton('Open'))
        const container = (): HTMLElement | null => $('[data-rail-page="open"] .open-tabs-group')
        await until(() => Boolean(container()), 3000)
        const box = container()
        const before = box ? getComputedStyle(box, '::before') : null
        await check(
          'an Open page group is one tinted container, with no line down its side',
          Boolean(box) &&
            box!.querySelectorAll('.open-tabs-group-head, .open-tab').length >= 2 &&
            getComputedStyle(box!).backgroundColor !== 'rgba(0, 0, 0, 0)' &&
            (before?.content === 'none' || before?.width === 'auto' || before?.width === '0px'),
          `bg=${box ? getComputedStyle(box).backgroundColor : '-'} before=${before?.content}/${before?.width}`
        )
        const activeInGroup = box?.querySelector<HTMLElement>('.open-tab--active')
        await check(
          'the tab you are on is a raised row inside it, and its count sits in the header',
          Boolean(activeInGroup) &&
            getComputedStyle(activeInGroup!).backgroundColor !== 'rgba(0, 0, 0, 0)' &&
            getComputedStyle(activeInGroup!).backgroundColor !==
              getComputedStyle(box!).backgroundColor &&
            /^\d+$/.test(box!.querySelector('.open-tabs-group-count')?.textContent ?? ''),
          activeInGroup ? getComputedStyle(activeInGroup).backgroundColor : 'no active row'
        )

        // Drag a loose session into the group, then out again, with real
        // drag events on the Open page rows.
        const openRow = (title: string): HTMLElement | undefined =>
          $$<HTMLElement>('[data-rail-page="open"] .open-tab').find((t) =>
            new RegExp(title).test(t.textContent ?? '')
          )
        const groupCount = (): number =>
          Number(container()?.querySelector('.open-tabs-group-count')?.textContent ?? -1)
        const layoutGroupOf = (): Record<string, string> =>
          (
            JSON.parse(localStorage.getItem('session-tab-layout') ?? '{}') as {
              groupOf?: Record<string, string>
            }
          ).groupOf ?? {}
        const dragRow = async (
          from: HTMLElement | undefined,
          onto: () => Element | null | undefined
        ): Promise<void> => {
          const data = new DataTransfer()
          from?.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: data }))
          await wait(200)
          const target = onto()
          target?.dispatchEvent(
            new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: data })
          )
          await wait(100)
          target?.dispatchEvent(
            new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: data })
          )
          from?.dispatchEvent(new DragEvent('dragend', { bubbles: true, dataTransfer: data }))
          await wait(400)
        }
        const dragged = openRow('Working session')
        const dragKey = dragged?.getAttribute('data-open-tab') ?? ''
        const countBefore = groupCount()
        await check(
          'a loose session starts outside the group',
          Boolean(dragged) && !container()?.contains(dragged!) && !(dragKey in layoutGroupOf()),
          `row=${Boolean(dragged)} key=${dragKey}`
        )
        await dragRow(dragged, () => container()?.querySelector('.open-tabs-group-head'))
        await check(
          'dragging a session onto a group head adds it: count up, row inside the box',
          groupCount() === countBefore + 1 &&
            Boolean(
              openRow('Working session') && container()?.contains(openRow('Working session')!)
            ),
          `count ${countBefore} -> ${groupCount()}`
        )
        await check(
          'and the tab strip’s layout joined it to the same group',
          layoutGroupOf()[dragKey] !== undefined &&
            layoutGroupOf()[dragKey] ===
              container()?.querySelector('[data-open-group]')?.getAttribute('data-open-group'),
          JSON.stringify(layoutGroupOf())
        )
        await dragRow(openRow('Working session'), () => $('[data-open-leave]'))
        await check(
          'dragging it to the loose area takes it out of the group',
          groupCount() === countBefore &&
            !container()?.contains(openRow('Working session') ?? null) &&
            !(dragKey in layoutGroupOf()),
          `count ${groupCount()}; ${JSON.stringify(layoutGroupOf())}`
        )
        await check(
          'no drag highlight is left behind',
          !$('.open-tabs-group--drop') && !$('.open-tab--dragging') && !$('[data-open-leave]')
        )
        await menuAction('Remove from group')
        await wait(300)
      }

      // Settings › Views › Sidebar: no strip, the Open page is the tab list.
      await click(pageButton('Projects'))
      await api.invoke('settings:set', { sessionTabsPlace: 'sidebar' })
      await openSessionByTitle('Working session')
      await check(
        'with tabs in the sidebar there is no strip, and the sidebar turns to Open',
        await until(() => !$('.cr-tabs') && Boolean(activeTab())),
        `strip=${Boolean($('.cr-tabs'))} open=${Boolean($('[data-rail-page="open"]'))}`
      )
      const header = $('.session-detail-header')
      await check(
        'and the session header keeps all four corners',
        Boolean(header) && getComputedStyle(header as HTMLElement).borderTopLeftRadius !== '0px'
      )
      await api.invoke('settings:set', { sessionTabsPlace: 'top' })
      await check('switching back brings the strip back', await until(() => Boolean($('.cr-tabs'))))

      // Hiding slides the sidebar shut and the main panel takes the room.
      const mainWidth = (): number => $('.main-pane')?.getBoundingClientRect().width ?? 0
      const before = mainWidth()
      await click($('[aria-label="Hide sidebar"]'))
      await wait(500)
      await check(
        'hiding the sidebar slides it shut and the main panel grows into the space',
        (sidebar()?.getBoundingClientRect().width ?? 99) < 2 &&
          sidebar()?.hasAttribute('inert') === true &&
          mainWidth() > before + 150,
        `sidebar=${sidebar()?.getBoundingClientRect().width} main ${before}→${mainWidth()}`
      )
      await click($('[aria-label="Show sidebar"]'))
      await wait(500)
      await check(
        'showing it slides it back',
        (sidebar()?.getBoundingClientRect().width ?? 0) > 150 && !sidebar()?.hasAttribute('inert')
      )
      // Leave it on Projects, where other sections expect the sidebar to be.
      await click(pageButton('Projects'))
      await ctx.goTo('sessions')
    }
  }
}
