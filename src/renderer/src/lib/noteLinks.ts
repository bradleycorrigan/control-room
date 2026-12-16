import type { LiveSession } from '../../../main/store/types'

// [[PROJ-101]] and [[session name]] inside a note. One reader for the links,
// shared by the Markdown view (which draws them), the backlinks (which count
// them) and the resolver (which says where a click goes).

/** `[[words]]`: no brackets or line breaks inside. */
export const WIKI_LINK_SOURCE = '\\[\\[([^\\[\\]\\n]+)\\]\\]'

const TICKET_KEY = /^[A-Za-z][A-Za-z0-9_]*-\d+$/

export const isTicketKey = (target: string): boolean => TICKET_KEY.test(target.trim())

/** Two spellings of one link match: case and extra spaces don't matter. */
export const normalizeTarget = (target: string): string =>
  target.trim().replace(/\s+/g, ' ').toLowerCase()

/** Every link target in a note, as written, once each. */
export function noteTargets(text: string): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const m of text.matchAll(new RegExp(WIKI_LINK_SOURCE, 'g'))) {
    const key = normalizeTarget(m[1])
    if (key && !seen.has(key)) {
      seen.add(key)
      out.push(m[1].trim())
    }
  }
  return out
}

/** Sessions whose notes link to any of these names. */
export function sessionsMentioning(
  targets: string[],
  sessions: LiveSession[],
  exceptRecordId?: string
): LiveSession[] {
  const wanted = new Set(targets.filter(Boolean).map(normalizeTarget))
  if (wanted.size === 0) return []
  return sessions.filter((s) => {
    const r = s.record
    if (!r?.notes || r.deletedAt || r.id === exceptRecordId) return false
    return noteTargets(r.notes).some((t) => wanted.has(normalizeTarget(t)))
  })
}

export type NoteLinkTarget =
  { kind: 'ticket'; key: string } | { kind: 'session'; liveKey: string } | null

/** Where a link goes: a ticket key to its ticket, a name to the session called that. */
export function resolveNoteLink(target: string, sessions: LiveSession[]): NoteLinkTarget {
  if (isTicketKey(target)) return { kind: 'ticket', key: target.trim().toUpperCase() }
  const name = normalizeTarget(target)
  const hit = sessions.find(
    (s) => s.record && !s.record.deletedAt && normalizeTarget(s.record.title) === name
  )
  return hit ? { kind: 'session', liveKey: hit.key } : null
}

/**
 * Wraps each session title found in `text` as a [[link]], so the Markdown view
 * draws it as a link that opens the session. Titles under four letters are
 * skipped (they match too much), as are ones already linked or in `code`.
 */
export function linkSessionTitles(text: string, sessions: LiveSession[]): string {
  const titles = [
    ...new Set(
      sessions
        .filter((s) => s.record && !s.record.deletedAt)
        .map((s) => s.record!.title.trim())
        .filter((t) => t.length >= 4 && !/[[\]\n`]/.test(t))
    )
  ].sort((a, b) => b.length - a.length)
  if (titles.length === 0) return text
  const escaped = titles.map((t) => t.replace(/[.*+?^${}()|\\]/g, '\\$&'))
  // Skip `code` and anything already inside [[ ]].
  const re = new RegExp(`(\`[^\`]*\`|\\[\\[[^\\]]*\\]\\])|(${escaped.join('|')})`, 'gi')
  return text.replace(re, (m, skip: string | undefined) => (skip ? m : `[[${m}]]`))
}
