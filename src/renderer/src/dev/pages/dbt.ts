// Page checks: dbt.

import { api, wait, click, key, until, byText, $, $$, type Section } from './helpers'
import type { Harness } from './harness'

export function dbtLineage(h: Harness): Section {
  const { setText, openSessionByTitle, check } = h
  return {
    name: 'dbt lineage',
    run: async () => {
      // A session whose worktree isn't a dbt project shows nothing dbt.
      await openSessionByTitle('Working session')
      await until(() => Boolean($('.session-detail-header')), 6000)
      await wait(1500)
      await check('no Lineage button outside a dbt project', !$('[data-lineage-toggle]'))

      // The errored session's worktree is a dbt project (build-fixture.ts).
      await openSessionByTitle('Errored session')
      await check(
        'a dbt session shows the Lineage button',
        await until(() => Boolean($('[data-lineage-toggle]')), 8000)
      )
      await click($('[data-lineage-toggle]'))
      const panel = (): HTMLElement | null => $('[data-dbt-panel]')
      await check('the button opens the lineage panel', await until(() => Boolean(panel()), 3000))
      await check(
        'the panel counts the models the branch changed',
        /4 models changed on this branch/.test(panel()?.textContent ?? ''),
        panel()?.querySelector('.dbt-panel-sub')?.textContent ?? ''
      )
      const rowNames = (): string[] =>
        $$('[data-dbt-panel] .dbt-row').map((r) => r.dataset.dbtModel ?? '')
      await check(
        'it starts on the first changed model, with what it reads from and what reads from it',
        rowNames().join(',') === 'stg_customers,stg_orders,orders,orders_monthly' &&
          $('[data-dbt-panel] .dbt-row[data-current]')?.dataset.dbtModel === 'orders',
        rowNames().join(',')
      )

      const levelIds = (): string =>
        $$('[data-dbt-panel] .dbt-level')
          .map((l) => l.dataset.dbtLevel ?? '')
          .join(',')
      await check(
        'models sit in level groups around the model, each with a heading',
        levelIds() === '-1,0,1' &&
          /1 level up/.test($('[data-dbt-panel] [data-dbt-level="-1"]')?.textContent ?? '') &&
          /1 level down/.test($('[data-dbt-panel] [data-dbt-level="1"]')?.textContent ?? ''),
        levelIds()
      )
      const moreUp = (): HTMLElement | null => $('[data-dbt-panel] [data-dbt-more="up"]')
      await check(
        'it says how many levels up are hidden',
        /1 more level up/.test(moreUp()?.textContent ?? ''),
        moreUp()?.textContent ?? 'no more-levels line'
      )
      await click(moreUp())
      await check(
        'showing more draws the sources two levels up, and the line goes',
        await until(
          () =>
            levelIds() === '-2,-1,0,1' &&
            Boolean(
              $('[data-dbt-panel] [data-dbt-level="-2"] .dbt-row[data-dbt-model="shop.orders"]')
            ) &&
            !moreUp(),
          2000
        ),
        levelIds()
      )
      await click(byText('[data-dbt-panel] [aria-label="Levels upstream"] button', '1'))
      await check(
        'Up 1 goes back to one level',
        await until(() => levelIds() === '-1,0,1', 2000),
        levelIds()
      )

      // Run: the fixture's command prints dbt's own lines in the session's
      // dbt window, and the panel reads the result back.
      const input = $<HTMLInputElement>('[data-dbt-panel] .dbt-run-input')
      await check(
        'the run command is filled in for the model',
        /dev\.orders/.test(input?.value ?? '') && !/\{model\}/.test(input?.value ?? ''),
        input?.value ?? 'no input'
      )
      await click(byText('[data-dbt-panel] .dbt-run-row button', 'Run'))
      await check(
        'Run runs it and reports that it passed',
        await until(() => Boolean($('[data-dbt-panel] .dbt-run-last .dbt-state--passed')), 20000),
        $('[data-dbt-panel] .dbt-run-last')?.textContent ?? 'no result line'
      )
      await check(
        'the model shows its result in the list',
        /Passed/.test($('[data-dbt-panel] .dbt-row[data-dbt-model="orders"]')?.textContent ?? '')
      )
      await click(byText('[data-dbt-panel] .dbt-run-last .dbt-link', 'Show output'))
      await check(
        'Show output shows the run',
        await until(
          () => /PASS=1/.test($('[data-dbt-panel] .dbt-run-output')?.textContent ?? ''),
          4000
        )
      )
      // The list keeps its rows with the output open.
      const firstRow = $('[data-dbt-panel] .dbt-row')?.getBoundingClientRect()
      const foot = $('[data-dbt-panel] .dbt-panel-foot')?.getBoundingClientRect()
      await check(
        'the output leaves the model list on screen',
        Boolean(firstRow && foot && firstRow.bottom <= foot.top && firstRow.height > 0),
        `row ${firstRow?.top}-${firstRow?.bottom}, foot from ${foot?.top}`
      )
      await click(byText('[data-dbt-panel] .dbt-run-last .dbt-link', 'Hide output'))
      setText(
        $<HTMLInputElement>('[data-dbt-panel] .dbt-run-input'),
        'dbt build -s +orders --target dev'
      )
      await wait(200)
      await check(
        'editing the command offers to keep it for every model',
        Boolean(byText('[data-dbt-panel] .dbt-link', 'Make this the default for every model'))
      )

      // Picking another model from the list moves the panel onto it.
      await click($('[data-dbt-panel] .dbt-row[data-dbt-model="stg_orders"] .dbt-row-main'))
      await check(
        'clicking a model in the list centres the panel on it',
        await until(
          () => $('[data-dbt-panel] .dbt-row[data-current]')?.dataset.dbtModel === 'stg_orders',
          2000
        )
      )

      // Full screen: the graph, with hidden parents a click away.
      await click($('[data-dbt-panel] button[aria-label="Full screen"]'))
      const nodes = (): string[] =>
        $$('[data-dbt-full] .dbt-node').map((n) => n.dataset.dbtNode ?? '')
      await check('full screen opens', await until(() => nodes().length > 0, 3000))
      await check(
        'it draws two levels each way by default',
        nodes().sort().join(',') === 'orders,orders_monthly,shop.orders,stg_orders',
        nodes().sort().join(',')
      )
      await click(
        byText('[data-dbt-full] [aria-label="Levels downstream"] .cr-segmented__option', '1')
      )
      await check(
        'fewer levels downstream hides the further model and offers it as +1',
        (await until(() => !nodes().includes('orders_monthly'), 2000)) &&
          Boolean($('[data-dbt-full] .dbt-node[data-dbt-node="orders"] .dbt-node-more--down')),
        nodes().join(',')
      )
      await click($('[data-dbt-full] .dbt-node[data-dbt-node="orders"] .dbt-node-more--up'))
      await check(
        "a model's +N opens its hidden parents",
        await until(() => nodes().includes('stg_customers'), 2000),
        nodes().join(',')
      )
      await check(
        'the selected model has its run bar',
        Boolean($('[data-dbt-full] [data-dbt-detail] .dbt-run-input'))
      )
      // Lines: quiet until you rest on a model, then its own line lights up.
      const fullNode = (name: string): HTMLElement | null =>
        $(`[data-dbt-full] .dbt-node[data-dbt-node="${name}"] .dbt-node-main`)
      const canvas = $('[data-dbt-full] .dbt-full-canvas')!.getBoundingClientRect()
      await api.invoke('dev:input', {
        type: 'mouseMove',
        x: Math.round(canvas.right - 80),
        y: Math.round(canvas.top + 20)
      })
      await check(
        'with the focus picked and the pointer on empty canvas, no line is lit',
        await until(() => !$('[data-dbt-full] .dbt-edge--on'), 2000)
      )
      const sc = fullNode('stg_customers')!.getBoundingClientRect()
      await api.invoke('dev:input', {
        type: 'mouseMove',
        x: Math.round(sc.left + sc.width / 2),
        y: Math.round(sc.top + sc.height / 2)
      })
      await check(
        'resting on a model lights its line and fades the rest',
        (await until(() => $$('[data-dbt-full] .dbt-edge--on').length === 1, 2000)) &&
          $$('[data-dbt-full] .dbt-edge--dim').length > 0,
        `${$$('[data-dbt-full] .dbt-edge--on').length} lit`
      )
      // Drag a model 120px down: it moves with the pointer and stays where it's dropped.
      const before = fullNode('stg_customers')!.getBoundingClientRect()
      const seen: string[] = []
      const dragEl = fullNode('stg_customers')
      for (const t of [
        'pointerdown',
        'pointermove',
        'pointerup',
        'lostpointercapture',
        'pointercancel'
      ])
        fullNode('stg_customers')!.addEventListener(t, (e) =>
          seen.push(`${t}:${(e as PointerEvent).buttons}`)
        )
      const sx = Math.round(before.left + before.width / 2)
      const sy = Math.round(before.top + before.height / 2)
      await api.invoke('dev:input', {
        type: 'mouseDown',
        x: sx,
        y: sy,
        button: 'left',
        clickCount: 1
      })
      for (const step of [20, 60, 120])
        await api.invoke('dev:input', {
          type: 'mouseMove',
          x: sx,
          y: sy + step,
          button: 'left',
          modifiers: ['leftButtonDown']
        })
      await api.invoke('dev:input', {
        type: 'mouseUp',
        x: sx,
        y: sy + 120,
        button: 'left',
        clickCount: 1
      })
      const drop = (): number =>
        (fullNode('stg_customers')?.getBoundingClientRect().top ?? 0) - before.top
      await until(() => drop() > 80, 3000)
      await check(
        'a model can be dragged to a new place',
        drop() > 80,
        `moved ${Math.round(drop())}px; events ${seen.join(' ')}; same element ${fullNode('stg_customers') === dragEl}; nodes ${$$('[data-dbt-full] .dbt-node').length}`
      )
      await check(
        "dropping it doesn't also pick it",
        !/stg_customers/.test(
          $('[data-dbt-full] [data-dbt-detail] .dbt-hover-name')?.textContent ?? ''
        )
      )
      await key('Escape')
      await check('Esc closes full screen', await until(() => !$('[data-dbt-full]'), 2000))
      await check('the panel is still open behind it', Boolean(panel()))
      await click($('[data-dbt-panel] button[aria-label="Close lineage"]'))
      await check('the panel closes', await until(() => !panel(), 2000))

      // The chat: resting on a model's file shows its lineage card.
      await click(byText('.session-detail-actions .cr-segmented__option', 'Chat'))
      await until(() => Boolean($('[data-chat-work] .cr-chat-work-summary')), 6000)
      for (const w of $$('[data-chat-work]:not([data-open]) .cr-chat-work-summary')) await click(w)
      const link = (): HTMLElement | null => $('[data-dbt-model-link="orders"]')
      await check('the chat links the edited model', await until(() => Boolean(link()), 6000))
      const r = link()?.getBoundingClientRect()
      if (r) {
        link()?.scrollIntoView({ block: 'center' })
        const b = link()!.getBoundingClientRect()
        await api.invoke('dev:input', {
          type: 'mouseMove',
          x: Math.round(b.left + 8),
          y: Math.round(b.top + b.height / 2)
        })
      }
      await check(
        'resting on it shows its parents, children and Run',
        (await until(() => Boolean($('[data-dbt-hover]')), 3000)) &&
          /stg_orders/.test($('[data-dbt-hover]')?.textContent ?? '') &&
          /orders_monthly/.test($('[data-dbt-hover]')?.textContent ?? '') &&
          Boolean(byText('[data-dbt-hover] button', 'Run')),
        $('[data-dbt-hover]')?.textContent?.slice(0, 160) ?? 'no card'
      )
      await click(byText('[data-dbt-hover] .dbt-link', 'Show lineage'))
      await check(
        'Show lineage opens full screen on that model',
        await until(
          () => Boolean($('[data-dbt-full] .dbt-node[data-dbt-node="orders"][data-focus]')),
          3000
        )
      )
      await key('Escape')
      await until(() => !$('[data-dbt-full]'), 2000)
      await api.invoke('dev:input', { type: 'mouseMove', x: 5, y: 5 })
    }
  }
}
