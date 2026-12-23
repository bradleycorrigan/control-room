import { isMac } from '../lib/platform'
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { getAppSettings, onSettingsChanged, setAppSettings, type AppSettingsPatch } from '../api'
import {
  allThemes,
  buildCustomTheme,
  getTheme,
  defaultDarkThemeId,
  defaultLightThemeId,
  setCustomThemes
} from './themes'
import { themeBlock } from './themeCss'
import type { CustomThemeSpec } from '../../../main/store/types'
import { sanitizeScene, type BackdropScene } from '../../../main/store/scene'

// The draft in the theme editor, shown before it's saved, under its own id.
export const DRAFT_THEME_ID = 'custom-draft'

// The moving scene of the theme on screen, for the chat view's backdrop
// (components/Backdrop.tsx). Kept outside React state so the chat view can
// read it without the theme being passed down to it.
export interface ActiveBackdrop {
  scene: BackdropScene
  dim: number
  motion: boolean
}
let customSpecsById = new Map<string, CustomThemeSpec>()
let activeBackdrop: ActiveBackdrop | null = null
let activeThemeId = ''
const backdropListeners = new Set<() => void>()

function setActiveBackdrop(themeId: string): void {
  if (themeId !== activeThemeId) {
    activeThemeId = themeId
    for (const fn of backdropListeners) fn()
  }
  const spec = customSpecsById.get(themeId)
  const scene = spec ? sanitizeScene(spec.scene) : null
  const next = scene
    ? {
        scene,
        dim: Math.min(0.95, Math.max(0, spec?.backdropDim ?? 0.7)),
        motion: spec?.backdropMotion !== false
      }
    : null
  if (JSON.stringify(next) === JSON.stringify(activeBackdrop)) return
  activeBackdrop = next
  for (const fn of backdropListeners) fn()
}

const subscribe = (fn: () => void): (() => void) => {
  backdropListeners.add(fn)
  return () => backdropListeners.delete(fn)
}

/** The theme on screen right now, drafts and previews included. */
export function useActiveThemeId(): string {
  return useSyncExternalStore(subscribe, () => activeThemeId)
}

export function useActiveBackdrop(): ActiveBackdrop | null {
  return useSyncExternalStore(
    (fn) => {
      backdropListeners.add(fn)
      return () => backdropListeners.delete(fn)
    },
    () => activeBackdrop
  )
}

/** Writes the themes you made, and their pictures, into one <style>. The
 * built-ins' tokens are in tokens.css; these can't be, they change at runtime. */
function writeCustomThemeCss(specs: CustomThemeSpec[]): void {
  let el = document.getElementById('cr-custom-themes') as HTMLStyleElement | null
  if (!el) {
    el = document.createElement('style')
    el.id = 'cr-custom-themes'
    document.head.appendChild(el)
  }
  el.textContent = specs
    .map((spec) => {
      const css = themeBlock(buildCustomTheme(spec))
      // A moving scene is drawn by the chat view; the still picture only
      // when there's no scene.
      return spec.backdrop && !spec.scene ? `${css}\n${backdropCss(spec)}` : css
    })
    .join('\n\n')
}

/** The picture behind the chat, with the theme's page colour over it so the
 * words stay readable. Only data: URLs: the page's CSP allows nothing else. */
function backdropCss(spec: CustomThemeSpec): string {
  const url = spec.backdrop ?? ''
  if (!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(url)) return ''
  const dim = Math.round(Math.min(0.95, Math.max(0, spec.backdropDim ?? 0.7)) * 100)
  return [
    `:root[data-theme='${spec.id}'] .cr-chat::before {`,
    `  content: '';`,
    `  background-image: linear-gradient(color-mix(in srgb, var(--bg) ${dim}%, transparent), color-mix(in srgb, var(--bg) ${dim}%, transparent)), url('${url}');`,
    `}`
  ].join('\n')
}

// Applies the theme by stamping `data-theme` on <html> and redefining tokens
// under :root[data-theme="…"] in tokens.css — never per-component
// conditionals (plan 1.4). Also persists the choice and follows the OS light/
// dark setting when themeFollowsSystem is on.
//
// A plain hook rather than a Context provider: App.tsx is the only consumer
// today (it feeds the Settings screen's Appearance section), so a context
// would just add indirection. Revisit if a second consumer appears.

/** Linux draws the window's own buttons over our title bar: give them its colours. */
function paintWindowButtons(): void {
  if (isMac) return
  const probe = document.createElement('canvas').getContext('2d')
  const root = getComputedStyle(document.documentElement)
  // A canvas turns whatever the token holds into the plain hex main needs.
  const hex = (token: string): string => {
    if (!probe) return ''
    probe.fillStyle = root.getPropertyValue(token).trim()
    return probe.fillStyle
  }
  void window.api.invoke('window:frame', hex('--bg-frame'), hex('--text-muted'))
}

function applyTheme(id: string): void {
  const theme = getTheme(id)
  document.documentElement.setAttribute('data-theme', theme.id)
  // So the browser's own parts (scrollbars, date pickers, selects) match.
  document.documentElement.style.colorScheme = theme.isDark ? 'dark' : 'light'
  setActiveBackdrop(theme.id)
  paintWindowButtons()
}

