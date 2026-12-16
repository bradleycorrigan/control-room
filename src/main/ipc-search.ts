import { ipcMain } from 'electron'
import { getState } from './store/store'
import { findSessionTranscriptPath } from './exec/transcripts'
import { messagesOf, mtimeOf, refresh } from './exec/messageIndex'
import {
  matchKind,
  queryPhrase,
  queryWords,
  rankHits,
  snippetFor,
  type Snippet
} from './exec/messageSearch'

export interface MessageHit {
  /** The session record's id: what the renderer opens. */
  sessionId: string
  claudeSessionId: string
  entryId: string
  sessionTitle: string
  projectName: string
  role: 'user' | 'assistant'
  at: string | null
  snippet: Snippet
}

export interface MessageSearchResult {
  hits: MessageHit[]
  /** Every message that matched, not only the ones returned. */
  total: number
  /** False while some transcripts are still being read; ask again shortly. */
  complete: boolean
}

// How long one search waits for transcripts still being read. Whatever is
// read by then is searched; the rest keeps loading for the next keystroke.
const BUDGET_MS = 250
const MAX_LIMIT = 100

export async function searchMessages(query: string, limit: number): Promise<MessageSearchResult> {
  const words = queryWords(query)
  if (words.length === 0) return { hits: [], total: 0, complete: true }
  const phrase = queryPhrase(query)
  const state = getState()
  const projectName = new Map(state.projects.map((p) => [p.id, p.name]))

  // One transcript per session: the one its chat shows.
  const sources: { path: string; record: (typeof state.sessions)[number]; claudeId: string }[] = []
  const seen = new Set<string>()
  for (const record of state.sessions) {
    if (record.deletedAt) continue
    const claudeId = record.claudeSessionId ?? record.originalClaudeSessionId
    if (!claudeId) continue
    const path = findSessionTranscriptPath(claudeId)
    if (!path || seen.has(path)) continue
    seen.add(path)
    sources.push({ path, record, claudeId })
  }
  // Newest transcripts first, so a search that times out has read the ones you care about.
  sources.sort((a, b) => mtimeOf(b.path) - mtimeOf(a.path))

  const reads = sources.map((s) => refresh(s.path))
  let timer: NodeJS.Timeout | undefined
  const finished = await Promise.race([
    Promise.all(reads).then(() => true),
    new Promise<boolean>((resolve) => {
      timer = setTimeout(() => resolve(false), BUDGET_MS)
    })
  ])
  clearTimeout(timer)

  const found: { kind: number; at: number; source: number; msg: number }[] = []
  sources.forEach((s, source) => {
    const msgs = messagesOf(s.path)
    for (let msg = 0; msg < msgs.length; msg++) {
      const kind = matchKind(msgs[msg], words, phrase)
      if (kind) found.push({ kind, at: msgs[msg].at, source, msg })
    }
  })
  found.sort(rankHits)
  const hits = found.slice(0, Math.min(Math.max(1, limit), MAX_LIMIT)).map((f): MessageHit => {
    const s = sources[f.source]
    const m = messagesOf(s.path)[f.msg]
    return {
      sessionId: s.record.id,
      claudeSessionId: s.claudeId,
      entryId: m.id,
      sessionTitle: s.record.title,
      projectName: projectName.get(s.record.projectId) ?? '',
      role: m.role,
      at: m.at ? new Date(m.at).toISOString() : null,
      snippet: snippetFor(m, words, phrase)
    }
  })
  return { hits, total: found.length, complete: finished }
}

/** IPC for ⌘K message search. The renderer sends the words and a count; it gets ids and snippets back. */
export function registerSearchIpc(): void {
  ipcMain.handle('search:messages', (_evt, query: unknown, limit: unknown) =>
    searchMessages(typeof query === 'string' ? query : '', typeof limit === 'number' ? limit : 8)
  )
}
