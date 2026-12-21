import { useEffect, useState } from 'react'
import { Button } from './primitives'
import { StatusGlyph } from '../screens/backlogGlyphs'
import { assignJiraIssue, setJiraSprint } from '../api'
import { useChiefUi } from '../state/useChief'
import { refreshChiefKnown, useChiefKnown } from '../state/useChiefKnown'
import { relativeTime } from '../lib/format-time'

export interface MadeTicket {
  key: string
  title: string
}

/**
 * The tickets the chief just made, as one box: a row each (key, title,
 * status, assignee) that opens the ticket, with Assign to me on the row,
 * and for all of them Assign all to me and Add to the running sprint. It
 * reads the board, so it shows each ticket as it is now, not as it was made.
 */
export default function TicketReceipt({
  made,
  at
}: {
  made: MadeTicket[]
  at: string | null
}): React.JSX.Element {
  const ui = useChiefUi()
  const known = useChiefKnown(ui.sessions)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const rows = made.map((m) => ({ ...m, now: known.tickets.get(m.key.toUpperCase()) ?? null }))

  // A ticket made a moment ago may not be on the board read yet: read it again once.
  const missing = rows.some((r) => !r.now)
  useEffect(() => {
    if (missing) void refreshChiefKnown()
  }, [missing])

  const project = rows[0]?.now?.project ?? made[0]?.key.split('-')[0] ?? ''
  const notMine = rows.filter((r) => !r.now?.assignedToMe)
  const sprint = known.activeSprint
  const outOfSprint = sprint ? rows.filter((r) => r.now?.sprint !== sprint.name) : []

  const run = async (
    label: string,
    keys: string[],
    act: (key: string) => Promise<{ ok: boolean; error?: string }>
  ): Promise<void> => {
    setBusy(label)
    setError(null)
    const results = await Promise.all(keys.map((k) => act(k)))
    setBusy(null)
    const failed = results.find((r) => !r.ok)
    if (failed) setError(failed.error ?? 'That didn’t work for every ticket.')
    void refreshChiefKnown()
  }

  return (
    <section className="cr-receipt" aria-label="Tickets made" data-ticket-receipt>
      <div className="cr-receipt-head">
        <h3 className="cr-receipt-title">
          {made.length === 1 ? '1 ticket made' : `${made.length} tickets made`}
          {project ? ` in ${project}` : ''}
        </h3>
        {at && <span className="cr-receipt-when">{relativeTime(Date.parse(at))}</span>}
      </div>
      {rows.map((r) => (
        <div key={r.key} className="cr-receipt-row" data-receipt-row={r.key}>
          <button
            type="button"
            className="cr-receipt-open"
            onClick={() => ui.openTicket?.(r.key)}
            title={`Open ${r.key}`}
          >
            <span className="cr-receipt-key">{r.key}</span>
            <span className="cr-receipt-name">{r.now?.summary ?? r.title}</span>
            <span className="cr-receipt-status">
              {r.now && <StatusGlyph name={r.now.status} category={r.now.category} size={12} />}
              {r.now?.status ?? ''}
            </span>
            <span className="cr-receipt-who">
              {r.now?.assignedToMe ? 'You' : (r.now?.assignee ?? 'Unassigned')}
            </span>
          </button>
          {r.now && !r.now.assignedToMe && (
            <Button
              variant="outlined"
              size="compact"
              className="cr-receipt-row-action"
              data-receipt-assign={r.key}
              disabled={busy !== null}
              onClick={() => void run(`assign:${r.key}`, [r.key], (k) => assignJiraIssue(k, true))}
            >
              Assign to me
            </Button>
          )}
        </div>
      ))}
      {error && <p className="cr-receipt-error">{error}</p>}
      {(notMine.length > 0 || outOfSprint.length > 0) && (
        <div className="cr-receipt-foot">
          {notMine.length > 0 && (
            <Button
              variant="filled"
              size="compact"
              data-receipt-assign-all
              disabled={busy !== null}
              onClick={() =>
                void run(
                  'assign-all',
                  notMine.map((r) => r.key),
                  (k) => assignJiraIssue(k, true)
                )
              }
            >
              {busy === 'assign-all'
                ? 'Assigning…'
                : notMine.length === 1
                  ? 'Assign to me'
                  : 'Assign all to me'}
            </Button>
          )}
          {sprint && outOfSprint.length > 0 && (
            <Button
              variant="outlined"
              size="compact"
              data-receipt-sprint
              disabled={busy !== null}
              onClick={() =>
                void run(
                  'sprint',
                  outOfSprint.map((r) => r.key),
                  (k) => setJiraSprint(k, sprint.id)
                )
              }
            >
              {busy === 'sprint' ? 'Adding…' : `Add to ${sprint.name}`}
            </Button>
          )}
        </div>
      )}
    </section>
  )
}
