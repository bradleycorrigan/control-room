// Page checks: composer.

import {
  api,
  wait,
  click,
  key,
  typeText,
  until,
  byText,
  settle,
  $,
  $$,
  type Section
} from './helpers'
import type { Harness } from './harness'

export function droppingScreenshot(h: Harness): Section {
  const { check } = h
  // ---- Dropping a fresh screenshot ----
  return {
    name: 'Dropping a fresh screenshot',
    run: async () => {
      // macOS hands over a real file in a temp folder, then deletes it moments
      // later. The drop must keep a copy; referencing the original is the bug
      // that kept coming back.
      {
        type Kept = { ok: boolean; path?: string; error?: string }
        const fresh = await api.invoke<string>('dev:fresh-screenshot')
        const [kept] = await api.invoke<Kept[]>('attachments:addDropped', [fresh])
        await api.invoke('dev:delete-fresh-screenshot', fresh)
        const [still] = kept?.path
          ? await api.invoke<Kept[]>('attachments:addPaths', [kept.path])
          : [{ ok: false, error: 'no copy' }]
        await check(
          'a dropped fresh screenshot is copied before macOS deletes it',
          Boolean(kept?.ok && kept.path && kept.path !== fresh && still?.ok),
          `${kept?.path ?? kept?.error ?? 'nothing'} → ${still?.ok ? 'still there' : (still?.error ?? '?')}`
        )
        const [saved] = await api.invoke<Kept[]>('attachments:addDropped', ['/etc/hosts'])
        await check(
          'a file saved elsewhere is still referenced where it lives',
          saved?.path === '/private/etc/hosts' || saved?.path === '/etc/hosts',
          saved?.path ?? saved?.error ?? ''
        )
      }
    }
  }
}

export function homeBranches(h: Harness): Section {
  const { setText, ctx, check } = h
  // ---- New session box: branches ----
  return {
    name: 'Home branches',
    run: async () => {
      await ctx.goTo('composer')
      await wait(600)

      // Starting a session on an existing branch
      {
        type Project = { id: string; name: string }
        type Branch = { name: string; where: string }
        const projects = await api.invoke<Project[]>('projects:list')
        const fixtureProject = projects.find((p) => p.id !== 'general')
        const listed = fixtureProject
          ? await api.invoke<Branch[]>('git:checkoutBranches', fixtureProject.id)
          : []
        await check(
          "a project's branches on GitHub are listed for a new session",
          listed.some((b) => b.name === 'feature/remote-only' && b.where === 'remote'),
          `${listed.length} branches: ${listed
            .slice(0, 4)
            .map((b) => b.name)
            .join(', ')}`
        )
        type Resolved = { ok: boolean; branch?: string; error?: string }
        if (fixtureProject) {
          const good = await api.invoke<Resolved>(
            'git:resolveBranch',
            fixtureProject.id,
            'feature/remote-only'
          )
          const bad = await api.invoke<Resolved>(
            'git:resolveBranch',
            fixtureProject.id,
            'no-such-branch'
          )
          await check(
            'a branch name is checked against GitHub: found, or said to be missing',
            good.ok && !bad.ok && /no branch/.test(bad.error ?? ''),
            `${good.ok ? good.branch : good.error} / ${bad.error ?? 'accepted'}`
          )
        }
        if (fixtureProject && !/fixture/.test($('.home-project-chip')?.textContent ?? '')) {
          await click($('.home-add-project-pill'))
          await until(() => Boolean(byText('.home-composer-popover-item', fixtureProject.name)))
          await click(byText('.home-composer-popover-item', fixtureProject.name))
        }
        await until(() => Boolean(byText('.home-composer .cr-segmented button', 'On a branch')))
        const branchOption = byText('.home-composer .cr-segmented button', 'On a branch')
        const wasWorktree = branchOption?.getAttribute('aria-selected') !== 'true'
        if (wasWorktree) await click(branchOption)
        const branchButton = (): HTMLElement | null => $('.home-branch-button')
        await check(
          'On a branch defaults to the repo’s main branch',
          await until(() => /main/.test(branchButton()?.textContent ?? '')),
          branchButton()?.textContent ?? 'no branch button'
        )
        await click(branchButton())
        await until(() => $$('.backlog-picker [role="option"]').length > 0, 8000)
        {
          const names = $$('.backlog-picker [role="option"]').map((o) => o.textContent ?? '')
          const list = $('.backlog-picker-list')
          await check(
            'the branch list shows open branches, not merged ones, and scrolls',
            names.some((n) => n.includes('feature/remote-only')) &&
              !names.some((n) => n.includes('feature/merged-old')) &&
              /more/.test($('.backlog-picker')?.textContent ?? '') &&
              Boolean(list && getComputedStyle(list).overflowY === 'auto'),
            names.join(', ')
          )
        }
        await typeText('merged')
        await check(
          'a merged branch still turns up in a search',
          await until(() =>
            Boolean(byText('.backlog-picker [role="option"]', 'feature/merged-old'))
          )
        )
        setText($<HTMLInputElement>('.backlog-picker input'), '')
        await typeText('no-such-branch')
        await key('Enter')
        await check(
          'a pasted branch that isn’t on GitHub is flagged, and says so',
          (await until(() => Boolean($('.home-branch-button--invalid')))) &&
            /no branch/.test($('.home-composer-error')?.textContent ?? ''),
          $('.home-composer-error')?.textContent ?? 'no message'
        )
        await click(branchButton())
        await until(
          () => Boolean(byText('.backlog-picker [role="option"]', 'feature/remote-only')),
          8000
        )
        await click(byText('.backlog-picker [role="option"]', 'feature/remote-only'))
        await check(
          'a branch that is on GitHub is accepted, and the button says where it’ll start',
          (await until(() => Boolean($('.home-branch-button--ok')))) &&
            /Start on feature\/remote-only/.test($('.home-composer')?.textContent ?? ''),
          branchButton()?.className ?? ''
        )
        if (wasWorktree) await click(byText('.home-composer .cr-segmented button', 'New worktree'))
      }
    }
  }
}

