import { useEffect, useRef, useState } from 'react'
import { Button, Switch } from './primitives'
import { relativeLuminance } from '../theme/color'
import { describeScene, describeTheme } from '../api'
import { SCENE_CAN_DRAW, themePalette } from '../theme/scenePalette'
import { useActiveThemeId } from '../theme/ThemeProvider'
import type { CustomThemeSpec } from '../../../main/store/types'
import type { SceneLayerKind } from '../../../main/store/scene'
import './theme-editor.css'

// Making or changing a theme of your own (Settings › Appearance › Theme):
// four colours, a name, and a moving scene or a picture behind the chat if
// you want one. Or describe it in a few words and Claude picks the lot.
// Every change shows across the whole app straight away, as a draft, until
// Save or Cancel.

const COLOURS: Array<{ key: 'bg' | 'surface' | 'text' | 'accent'; label: string; note: string }> = [
  { key: 'bg', label: 'Background', note: 'The page behind everything.' },
  { key: 'surface', label: 'Cards', note: 'Rows, cards and panels.' },
  { key: 'text', label: 'Text', note: 'Nudged lighter or darker if it would be hard to read.' },
  { key: 'accent', label: 'Accent', note: 'Buttons, links and the selected thing.' }
]

const HEX = /^#[0-9a-f]{6}$/i

const SCENE_WORDS: Record<SceneLayerKind, string> = {
  gradient: 'drifting colour',
  blobs: 'floating glow',
  stars: 'stars',
  snow: 'snow',
  rain: 'rain',
  waves: 'waves',
  grid: 'retro grid',
  grain: 'film grain',
  sprites: 'walking pets'
}

// Pictures are kept in the settings file as text, so they're shrunk first:
// at most this many pixels on the long side, as a JPEG.
const BACKDROP_MAX_SIDE = 1600
const BACKDROP_QUALITY = 0.8

async function shrinkPicture(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file)
  const scale = Math.min(1, BACKDROP_MAX_SIDE / Math.max(bitmap.width, bitmap.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(bitmap.width * scale))
  canvas.height = Math.max(1, Math.round(bitmap.height * scale))
  canvas.getContext('2d')?.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close()
  return canvas.toDataURL('image/jpeg', BACKDROP_QUALITY)
}

export interface ThemeEditorProps {
  initial: CustomThemeSpec
  /** True when changing a saved theme, so it can be deleted. */
  existing: boolean
  onDraft: (spec: CustomThemeSpec) => void
  onSave: (spec: CustomThemeSpec) => void
  onCancel: () => void
  onDelete: () => void
}

