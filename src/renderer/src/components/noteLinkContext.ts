import { createContext } from 'react'
import type React from 'react'

/** Set by MarkdownText when its owner handles [[links]]; without it they read as plain words. */
export const NoteLinkContext = createContext<((target: string) => void) | null>(null)

/** Set where a reply is Claude's: `code` that is a file path then gets Reveal in Finder and Open, once it exists. */
export const PathActionsContext = createContext(false)

/** Set where a [[link]] can draw as something richer than a word (the chief's chips); null from it keeps the word. */
export const NoteChipContext = createContext<((target: string) => React.ReactNode | null) | null>(
  null
)
