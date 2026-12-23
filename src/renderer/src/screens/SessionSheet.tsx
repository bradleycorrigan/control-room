import { useEffect, useRef, useState } from 'react'
import type { LiveSession } from '../../../main/store/types'
import { splitReviewFiles } from '../../../main/exec/reviewFilter'
import { getDefaultBranch, getGitStatus, openSessionInIde, putAside } from '../api'
import { getShipInfo, pushSessionBranch } from '../api-sessions'
import { useDismissible } from '../keyboard'
import { shipSessionFiles } from '../lib/shipSession'
import { relativeTime } from '../lib/format-time'
import { tidyMessage } from '../lib/tidyMessage'
import { ClaudeMessage } from '../components/ChatView'
import { Button, Icon, KeyChips, StatusDot } from '../components/primitives'
import { useProjectBranches } from '../state/useProjectBranches'
import type { PushToast } from '../state/useToasts'
import GitTab from './tabs/GitTab'
import './session-sheet.css'

interface Entry {
  kind: string
  id: string
  text?: string
  at?: string | null
}

/** The words that name the state, as the chief's card does. */
function stateWord(status: string): string {
  if (status === 'working') return 'Working'
  if (status === 'waiting') return 'Needs an answer'
  if (status === 'errored') return 'Errored'
  return 'Your turn'
}

/**
 * Review a session without leaving the screen: what it said on the left, its
 * changes (the Projects Git view, embedded) on the right. Ship, Put aside,
 * Clean up and sending a reply all close it; a failure keeps it open with the
 * reason. Esc or the cross closes it and hands focus back to what opened it.
 */
