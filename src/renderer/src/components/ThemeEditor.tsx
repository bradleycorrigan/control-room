import { useEffect, useRef, useState } from 'react'
import { Button } from './primitives'
import { relativeLuminance } from '../theme/color'
import type { CustomThemeSpec } from '../../../main/store/types'
import './theme-editor.css'

// Making or changing a theme of your own (Settings › Appearance › Theme):
// four colours, a name, and a picture behind the chat if you want one.
// Every change shows across the whole app straight away, as a draft, until
// Save or Cancel.

const COLOURS: Array<{ key: 'bg' | 'surface' | 'text' | 'accent'; label: string; note: string }> = [
  { key: 'bg', label: 'Background', note: 'The page behind everything.' },
  { key: 'surface', label: 'Cards', note: 'Rows, cards and panels.' },
  { key: 'text', label: 'Text', note: 'Nudged lighter or darker if it would be hard to read.' },
  { key: 'accent', label: 'Accent', note: 'Buttons, links and the selected thing.' }
]

const HEX = /^#[0-9a-f]{6}$/i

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

  const name = spec.name.trim()

  return (
    <div className="theme-editor" data-theme-editor>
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

      <div className="theme-editor-row">
        <span className="theme-editor-text">
          <span className="theme-editor-label">Picture behind the chat</span>
          <span className="theme-editor-note">
            {pictureError ?? 'Shown behind the conversation in the chat view.'}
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

      {spec.backdrop && (
        <label className="theme-editor-row">
          <span className="theme-editor-text">
            <span className="theme-editor-label">Fade the picture</span>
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
