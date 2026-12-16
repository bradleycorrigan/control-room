import { useEffect, useState } from 'react'
import type { LiveSession, SessionRecord } from '../../../main/store/types'
import type { CliHistoryEntry } from '../../../main/exec/transcripts'
import { Button, Count, Icon, SegmentedControl, StatusDot, Switch } from '../components/primitives'
import { STATUS_WORDS } from '../components/primitives/Badge'
import {
  listCliHistory,
  listWorktreePullRequests,
  openExternal,
  resumeCliSession,
  resumeSession,
  type WorktreePullRequest
} from '../api'
import { relativeTime } from '../lib/format-time'
import { useTicketKeys } from '../state/useTicketKeys'
import type { PushToast } from '../state/useToasts'
import { markSessionDone } from '../lib/markDone'

// Plan 3, Part 4 — Recent (this app's own sessions) and CLI (transcripts
// written by Claude Code sessions started outside the app) history, both
// read-only from disk, behind one Recent | CLI segmented control.

// 'done' is the user's own verdict: they are finished with this session. It
// is not the transient `done` status the agent's Stop hook sets, which decays
// after half an hour — a row can carry that badge and still be Active here.
// The stored field is still `archivedAt`; only the word people read changed.
type SessionState = 'active' | 'done' | 'ended'
type HistoryView = 'running' | 'stopped' | 'done' | 'ended' | 'all'

// Active splits in two for the filter bar: Running has an agent alive, Stopped
// does not but can be reopened. Both are still Active in the sense above.
const VIEW_CAPTION: Record<HistoryView, string> = {
  running: 'Agents running now. Marking one done puts it aside without stopping it.',
  stopped: 'Not running, but ready to open. Marking one done puts it aside.',
  done: 'Finished with, not lost. Resume brings one back.',
  ended: 'Nothing here can start again: the session was deleted, or no conversation was recorded.',
  all: 'Every session in this project.'
}

const VIEW_EMPTY: Record<HistoryView, string> = {
  running: 'Nothing running in this project.',
  stopped: 'Nothing stopped.',
  done: 'Nothing marked done.',
  ended: 'Nothing here.',
  all: 'No sessions yet.'
}

const WEEK_MS = 7 * 24 * 60 * 60 * 1000

interface Props {
  projectId: string
  records: SessionRecord[]
  findLiveKey: (recordId: string) => string | null
  /**
   * Whether the agent is actually running. Not the same as having a live
   * session key: discovery surfaces stopped and missing records as sessions
   * too, so findLiveKey answers "is there a row for this", which is true for
   * everything and told these three states apart not at all.
   */
  isRunning: (recordId: string) => boolean
  /** The record's live session, for its status and last activity. */
  liveOf: (recordId: string) => LiveSession | undefined
  /** Opens a Jira ticket in the side panel, with the list's tickets for J/K. */
  onOpenTicket?: (key: string, list?: string[]) => void
  onOpenSession: (liveKey: string) => void
  pushToast: PushToast
  /** Refreshes the project's records after one is put back on the board. */
  onRecordsChanged: () => void
  // Dev shot harness only — lands directly on the CLI sub-tab.
  initialTab?: 'recent' | 'cli'
}

