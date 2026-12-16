import { useContext } from 'react'
import type { LiveSession } from '../../../main/store/types'
import { linkSessionTitles, resolveNoteLink } from '../lib/noteLinks'
import { ChiefContext } from '../state/useChief'
import MarkdownText from './MarkdownText'

/**
 * Anything the chief says, as Markdown: **bold**, lists and `code` drawn, and
 * each session title a link that opens that session. Used in the chief panel,
 * the ⌘K answer and Home's /ask cards. Sessions and the opener come from the
 * props, or from the chief panel's context when there is one.
 */
export default function ChiefText({
  text,
  sessions,
  onOpenSession
}: {
  text: string
  sessions?: LiveSession[]
  /** Opens a session by its live key. */
  onOpenSession?: (liveKey: string) => void
}): React.JSX.Element {
  const ui = useContext(ChiefContext)
  const list = sessions ?? ui?.sessions ?? []
  const open = onOpenSession ?? ui?.openSessionKey
  const linked = linkSessionTitles(text, list)
  return (
    <MarkdownText
      text={linked}
      onNoteLink={(target) => {
        const hit = resolveNoteLink(target, list)
        if (hit?.kind === 'session') open?.(hit.liveKey)
      }}
    />
  )
}
