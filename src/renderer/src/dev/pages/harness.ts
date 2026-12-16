// The state and shortcuts the sections share: the pass/fail counter, and small
// helpers over Backlog rows, menus, drag and drop. One per run, built from the
// context the app hands in.

import { failureSnapshot } from '../failureSnapshot'
import { $, $$, byText, click, key, log, until, wait, type PagesCheckContext } from './helpers'

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type
function build(ctx: PagesCheckContext) {
  let passed = 0
  let failed = 0
  const check = async (name: string, ok: boolean, detail = ''): Promise<void> => {
    if (ok) passed++
    else failed++
    const where = ok ? '' : ` [${failureSnapshot()}]`
    await log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}${where}`)
  }
  const counts = (): { passed: number; failed: number } => ({ passed, failed })

  const rows = (): HTMLElement[] => $$('.backlog-row')

  const row = (key: string): HTMLElement | undefined => rows().find((r) => r.dataset.issue === key)

  // Dropdowns are the app's own (components/Select): open one and click the
  // option, as you would.
  const setSelect = async (el: HTMLElement | null, value: string): Promise<void> => {
    if (!el) return
    el.click()
    await until(() => Boolean($('.backlog-picker [role="option"]')), 1500)
    $$<HTMLElement>('.backlog-picker [role="option"]')
      .find((o) => o.dataset.value === value)
      ?.click()
    await wait(50)
  }

  // What a dropdown offers: open it, read its options, close it again.
  const selectValues = async (el: HTMLElement | null): Promise<string[]> => {
    if (!el) return []
    el.click()
    await until(() => Boolean($('.backlog-picker [role="option"]')), 1500)
    const values = $$<HTMLElement>('.backlog-picker [role="option"]').map(
      (o) => o.dataset.value ?? ''
    )
    await key('Escape')
    return values
  }

  // The description editor is formatted text, not a textarea: set its paragraphs
  // (blank line between) and let it report the edit as typing would.
  const setDescriptionText = (text: string): void => {
    const el = $<HTMLElement>('.backlog-drawer .wiki-editable')
    if (!el) return
    const esc = (t: string): string => t.replace(/&/g, '&amp;').replace(/</g, '&lt;')
    el.innerHTML = text
      .split('\n\n')
      .map((t) => `<p>${esc(t)}</p>`)
      .join('')
    el.dispatchEvent(new Event('input', { bubbles: true }))
  }

  const setText = (el: HTMLTextAreaElement | HTMLInputElement | null, value: string): void => {
    if (!el) return
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement : HTMLInputElement
    Object.getOwnPropertyDescriptor(proto.prototype, 'value')!.set!.call(el, value)
    el.dispatchEvent(new Event('input', { bubbles: true }))
  }

  // Home keeps Recent sessions and Your tickets folded under the notes: open
  // them, as a person would, before reading a card.
  const openRecent = async (): Promise<void> => {
    await ctx.goTo('home')
    await until(() => Boolean($('.day-recent')), 3000)
    if (!$('.day-recent .cr-disclosure-body')) await click($('.day-recent .cr-disclosure-header'))
    await until(() => Boolean($('.day-recent .cr-disclosure-body')), 2000)
    await wait(300)
  }

  // Group: one menu, up to two picks in order.
  const groupBy = async (...want: string[]): Promise<void> => {
    await click($('.backlog-menu-button[aria-label^="Display"]'))
    const items = (): HTMLElement[] => $$('.backlog-display-menu [role="menuitemcheckbox"]')
    const name = (el: HTMLElement): string => (el.textContent ?? '').replace(/\d/g, '').trim()
    const item = (n: string): HTMLElement | undefined => items().find((el) => name(el) === n)
    const isOn = (n: string): boolean => item(n)?.getAttribute('aria-checked') === 'true'
    if (!isOn(want[0])) await click(item(want[0]))
    for (const el of items()) {
      if (name(el) !== want[0] && el.getAttribute('aria-checked') === 'true') await click(el)
    }
    if (want[1]) await click(item(want[1]))
    await key('Escape')
  }

  // Cycle lives in the Filter menu now.
  // Just this cycle: cycles are checkboxes that combine, so clear first
  // ("All open"), then tick the one.
  const cycleFilter = async (option: string): Promise<void> => {
    await click($('.backlog-menu-button[aria-label^="Filter"]'))
    await click(byText('.backlog-filter-menu [role="menuitemradio"]', 'All open'))
    if (option !== 'All open') {
      await click(
        $$<HTMLElement>('.backlog-filter-menu [role="menuitemcheckbox"]').find(
          (b) => b.textContent?.trim() === option
        )
      )
    }
    await key('Escape')
  }

  const sub = (epic: string, status: string): HTMLElement | null =>
    $(`.backlog-group[data-lane="${epic}"] .backlog-subgroup[data-lane="${status}"]`)

  // Right-click menu
  const menuOn = async (keyName: string): Promise<void> => {
    const r = row(keyName)!.getBoundingClientRect()
    row(keyName)!.dispatchEvent(
      new MouseEvent('contextmenu', {
        bubbles: true,
        cancelable: true,
        clientX: r.left + 200,
        clientY: r.top + 10
      })
    )
    await wait(300)
  }

  const drawer = (): HTMLElement | null => $('.backlog-drawer')

  // Blocked by / Blocking: shown from both ends, and editable.
  const blockRow = (side: 'blockedBy' | 'blocking', key: string): HTMLElement | null =>
    $(`.backlog-drawer [data-blocks="${side}"] [data-block="${key}"]`)

  // Drops into groups: an epic becomes the parent, a cycle group sets the cycle.
  const drag = async (
    el: Element | null | undefined,
    onto: () => Element | null
  ): Promise<void> => {
    const data = new DataTransfer()
    el?.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: data }))
    await wait(200)
    const target = onto()
    target?.dispatchEvent(
      new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: data })
    )
    target?.dispatchEvent(
      new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: data })
    )
    el?.dispatchEvent(new DragEvent('dragend', { bubbles: true, dataTransfer: data }))
    await wait(500)
  }

  // Several at once: the hover check picks (as on Sessions), the bar changes
  // them all. ⌘-click opens a ticket instead, as it does on Sessions.
  const pick = (k: string): Promise<boolean> => click(row(k)?.querySelector('.backlog-row-pick'))

  const termText = (): number => ($('.xterm-rows')?.textContent ?? '').replace(/\s/g, '').length

  const group = (lane: string): HTMLElement | null => $(`.backlog-group[data-lane="${lane}"]`)

  const inGroup = (lane: string, key: string): boolean =>
    Boolean(group(lane)?.querySelector(`[data-issue="${key}"]`))

  const dragTo = async (key: string, lane: string): Promise<void> => {
    const data = new DataTransfer()
    const el = $(`.backlog-row[data-issue="${key}"]`)
    el?.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: data }))
    await wait(200)
    const onto = group(lane)
    onto?.dispatchEvent(
      new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: data })
    )
    onto?.dispatchEvent(
      new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: data })
    )
    el?.dispatchEvent(new DragEvent('dragend', { bubbles: true, dataTransfer: data }))
    await wait(500)
  }

  const refreshTickets = async (): Promise<void> => {
    await click($('.backlog button[aria-label="More"]'))
    await click(byText('.backlog-menu .cr-popover-item', 'Refresh from Jira'))
    await wait(600)
  }

  const donePlanning = async (): Promise<void> => {
    await click(byText('.planning-bar button', 'Done planning'))
    await until(() => !$('.planning-bar'))
  }

  const capacityRows = (): HTMLElement[] => $$('[data-cycle-strip="next"] .cycle-plan-capacity-row')

  const noEstimate = (): number =>
    Number(
      /(\d+) without an estimate/.exec($('[data-cycle-strip="next"]')?.textContent ?? '')?.[1] ?? 0
    )

  // Opens the named session by its row title, not "whichever session is
  // first" (openFirstSession's order isn't guaranteed to match the fixture
  // record a check needs — see the Ship and hand-off notes below).
  const openSessionByTitle = async (title: string): Promise<void> => {
    await ctx.goTo('sessions')
    await wait(600)
    const row = byText('.sessions-row-title', title)?.closest<HTMLElement>('.sessions-row')
    await click(row)
    await wait(900)
  }

  return {
    ctx,
    check,
    counts,
    rows,
    row,
    setSelect,
    selectValues,
    setDescriptionText,
    setText,
    openRecent,
    groupBy,
    cycleFilter,
    sub,
    menuOn,
    drawer,
    blockRow,
    drag,
    pick,
    termText,
    group,
    inGroup,
    dragTo,
    refreshTickets,
    donePlanning,
    capacityRows,
    noEstimate,
    openSessionByTitle
  }
}

export type Harness = ReturnType<typeof build>
export const createHarness = build
