import { useCallback, useEffect, useState } from 'react'
import {
  getMainStatus,
  openCleanMain,
  updateCleanMain,
  type CleanMainMode,
  type CleanMainResult,
  type MainStatus
} from '../../api-projects'
import { Button, useConfirm } from '../../components/primitives'
import { relativeTime } from '../../lib/format-time'
import type { PushToast } from '../../state/useToasts'
import './MainTab.css'

interface Props {
  projectId: string
  pushToast: PushToast
  /** Opens a session by its record id. */
  onOpenSession: (sessionId: string) => void
  /** Called after the clean copy moves, so the sidebar row re-reads its words. */
  onChanged: () => void
  /** Opens the New session sheet with this project chosen. */
  onStartSession?: () => void
}

/**
 * "Main": where the default branch stands against origin, where it is checked
 * out today, and one clean copy of it for the editor. Opening that copy is
 * how you reach true main when a worktree already holds the branch.
 */
export default function MainTab({
  projectId,
  pushToast,
  onOpenSession,
  onChanged,
  onStartSession
}: Props): React.JSX.Element {
  const [status, setStatus] = useState<MainStatus | null>(null)
  const [busy, setBusy] = useState<'open' | 'update' | null>(null)
  const [confirmNode, confirm] = useConfirm()

  const load = useCallback((): void => {
    void getMainStatus(projectId)
      .then(setStatus)
      .catch(() => setStatus(null))
  }, [projectId])
  useEffect(() => {
    load()
  }, [load])

  const act = async (kind: 'open' | 'update', mode: CleanMainMode = 'normal'): Promise<void> => {
    setBusy(kind)
    try {
      const run: Promise<CleanMainResult> =
        kind === 'open' ? openCleanMain(projectId, mode) : updateCleanMain(projectId, mode)
      const r = await run
      if (!r.ok && r.error) pushToast(r.error, { tone: 'error' })
      load()
      onChanged()
    } finally {
      setBusy(null)
    }
  }

  const discard = async (kind: 'open' | 'update'): Promise<void> => {
    const n = status?.clean.changes ?? 0
    const ok = await confirm({
      title: 'Discard changes in clean main?',
      danger: true,
      confirmLabel: 'Discard and update',
      body: (
        <p>
          {n} file{n === 1 ? '' : 's'} with changes in the clean copy will be lost. The copy then
          moves to the latest on origin/{status?.branch}.
        </p>
      )
    })
    if (ok) await act(kind, 'discard')
  }

  if (!status) {
    return (
      <div className="main-tab" data-main-pane>
        <header className="main-tab-head">
          <span className="main-tab-title">Main</span>
        </header>
      </div>
    )
  }
  const dirty = status.clean.changes > 0
  const held = status.checkedOut

  return (
    <div className="main-tab" data-main-pane>
      {confirmNode}
      <header className="main-tab-head">
        <div className="main-tab-name">
          <span className="main-tab-title">Main</span>
          <span className="main-tab-sub">
            {status.branch} · <span data-main-words>{status.words}</span>
          </span>
        </div>
        <div className="main-tab-actions">
          {onStartSession && (
            <Button
              variant="outlined"
              size="compact"
              data-main-start-session
              title="Opens New session with this project chosen. The sheet shows the branch it starts from."
              onClick={onStartSession}
            >
              Start a session from {status.branch}
            </Button>
          )}
          {!dirty && (
            <>
              <Button
                variant="ghost"
                size="compact"
                disabled={busy !== null}
                data-main-update
                onClick={() => void act('update')}
              >
                {busy === 'update' ? 'Updating…' : 'Update'}
              </Button>
              <Button
                variant="filled"
                size="compact"
                disabled={busy !== null}
                data-main-open
                onClick={() => void act('open')}
              >
                {busy === 'open' ? 'Opening…' : 'Open clean main in editor'}
              </Button>
            </>
          )}
        </div>
      </header>

      <div className="main-tab-body">
        {dirty && (
          <section className="main-tab-warn" data-main-dirty>
            <p>
              Clean main has changes: {status.clean.changes} file
              {status.clean.changes === 1 ? '' : 's'}. They stay as they are until you choose.
            </p>
            <div className="main-tab-actions">
              <Button
                variant="outlined"
                size="compact"
                disabled={busy !== null}
                data-main-open-anyway
                onClick={() => void act('open', 'anyway')}
              >
                Open anyway
              </Button>
              <Button
                variant="outlined"
                size="compact"
                disabled={busy !== null}
                data-main-discard
                onClick={() => void discard('open')}
              >
                Discard and update
              </Button>
            </div>
          </section>
        )}

        <section className="main-tab-section">
          <h3 className="main-tab-caption">Checked out now</h3>
          {held ? (
            <p className="main-tab-line">
              {held.isProject
                ? `In the project folder, on ${status.branch}.`
                : held.sessionId
                  ? `In a session's worktree, on ${status.branch}.`
                  : `In another worktree, on ${status.branch}.`}
              {held.sessionId && (
                <>
                  {' '}
                  <button
                    type="button"
                    className="main-tab-link"
                    onClick={() => onOpenSession(held.sessionId!)}
                  >
                    Open session
                  </button>
                </>
              )}
            </p>
          ) : (
            <p className="main-tab-line">{status.branch} is not checked out anywhere.</p>
          )}
          <p className="main-tab-line main-tab-muted">
            {status.clean.exists
              ? 'The clean copy sits detached at origin, so it never clashes with that.'
              : 'The clean copy is made the first time you open it.'}
          </p>
        </section>

        <section className="main-tab-section">
          <h3 className="main-tab-caption">Latest on origin/{status.branch}</h3>
          {status.recent.length === 0 ? (
            <p className="main-tab-line main-tab-muted">Nothing fetched from origin yet.</p>
          ) : (
            <ul className="main-tab-commits">
              {status.recent.map((c) => (
                <li key={c.sha} className="main-tab-commit">
                  <span className="main-tab-sha">{c.sha.slice(0, 7)}</span>
                  <span className="main-tab-subject" title={c.subject}>
                    {c.subject}
                  </span>
                  <span className="main-tab-when">{relativeTime(c.authoredAt)}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  )
}
