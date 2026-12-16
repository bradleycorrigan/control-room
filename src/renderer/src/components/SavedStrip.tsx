import { Icon } from './primitives'
import { savedLabel, useSavedMessages } from '../state/savedMessages'
import './saved-strip.css'

/**
 * The messages you saved in this session, as one row of chips above the chat.
 * Clicking one scrolls to it. Nothing draws when there are none.
 */
export default function SavedStrip({
  claudeSessionId,
  onJump
}: {
  claudeSessionId: string | null
  onJump: (entryId: string) => void
}): React.JSX.Element | null {
  const saved = useSavedMessages()
  if (!claudeSessionId) return null
  const mine = saved.list
    .filter((m) => m.claudeSessionId === claudeSessionId)
    // In the order they were said, so the row reads like the chat.
    .sort((a, b) => (a.at ?? '').localeCompare(b.at ?? '') || a.savedAt - b.savedAt)
  if (mine.length === 0) return null
  return (
    <div className="cr-saved-strip" data-saved-strip role="group" aria-label="Saved messages">
      <span className="cr-saved-strip-label">
        <Icon name="Star" size={12} filled />
        Saved
        <span className="cr-saved-strip-count">{mine.length}</span>
      </span>
      <div className="cr-saved-strip-chips">
        {mine.map((m) => (
          <button
            key={m.id}
            type="button"
            className="cr-saved-chip"
            data-saved-chip={m.entryId}
            title={m.text.slice(0, 200)}
            onClick={() => onJump(m.entryId)}
          >
            <span className="cr-saved-chip-who">{m.role === 'user' ? 'You' : 'Claude'}</span>
            <span className="cr-saved-chip-text">{savedLabel(m)}</span>
          </button>
        ))}
      </div>
    </div>
  )
}
