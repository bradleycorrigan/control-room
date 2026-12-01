import type { InboxItem } from '../../../main/engine/inboxEvents'

// The "Since 11:30" band at the top of the Inbox: what happened while you were
// away, a line each. Sessions and tickets are counted ("3 sessions finished");
// a pull request gets its own line, because its number is the point.

export interface DigestLine {
  id: string
  text: string
  /** The newest row the line stands for: what clicking it opens. */
  first: InboxItem
  /** All the rows it counts. */
  count: number
}

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`

const lower = (s: string): string => s.charAt(0).toLowerCase() + s.slice(1)

/** Lines for the rows after `since`, newest row first in each; empty when nothing happened. */
export function digestLines(items: InboxItem[], since: number): DigestLine[] {
  const after = items.filter((i) => i.at > since && !i.cleared).sort((a, b) => b.at - a.at)
  const lines: DigestLine[] = []
  const group = (
    id: string,
    kind: InboxItem['kind'],
    text: (n: number) => string,
    by: (i: InboxItem) => string = (i) => i.id
  ): void => {
    const rows = after.filter((i) => i.kind === kind)
    if (rows.length === 0) return
    const n = new Set(rows.map(by)).size
    lines.push({ id, text: text(n), first: rows[0], count: rows.length })
  }
  const session = (i: InboxItem): string => i.sessionKey ?? i.id
  group('finished', 'finished', (n) => `${plural(n, 'session', 'sessions')} finished`, session)
  group(
    'question',
    'question',
    (n) => `${n} ${n === 1 ? 'asked a question' : 'asked questions'}`,
    session
  )
  group(
    'failed',
    'failed',
    (n) => `${plural(n, 'session', 'sessions')} stopped with an error`,
    session
  )
  for (const pr of after.filter((i) => i.kind === 'pr').slice(0, 4))
    lines.push({
      id: pr.id,
      text: `PR #${pr.prNumber ?? ''} ${lower(pr.detail)}`,
      first: pr,
      count: 1
    })
  const tickets = after.filter((i) => i.kind === 'ticket')
  if (tickets.length === 1)
    lines.push({
      id: tickets[0].id,
      text: `${tickets[0].ticketKey} ${lower(tickets[0].detail)}`,
      first: tickets[0],
      count: 1
    })
  else
    group(
      'tickets',
      'ticket',
      (n) => `${plural(n, 'ticket', 'tickets')} moved`,
      (i) => i.ticketKey ?? i.id
    )
  return lines
}
