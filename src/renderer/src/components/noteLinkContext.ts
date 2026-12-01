import { createContext } from 'react'

/** Set by MarkdownText when its owner handles [[links]]; without it they read as plain words. */
export const NoteLinkContext = createContext<((target: string) => void) | null>(null)

/** Set where a reply is Claude's: `code` that is a file path then gets Reveal in Finder and Open, once it exists. */
export const PathActionsContext = createContext(false)