export default function SessionSheet({
  session,
  projectName,
  onClose,
  onOpenSession,
  onSessionsChanged,
  pushToast
}: {
  session: LiveSession
  projectName: string
  onClose: () => void
  onOpenSession: (liveKey: string) => void
  onSessionsChanged: () => void
  pushToast: PushToast
}): React.JSX.Element | null {
  const record = session.record
  const sheetRef = useRef<HTMLDivElement>(null)
  const opener = useRef<HTMLElement | null>(
    document.activeElement instanceof HTMLElement ? document.activeElement : null
  )
  // Left edge: just right of the frame's sidebar, wherever that is.
  const [left] = useState(() => {
    const right =
      document.querySelector<HTMLElement>('[data-sidebar]')?.getBoundingClientRect().right ?? 0
    return right > 40 ? right + 12 : 24
  })
  const [entries, setEntries] = useState<Entry[] | null>(null)
  const [draft, setDraft] = useState('')
  const [status, setStatus] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [mainName, setMainName] = useState('main')
  const [stat, setStat] = useState<{ files: number; added: number; removed: number } | null>(null)

  const close = (): void => {
    onClose()
    const el = opener.current
    if (el?.isConnected) el.focus()
  }
  useDismissible(true, 'modal', close)

  const projectId = record?.projectId ?? ''
  const { branches, prs, cleaning, cleanUp, confirmNode } = useProjectBranches(projectId, {
    pushToast,
    onSessionsChanged,
    // Cleaning up a branch ends the review.
    onCleaned: () => close()
  })

  useEffect(() => {
    if (!projectId) return
    void getDefaultBranch(projectId)
      .then(setMainName)
      .catch(() => undefined)
  }, [projectId])

  // The session's last words and what it was asked.
  useEffect(() => {
    const id = session.claudeSessionId
    if (!id) return
    let alive = true
    const load = (): void => {
      void window.api
        .invoke<{ entries?: Entry[] } | null>('chat:transcript', id)
        .then((r) => alive && r?.entries && setEntries(r.entries))
    }
    load()
    const t = setInterval(load, 2000)
    return () => {
      alive = false
      clearInterval(t)
    }
  }, [session.claudeSessionId])

  // Totals for the header: files from git's own status, lines from the branch's diffstat.
  useEffect(() => {
    if (!record) return
    let alive = true
    void Promise.all([
      getGitStatus(record.projectId, record.id).catch(() => null),
      getShipInfo(record.id).catch(() => null)
    ]).then(([st, ship]) => {
      if (!alive) return
      const split = st ? splitReviewFiles(st.files) : null
      setStat({
        files: split ? split.changes.length + split.fresh.length : (ship?.git?.filesChanged ?? 0),
        added: ship?.git?.added ?? 0,
        removed: ship?.git?.removed ?? 0
      })
    })
    return () => {
      alive = false
    }
  }, [record])

  if (!record) return null
  const lastIdx = entries ? entries.map((e) => e.kind).lastIndexOf('assistant') : -1
  const said = lastIdx >= 0 && entries ? entries[lastIdx] : null
  const asked = entries
    ? [...entries.slice(0, Math.max(lastIdx, 0))].reverse().find((e) => e.kind === 'user')
    : null
  const pr = prs[record.id]
  const prOpen = pr?.state === 'OPEN'

  const fail = (what: string, error?: string): void => {
    setBusy(null)
    setStatus(tidyMessage(error ?? what))
  }
  const done = (): void => {
    setBusy(null)
    onSessionsChanged()
    close()
  }

  const ship = async (): Promise<void> => {
    setBusy('ship')
    setStatus('Shipping…')
    if (prOpen) {
      const r = await pushSessionBranch(record.id)
      return r.ok ? done() : fail('Couldn’t push', r.error)
    }
    const st = await getGitStatus(record.projectId, record.id).catch(() => null)
    const split = st ? splitReviewFiles(st.files) : null
    const files = split ? [...split.changes, ...split.fresh].map((f) => f.path) : []
    const r = await shipSessionFiles(record.id, files, record.title)
    if (r.ok) return done()
    fail('Couldn’t ship it', r.error)
  }
  const aside = async (): Promise<void> => {
    setBusy('aside')
    const when = new Date().toLocaleString()
    const r = await putAside(record.projectId, `${record.branch} · ${when}`, record.id)
    return r.ok ? done() : fail('Couldn’t put it aside', r.error)
  }
  const reply = async (): Promise<void> => {
    const text = draft.trim()
    if (!text || busy) return
    setBusy('reply')
    setStatus('Sending…')
    const d = await window.api.invoke<{ state: string; reason?: string } | null>(
      'delivery:send',
      record.id,
      text
    )
    if (!d || d.state === 'failed') return fail('Couldn’t send the reply', d?.reason)
    setDraft('')
    done()
  }
  const openEditor = async (): Promise<void> => {
    const r = await openSessionInIde(record.id)
    if (!r.ok) pushToast(r.error ?? 'Couldn’t open the editor.', { tone: 'error' })
  }

  return (
    <div
      ref={sheetRef}
      className="session-sheet"
      role="dialog"
      aria-label={`Review ${record.title}`}
      data-session-sheet={record.id}
      style={{ left }}
    >
      <header className="session-sheet-head">
        {/* The dot says what the word says: a session up for review is finished,
            even when its pane has gone (stopped), so no in-progress spinner. */}
        <StatusDot
          status={stateWord(session.status) === 'Your turn' ? 'done' : session.status}
          size={8}
          aria-label={stateWord(session.status)}
        />
        <b className="session-sheet-title">{record.title}</b>
        <span className="session-sheet-word" data-status={session.status}>
          {stateWord(session.status)}
        </span>
        <span className="session-sheet-muted">{projectName}</span>
        <span className="session-sheet-grow" />
        <Button
          variant="ghost"
          size="compact"
          data-sheet-open-session
          onClick={() => {
            close()
            onOpenSession(session.key)
          }}
        >
          Open session
        </Button>
        <button
          type="button"
          className="session-sheet-close"
          aria-label="Close"
          data-sheet-close
          onClick={close}
        >
          <Icon name="X" size={16} />
        </button>
      </header>
      <div className="session-sheet-body">
        <section className="session-sheet-said" aria-label={`${record.title} said`}>
          <div className="session-sheet-cap">Last message</div>
          <div className="session-sheet-said-body" data-sheet-said>
            {said?.text ? (
              <ClaudeMessage
                key={said.id}
                text={said.text}
                at={said.at ?? null}
                claudeSessionId={session.claudeSessionId}
              />
            ) : (
              <span className="session-sheet-muted">
                {entries ? 'Nothing said yet.' : 'Loading…'}
              </span>
            )}
            {asked?.text && (
              <div className="session-sheet-earlier">
                You asked: “{asked.text.split('\n')[0].slice(0, 80)}”
                {asked.at ? `, ${relativeTime(Date.parse(asked.at))}` : ''}
              </div>
            )}
          </div>
          <div className="session-sheet-reply">
            <textarea
              className="session-sheet-reply-box"
              aria-label={`Reply to ${record.title}`}
              placeholder="Reply"
              rows={2}
              value={draft}
              data-sheet-reply
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault()
                  void reply()
                }
              }}
            />
            <KeyChips keys="⏎" className="session-sheet-reply-key" />
          </div>
        </section>
        <section className="session-sheet-changes" aria-label="Changes">
          <div className="session-sheet-changes-head">
            <b>Changes</b>
            <span className="session-sheet-muted">
              {record.branch} → {mainName}
              {stat ? `, ${stat.files} file${stat.files === 1 ? '' : 's'}` : ''}
              {stat && (stat.added || stat.removed) ? (
                <>
                  , <span className="session-sheet-add">+{stat.added}</span>{' '}
                  <span className="session-sheet-del">−{stat.removed}</span>
                </>
              ) : null}
            </span>
            <span className="session-sheet-grow" />
            <Button variant="ghost" size="compact" onClick={() => void openEditor()}>
              Open in editor
            </Button>
          </div>
          <div className="session-sheet-git">
            <GitTab
              embedded
              projectId={record.projectId}
              sessionId={record.id}
              branches={branches}
              prs={prs}
              cleaning={cleaning}
              onCleanUp={(id) => void cleanUp(id)}
              pushToast={pushToast}
            />
          </div>
          <div className="session-sheet-foot">
            <Button
              variant="filled"
              size="compact"
              data-sheet-ship
              disabled={busy !== null}
              onClick={() => void ship()}
            >
              Ship
            </Button>
            <Button
              variant="outlined"
              size="compact"
              data-sheet-aside
              disabled={busy !== null}
              onClick={() => void aside()}
            >
              Put aside
            </Button>
            <Button
              variant="outlined"
              size="compact"
              data-sheet-cleanup
              disabled={busy !== null || cleaning}
              onClick={() => void cleanUp(record.id)}
            >
              Clean up
            </Button>
            <span className="session-sheet-grow" />
            <span className="session-sheet-muted" data-sheet-status role="status">
              {status}
            </span>
          </div>
        </section>
      </div>
      {confirmNode}
    </div>
  )
}
