import type { BrowserWindow } from 'electron'
import { log } from './log'

// A fresh install sometimes opened to nothing: the app ran, but the window's
// page never finished loading, so the window (shown on ready-to-show) never
// appeared, and nothing said why. This logs each step of the first load, so
// the next time it happens the log says where it stopped, and it recovers:
// a reload after RELOAD_MS, then the window shown anyway after SHOW_MS.

const RELOAD_MS = 15_000
const SHOW_MS = 30_000

export function watchFirstLoad(
  win: BrowserWindow,
  opts: { recover: boolean; onShown?: () => void }
): void {
  const started = Date.now()
  const wc = win.webContents
  let stage = 'created'
  let shown = false
  const step = (name: string, meta: Record<string, unknown> = {}): void => {
    stage = name
    log.info(`window: ${name}`, { ms: Date.now() - started, ...meta })
  }

  wc.once('did-start-loading', () => step('loading'))
  wc.once('dom-ready', () => step('page ready'))
  wc.once('did-finish-load', () => step('loaded'))
  win.once('ready-to-show', () => {
    shown = true
    step('shown')
    opts.onShown?.()
  })
  wc.on('did-fail-load', (_e, code, description, url, isMainFrame) => {
    if (isMainFrame) log.error('window: load failed', { code, description, url, stage })
  })
  win.on('unresponsive', () => log.warn('window: page not responding', { stage }))
  win.on('responsive', () => log.info('window: page responding again', { stage }))

  if (!opts.recover) return
  const reload = setTimeout(() => {
    if (shown || win.isDestroyed()) return
    log.warn('window: not shown yet, reloading the page', { stage, ms: Date.now() - started })
    wc.reloadIgnoringCache()
  }, RELOAD_MS)
  const show = setTimeout(() => {
    if (shown || win.isDestroyed()) return
    // Better a window you can see (and reload with ⌘R) than none at all.
    log.error('window: still not shown, showing it anyway', { stage, ms: Date.now() - started })
    shown = true
    win.show()
    opts.onShown?.()
  }, SHOW_MS)
  win.once('closed', () => {
    clearTimeout(reload)
    clearTimeout(show)
  })
}
