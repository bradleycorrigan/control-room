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
    text: t.text,
    bg: t.bg
  }
}

/** What a moving background can be made of, in words for the describe boxes. */
export const SCENE_CAN_DRAW =
  'It can draw drifting colour, soft glows, stars, snow, rain, waves, a retro grid, film grain and little pixel pets.'