export function composerTabGroup(h: Harness): Section {
  const { setText, openSessionByTitle, ctx, check } = h
  // ---- Composer tab group ----
  return {
    name: 'Composer tab group',
    run: async () => {
      const chip = (): HTMLElement | null => $('.home-group-chip')
      const stripTab = (): HTMLElement | undefined =>
        $$<HTMLElement>('.cr-tab:not(.cr-tab--home)').find((t) =>
          /Ready session/.test(t.textContent ?? '')
        )
      const tabMenu = async (label: string): Promise<void> => {
        const r = stripTab()?.getBoundingClientRect()
        stripTab()?.dispatchEvent(
          new MouseEvent('contextmenu', {
            bubbles: true,
            cancelable: true,
            clientX: (r?.left ?? 0) + 20,
            clientY: (r?.top ?? 0) + 10
          })
        )
        await until(() => Boolean(byText('.cr-tab-menu .cr-popover-item', label)), 2000)
        await click(byText('.cr-tab-menu .cr-popover-item', label))
      }
      const runId = Date.now().toString(36)
      const promptText = `composer-group ${runId}`

      await ctx.goTo('composer')
      await wait(600)
      await check(
        'with no tab groups, the composer still has a Group chip, to make one',
        /No group/.test(chip()?.getAttribute('aria-label') ?? ''),
        chip()?.getAttribute('aria-label') ?? 'no chip'
      )
      // Typing a name offers a new group; picking it puts the name on the chip.
      await click(chip())
      await until(() => Boolean($('.backlog-picker input')), 2000)
      await check(
        'the group picker says you can type to create a group',
        /create/i.test($<HTMLInputElement>('.backlog-picker input')?.placeholder ?? '') &&
          /Type a name to create a new group/.test($('.backlog-picker')?.textContent ?? ''),
        $('.backlog-picker')?.textContent ?? 'no picker'
      )
      $<HTMLInputElement>('.backlog-picker input')?.focus()
      await typeText(`Fresh ${runId}`)
      const offer = await until(() =>
        Boolean(byText('.backlog-picker [role="option"]', `New group “Fresh ${runId}”`))
      )
      await check(
        'typing a name in the group picker offers a new group',
        offer,
        $('.backlog-picker')?.textContent ?? 'no picker'
      )
      await click(byText('.backlog-picker [role="option"]', `New group “Fresh ${runId}”`))
      await check(
        'picking it puts the new group on the chip, with a colour',
        await until(
          () =>
            chip()?.getAttribute('aria-label') === `Tab group: Fresh ${runId}` &&
            Boolean(chip()?.querySelector('.cr-session-label-swatch'))
        ),
        chip()?.getAttribute('aria-label') ?? 'no chip'
      )
      // Back to no group, so the rest starts from a clean composer.
      await click(chip())
      await until(() => Boolean(byText('.backlog-picker [role="option"]', 'No group')), 2000)
      await click(byText('.backlog-picker [role="option"]', 'No group'))
      await settle()

      // Make a group from an open tab, then come back to the composer.
      await openSessionByTitle('Ready session')
      await tabMenu('Add to new group')
      await until(() => Boolean($('.cr-tab-group-input')), 2000)
      await key('Enter')
      await wait(300)
      await ctx.goTo('composer')
      await check(
        'with a tab group open, the composer shows a Group chip, set to none',
        await until(() => Boolean(chip())),
        chip()?.textContent ?? 'no chip'
      )
      const none = /No group/.test(chip()?.getAttribute('aria-label') ?? '')
      await check('and it starts on no group', none, chip()?.getAttribute('aria-label') ?? '')

      // Start in General: no project, so nothing touches the fixture repo.
      const clear = $('[aria-label="Clear project"]')
      if (clear) await click(clear)

      await click(chip())
      await until(() => $$('.backlog-picker [role="option"]').length > 0, 2000)
      const options = $$<HTMLElement>('.backlog-picker [role="option"]')
      await check(
        'the picker lists No group, then each group with its colour',
        options.length === 2 &&
          /No group/.test(options[0].textContent ?? '') &&
          Boolean(options[1].querySelector('.cr-session-label-swatch')),
        options.map((o) => o.textContent).join(' | ')
      )
      await click(options[1])
      await check(
        'picking a group puts it on the chip',
        await until(
          () =>
            /Tab group: .+ group/.test(chip()?.getAttribute('aria-label') ?? '') &&
            !/No group/.test(chip()?.getAttribute('aria-label') ?? '') &&
            Boolean(chip()?.querySelector('.cr-session-label-swatch'))
        ),
        chip()?.getAttribute('aria-label') ?? 'no chip'
      )

      setText($<HTMLTextAreaElement>('.home-composer-input'), promptText)
      await settle()
      await click($('.home-composer-start button'))
      // The tab's place is saved the moment the session starts, before the
      // strip draws it, so read the saved layout: it does not wait on how
      // long the new session takes to show up in the list.
      type Saved = { groupOf: Record<string, string> }
      const saved = (): Saved => {
        try {
          return JSON.parse(localStorage.getItem('session-tab-layout') ?? '{}') as Saved
        } catch {
          return { groupOf: {} }
        }
      }
      const savedTabs = (): string[] => {
        try {
          return JSON.parse(localStorage.getItem('session-tabs') ?? '[]') as string[]
        } catch {
          return []
        }
      }
      const fixtureKeys = ['record:fixture-rec-working', 'record:fixture-rec-ready']
      const newKeyOf = (): string | undefined =>
        savedTabs().find((k) => !fixtureKeys.includes(k) && saved().groupOf?.[k])
      const started = await until(() => Boolean(newKeyOf()), 12000)
      const newKey = newKeyOf()
      const readyGroup = saved().groupOf?.['record:fixture-rec-ready']
      await check(
        'starting a session puts its tab in the chosen group, beside the tab already there',
        started && Boolean(readyGroup) && saved().groupOf[newKey ?? ''] === readyGroup,
        `new tab ${newKey ?? 'none'}; error ${$('.home-composer-error')?.textContent ?? '-'}; layout ${localStorage.getItem('session-tab-layout')}; tabs ${localStorage.getItem('session-tabs')}`
      )

      // Cleanup: delete the new session, then dissolve the group, which is
      // also what frees the tab the list never showed.
      const newId = newKey?.replace(/^record:/, '')
      if (newId)
        await api.invoke('sessions:delete', newId, { removeWorktree: true, discardChanges: true })
      await ctx.refreshSessions()
      await ctx.goTo('sessions')
      await until(() => Boolean(stripTab()?.closest('.cr-tab-group')), 3000)
      {
        // A narrow strip scrolls; a group never shrinks under its own tabs,
        // so nothing in it is drawn on top of anything else.
        const strip = $<HTMLElement>('.cr-tabs')
        const prev = strip?.style.maxWidth ?? ''
        if (strip) strip.style.maxWidth = '320px'
        await wait(100)
        // A tab can still be sliding (a session was just deleted): measure once
        // every tab has held its place for two frames in a row.
        const boxes = (): string =>
          $$<HTMLElement>('.cr-tabs .cr-tab, .cr-tabs .cr-tab-group-label')
            .map((el) => Math.round(el.getBoundingClientRect().left))
            .join(',')
        for (let i = 0, last = ''; i < 40; i++) {
          const now = boxes()
          if (now === last) break
          last = now
          await wait(50)
        }
        const els = $$<HTMLElement>('.cr-tabs .cr-tab, .cr-tabs .cr-tab-group-label')
        const parts = els.map((el) => el.getBoundingClientRect())
        const nameOf = (i: number): string =>
          `${(els[i].textContent ?? '').trim().slice(0, 16)}@${Math.round(parts[i].left)}-${Math.round(parts[i].right)}`
        // Spilling out of its group's box is what lets the next one draw on
        // top: count both.
        const spills = $$<HTMLElement>('.cr-tabs .cr-tab-group').filter((g) => {
          const box = g.getBoundingClientRect()
          return [...g.children].some(
            (c) => (c as HTMLElement).getBoundingClientRect().right > box.right + 1
          )
        }).length
        const overlaps =
          spills +
          parts.filter((a, i) =>
            parts.some((b, j) => j > i && a.left < b.right - 1 && b.left < a.right - 1)
          ).length
        if (strip) strip.style.maxWidth = prev
        await check(
          'a narrow tab strip scrolls instead of drawing tabs and group names on top of each other',
          parts.length >= 2 && overlaps === 0,
          `${parts.length} parts, ${overlaps} overlapping (${spills} spilling): ${parts.map((_, i) => nameOf(i)).join(', ')}`
        )
      }
      const label = stripTab()
        ?.closest('.cr-tab-group')
        ?.querySelector<HTMLElement>('[data-group-id]')
      label?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
      await until(() => Boolean(byText('.cr-popover-item', 'Ungroup')), 2000)
      await click(byText('.cr-popover-item', 'Ungroup'))
      await wait(300)
      await ctx.goTo('composer')
      await check(
        'cleanup: the group is gone and the Group chip is back on no group',
        await until(
          () =>
            /No group/.test(chip()?.getAttribute('aria-label') ?? '') &&
            !localStorage.getItem('session-tab-layout')?.includes('"groups":[{'),
          4000
        ),
        `${newId ?? 'no id'}; chip ${Boolean(chip())}; layout ${localStorage.getItem('session-tab-layout')}`
      )
      await ctx.goTo('sessions')
    }
  }
}

