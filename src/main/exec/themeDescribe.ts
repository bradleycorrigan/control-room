import { headlessHaikuArgs } from './ticketDraft'
import {
  PET_IDS,
  SCENE_LAYER_KINDS,
  sanitizeScene,
  sceneNote,
  type DescribeSceneResult,
  type DescribeThemeResult,
  type ScenePalette
} from '../store/scene'

export type { DescribeSceneResult, DescribeThemeResult }

// "Describe a theme": you write what you'd like ("a rainy Tokyo night",
// "warm sunset on paper"), Claude answers with four colours and a moving
// scene for behind the chat, as data the app draws itself. Pure helpers only;
// the run itself lives in ipc-sessions.ts.

const MAX_DESCRIPTION_CHARS = 500

const SCENE_GUIDE = `The scene is a calm moving backdrop shown faded behind the conversation, built from one to three layers. Kinds:
- gradient: a slow colour drift. colours: 2 to 4. angle: its direction in degrees.
- blobs: soft glowing shapes that float, like an aurora or lava lamp. colours: 2 to 4. amount: how many, 1 to 6.
- stars: twinkling points. amount: density 1 to 10.
- snow: falling flakes. amount: density 1 to 10.
- rain: falling streaks. amount: density 1 to 10. angle: slant in degrees, 0 to 30.
- waves: rolling waves along the bottom. amount: 1 to 4 rows.
- grid: a retro grid moving towards you.
- grain: film grain over everything. No colours needed.
- sprites: little pixel-art creatures walking across. pets: any of cat, crab, ghost, slime. Or draw your own in sprites, each as rows of equal length (up to 16 characters, up to 16 rows), '.' empty, '1' body, '2' ink for eyes and details, facing right; a is one frame and b the walking step. colours: body colours, one per creature in turn. ink: one colour for eyes. amount: how many walk, 1 to 6. seconds: time to cross, 30 to 60.
seconds is one loop of the movement: slow and calm reads best (gradient and blobs 20 to 60, snow 12 to 30, rain about 1, waves 12 to 30). opacity is 0.2 to 1.
Keep it subtle: it sits behind text people read all day. Use the theme's own colours.
These kinds are all there is: nothing else can be drawn. If the description asks for something they can't make, use the closest and say what you left out in note, in one short plain sentence. Leave note empty when everything was possible.`

export const DESCRIBE_THEME_SYSTEM_PROMPT = `You design colour themes for a desktop app where developers watch coding agents work. You get a short description and answer with one theme.
Colours are exact #rrggbb. bg is the page behind everything; surface is cards and panels, a small step from bg (lighter on a dark theme, a touch darker or whiter on a light one); text must be easy to read on both (contrast 7:1 or more); accent is for buttons and selection and must stand out on bg.
isDark is true when bg is dark.
${SCENE_GUIDE}
name is two or three words, title case, no quotes. Reply only through the structured output.`

export const DESCRIBE_SCENE_SYSTEM_PROMPT = `You design a calm moving background for the chat in a desktop app where developers watch coding agents work. You get a short description and the colours of the theme it sits on, and answer with one scene.
${SCENE_GUIDE}
Reply only through the structured output.`

export function buildDescribeScenePrompt(description: string, palette: ScenePalette): string {
  const text = description.trim().slice(0, MAX_DESCRIPTION_CHARS)
  return [
    `Description: ${text}`,
    `Theme colours: accent ${palette.accent}, others ${palette.second}, ${palette.third}, ${palette.fourth}, text ${palette.text}.`
  ].join('\n')
}

const SPRITE_ROWS = {
  type: 'array',
  maxItems: 16,
  items: { type: 'string', pattern: '^[.12]{1,16}$' }
}
const SPRITE_PROPERTIES = {
  pets: { type: 'array', items: { type: 'string', enum: [...PET_IDS] }, maxItems: 4 },
  sprites: {
    type: 'array',
    maxItems: 4,
    items: { type: 'object', properties: { a: SPRITE_ROWS, b: SPRITE_ROWS }, required: ['a'] }
  },
  ink: { type: 'string', pattern: '^#[0-9a-fA-F]{6}$' }
}

