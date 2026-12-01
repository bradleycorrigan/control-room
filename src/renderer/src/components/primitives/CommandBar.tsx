import { useEffect } from 'react'
import { useDismissible } from '../../keyboard'
import KeyChips from './KeyChips'
import './primitives.css'

export interface CommandBarField {
  value: string
  onChange: (value: string) => void
  /** Also the field's accessible name. */
  placeholder: string
}

export interface CommandBarProps {
  /** What the bar does, in a word or three: "Add a rule", "New skill". */
  label: string
  /** One field, or two when the thing needs a name and a short line. */
  fields: CommandBarField[]
  /** Beside the fields: a scope picker, say. */
  trailing?: React.ReactNode
  /** One line under the bar: where the thing will be saved, or a warning. */
  hint?: React.ReactNode
  error?: string | null
  busy?: boolean
  /** Enter does nothing until this is true. */
  canSubmit?: boolean
  onSubmit: () => void
  onCancel: () => void
}

/**
 * A small input that opens as a slim bar at the top of the window: type, Enter
 * to save, Esc to cancel. For the one- or two-field jobs that did not earn a
 * dialog. The one component for them: a new job of this size passes fields, it
 * does not draw its own bar.
 */
export default function CommandBar({
  label,
  fields,
  trailing,
  hint,
  error,
  busy = false,
  canSubmit = true,
  onSubmit,
  onCancel
}: CommandBarProps): React.JSX.Element {
  useDismissible(true, 'modal', onCancel)
  // Focus goes back to what had it, as it does for a dialog, so the keyboard
  // carries on from where it was.
  useEffect(() => {
    const before = document.activeElement instanceof HTMLElement ? document.activeElement : null
    return () => {
      if (before?.isConnected) before.focus()
    }
  }, [])
  return (
    <>
      {/* Clicking away cancels, as it does for a dialog. Nothing is dimmed. */}
      <div className="cr-command-bar-away" onClick={onCancel} />
      <form
        className="cr-command-bar"
        role="dialog"
        aria-label={label}
        onSubmit={(e) => {
          e.preventDefault()
          if (canSubmit && !busy) onSubmit()
        }}
      >
        <div className="cr-command-bar-row">
          <span className="cr-command-bar-label">{label}</span>
          {fields.map((f, i) => (
            <input
              key={f.placeholder}
              className="cr-command-bar-field"
              value={f.value}
              placeholder={f.placeholder}
              aria-label={f.placeholder}
              autoFocus={i === 0}
              disabled={busy}
              onChange={(e) => f.onChange(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== 'Enter') return
                e.preventDefault()
                if (canSubmit && !busy) onSubmit()
              }}
            />
          ))}
          {trailing}
          <span className="cr-command-bar-keys">
            <KeyChips keys="↵" /> save <KeyChips keys="Esc" /> cancel
          </span>
        </div>
        {error ? (
          <p className="cr-command-bar-note cr-command-bar-error" role="alert">
            {error}
          </p>
        ) : hint ? (
          <p className="cr-command-bar-note">{hint}</p>
        ) : null}
      </form>
    </>
  )
}
