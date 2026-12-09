import { useState } from 'react'
import { Button, Modal } from './primitives'
import { ActiveBackdrop } from './Backdrop'
import { SCENE_CAN_DRAW, themePalette } from '../theme/scenePalette'
import { describeScene } from '../api'
import { useActiveThemeId } from '../theme/ThemeProvider'
import { setSessionBackdrop } from '../api-sessions'
import { SCENE_PRESETS, type SessionBackdrop } from '../../../main/store/scene'
import type { SessionRecord } from '../../../main/store/types'
import './session-backdrop.css'

// Background… in a session's menu: what moves behind this session's chat,
// instead of the theme's. Only the background is per session; colours, type
// and spacing stay the app's. Each choice saves as it's picked.

type Choice = SessionBackdrop | null

const same = (a: Choice, b: Choice): boolean => {
  if (!a || !b) return a === b
  if (a.kind !== b.kind) return false
  if (a.kind === 'preset' && b.kind === 'preset') return a.id === b.id
  return a.kind !== 'scene'
}

export default function SessionBackdropDialog({
  record,
  onClose,
  onChanged,
  pushToast
}: {
  record: SessionRecord
  onClose: () => void
  onChanged: () => void
  pushToast?: (text: string, opts?: { tone?: 'success' | 'error' }) => void
}): React.JSX.Element {
  const [current, setCurrent] = useState<Choice>(record.backdrop ?? null)
  const [description, setDescription] = useState('')
  const [making, setMaking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // Claude's line on what it couldn't draw, when it left something out.
  const [note, setNote] = useState<string | null>(null)
  const themeId = useActiveThemeId()

  const save = async (next: Choice): Promise<void> => {
    const before = current
    setCurrent(next)
    const res = await setSessionBackdrop(record.id, next)
    if (!res.ok) {
      setCurrent(before)
      pushToast?.(res.error ?? 'Could not save the background.', { tone: 'error' })
      return
    }
    onChanged()
  }

  const make = async (): Promise<void> => {
    const text = description.trim()
    if (!text || making) return
    setMaking(true)
    setError(null)
    setNote(null)
    const res = await describeScene(text, themePalette(themeId))
    setMaking(false)
    if (!res.ok) return setError(res.error)
    setNote(res.note ?? null)
    await save({ kind: 'scene', scene: res.scene, label: text, dim: current?.dim })
  }

  const options: Array<{ key: string; label: string; value: Choice }> = [
    { key: 'theme', label: 'Same as theme', value: null },
    { key: 'none', label: 'None', value: { kind: 'none' } },
    ...SCENE_PRESETS.map((p) => ({
      key: p.id,
      label: p.name,
      value: { kind: 'preset', id: p.id } as Choice
    })),
    ...(current?.kind === 'scene' ? [{ key: 'scene', label: current.label, value: current }] : [])
  ]

  const dim = current && current.kind !== 'none' ? (current.dim ?? 0.6) : null

  return (
    <Modal title="Background" icon="Image" width={760} trapFocus onClose={onClose}>
      <div className="session-backdrop" data-session-backdrop>
        <p className="session-backdrop-note">
          What moves behind this session’s chat. Ready-made ones use the colours of the theme you’re
          on.
        </p>
        <div className="session-backdrop-grid" role="radiogroup" aria-label="Background">
          {options.map((o) => {
            const on = same(o.value, current) || (o.key === 'scene' && current?.kind === 'scene')
            return (
              <button
                key={o.key}
                type="button"
                role="radio"
                aria-checked={on}
                className={`session-backdrop-card${on ? ' session-backdrop-card--on' : ''}`}
                data-backdrop-option={o.key}
                onClick={() =>
                  void save(
                    o.value && current?.dim !== undefined
                      ? { ...o.value, dim: current.dim }
                      : o.value
                  )
                }
              >
                <span className="session-backdrop-preview">
                  {o.key === 'theme' ? (
                    <ActiveBackdrop />
                  ) : (
                    <ActiveBackdrop session={{ ...(o.value as SessionBackdrop), dim: 0.25 }} />
                  )}
                </span>
                <span className="session-backdrop-label">{o.label}</span>
              </button>
            )
          })}
        </div>

        <div className="session-backdrop-describe">
          <span className="session-backdrop-text">
            <span className="session-backdrop-heading">Describe one</span>
            <span className="session-backdrop-note" data-session-backdrop-status>
              {error ??
                (making
                  ? 'Claude is picking a scene…'
                  : (note ??
                    `A few words, like “slow snow at night” or “pixel pets wandering”. ${SCENE_CAN_DRAW}`))}
            </span>
          </span>
          <span className="session-backdrop-row">
            <input
              className="cr-input"
              aria-label="Describe a background"
              value={description}
              maxLength={500}
              placeholder="slow snow at night"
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

        {dim !== null && current && (
          <label className="session-backdrop-describe session-backdrop-fade">
            <span className="session-backdrop-heading">Fade</span>
            <input
              type="range"
              min={0}
              max={95}
              step={5}
              aria-label="Fade the background"
              value={Math.round(dim * 100)}
              onChange={(e) => void save({ ...current, dim: Number(e.target.value) / 100 })}
            />
          </label>
        )}
      </div>
    </Modal>
  )
}
