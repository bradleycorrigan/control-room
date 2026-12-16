import type { LiveSession, SessionStatus } from '../../../main/store/types'
import type { CheckoutBranch, MessageHit } from '../api-palette'
import type { IconName } from './primitives'

export type SectionId =
  | 'ask'
  | 'tickets'
  | 'tabs'
  | 'sessions'
  | 'projects'
  | 'commands'
  | 'branches'
  | 'messages'
  | 'themes'
  // The launchpad's own groups, shown before you type.
  | 'needs'
  | 'recent'
  | 'mine'
  | 'do'

/** A ticket as the palette needs it: enough to list and to preview. */
export interface PaletteTicket {
  key: string
  summary: string
  status: string
  statusCategory: string
  cycle: string | null
  description: string
}

export interface PaletteItem {
  id: string
  section: SectionId
  label: string
  sublabel?: string
  searchText: string
  /** The tile icon and its colour token. */
  icon?: IconName
  tone?: string
  /** Shown as key chips on the right. */
  shortcut?: string
  /** Choosing it opens something inside the palette, so the palette stays open. */
  stay?: boolean
  /** A message that matched: drawn as a title line over a snippet. */
  message?: MessageHit
  /** A session: drawn with its status as a dot and a word. */
  session?: LiveSession
  status?: SessionStatus
  ticket?: PaletteTicket
  branch?: { projectId: string; projectName: string; entry: CheckoutBranch }
  /** Small text on the right of a row, such as "3h ago". */
  meta?: string
  /** A launchpad card, not a row. */
  card?: boolean
  run: () => void
  /** ⌘↵: open it in a new tab. Present on sessions only. */
  runBackground?: () => void
}
