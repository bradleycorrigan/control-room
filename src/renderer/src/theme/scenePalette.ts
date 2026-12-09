import { getTheme } from './themes'
import type { ScenePalette } from '../../../main/store/scene'

/** A theme's colours, for drawing a background in them: ready-made scenes,
 * and the colours Claude is given when it makes one. */
export function themePalette(themeId: string): ScenePalette {
  const t = getTheme(themeId)
  return {
    accent: t.accent,
    second: t.status.working,
    third: t.status.done,
    fourth: t.status.attention,
    text: t.text
  }
}
