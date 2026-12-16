import { IconButton } from './primitives'
import { useSavedMessages } from '../state/savedMessages'

/**
 * The star on a chat message. One click saves it, another takes it back.
 * Saved messages show in the strip above the chat and under Artifacts.
 */
export default function SaveStar({
  claudeSessionId,
  id,
  role,
  text,
  at
}: {
  claudeSessionId: string | null
  id: string
  role: 'user' | 'assistant'
  text: string
  at: string | null
}): React.JSX.Element | null {
  const saved = useSavedMessages()
  if (!claudeSessionId) return null
  const on = saved.isSaved(claudeSessionId, id)
  return (
    <IconButton
      icon="Star"
      label={on ? 'Remove from saved' : 'Save message'}
      size={28}
      variant="ghost"
      pressed={on}
      data-save-star
      onClick={(e) => {
        e.stopPropagation()
        void saved.toggle(claudeSessionId, { id, role, text, at })
      }}
    />
  )
}