export interface ThemeController {
  themeId: string
  themeFollowsSystem: boolean
  setTheme: (id: string) => void
  setFollowsSystem: (on: boolean) => void
  /** Shows a theme without saving it, for trying themes in the ⌘K list.
   * Null goes back to the saved one. */
  previewTheme: (id: string | null) => void
  /** Themes you made, in the order they were made. */
  customThemes: CustomThemeSpec[]
  /** Adds or replaces a theme you made, and switches to it. */
  saveCustomTheme: (spec: CustomThemeSpec) => void
  /** Removes a theme you made; if it was in use, goes back to the one it
   * started from. */
  deleteCustomTheme: (id: string) => void
  /** Shows the theme editor's unsaved draft. Null stops showing it. */
  previewDraftTheme: (spec: CustomThemeSpec | null) => void
}

export function useThemeProvider(): ThemeController {
  const [themeId, setThemeId] = useState<string>(defaultDarkThemeId)
  const [themeFollowsSystem, setThemeFollowsSystem] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const [previewId, setPreviewId] = useState<string | null>(null)
  const [customThemes, setCustomThemesState] = useState<CustomThemeSpec[]>([])
  const [draft, setDraft] = useState<CustomThemeSpec | null>(null)
  // True once the caller has explicitly picked a theme (a click in Settings,
  // or the dev shot tool). Guards against the async settings load — which
  // can resolve after an explicit pick made in the same tick as mount —
  // clobbering it back to the persisted value.
  const overridden = useRef(false)

  // Load persisted settings once at startup.
  useEffect(() => {
    let cancelled = false
    getAppSettings().then((settings) => {
      if (cancelled) return
      const custom = Array.isArray(settings.customThemes) ? settings.customThemes : []
      setCustomThemes(custom)
      setCustomThemesState(custom)
      if (!overridden.current) {
        setThemeId(settings.theme)
        setThemeFollowsSystem(settings.themeFollowsSystem)
      }
      setLoaded(true)
    })
    // Themes you made can change from elsewhere too (another window).
    const off = onSettingsChanged((settings) => {
      if (Array.isArray(settings.customThemes)) setCustomThemesState(settings.customThemes)
    })
    return () => {
      cancelled = true
      off()
    }
  }, [])

  // The themes you made, and the editor's draft, as CSS. Before the theme
  // effect below, so the tokens exist when data-theme names them.
  useEffect(() => {
    const specs = draft ? [...customThemes, { ...draft, id: DRAFT_THEME_ID }] : customThemes
    setCustomThemes(specs)
    customSpecsById = new Map(specs.map((spec) => [spec.id, spec]))
    writeCustomThemeCss(specs)
  }, [customThemes, draft])

  // Apply immediately whenever the resolved theme changes, and whenever the
  // OS light/dark setting flips while follow-system is on.
  useEffect(() => {
    if (!loaded) return

    const resolve = (): string => {
      if (!themeFollowsSystem) return themeId
      const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches
      return prefersDark ? defaultDarkThemeId : defaultLightThemeId
    }

    if (draft) {
      applyTheme(DRAFT_THEME_ID)
      return undefined
    }
    if (previewId) {
      applyTheme(previewId)
      return undefined
    }
    applyTheme(resolve())

    if (!themeFollowsSystem) return undefined

    const mql = window.matchMedia('(prefers-color-scheme: dark)')
    const onChange = (): void => applyTheme(resolve())
    mql.addEventListener('change', onChange)
    return () => mql.removeEventListener('change', onChange)
  }, [themeId, themeFollowsSystem, loaded, previewId, draft, customThemes])

  const setTheme = useCallback((id: string) => {
    if (!allThemes().some((t) => t.id === id)) return
    overridden.current = true
    setThemeId(id)
    const patch: AppSettingsPatch = { theme: id }
    setAppSettings(patch)
  }, [])

  const setFollowsSystem = useCallback((on: boolean) => {
    overridden.current = true
    setThemeFollowsSystem(on)
    const patch: AppSettingsPatch = { themeFollowsSystem: on }
    setAppSettings(patch)
  }, [])

  const previewTheme = useCallback((id: string | null) => {
    setPreviewId(id && allThemes().some((t) => t.id === id) ? id : null)
  }, [])

  const saveCustomTheme = useCallback(
    (spec: CustomThemeSpec) => {
      const next = customThemes.some((t) => t.id === spec.id)
        ? customThemes.map((t) => (t.id === spec.id ? spec : t))
        : [...customThemes, spec]
      setCustomThemes(next)
      setCustomThemesState(next)
      setDraft(null)
      overridden.current = true
      setThemeId(spec.id)
      setAppSettings({ customThemes: next, theme: spec.id })
    },
    [customThemes]
  )

  const deleteCustomTheme = useCallback(
    (id: string) => {
      const gone = customThemes.find((t) => t.id === id)
      const next = customThemes.filter((t) => t.id !== id)
      setCustomThemesState(next)
      const patch: AppSettingsPatch = { customThemes: next }
      if (gone && themeId === id) {
        const fallback = getTheme(gone.basedOn).id
        setThemeId(fallback)
        patch.theme = fallback
      }
      setAppSettings(patch)
    },
    [customThemes, themeId]
  )

  const previewDraftTheme = useCallback((spec: CustomThemeSpec | null) => {
    setDraft(spec)
  }, [])

  return {
    themeId,
    themeFollowsSystem,
    setTheme,
    setFollowsSystem,
    previewTheme,
    customThemes,
    saveCustomTheme,
    deleteCustomTheme,
    previewDraftTheme
  }
}
