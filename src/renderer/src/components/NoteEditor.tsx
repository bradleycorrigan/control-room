import { keyText } from '../lib/platform'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import MarkdownText from './MarkdownText'
import type { PushToast } from '../state/useToasts'
import './project-overview.css'

interface Props {
  /** What the note belongs to. A new key swaps in that note's text. */
  resetKey: string
  notes: string
  /** Writes the text. A failed save keeps the text on screen and says why. */
  save: (text: string) => Promise<{ ok: boolean; error?: string }>
  /** A save landed: the caller reloads its list. */
  onChanged: () => void
  pushToast: PushToast
  /** The title above the note. Omit when the surrounding screen already has one. */
  heading?: string
  ariaLabel: string
  emptyText: string
  /** Opens in the editor, cursor at the end. */
  startEditing?: boolean
  /** A [[link]] in the note was clicked. */
  onLink?: (target: string) => void
  /** Smaller type and a shorter box, for a note beside other work. */
  compact?: boolean
}

/**
 * A Markdown note you click (or press E) to edit. It saves a moment after you
 * stop typing, on leaving the box and on ⌘S, and says "Saved" quietly. Used
 * for a project's note and for a session's notes.
 */
export default function NoteEditor(props: Props): React.JSX.Element {
  // A new key is a new note: remount, so the old one saves its last words on
  // the way out instead of dropping them.
  return <NoteEditorBody key={props.resetKey} {...props} />
}

function NoteEditorBody({
  notes,
  save: write,
  onChanged,
  pushToast,
  heading,
  ariaLabel,
  emptyText,
  startEditing = false,
  onLink,
  compact = false
}: Props): React.JSX.Element {
  const [editing, setEditing] = useState(startEditing)
  // What is on screen. It leads the prop: the prop catches up after the save
  // reloads the list.
  const [value, setValue] = useState(notes)
  const [saved, setSaved] = useState(false)
  const [savedValue, setSavedValue] = useState(notes)
  const area = useRef<HTMLTextAreaElement>(null)
  const readRegion = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!saved) return undefined
    const t = setTimeout(() => setSaved(false), 1800)
    return () => clearTimeout(t)
  }, [saved])

  useEffect(() => {
    if (!editing) return
    const el = area.current
    if (el) {
      el.focus()
      el.setSelectionRange(el.value.length, el.value.length)
    }
  }, [editing])

  // Grow with the text: a note is read, not scrolled inside a box.
  useEffect(() => {
    const el = area.current
    if (!editing || !el) return
    el.style.height = 'auto'
    el.style.height = `${Math.max(el.scrollHeight, compact ? 72 : 120)}px`
  }, [editing, value, compact])

  const save = async (explicit = false): Promise<boolean> => {
    if (value === savedValue) {
      // ⌘S on a note already saved by the autosave still says so.
      if (explicit) setSaved(true)
      return true
    }
    const res = await write(value)
    if (!res.ok) {
      pushToast(res.error ?? 'Couldn’t save the note.')
      return false
    }
    setSavedValue(value)
    setSaved(true)
    onChanged()
    return true
  }

  // Saves a moment after you stop typing, not only on leaving the box: blur
  // never arrives while the window is in the background, and a note you've
  // typed shouldn't depend on where you click next.
  const saveRef = useRef(save)
  useLayoutEffect(() => {
    saveRef.current = save
  })
  useEffect(() => {
    if (!editing || value === savedValue) return undefined
    const t = setTimeout(() => void saveRef.current(), 700)
    return () => clearTimeout(t)
  }, [editing, value, savedValue])

  // Clicking away closes the box even when the window is in the background,
  // where the textarea never had focus and so never gets a blur.
  useEffect(() => {
    if (!editing) return undefined
    const away = (e: MouseEvent): void => {
      if (area.current && !area.current.contains(e.target as Node)) {
        void saveRef.current().then(() => setEditing(false))
      }
    }
    document.addEventListener('mousedown', away, true)
    return () => document.removeEventListener('mousedown', away, true)
  }, [editing])

  // Closing the note or leaving the screen inside that moment must not lose
  // the last words.
  useEffect(
    () => () => {
      void saveRef.current()
    },
    []
  )

  const done = (): void => {
    setEditing(false)
    // Hand focus back so E, Tab and arrows keep working from the note.
    requestAnimationFrame(() => readRegion.current?.focus())
  }

  const empty = value.trim() === ''
  return (
    <div className={compact ? 'project-note project-note--compact' : 'project-note'}>
      <div className="project-note-head">
        {heading && <h3 className="overview-section-header">{heading}</h3>}
        <span className="project-note-saved" role="status" aria-live="polite">
          {saved ? 'Saved' : ''}
        </span>
      </div>
      {editing ? (
        <textarea
          ref={area}
          className="cr-textarea project-note-input"
          aria-label={ariaLabel}
          value={value}
          placeholder={keyText('Write in Markdown. Click away or press ⌘S to save.')}
          onChange={(e) => setValue(e.target.value)}
          onBlur={() => {
            void save().then(() => setEditing(false))
          }}
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
              e.preventDefault()
              void save(true)
            } else if (e.key === 'Escape') {
              e.preventDefault()
              e.stopPropagation()
              void save().then(done)
            }
          }}
        />
      ) : (
        <div
          ref={readRegion}
          className={`project-note-read${empty ? ' project-note-read--empty' : ''}`}
          role="button"
          tabIndex={0}
          aria-label={empty ? 'Add a note' : 'Edit the note'}
          onClick={(e) => {
            // A link inside the note opens; it does not start editing.
            if (!(e.target as HTMLElement).closest('a, button')) setEditing(true)
          }}
          onKeyDown={(e) => {
            if ((e.key === 'e' || e.key === 'E') && !e.metaKey && !e.ctrlKey && !e.altKey) {
              e.preventDefault()
              setEditing(true)
            } else if (e.key === 'Enter' && e.target === e.currentTarget) {
              setEditing(true)
            }
          }}
        >
          {empty ? (
            <span className="project-note-empty">{emptyText}</span>
          ) : (
            <MarkdownText text={value} onNoteLink={onLink} />
          )}
          <span className="project-note-hint">Click or press E to edit</span>
        </div>
      )}
    </div>
  )
}