export function resumeFromNewSessionBox(h: Harness): Section {
  const { setText, ctx, check } = h
  // ---- Ticket panel fields ----
  // ---- dbt lineage ----
  // After Status dots: opening the Errored session here acknowledges its
  // error, and that section needs it still showing.
  // ---- New session box: a branch whose worktree is already there ----
  return {
    name: 'Resume from the New session box',
    run: async () => {
      type Project = { id: string; name: string }
      type Created = { ok: boolean; error?: string; record?: { id: string } }
      const projects = await api.invoke<Project[]>('projects:list')
      const project = projects.find((p) => p.id !== 'general')
      const run = Date.now().toString(36)
      const branchName = `again-${run}`
      const title = `again ${run}`
      const made = await api.invoke<Created>('sessions:create', {
        creationId: crypto.randomUUID(),
        projectId: project?.id ?? 'fixture-project',
        branch: branchName,
        basedOn: 'new',
        title
      })
      const id = made.record?.id ?? ''
      await check('a session to come back to', made.ok && Boolean(id), made.error ?? '')
      try {
        await ctx.goTo('composer')
        await wait(600)
        if (project && !/fixture/.test($('.home-project-chip')?.textContent ?? '')) {
          await click($('.home-add-project-pill'))
          await until(() => Boolean(byText('.home-composer-popover-item', project.name)))
          await click(byText('.home-composer-popover-item', project.name))
        }
        await until(() => Boolean(byText('.home-composer .cr-segmented button', 'New worktree')))
        const worktreeOption = byText('.home-composer .cr-segmented button', 'New worktree')
        if (worktreeOption?.getAttribute('aria-selected') !== 'true') await click(worktreeOption)
        await until(() => Boolean($('.home-branch-input')))
        setText($<HTMLInputElement>('.home-branch-input'), branchName)
        setText($<HTMLTextAreaElement>('.home-composer-input'), 'Carry on from here')
        await settle()
        await click($('.home-composer-start button'))
        const resume = (): HTMLElement | null =>
          byText('.home-composer-existing button', 'Resume that session') ?? null
        await check(
          'a branch whose worktree is already there says so, and offers its session',
          (await until(() => Boolean(resume()), 6000)) &&
            /already exists, from an earlier session/.test(
              $('.home-composer-error')?.textContent ?? ''
            ),
          $('.home-composer-error')?.textContent ?? 'no message'
        )
        setText($<HTMLInputElement>('.home-branch-input'), `${branchName}-x`)
        await settle()
        await check('typing another branch takes the offer away', !resume())
        setText($<HTMLInputElement>('.home-branch-input'), branchName)
        await settle()
        // A session can't be restarted within 5s of starting (TRANSITION_GUARD_MS
        // in exec/claude.ts), and this one was made moments ago.
        await wait(5500)
        await click(resume())
        await check(
          'Resume opens that session',
          await until(() => ($('.session-detail-header')?.textContent ?? '').includes(title), 8000),
          $('.session-detail-header')?.textContent?.slice(0, 80) ??
            `no session open; ${$('.home-composer-error')?.textContent ?? 'no error shown'}`
        )
        await check(
          'the box is cleared once it has gone',
          ($<HTMLTextAreaElement>('.home-composer-input')?.value ?? '') === ''
        )

        // A suggested name (a ticket's) whose worktree is taken moves on to a free one.
        window.dispatchEvent(
          new CustomEvent('cr:dev-compose-seed', {
            detail: { prompt: 'Seeded', branch: branchName, title: 'Seeded', jiraProject: '' }
          })
        )
        await until(() => Boolean($('.home-branch-input')), 4000)
        if (project && !/fixture/.test($('.home-project-chip')?.textContent ?? '')) {
          await click($('.home-add-project-pill'))
          await until(() => Boolean(byText('.home-composer-popover-item', project.name)))
          await click(byText('.home-composer-popover-item', project.name))
        }
        const wt = byText('.home-composer .cr-segmented button', 'New worktree')
        if (wt?.getAttribute('aria-selected') !== 'true') await click(wt)
        await check(
          'a suggested branch whose worktree is taken becomes the next free name, and says so',
          await until(
            () =>
              $<HTMLInputElement>('.home-branch-input')?.value === `${branchName}-2` &&
              ($('[data-composer-taken]')?.textContent ?? '').includes(branchName),
            5000
          ),
          `${$<HTMLInputElement>('.home-branch-input')?.value} / ${$('[data-composer-taken]')?.textContent ?? 'no note'}`
        )
        await check(
          'it still offers the earlier session',
          Boolean(byText('[data-composer-taken] button', 'Resume that session'))
        )
        await key('Escape')
        await until(() => !$('.home-branch-input'), 3000)
      } finally {
        if ($('.session-detail-header [aria-label^="Close tab"]'))
          await click($('.session-detail-header [aria-label^="Close tab"]'))
        if (id)
          await api.invoke('sessions:delete', id, { removeWorktree: true, discardChanges: true })
        await ctx.refreshSessions()
      }
    }
  }
}
