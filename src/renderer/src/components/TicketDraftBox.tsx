import { useEffect, useState } from 'react'
import { Button, IconButton } from './primitives'
import { useChiefUi } from '../state/useChief'
import { refreshChiefKnown, useChiefKnown } from '../state/useChiefKnown'
import type { Proposal } from '../../../main/engine/proposals'

type RunOutcome = { ok: boolean; error?: string; result?: string }

/**
 * Tickets the chief drafted but wasn't sure about (most often the project):
 * one box in the chat to check them. Project, sprint and assignee are set once
 * for all of them; each title can be changed or the ticket left out. "Make"
 * runs each with your choices, and the chat then shows them as made.
 */
export default function TicketDraftBox(): React.JSX.Element | null {
  const ui = useChiefUi()
  const pr = ui.chief.proposals
  const known = useChiefKnown(ui.sessions)
  const drafts = pr.live.filter(
    // One you asked for with a project runs by itself: it never shows here.
    (p: Proposal) =>
      p.action === 'ticket' && p.byChief && p.state === 'open' && !p.asked && !pr.busy.has(p.id)
  )
  const [projects, setProjects] = useState<string[]>([])
  const [project, setProject] = useState('')
  const [sprint, setSprint] = useState<'backlog' | 'active'>('backlog')
  const [mine, setMine] = useState(true)
  const [titles, setTitles] = useState<Record<string, string>>({})
  const [making, setMaking] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    void window.api
      .invoke<{ projects: string[] }>('jira:status')
      .then((s) => setProjects(s.projects ?? []))
  }, [])
  // The chief's guess, if it made one, starts the project picker.
  const guess = drafts.find((d) => d.jiraProject)?.jiraProject ?? ''
  const chosen = project || (projects.includes(guess) ? guess : '')

  if (drafts.length === 0) return null
  const n = drafts.length
  const make = async (): Promise<void> => {
    setMaking(true)
    setError(null)
    for (const d of drafts) {
      const r = await window.api.invoke<RunOutcome>('proposals:run', d.id, {
        ticket: {
          draft: true,
          project: chosen,
          title: titles[d.id] ?? d.title,
          sprintId: sprint === 'active' ? (known.activeSprint?.id ?? null) : null,
          assignToMe: mine
        }
      })
      if (!r.ok) {
        setError(r.error ?? r.result ?? 'A ticket could not be made.')
        break
      }
    }
    setMaking(false)
    void refreshChiefKnown()
  }

  return (
    <section className="cr-draft" aria-label="Tickets to make" data-ticket-draft>
      <h3 className="cr-draft-title">{n === 1 ? '1 ticket to make' : `${n} tickets to make`}</h3>
      <div className="cr-draft-fields">
        <label className="cr-draft-field">
          <span>Project</span>
          <select value={chosen} onChange={(e) => setProject(e.target.value)} data-draft-project>
            <option value="" disabled>
              Choose
            </option>
            {projects.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
        </label>
        <label className="cr-draft-field">
          <span>Sprint</span>
          <select
            value={sprint}
            onChange={(e) => setSprint(e.target.value as 'backlog' | 'active')}
            data-draft-sprint
          >
            <option value="backlog">Backlog</option>
            {known.activeSprint && <option value="active">{known.activeSprint.name}</option>}
          </select>
        </label>
        <label className="cr-draft-field">
          <span>Assignee</span>
          <select
            value={mine ? 'me' : 'none'}
            onChange={(e) => setMine(e.target.value === 'me')}
            data-draft-assignee
          >
            <option value="me">Me</option>
            <option value="none">Unassigned</option>
          </select>
        </label>
      </div>
      <div className="cr-draft-rows">
        {drafts.map((d, i) => (
          <div key={d.id} className="cr-draft-row" data-draft-row={d.id}>
            <label className="cr-visually-hidden" htmlFor={`draft-${d.id}`}>
              Title {i + 1}
            </label>
            <input
              id={`draft-${d.id}`}
              className="cr-draft-input"
              value={titles[d.id] ?? d.title}
              onChange={(e) => setTitles({ ...titles, [d.id]: e.target.value })}
            />
            <IconButton
              icon="X"
              label="Leave this one out"
              size={28}
              variant="ghost"
              data-draft-remove={d.id}
              onClick={() => void pr.skip(d)}
            />
          </div>
        ))}
      </div>
      {error && <p className="cr-draft-error">{error}</p>}
      <div className="cr-draft-actions">
        <Button
          variant="filled"
          size="compact"
          data-draft-make
          disabled={!chosen || making}
          title={!chosen ? 'Choose a project first' : undefined}
          onClick={() => void make()}
        >
          {making ? 'Making…' : n === 1 ? 'Make 1 ticket' : `Make ${n} tickets`}
        </Button>
        <Button
          variant="ghost"
          size="compact"
          data-draft-cancel
          disabled={making}
          onClick={() => void Promise.all(drafts.map((d) => pr.skip(d)))}
        >
          Cancel
        </Button>
      </div>
    </section>
  )
}
