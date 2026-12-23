import { plainPreview } from '../lib/firstLine'
import { useMemo, useState } from 'react'
import { Button, EmptyState, Icon, IconButton } from '../components/primitives'
import { copyText } from '../api'
import SavedMessageReader from '../components/SavedMessageReader'
import { age } from '../lib/format-time'
import { useSavedMessages, type SavedMessage } from '../state/savedMessages'
import './sessions-list.css'
import './artifacts.css'
import './saved-messages.css'

/**
 * Artifacts › Saved messages: every message you starred in a chat, newest
 * first. Each card opens the whole message, and from there its chat.
 */
export default function SavedMessages(): React.JSX.Element {
  const saved = useSavedMessages()
  const [query, setQuery] = useState('')
  const [reading, setReading] = useState<SavedMessage | null>(null)
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return saved.list
    return saved.list.filter((m) =>
      [m.name ?? '', m.text, m.sessionTitle].some((s) => s.toLowerCase().includes(q))
    )
  }, [saved.list, query])

  return (
    <div className="sessions-main artifacts-screen" data-saved-messages>
      <div className="sessions-main-header">
        <div className="sessions-main-heading">
          <h1 className="sessions-main-title">Saved messages</h1>
          {query.trim() && (
            <p className="sessions-main-caption">
              {shown.length} of {saved.list.length}
            </p>
          )}
        </div>
      </div>

      {saved.list.length > 0 && (
        <div className="sessions-filters">
          <div className="sessions-filter-row">
            <label className="sessions-search">
              <Icon name="Search" size={14} />
              <input
                type="search"
                aria-label="Search saved messages"
                placeholder="Search saved messages"
                title="Matches the name, the message or the session title"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    e.stopPropagation()
                    setQuery('')
                    e.currentTarget.blur()
                  }
                }}
              />
            </label>
          </div>
        </div>
      )}

      {saved.list.length === 0 ? (
        <EmptyState
          icon="Star"
          title="No saved messages"
          body="Hover a message in a chat and press the star to keep it here."
        />
      ) : shown.length === 0 ? (
        <p className="sessions-list-empty">No saved message matches “{query.trim()}”.</p>
      ) : (
        <div className="saved-list">
          {shown.map((m) => (
            <SavedCard key={m.id} m={m} onOpen={() => setReading(m)} />
          ))}
        </div>
      )}
      {reading && <SavedMessageReader m={reading} onClose={() => setReading(null)} />}
    </div>
  )
}

function SavedCard({ m, onOpen }: { m: SavedMessage; onOpen: () => void }): React.JSX.Element {
  const saved = useSavedMessages()
  const [naming, setNaming] = useState(false)
  const [copied, setCopied] = useState(false)
  const when = m.at ? Date.parse(m.at) : NaN
  const done = (value: string): void => {
    setNaming(false)
    if (value.trim() !== (m.name ?? '')) void saved.rename(m.id, value)
  }
  return (
    <article className="artifacts-card saved-card" data-saved-card={m.entryId}>
      <div className="artifacts-card-body">
        <div className="saved-card-head">
          {naming ? (
            <input
              autoFocus
              className="saved-card-name-input"
              aria-label="Name"
              placeholder="Name this message"
              defaultValue={m.name ?? ''}
              maxLength={120}
              onBlur={(e) => done(e.currentTarget.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  done(e.currentTarget.value)
                } else if (e.key === 'Escape') {
                  e.preventDefault()
                  e.stopPropagation()
                  setNaming(false)
                }
              }}
            />
          ) : (
            <button
              type="button"
              className="saved-card-name"
              data-saved-name
              data-unnamed={m.name ? undefined : true}
              title="Rename"
              onClick={() => setNaming(true)}
            >
              {m.name || 'Add a name'}
              <Icon name="Pencil" size={12} />
            </button>
          )}
          <div className="saved-card-actions">
            <Button variant="ghost" size="compact" data-saved-open onClick={onOpen}>
              Read
            </Button>
            <IconButton
              icon={copied ? 'Check' : 'Copy'}
              label="Copy"
              tooltip={copied ? 'Copied' : 'Copy message'}
              size={28}
              variant="ghost"
              onClick={() => {
                void copyText(m.text).then((r) => {
                  setCopied(r.ok)
                  setTimeout(() => setCopied(false), 1500)
                })
              }}
            />
            <IconButton
              icon="Trash2"
              label="Remove"
              tooltip="Remove from saved"
              size={28}
              variant="ghost"
              data-saved-remove
              onClick={() => void saved.remove(m.id)}
            />
          </div>
        </div>
        {/* The button above does the same for the keyboard. */}
        <p className="saved-card-text" data-saved-text onClick={onOpen}>
          {plainPreview(m.text)}
        </p>
        <div className="artifacts-card-meta saved-card-meta">
          <span className="saved-card-who">{m.role === 'user' ? 'You' : 'Claude'}</span>
          <span className="saved-card-session">{m.sessionTitle}</span>
          {m.projectName && <span className="saved-card-project">{m.projectName}</span>}
          {!Number.isNaN(when) && (
            <time className="saved-card-when" dateTime={m.at ?? undefined}>
              {age(when)}
            </time>
          )}
        </div>
      </div>
    </article>
  )
}