export default function HistoryPanel({
  projectId,
  records,
  findLiveKey,
  isRunning,
  liveOf,
  onOpenTicket,
  onOpenSession,
  pushToast,
  onRecordsChanged,
  initialTab
}: Props): React.JSX.Element {
  // Terminal sessions (read-only transcripts found on disk) join the list when
  // this is on. Not a separate tab set: they are one more source, not a state.
  const [includeTerminal, setIncludeTerminal] = useState(initialTab === 'cli')
  const [cliEntries, setCliEntries] = useState<CliHistoryEntry[]>([])
  const [cliLoaded, setCliLoaded] = useState(false)
  const [busySessionId, setBusySessionId] = useState<string | null>(null)
  // null until someone picks one, so the default follows the data: Running
  // when anything runs, else Stopped.
  const [chosenView, setChosenView] = useState<HistoryView | null>(
    initialTab === 'cli' ? 'all' : null
  )
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [pickAnchor, setPickAnchor] = useState<string | null>(null)
  const [bulkBusy, setBulkBusy] = useState(false)
  // "Over a week" is measured from when the panel opened.
  const [openedAt] = useState(() => Date.now())
  const ticketKey = useTicketKeys()
  // Each branch's latest pull request, filled in once gh answers.
  const [prs, setPrs] = useState<Record<string, WorktreePullRequest>>({})
  useEffect(() => {
    let live = true
    void listWorktreePullRequests(projectId).then((p) => {
      if (live) setPrs(p)
    })
    return () => {
      live = false
    }
  }, [projectId])

  const onArchive = async (record: SessionRecord): Promise<void> => {
    await markSessionDone(
      record,
      pushToast,
      onRecordsChanged,
      `${record.title} marked done. Nothing was stopped - resume it from here.`
    )
  }

  // The one way out of the archive, and it does what it says: the session
  // starts again and lands back on Active. Unarchiving on its own only moved a
  // row between lists, which is not a thing anyone wants to ask for.
  const onResume = async (record: SessionRecord): Promise<void> => {
    setBusySessionId(record.id)
    try {
      const result = await resumeSession(record.id)
      if (!result.ok) {
        pushToast(result.error ?? 'Could not resume it.')
        return
      }
      pushToast(`${record.title} resumed - it is back on Active.`)
      onRecordsChanged()
    } finally {
      setBusySessionId(null)
    }
  }

  useEffect(() => {
    let cancelled = false
    listCliHistory(projectId).then((entries) => {
      if (cancelled) return
      setCliEntries(entries)
      setCliLoaded(true)
    })
    return () => {
      cancelled = true
    }
  }, [projectId])

  const handleResume = async (entry: CliHistoryEntry, fork: boolean): Promise<void> => {
    if (busySessionId) return
    setBusySessionId(entry.sessionId)
    try {
      const result = await resumeCliSession(projectId, entry.sessionId, entry.cwd, fork)
      if (!result.ok) {
        pushToast(result.error ?? `Could not ${fork ? 'fork' : 'resume'} that session.`)
      }
    } catch {
      pushToast(`Could not ${fork ? 'fork' : 'resume'} that session.`)
    } finally {
      setBusySessionId(null)
    }
  }

  // Three states, and a session can only be in one of them.
  //
  //   Active  on the board — running, or ready to be opened. Mark it done.
  //   Done    finished with, but `claude --resume` has an id to bring it back.
  //   Ended   no conversation was recorded, so nothing can bring it back.
  //
  // The capability is what decides, not the label: a record with no
  // claudeSessionId can never leave Ended, whatever anyone clicks.
  const stateOf = (record: SessionRecord): SessionState => {
    // Deleted first: the id survives a delete but the worktree does not, so
    // capability, not the id, decides whether Resume is on offer.
    if (record.deletedAt) return 'ended'
    if (!record.claudeSessionId && !isRunning(record.id)) return 'ended'
    return record.archivedAt ? 'done' : 'active'
  }
  const running = records.filter((r) => stateOf(r) === 'active' && isRunning(r.id))
  const stopped = records.filter((r) => stateOf(r) === 'active' && !isRunning(r.id))
  const done = records.filter((r) => stateOf(r) === 'done')
  const ended = records.filter((r) => stateOf(r) === 'ended')
  const terminalCount = includeTerminal ? cliEntries.length : 0
  const view: HistoryView = chosenView ?? (running.length > 0 ? 'running' : 'stopped')
  const shown =
    view === 'running'
      ? running
      : view === 'stopped'
        ? stopped
        : view === 'done'
          ? done
          : view === 'ended'
            ? ended
            : records
  // Terminal sessions are never running here, so they sit with Stopped and All.
  const showTerminal = includeTerminal && (view === 'stopped' || view === 'all')

  // Most recently active first: the session you were just in is the one
  // you're looking for.
  const lastActive = (r: SessionRecord): number => liveOf(r.id)?.activityAt ?? r.createdAt
  const sorted = [...shown].sort((a, b) => lastActive(b) - lastActive(a))

  // Only rows that "Mark done" applies to can be picked.
  const pickable = (r: SessionRecord): boolean => stateOf(r) === 'active'
  const pickableIds = sorted.filter(pickable).map((r) => r.id)
  // A pick that left the view (marked done, or the filter changed) is dropped.
  const livePicked = pickableIds.filter((id) => picked.has(id))
  const pickedRecords = sorted.filter((r) => livePicked.includes(r.id))
  const pickedCount = livePicked.length
  const staleStopped =
    view === 'stopped' ? stopped.filter((r) => openedAt - lastActive(r) > WEEK_MS) : []

  const clearPicked = (): void => {
    setPicked(new Set())
    setPickAnchor(null)
  }

  const chooseView = (v: HistoryView): void => {
    setChosenView(v)
    clearPicked()
  }

  // Escape clears the picks, as it does for any transient selection.
  useEffect(() => {
    if (pickedCount === 0) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' && !e.defaultPrevented && !document.querySelector('.cr-modal')) {
        setPicked(new Set())
        setPickAnchor(null)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [pickedCount])

  // Shift extends from the last row picked to the row clicked; ⌘, or a plain
  // click once something is picked, adds or removes just that row.
  const pickRow = (id: string, range: boolean): void => {
    const next = new Set(livePicked)
    const from = pickAnchor ? pickableIds.indexOf(pickAnchor) : -1
    const to = pickableIds.indexOf(id)
    if (range && from >= 0 && to >= 0) {
      const [lo, hi] = from < to ? [from, to] : [to, from]
      for (const rid of pickableIds.slice(lo, hi + 1)) next.add(rid)
    } else if (next.has(id)) {
      next.delete(id)
    } else {
      next.add(id)
    }
    setPicked(next)
    setPickAnchor(id)
  }

  // The same action as the row's own "Mark done", once per picked session. Its
  // toasts are held back (one summary instead of one each), and the list
  // refreshes once at the end.
  const markPickedDone = async (): Promise<void> => {
    if (bulkBusy || pickedRecords.length === 0) return
    setBulkBusy(true)
    let failed = 0
    try {
      for (const record of pickedRecords) {
        if (!(await markSessionDone(record, undefined, () => {}))) failed++
      }
    } finally {
      setBulkBusy(false)
    }
    const ok = pickedRecords.length - failed
    clearPicked()
    onRecordsChanged()
    if (failed > 0) pushToast(`Could not mark ${failed} done.`, { tone: 'error' })
    if (ok > 0) {
      pushToast(`${ok} marked done. Nothing was stopped - resume them from Done.`, {
        tone: 'success'
      })
    }
  }

  // The shown rows' tickets, in order, so J/K steps through them.
  const shownTickets = [
    ...new Set(sorted.map((r) => ticketKey(r)).filter((k): k is string => k !== null))
  ]

  const renderRow = (
    record: SessionRecord,
    action: 'done' | 'resume' | null
  ): React.JSX.Element => {
    const liveKey = findLiveKey(record.id)
    const live = liveOf(record.id)
    const ticket = ticketKey(record)
    const pr = record.branch ? prs[record.branch] : undefined
    const activeAt = live?.activityAt ?? null
    const rowState = stateOf(record)
    const canPick = pickable(record)
    const isPicked = canPick && picked.has(record.id)
    const selecting = pickedCount > 0
    const interactive = Boolean(liveKey) || canPick
    return (
      <li
        key={record.id}
        className={`history-row${interactive ? ' history-row--clickable' : ''}${isPicked ? ' history-row--picked' : ''}`}
        data-record={record.id}
        aria-selected={canPick ? isPicked : undefined}
        onClick={
          interactive
            ? (e) => {
                // Shift, ⌘ or Ctrl picks; so does any click while picks exist.
                if (canPick && (e.shiftKey || e.metaKey || e.ctrlKey || selecting)) {
                  window.getSelection()?.removeAllRanges()
                  pickRow(record.id, e.shiftKey)
                } else if (liveKey) {
                  onOpenSession(liveKey)
                }
              }
            : undefined
        }
        onKeyDown={
          interactive
            ? (e) => {
                if (e.key === 'Enter' && liveKey) onOpenSession(liveKey)
                else if (e.key === ' ' && canPick) {
                  e.preventDefault()
                  pickRow(record.id, e.shiftKey)
                }
              }
            : undefined
        }
        role={interactive ? 'button' : undefined}
        tabIndex={interactive ? 0 : undefined}
        title={record.lastPrompt ?? undefined}
      >
        {selecting && canPick && (
          <span
            className={`history-row-check${isPicked ? ' history-row-check--on' : ''}`}
            aria-hidden
          >
            {isPicked && <Icon name="Check" size={12} strokeWidth={2.5} />}
          </span>
        )}
        <span className="history-row-status">
          {live && rowState !== 'ended' ? (
            <>
              <StatusDot
                status={live.status}
                size={8}
                read={!live.unread}
                aria-label={live.unread ? 'unread' : undefined}
              />
              <span>{STATUS_WORDS[live.status]}</span>
            </>
          ) : (
            <span className="history-row-faint">
              {rowState === 'ended' ? (record.deletedAt ? 'deleted' : 'no chat') : 'not running'}
            </span>
          )}
        </span>
        <span className="history-row-title">{record.title}</span>
        <span className="history-row-meta">
          {ticket &&
            (onOpenTicket ? (
              <button
                type="button"
                className="history-chip cr-tag history-chip--mono"
                title={`Open ${ticket} in Tickets`}
                onClick={(e) => {
                  e.stopPropagation()
                  onOpenTicket(ticket, shownTickets)
                }}
              >
                {ticket}
              </button>
            ) : (
              <span className="history-chip cr-tag history-chip--mono">{ticket}</span>
            ))}
          {pr && (
            <button
              type="button"
              className={`history-chip cr-tag history-chip--pr-${pr.state.toLowerCase()}`}
              title="Open the pull request on GitHub"
              onClick={(e) => {
                e.stopPropagation()
                void openExternal(pr.url)
              }}
            >
              <span className="history-chip-dot" aria-hidden />
              PR #{pr.number} {pr.state.toLowerCase()}
            </button>
          )}
          {record.branch && (
            <span className="history-row-branch" title={record.branch}>
              {record.branch}
            </span>
          )}
          <span
            className="history-row-time"
            title={`Started ${new Date(record.createdAt).toLocaleString()}`}
          >
            {activeAt
              ? `active ${relativeTime(activeAt)}`
              : `started ${relativeTime(record.createdAt)}`}
          </span>
        </span>
        {action && (
          <span className="history-row-actions">
            <Button
              variant="ghost"
              size="compact"
              disabled={busySessionId === record.id}
              onClick={(e) => {
                e.stopPropagation()
                if (action === 'done') void onArchive(record)
                else void onResume(record)
              }}
            >
              {action === 'done' ? 'Mark done' : 'Resume'}
            </Button>
          </span>
        )}
      </li>
    )
  }

  const renderTerminalRow = (entry: CliHistoryEntry): React.JSX.Element => (
    <li key={entry.sessionId} className="history-row" title={entry.label}>
      <span className="history-row-status">
        <span className="history-row-faint">terminal</span>
      </span>
      <span className="history-row-title">{entry.label}</span>
      <span className="history-row-meta">
        <span className="history-row-faint">
          {entry.messageCount} message{entry.messageCount === 1 ? '' : 's'}
        </span>
        {entry.gitBranch && (
          <span className="history-row-branch" title={entry.gitBranch}>
            {entry.gitBranch}
          </span>
        )}
        <span className="history-row-time">
          {entry.updatedAt ? `active ${relativeTime(entry.updatedAt)}` : ''}
        </span>
      </span>
      <span className="history-row-actions">
        <Button
          variant="ghost"
          size="compact"
          disabled={busySessionId === entry.sessionId}
          onClick={() => void handleResume(entry, false)}
        >
          Resume
        </Button>
        <Button
          variant="ghost"
          size="compact"
          disabled={busySessionId === entry.sessionId}
          onClick={() => void handleResume(entry, true)}
        >
          Fork
        </Button>
      </span>
    </li>
  )

  const rowAction = (r: SessionRecord): 'done' | 'resume' | null => {
    const st = stateOf(r)
    return st === 'active' ? 'done' : st === 'done' ? 'resume' : null
  }
  const terminalRows = showTerminal ? cliEntries : []
  const selectable = view === 'running' || view === 'stopped' || view === 'all'

  return (
    <section className="overview-section">
      <div className="overview-section-header-row">
        <h3 className="overview-section-header">History</h3>
      </div>

      {/* One bar: which sessions, and whether terminal ones join in. */}
      <div className="history-bar">
        <SegmentedControl<HistoryView>
          value={view}
          onChange={chooseView}
          aria-label="Which sessions to show"
          options={[
            { value: 'running', label: 'Running', count: running.length },
            { value: 'stopped', label: 'Stopped', count: stopped.length + terminalCount },
            { value: 'done', label: 'Done', count: done.length },
            { value: 'ended', label: 'Ended', count: ended.length },
            { value: 'all', label: 'All', count: records.length + terminalCount }
          ]}
        />
        <label
          className="history-terminal-toggle"
          title="Sessions you started by running claude yourself in a terminal. Read-only: Control Room found them on disk."
        >
          <Switch
            checked={includeTerminal}
            onChange={(e) => {
              setIncludeTerminal(e.target.checked)
              clearPicked()
            }}
          />
          Include terminal sessions
          {cliLoaded && <Count className="history-terminal-count" value={cliEntries.length} />}
        </label>
      </div>

      <p className="history-panel-caption history-panel-caption--state">
        {VIEW_CAPTION[view]}
        {showTerminal && ' Terminal sessions are read-only.'}
        {selectable &&
          pickedCount === 0 &&
          sorted.some(pickable) &&
          ' Shift-click rows to pick several.'}
        {staleStopped.length > 0 && pickedCount === 0 && (
          <>
            {' '}
            <button
              type="button"
              className="history-link"
              onClick={() => {
                setPicked(new Set(staleStopped.map((r) => r.id)))
                setPickAnchor(null)
              }}
            >
              Pick all stopped over a week ({staleStopped.length})
            </button>
          </>
        )}
      </p>

      {pickedCount > 0 && (
        <div className="history-pickbar" role="status">
          <span className="history-pickbar-count">{pickedCount} picked</span>
          <Button size="compact" disabled={bulkBusy} onClick={() => void markPickedDone()}>
            {bulkBusy ? 'Marking…' : `Mark ${pickedCount} done`}
          </Button>
          <Button variant="ghost" size="compact" disabled={bulkBusy} onClick={clearPicked}>
            Clear
          </Button>
        </div>
      )}

      {sorted.length === 0 && terminalRows.length === 0 ? (
        <p className="empty-state">
          {records.length === 0 && view === 'all' ? 'No sessions yet.' : VIEW_EMPTY[view]}
        </p>
      ) : (
        <ul className="history-list">
          {sorted.map((record) => renderRow(record, rowAction(record)))}
          {terminalRows.map(renderTerminalRow)}
        </ul>
      )}
    </section>
  )
}
