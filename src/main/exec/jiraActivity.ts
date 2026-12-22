// Jira's changelog as the quiet lines of a ticket's timeline. Pure, so
// scripts/verify-pure-logic.ts can check it without Electron.

/** One line of a ticket's history, from Jira's changelog. */
export interface JiraActivity {
  id: string
  at: string
  who: string
  text: string
}

export interface ChangelogHistory {
  id?: string
  created?: string
  author?: { displayName?: string }
  items?: Array<{ field?: string; fromString?: string | null; toString?: string | null }>
}

/** Jira's changelog as the quiet lines of the timeline: the changes people follow a ticket by. */
export function activityFrom(histories: ChangelogHistory[]): JiraActivity[] {
  const out: JiraActivity[] = []
  for (const h of histories) {
    for (const [n, it] of (h.items ?? []).entries()) {
      const to = it.toString ?? ''
      let text: string | null = null
      switch ((it.field ?? '').toLowerCase()) {
        case 'status':
          text = to ? `Moved to ${to}` : null
          break
        case 'assignee':
          text = to ? `Assigned to ${to}` : 'Unassigned'
          break
        case 'priority':
          text = to ? `Priority set to ${to}` : null
          break
        case 'sprint': {
          // Jira lists every cycle the ticket is in ("Sprint 4, Sprint 5"), so
          // say only what changed.
          const names = (v?: string | null): string[] =>
            (v ?? '')
              .split(',')
              .map((n) => n.trim())
              .filter(Boolean)
          const was = names(it.fromString)
          const added = names(to).filter((n) => !was.includes(n))
          text = added.length ? `Added to ${added.join(', ')}` : 'Taken out of its cycle'
          break
        }
        case 'parent':
        case 'epic link':
          text = to ? `Put under ${to}` : 'Taken out of its epic'
          break
        default:
          break
      }
      if (text && h.created) {
        out.push({
          id: `${h.id ?? out.length}-${n}`,
          at: h.created,
          who: h.author?.displayName ?? 'Someone',
          text
        })
      }
    }
  }
  return out.sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, 40)
}

/** One change of status, from Jira's changelog. */
export interface StatusMove {
  /** When, as an ISO date. */
  at: string
  from: string
  to: string
}

/** The ticket's status changes, oldest first. Jira's bulk call may send dates as numbers. */
export function statusMovesFrom(
  histories: (Omit<ChangelogHistory, 'created'> & { created?: string | number })[]
): StatusMove[] {
  const out: StatusMove[] = []
  for (const h of histories) {
    const at = dateOf(h.created)
    if (!at) continue
    for (const it of h.items ?? []) {
      if ((it.field ?? '').toLowerCase() !== 'status') continue
      if (typeof it.toString !== 'string' || !it.toString) continue
      out.push({ at, from: it.fromString ?? '', to: it.toString })
    }
  }
  return out.sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
}

/** An ISO date from Jira's text, seconds or milliseconds; null when it is none of them. */
function dateOf(v: string | number | undefined): string | null {
  if (v === undefined) return null
  const n = typeof v === 'number' ? v : /^\d+$/.test(v) ? Number(v) : NaN
  const ms = Number.isFinite(n) ? (n < 1e12 ? n * 1000 : n) : Date.parse(String(v))
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null
}