export function describeSceneSchema(): string {
  const hex = { type: 'string', pattern: '^#[0-9a-fA-F]{6}$' }
  return JSON.stringify({
    type: 'object',
    properties: {
      layers: {
        type: 'array',
        maxItems: 3,
        items: {
          type: 'object',
          properties: {
            kind: { type: 'string', enum: [...SCENE_LAYER_KINDS] },
            colours: { type: 'array', items: hex, maxItems: 4 },
            seconds: { type: 'number' },
            amount: { type: 'number' },
            opacity: { type: 'number' },
            angle: { type: 'number' },
            ...SPRITE_PROPERTIES
          },
          required: ['kind', 'colours', 'seconds', 'opacity']
        }
      },
      note: { type: 'string' }
    },
    required: ['layers']
  })
}

export function describeSceneArgs(prompt: string): string[] {
  return headlessHaikuArgs(prompt, DESCRIBE_SCENE_SYSTEM_PROMPT, describeSceneSchema())
}

/** `claude -p --output-format json` output to a scene alone, or why not. */
export function parseDescribedScene(stdout: string): DescribeSceneResult {
  let outer: { is_error?: boolean; result?: string; structured_output?: unknown }
  try {
    outer = JSON.parse(stdout.trim())
  } catch {
    return { ok: false, error: 'Claude gave an answer that could not be read.' }
  }
  if (outer.is_error)
    return { ok: false, error: String(outer.result ?? 'Claude failed.').slice(0, 200) }
  const scene = sanitizeScene(outer.structured_output)
  const note = sceneNote((outer.structured_output as { note?: unknown } | undefined)?.note)
  return scene
    ? { ok: true, scene, ...(note ? { note } : {}) }
    : { ok: false, error: 'Claude gave no scene that could be drawn. Try other words.' }
}

export function buildDescribeThemePrompt(description: string): string {
  const text = description.trim().slice(0, MAX_DESCRIPTION_CHARS)
  return `Description: ${text}`
}

export function describeThemeSchema(): string {
  const hex = { type: 'string', pattern: '^#[0-9a-fA-F]{6}$' }
  return JSON.stringify({
    type: 'object',
    properties: {
      name: { type: 'string' },
      isDark: { type: 'boolean' },
      bg: hex,
      surface: hex,
      text: hex,
      accent: hex,
      scene: {
        type: 'object',
        properties: {
          layers: {
            type: 'array',
            maxItems: 3,
            items: {
              type: 'object',
              properties: {
                kind: { type: 'string', enum: [...SCENE_LAYER_KINDS] },
                colours: { type: 'array', items: hex, maxItems: 4 },
                seconds: { type: 'number' },
                amount: { type: 'number' },
                opacity: { type: 'number' },
                angle: { type: 'number' },
                ...SPRITE_PROPERTIES
              },
              required: ['kind', 'colours', 'seconds', 'opacity']
            }
          }
        },
        required: ['layers']
      },
      note: { type: 'string' }
    },
    required: ['name', 'isDark', 'bg', 'surface', 'text', 'accent', 'scene']
  })
}

export function describeThemeArgs(prompt: string): string[] {
  return headlessHaikuArgs(prompt, DESCRIBE_THEME_SYSTEM_PROMPT, describeThemeSchema())
}

const HEX = /^#[0-9a-f]{6}$/i

/** `claude -p --output-format json` output to a theme, or why not. */
export function parseDescribedTheme(stdout: string): DescribeThemeResult {
  let outer: { is_error?: boolean; result?: string; structured_output?: unknown }
  try {
    outer = JSON.parse(stdout.trim())
  } catch {
    return { ok: false, error: 'Claude gave an answer that could not be read.' }
  }
  if (outer.is_error)
    return { ok: false, error: String(outer.result ?? 'Claude failed.').slice(0, 200) }
  const t = (outer.structured_output ?? {}) as Record<string, unknown>
  const colours = ['bg', 'surface', 'text', 'accent'] as const
  if (!colours.every((k) => typeof t[k] === 'string' && HEX.test(t[k] as string)))
    return { ok: false, error: 'Claude gave colours that could not be used. Try again.' }
  const name =
    typeof t.name === 'string' && t.name.trim()
      ? t.name.trim().replace(/["'`]/g, '').slice(0, 40)
      : 'Described theme'
  const note = sceneNote(t.note)
  return {
    ok: true,
    ...(note ? { note } : {}),
    theme: {
      name,
      isDark: t.isDark === true,
      bg: (t.bg as string).toLowerCase(),
      surface: (t.surface as string).toLowerCase(),
      text: (t.text as string).toLowerCase(),
      accent: (t.accent as string).toLowerCase(),
      scene: sanitizeScene(t.scene)
    }
  }
}
