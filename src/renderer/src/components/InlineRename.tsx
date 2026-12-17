import { useLayoutEffect, useRef, useState } from 'react'
import { renameSession } from '../api'
import Button from './primitives/Button'
import { useTitleSuggestion } from './useTitleSuggestion'

interface Props {
  recordId: string
  title: string
  /**
   * Full: the field with Suggest, Save and Cancel beside it (the session
   * header, a list row). Compact: the field alone, for a tab or a card where
   * there is no room. Enter saves, Escape cancels, and leaving the field saves.
   */
  compact?: boolean
  /** Class for the form (full) or the field (compact), so each place keeps its own size. */
  className?: string
  /** Called once the name is saved. */
  onRenamed: () => void
  /** Called when the person backs out, or the name did not change. */
  onCancel: () => void
  /** Called with the reason when saving fails, or with null when a new try starts. */
  onError?: (message: string | null) => void
}

/**
 * Rename a session where its title is. The one rename field: the session
 * header, list rows, cards and tabs all use it, so they save the same way,
 * suggest the same names and fail the same way.
 */
export default function InlineRename({
  recordId,
  title,
  compact = false,
  className,
  onRenamed,
  onCancel,
  onError
}: Props): React.JSX.Element {
  const [value, setValue] = useState(title)
  const [busy, setBusy] = useState(false)
  const field = useRef<HTMLInputElement>(null)
  // Enter and then blur (the field unmounts) must not save twice.
  const settled = useRef(false)
  // A suggested name lands selected, so Enter keeps it and typing replaces
  // it. Selected once React has put it in the field: selecting on the next
  // frame raced the commit in a busy window, and the text arrived after the
  // select, with the cursor at its end.
  const selectSuggestion = useRef(false)
  const suggestion = useTitleSuggestion(compact ? null : recordId, (t) => {
    selectSuggestion.current = true
    setValue(t)
  })
  useLayoutEffect(() => {
    if (!selectSuggestion.current) return
    selectSuggestion.current = false
    field.current?.focus()
    field.current?.select()
  }, [value])

  const submit = async (): Promise<void> => {
    if (settled.current || busy) return
    const trimmed = value.trim()
    if (compact && (!trimmed || trimmed === title)) {
      settled.current = true
      onCancel()
      return
    }
    if (!trimmed) {
      onError?.('name cannot be empty')
      return
    }
    setBusy(true)
    onError?.(null)
    try {
      const result = await renameSession(recordId, trimmed)
      if (!result.ok) {
        onError?.(result.error ?? 'failed to rename session')
        return
      }
      settled.current = true
      onRenamed()
    } catch {
      onError?.('failed to rename session')
    } finally {
      setBusy(false)
    }
  }

  const cancel = (): void => {
    settled.current = true
    onCancel()
  }

  const input = (
    <input
      ref={field}
      autoFocus
      aria-label="Session name"
      className={compact ? className : undefined}
      value={value}
      disabled={busy}
      onFocus={compact ? (e) => e.currentTarget.select() : undefined}
      onChange={(e) => setValue(e.target.value)}
      onClick={compact ? (e) => e.stopPropagation() : undefined}
      onKeyDown={(e) => {
        if (compact) {
          e.stopPropagation()
          if (e.key === 'Enter') void submit()
        }
        if (e.key === 'Escape') cancel()
      }}
      onBlur={compact ? () => void submit() : undefined}
    />
  )
  if (compact) return input

  return (
    <form
      className={className}
      onSubmit={(e) => {
        e.preventDefault()
        void submit()
      }}
      onClick={(e) => e.stopPropagation()}
    >
      {input}
      <Button
        type="button"
        size="compact"
        onClick={suggestion.suggest}
        disabled={busy || suggestion.state === 'waiting'}
        title={suggestion.error ?? 'A name from what this session asked and did'}
      >
        {suggestion.state === 'waiting'
          ? 'Suggesting…'
          : suggestion.state === 'error'
            ? 'Try again'
            : 'Suggest'}
      </Button>
      <Button type="submit" size="compact" disabled={busy}>
        {busy ? 'Saving…' : 'Save'}
      </Button>
      <Button type="button" size="compact" variant="ghost" onClick={cancel} disabled={busy}>
        Cancel
      </Button>
    </form>
  )
}