export function ThemeEditor({
  initial,
  existing,
  onDraft,
  onSave,
  onCancel,
  onDelete
}: ThemeEditorProps): React.JSX.Element {
  const [spec, setSpec] = useState(initial)
  const [pictureError, setPictureError] = useState<string | null>(null)
  const [description, setDescription] = useState('')
  const [making, setMaking] = useState(false)
  const [describeError, setDescribeError] = useState<string | null>(null)
  const [sceneDescription, setSceneDescription] = useState('')
  const [makingScene, setMakingScene] = useState(false)
  const [sceneError, setSceneError] = useState<string | null>(null)
  // Claude's line on what it couldn't draw, when it left something out.
  const [describeNote, setDescribeNote] = useState<string | null>(null)
  const [sceneNote, setSceneNote] = useState<string | null>(null)
  // The draft is the theme on screen while the editor is open, so its
  // colours are the ones a background is made in.
  const themeId = useActiveThemeId()
  const fileRef = useRef<HTMLInputElement>(null)

  // Every change shows across the app as a draft.
  useEffect(() => {
    onDraft(spec)
  }, [spec, onDraft])

  const setColour = (key: (typeof COLOURS)[number]['key'], value: string): void => {
    if (!HEX.test(value)) return
    setSpec((s) => {
      const next = { ...s, [key]: value.toLowerCase() }
      // Light or dark follows the background, so the rest is derived the
      // right way round (borders lighter on dark, darker on light).
      if (key === 'bg') next.isDark = relativeLuminance(next.bg) < 0.3
      return next
    })
  }

  const pickPicture = async (file: File | undefined): Promise<void> => {
    if (!file) return
    setPictureError(null)
    try {
      const backdrop = await shrinkPicture(file)
      setSpec((s) => ({ ...s, backdrop, backdropDim: s.backdropDim ?? 0.7 }))
    } catch {
      setPictureError("That file couldn't be opened as a picture.")
    }
  }

  // Claude picks the colours, the name and a moving scene; the rest of the
  // editor stays open to change any of it before saving.
  const make = async (): Promise<void> => {
    const text = description.trim()
    if (!text || making) return
    setMaking(true)
    setDescribeError(null)
    setDescribeNote(null)
    const res = await describeTheme(text)
    setMaking(false)
    if (!res.ok) {
      setDescribeError(res.error)
      return
    }
    const t = res.theme
    setDescribeNote(res.note ?? null)
    setSpec((s) => ({
      ...s,
      name: t.name,
      isDark: t.isDark,
      bg: t.bg,
      surface: t.surface,
      text: t.text,
      accent: t.accent,
      scene: t.scene ?? undefined,
      backdropDim: s.backdropDim ?? 0.6
    }))
  }

  // A background alone, in this theme's colours: the colours stay as they are.
  const makeScene = async (): Promise<void> => {
    const text = sceneDescription.trim()
    if (!text || makingScene) return
    setMakingScene(true)
    setSceneError(null)
    setSceneNote(null)
    const res = await describeScene(text, themePalette(themeId))
    setMakingScene(false)
    if (!res.ok) return setSceneError(res.error)
    setSceneNote(res.note ?? null)
    setSpec((s) => ({ ...s, scene: res.scene, backdropDim: s.backdropDim ?? 0.6 }))
  }

  const name = spec.name.trim()
  const sceneWords = spec.scene?.layers.map((l) => SCENE_WORDS[l.kind]).join(', ')

  return (
    <div className="theme-editor" data-theme-editor>
      <div className="theme-editor-row theme-editor-row--stack">
        <span className="theme-editor-text">
          <span className="theme-editor-label">Describe it</span>
          <span className="theme-editor-note" data-theme-describe-note>
            {describeError ??
              (making
                ? 'Claude is picking colours and a scene…'
                : (describeNote ??
                  'A few words, like “rainy Tokyo night” or “warm sunset on paper”. Claude picks the colours and a moving scene.'))}
          </span>
        </span>
        <span className="theme-editor-describe">
          <input
            className="cr-input"
            aria-label="Describe the theme"
            value={description}
            maxLength={500}
            placeholder="rainy Tokyo night"
            onChange={(e) => setDescription(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                void make()
              }
            }}
          />
          <Button
            variant="filled"
            size="compact"
            disabled={!description.trim() || making}
            onClick={() => void make()}
          >
            {making ? 'Making…' : 'Make it'}
          </Button>
        </span>
      </div>

      <label className="theme-editor-row">
        <span className="theme-editor-label">Name</span>
        <input
          className="cr-input theme-editor-name"
          value={spec.name}
          maxLength={40}
          onChange={(e) => setSpec((s) => ({ ...s, name: e.target.value }))}
        />
      </label>

      {COLOURS.map((c) => (
        <div key={c.key} className="theme-editor-row">
          <span className="theme-editor-text">
            <span className="theme-editor-label">{c.label}</span>
            <span className="theme-editor-note">{c.note}</span>
          </span>
          <span className="theme-editor-colour">
            <input
              type="color"
              aria-label={`${c.label} colour`}
              value={spec[c.key]}
              onChange={(e) => setColour(c.key, e.target.value)}
            />
            <HexField
              label={`${c.label} colour code`}
              value={spec[c.key]}
              onCommit={(v) => setColour(c.key, v)}
            />
          </span>
        </div>
      ))}

      <div className="theme-editor-row theme-editor-row--stack" data-theme-scene>
        <span className="theme-editor-row-head">
          <span className="theme-editor-text">
            <span className="theme-editor-label">Moving background</span>
            <span className="theme-editor-note" data-theme-scene-note>
              {sceneError ??
                (makingScene
                  ? 'Claude is picking a scene…'
                  : sceneWords
                    ? `${sceneWords[0].toUpperCase()}${sceneWords.slice(1)}, behind the chat.`
                    : `None yet. Describe one to change only the background, not the colours. ${SCENE_CAN_DRAW}`)}
              {sceneNote && !makingScene && !sceneError && (
                <span className="theme-editor-note-extra" data-theme-scene-claude-note>
                  {sceneNote}
                </span>
              )}
            </span>
          </span>
          {spec.scene && (
            <span className="theme-editor-picture">
              <Switch
                aria-label="Move the scene"
                checked={spec.backdropMotion !== false}
                onChange={(e) => setSpec((s) => ({ ...s, backdropMotion: e.target.checked }))}
              />
              <Button
                variant="ghost"
                size="compact"
                onClick={() => setSpec((s) => ({ ...s, scene: undefined }))}
              >
                Remove
              </Button>
            </span>
          )}
        </span>
        <span className="theme-editor-describe">
          <input
            className="cr-input"
            aria-label="Describe the background"
            value={sceneDescription}
            maxLength={500}
            placeholder="slow snow at night"
            onChange={(e) => setSceneDescription(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                void makeScene()
              }
            }}
          />
          <Button
            variant="outlined"
            size="compact"
            disabled={!sceneDescription.trim() || makingScene}
            onClick={() => void makeScene()}
          >
            {makingScene ? 'Making…' : 'Make background'}
          </Button>
        </span>
      </div>

      <div className="theme-editor-row">
        <span className="theme-editor-text">
          <span className="theme-editor-label">Picture behind the chat</span>
          <span className="theme-editor-note">
            {pictureError ??
              (spec.scene
                ? 'Shown instead when there’s no moving scene.'
                : 'Shown behind the conversation in the chat view.')}
          </span>
        </span>
        <span className="theme-editor-picture">
          {spec.backdrop && (
            <span
              className="theme-editor-thumb"
              role="img"
              aria-label="Chosen picture"
              style={{ backgroundImage: `url('${spec.backdrop}')` }}
            />
          )}
          <input
            ref={fileRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            hidden
            data-theme-editor-file
            onChange={(e) => {
              void pickPicture(e.target.files?.[0])
              e.target.value = ''
            }}
          />
          <Button variant="outlined" size="compact" onClick={() => fileRef.current?.click()}>
            {spec.backdrop ? 'Change…' : 'Choose…'}
          </Button>
          {spec.backdrop && (
            <Button
              variant="ghost"
              size="compact"
              onClick={() => setSpec((s) => ({ ...s, backdrop: undefined }))}
            >
              Remove
            </Button>
          )}
        </span>
      </div>

      {(spec.backdrop || spec.scene) && (
        <label className="theme-editor-row">
          <span className="theme-editor-text">
            <span className="theme-editor-label">
              {spec.scene ? 'Fade the scene' : 'Fade the picture'}
            </span>
            <span className="theme-editor-note">More fade keeps the words easier to read.</span>
          </span>
          <input
            type="range"
            min={0}
            max={95}
            step={5}
            value={Math.round((spec.backdropDim ?? 0.7) * 100)}
            onChange={(e) => setSpec((s) => ({ ...s, backdropDim: Number(e.target.value) / 100 }))}
          />
        </label>
      )}

      <div className="theme-editor-actions">
        {existing && (
          <Button variant="ghost" size="compact" onClick={onDelete}>
            Delete theme
          </Button>
        )}
        <span className="theme-editor-spacer" />
        <Button variant="ghost" size="compact" onClick={onCancel}>
          Cancel
        </Button>
        <Button
          variant="filled"
          size="compact"
          disabled={!name}
          onClick={() => onSave({ ...spec, name })}
        >
          Save theme
        </Button>
      </div>
    </div>
  )
}

/** A colour code you can type or paste; saved when it's a whole #rrggbb. */
function HexField({
  label,
  value,
  onCommit
}: {
  label: string
  value: string
  onCommit: (v: string) => void
}): React.JSX.Element {
  const [draft, setDraft] = useState(value)
  const [shown, setShown] = useState(value)
  if (shown !== value) {
    setShown(value)
    setDraft(value)
  }
  return (
    <input
      className="cr-input theme-editor-hex"
      aria-label={label}
      value={draft}
      spellCheck={false}
      maxLength={7}
      onChange={(e) => {
        const v = e.target.value.startsWith('#') ? e.target.value : `#${e.target.value}`
        setDraft(v)
        if (HEX.test(v)) onCommit(v)
      }}
      onBlur={() => setDraft(value)}
    />
  )
}
