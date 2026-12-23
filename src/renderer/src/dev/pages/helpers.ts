// Shared by every page-check area: input, waiting, querying, and the context the
// app hands to the run.

import { isMac } from '../../lib/platform'
import type { LabelId } from '../../theme/themes'

export type Api = { invoke: <T>(channel: string, ...args: unknown[]) => Promise<T> }
export const api = (window as unknown as { api: Api }).api

export const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
export const log = (message: string): Promise<void> => api.invoke('dev:log', message)
export type Modifier = 'meta' | 'shift' | 'alt' | 'control'
/**
 * Checks press the Mac's keys. On Linux ⌘ becomes Ctrl, with Shift too while the
 * terminal has the keyboard, as a person there would press it.
 */
export const input = (event: Record<string, unknown>): Promise<void> => {
  const mods = (event.modifiers ?? []) as Modifier[]
  if (!isMac && event.keyCode === 'Meta') event = { ...event, keyCode: 'Control' }
  if (isMac || !mods.includes('meta')) return api.invoke('dev:input', event)
  const digit = /^[0-9,]$/.test(String(event.keyCode ?? ''))
  const shell = 'keyCode' in event && !digit && document.activeElement?.closest('.xterm')
  return api.invoke('dev:input', {
    ...event,
    modifiers: [
      ...new Set([...mods.map((m) => (m === 'meta' ? 'control' : m)), ...(shell ? ['shift'] : [])])
    ]
  })
}

export async function click(
  el: Element | null | undefined,
  modifiers: Modifier[] = []
): Promise<boolean> {
  if (!el) return false
  // A control that only shows while you point at its card or row: point at
  // that first, as a person would, so the control is there to click.
  if (el.getBoundingClientRect().width === 0) {
    const host = el.closest<HTMLElement>('.session-card, .sessions-row')
    if (host) {
      host.scrollIntoView({ block: 'center' })
      const h = host.getBoundingClientRect()
      await input({ type: 'mouseMove', x: Math.round(h.left + 24), y: Math.round(h.top + 24) })
      await settle()
    }
  }
  // Real input lands where the pointer is: bring the target on screen first
  // (a tall panel puts its lower controls below the fold).
  // Only wait for a scroll that actually happened.
  const before = el.getBoundingClientRect()
  const inView =
    before.top >= 0 &&
    before.bottom <= window.innerHeight &&
    before.left >= 0 &&
    before.right <= window.innerWidth
  if (!inView) {
    el.scrollIntoView({ block: 'center', inline: 'center' })
    await wait(100)
  }
  const r = el.getBoundingClientRect()
  // Past the leading controls a wide row starts with (the pick check, then
  // priority), onto its key and title; the middle of anything narrower.
  const x = Math.round(r.left + Math.min(r.width / 2, 120))
  const y = Math.round(r.top + r.height / 2)
  await input({ type: 'mouseMove', x, y, modifiers })
  await input({ type: 'mouseDown', x, y, button: 'left', clickCount: 1, modifiers })
  await input({ type: 'mouseUp', x, y, button: 'left', clickCount: 1, modifiers })
  // Wait until the browser has handled the click and painted it; anything
  // slower (a Jira write, a dialog opening) is awaited with until() where it's checked.
  await settle()
  return true
}

/**
 * Buttons inside `root` whose label doesn't fit them: wider or taller than
 * their own box. Returns their labels, so a failure names them.
 */
/** The project page remembers its pane per project; checks that open one start on Overview. */
export function resetProjectPane(): void {
  for (const k of Object.keys(localStorage)) {
    if (k.startsWith('cr:project-pane:')) localStorage.setItem(k, '"overview"')
  }
}

export function spills(root: Element | null): string[] {
  if (!root) return []
  return [...root.querySelectorAll<HTMLElement>('button, .cr-button')]
    .filter((b) => b.offsetParent !== null)
    .filter((b) => b.scrollWidth > b.clientWidth + 1 || b.scrollHeight > b.clientHeight + 1)
    .map((b) => (b.textContent ?? b.getAttribute('aria-label') ?? '').trim())
}

