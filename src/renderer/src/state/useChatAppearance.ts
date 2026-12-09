import { useEffect } from 'react'
import { getAppSettings, onSettingsChanged } from '../api'
import type {
  AppSettings,
  ChatFont,
  ChatSpacing,
  ChatWidth,
  ChatYouStyle
} from '../../../main/store/types'

// The chat view's type and spacing (Settings › Appearance › Chat), as CSS
// variables on <html> that chat-view.css reads. Absent settings leave the
// stylesheet's own defaults, which are the look from before these settings.

export const CHAT_FONTS: Array<{ value: ChatFont; label: string; stack: string }> = [
  { value: 'system', label: 'System', stack: 'var(--font-ui)' },
  { value: 'inter', label: 'Inter', stack: "'Inter Variable', var(--font-ui)" },
  { value: 'serif', label: 'Serif', stack: "'Source Serif 4 Variable', Georgia, serif" },
  { value: 'mono', label: 'Mono', stack: 'var(--font-mono)' }
]

export const CHAT_TEXT_SIZES = [13, 14, 15, 16, 17] as const

export const CHAT_SPACINGS: Array<{
  value: ChatSpacing
  label: string
  line: number
  gap: number
}> = [
  { value: 'compact', label: 'Compact', line: 1.45, gap: 10 },
  { value: 'comfortable', label: 'Comfortable', line: 1.55, gap: 16 },
  { value: 'roomy', label: 'Roomy', line: 1.7, gap: 28 }
]

export const CHAT_WIDTHS: Array<{ value: ChatWidth; label: string; px: number | null }> = [
  { value: 'narrow', label: 'Narrow', px: 640 },
  { value: 'medium', label: 'Medium', px: 744 },
  { value: 'wide', label: 'Wide', px: 960 },
  // Wider than any window: the column's sides fall back to their 8px.
  { value: 'full', label: 'Full', px: null }
]

export const CHAT_YOU_STYLES: Array<{ value: ChatYouStyle; label: string }> = [
  { value: 'bubble', label: 'Bubble' },
  { value: 'line', label: 'Line' }
]

export const CHAT_DEFAULTS = {
  chatFont: 'system' as ChatFont,
  chatTextSize: 14,
  chatSpacing: 'comfortable' as ChatSpacing,
  chatWidth: 'medium' as ChatWidth,
  chatYouStyle: 'bubble' as ChatYouStyle
}

export function applyChatAppearance(s: Partial<AppSettings>): void {
  const root = document.documentElement
  const set = (name: string, value: string | null): void => {
    if (value === null) root.style.removeProperty(name)
    else root.style.setProperty(name, value)
  }
  const font = CHAT_FONTS.find((f) => f.value === s.chatFont)
  set('--chat-font', font ? font.stack : null)
  const size = s.chatTextSize
  set('--chat-size', typeof size === 'number' && size >= 10 && size <= 24 ? `${size}px` : null)
  const spacing = CHAT_SPACINGS.find((x) => x.value === s.chatSpacing)
  set('--chat-line', spacing ? String(spacing.line) : null)
  set('--chat-gap', spacing ? `${spacing.gap}px` : null)
  const width = CHAT_WIDTHS.find((w) => w.value === s.chatWidth)
  set('--chat-column', width ? (width.px === null ? '100vw' : `${width.px}px`) : null)
  if (s.chatYouStyle === 'line') root.setAttribute('data-chat-you', 'line')
  else root.removeAttribute('data-chat-you')
}

/** Keeps <html>'s chat variables in step with the saved settings. */
export function useChatAppearance(): void {
  useEffect(() => {
    let cancelled = false
    void getAppSettings().then((s) => {
      if (!cancelled) applyChatAppearance(s)
    })
    const off = onSettingsChanged(applyChatAppearance)
    return () => {
      cancelled = true
      off()
    }
  }, [])
}