export async function key(keyCode: string, modifiers: Modifier[] = []): Promise<void> {
  await input({ type: 'keyDown', keyCode, modifiers })
  await input({ type: 'keyUp', keyCode, modifiers })
  await settle()
}

export async function typeText(text: string): Promise<void> {
  for (const ch of text) {
    await input({ type: 'keyDown', keyCode: ch })
    await input({ type: 'char', keyCode: ch })
    await input({ type: 'keyUp', keyCode: ch })
  }
  await settle()
}

/**
 * Waits until the browser has handled the last input and painted it: two
 * animation frames (the first runs before the next paint, the second after
 * it), then a task so React's queued work has run. The 500ms cap stops a
 * hidden window, which may not draw frames, from hanging the run.
 */
export async function settle(): Promise<void> {
  const frames = new Promise<void>((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
  )
  await Promise.race([frames, wait(500)])
  await wait(0)
}

/** Polls until `cond` holds (or the time runs out) — for UI that settles on its own clock. */
export async function until(cond: () => boolean, ms = 2000): Promise<boolean> {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (cond()) return true
    await wait(100)
  }
  return cond()
}

export const $ = <T extends Element = HTMLElement>(sel: string): T | null =>
  document.querySelector<T>(sel)
export const $$ = <T extends Element = HTMLElement>(sel: string): T[] => [
  ...document.querySelectorAll<T>(sel)
]
export const byText = (sel: string, text: string): HTMLElement | undefined =>
  $$<HTMLElement>(sel).find((el) => el.textContent?.trim().startsWith(text))

/** Settings shows one section at a time: opens the one a check reads from. */
export async function openSettingsSection(name: string): Promise<void> {
  await click(
    $$<HTMLElement>('nav[aria-label="Settings sections"] .projects-rail-item').find(
      (el) => el.textContent?.trim() === name
    )
  )
  await until(() => $('.settings-page-title')?.textContent === name)
}

/** The title bar's … menu: opens it and picks an item by its label. */
export async function pickFromTitleMenu(label: string): Promise<boolean> {
  await click($('.app-titlebar-menu-button'))
  await until(() => $$('.app-titlebar-menu-item').length > 0, 2000)
  const item = $$('.app-titlebar-menu-item').find(
    (b) => b.querySelector('span')?.textContent?.trim() === label
  )
  if (!item) {
    await key('Escape')
    return false
  }
  await click(item)
  return true
}

export type Section = { name: string; run: () => Promise<void> }

export interface PagesCheckContext {
  goTo: (
    view:
      'home' | 'composer' | 'sessions' | 'backlog' | 'settings' | 'artifacts' | 'chief' | 'queue'
  ) => Promise<void>
  /** Opens the Inbox tray over the current screen. */
  openInbox: () => Promise<void>
  openFirstSession: () => Promise<void>
  /** Opens these sessions as tabs in one tab group (none clears every group and tab). */
  groupSessions: (keys: string[], name: string, colour: LabelId) => Promise<void>
  /** Makes the current screen throw, to check the error catcher. */
  crashScreen: () => Promise<void>
  /** Reload the session list, as the app does after its own rename. */
  refreshSessions: () => Promise<void>
}

// Serial sections that read window focus take it first: another app (or a
// closing shard window) can hold it, and macOS won't hand it over unasked.
export async function takeFocus(): Promise<void> {
  for (let i = 0; i < 3 && !document.hasFocus(); i++) {
    await api.invoke('dev:window', 'restore')
    await until(() => document.hasFocus(), 2000)
  }
}

/** Waits until an element has stopped moving, so a click lands on it and not on what slid under the pointer. */
export async function stopped(find: () => Element | null | undefined): Promise<void> {
  const at = (): string => {
    const r = find()?.getBoundingClientRect()
    return r ? `${r.left},${r.top}` : 'missing'
  }
  for (let was = '', n = 0; n < 20 && was !== at(); n++) {
    was = at()
    await wait(300)
  }
}

/** Opens a project from the list. The sidebar slides the cards along as it opens or closes. */
export async function clickProject(name: string): Promise<void> {
  const card = (): HTMLElement | undefined => byText('.project-row-name', name)
  await until(() => Boolean(card()), 4000)
  await stopped(card)
  await click(card())
}
