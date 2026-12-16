import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { AppSettings, LiveSession } from '../../../main/store/types'
import {
  carryCandidates,
  dayKey,
  keepCarried,
  lineStatus,
  nextDayKey,
  parseDayKey,
  progress,
  standupText,
  ticketKeyIn,
  wrapUp,
  wrapUpDue,
  type DayDoc,
  type DayLine,
  type LineStatus
} from '../../../main/days'
import {
  copyText,
  createSession,
  getAppSettings,
  getDay,
  getDayBefore,
  getJiraStatus,
  getSessionTicketLinks,
  linkSessionToTicket,
  loadJiraBoard,
  onSettingsChanged,
  saveDay,
  setAppSettings,
  type JiraBoardData
} from '../api'
import { Button, Disclosure, Icon, IconButton, Popover, StatusDot } from '../components/primitives'
import { statusWord } from '../lib/statusWords'
import { sessionTitle } from '../lib/session-title'
import { useProjects } from '../state/useProjects'
import { useStoredState } from '../state/useStoredState'
import type { PushToast } from '../state/useToasts'
import type { ComposerSeed } from './backlog/ticketSessions'
import { Picker } from './backlog/Picker'
import { CreateTicket } from './backlog/CreateTicket'
import HomeRecent from './HomeRecent'
import HomeNotes from './HomeNotes'
import HomeGrid from './HomeGrid'
import ChiefPanel from './ChiefPanel'
import { NeedsYouWidget, SavedWidget, ThisCycleWidget, WorkingNowWidget } from './HomeWidgets'
import { TermChief, TermDay, type TermActions, type TermRow } from './HomeTerminal'
import { normalizeGrid, type HomeWidget, type WidgetKind } from '../../../main/homeGrid'
import { useChiefUi } from '../state/useChief'
import './home-day.css'

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December'
]
const SAVE_DELAY_MS = 400
const DEFAULT_WRAP_TIME = '17:30'
/** Below this page width the chief leaves the side and opens as a panel from a button. */
const NARROW_BELOW = 900

const stamp = (): number => Date.now()
const uid = (): string => crypto.randomUUID().slice(0, 12)

/** A line's status for its dot: colour from the session status tokens, word from the Sessions list. */
const DOT_STATUS: Record<LineStatus, LiveSession['status']> = {
  needs_attention: 'needs_attention',
  errored: 'errored',
  working: 'working',
  ready: 'ready',
  done: 'done'
}

interface HomeDayProps {
  dock?: React.ReactNode
  sessions: LiveSession[]
  onOpenSession?: (liveKey: string, background?: boolean) => void
  onViewAllSessions?: () => void
  onSessionsChanged?: () => void
  onStartTicketSession?: (seed: ComposerSeed) => void
  onOpenTicket?: (key: string) => void
  pushToast?: PushToast
}

/**
 * Home as one page for today: your intentions as a list, free notes under it,
 * what you left open yesterday, and an optional wrap-up in the evening. A line
 * takes its dot and words from the sessions linked to it; it never ticks itself.
 */
export default function HomeDay({
  dock,
  sessions,
  onOpenSession,
  onViewAllSessions,
  onSessionsChanged,
  onStartTicketSession,
  onOpenTicket,
  pushToast
}: HomeDayProps): React.JSX.Element {
  const { projects } = useProjects()
  const [now, setNow] = useState(() => new Date())
  const today = dayKey(now)
  const [day, setDay] = useState<DayDoc | null>(null)
  const [previous, setPrevious] = useState<{ date: string; day: DayDoc } | null>(null)
  const [settings, setSettings] = useState<Partial<AppSettings>>({})
  const chiefUi = useChiefUi()
  // The page's own width, not the window's: the sidebar takes some of it.
  const [rootEl, setRootEl] = useState<HTMLElement | null>(null)
  const [narrow, setNarrow] = useState(false)
  useEffect(() => {
    if (!rootEl) return
    const measure = (): void => setNarrow(rootEl.clientWidth < NARROW_BELOW)
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(rootEl)
    return () => ro.disconnect()
  }, [rootEl])
  // Terminal look: which side single keys belong to.
  const [zone, setZone] = useState<'list' | 'chief'>('list')

  // The newest copy of the day, so a save never writes a stale one.
  const dayRef = useRef<DayDoc | null>(null)
  const dateRef = useRef(today)
  const dirty = useRef(false)
  const timer = useRef<number | null>(null)

  const flush = useCallback((): void => {
    if (timer.current !== null) window.clearTimeout(timer.current)
    timer.current = null
    if (dirty.current && dayRef.current) {
      dirty.current = false
      void saveDay(dateRef.current, dayRef.current)
    }
  }, [])
  const commit = useCallback(
    (next: DayDoc): void => {
      dayRef.current = next
      dirty.current = true
      setDay(next)
      if (timer.current !== null) window.clearTimeout(timer.current)
      timer.current = window.setTimeout(flush, SAVE_DELAY_MS)
    },
    [flush]
  )
  const update = useCallback(
    (fn: (d: DayDoc) => DayDoc): void => {
      if (dayRef.current) commit(fn(dayRef.current))
    },
    [commit]
  )

  // The clock, for midnight and the wrap-up time.
  useEffect(() => {
    const t = window.setInterval(() => setNow(new Date()), 30_000)
    return () => window.clearInterval(t)
  }, [])

  // Load today, and the last day before it, whenever the date changes.
  useEffect(() => {
    let cancelled = false
    flush()
    dateRef.current = today
    void Promise.all([getDay(today), getDayBefore(today)]).then(([loaded, before]) => {
      if (cancelled) return
      dayRef.current = loaded
      dirty.current = false
      setDay(loaded)
      setPrevious(before)
    })
    return () => {
      cancelled = true
    }
  }, [today, flush])
  useEffect(() => flush, [flush])

  useEffect(() => {
    void getAppSettings().then(setSettings)
    return onSettingsChanged(setSettings)
  }, [])

  // Jira: the board, for "Make a ticket" and to know when a ticket's PR merged.
  const [board, setBoard] = useState<JiraBoardData | null>(null)
  const [jiraProjects, setJiraProjects] = useState<string[]>([])
  const [ticketLinks, setTicketLinks] = useState<Record<string, string>>({})
  useEffect(() => {
    let cancelled = false
    void getJiraStatus().then(async (status) => {
      if (cancelled || !status.configured) return
      setJiraProjects(status.projects)
      const [loaded, linked] = await Promise.all([loadJiraBoard(), getSessionTicketLinks()])
      if (cancelled) return
      setTicketLinks(linked)
      if (loaded.ok) setBoard(loaded.value)
    })
    const off = window.api.on('jira:boardRefreshed', () => {
      void loadJiraBoard().then((r) => {
        if (!cancelled && r.ok) setBoard(r.value)
      })
    })
    return () => {
      cancelled = true
      off()
    }
  }, [])

  // Sessions by record id, for the dots.
  const byRecord = useMemo(() => {
    const map = new Map<string, LiveSession>()
    for (const s of sessions) if (s.record) map.set(s.record.id, s)
    return map
  }, [sessions])
  const linked = useCallback(
    (line: DayLine): LiveSession[] =>
      line.sessionIds.map((id) => byRecord.get(id)).filter((s): s is LiveSession => Boolean(s)),
    [byRecord]
  )
  const statusOf = useCallback(
    (line: DayLine): LineStatus | null =>
      lineStatus(
        linked(line).map((s) => ({ status: s.status, archived: Boolean(s.record?.archivedAt) }))
      ),
    [linked]
  )
  const issueOf = (key?: string): JiraBoardData['issues'][number] | undefined =>
    key ? board?.issues.find((i) => i.key === key) : undefined

  // ---- Starting a session from a line ----
  const [projectId, setProjectId] = useStoredState<string>('home-day-project', '')
  const [projectAsk, setProjectAsk] = useState<{
    lineId: string
    text: string
    anchor: HTMLElement
  } | null>(null)
  const startFor = useCallback(
    async (lineId: string, text: string, project: string): Promise<void> => {
      const result = await createSession({
        creationId: crypto.randomUUID(),
        projectId: project,
        investigate: true,
        prompt: text
      })
      if (!result.ok || !result.record) {
        pushToast?.(`Could not start the session: ${result.error ?? 'unknown error'}`)
        return
      }
      const record = result.record
      const key = dayRef.current?.lines.find((l) => l.id === lineId)?.ticketKey
      if (key) await linkSessionToTicket(record.id, key).catch(() => null)
      update((d) => ({
        ...d,
        lines: d.lines.map((l) =>
          l.id === lineId && !l.sessionIds.includes(record.id)
            ? { ...l, sessionIds: [...l.sessionIds, record.id] }
            : l
        )
      }))
      onSessionsChanged?.()
      pushToast?.(`Started in ${projects.find((p) => p.id === project)?.name ?? 'General'}.`)
    },
    [update, onSessionsChanged, pushToast, projects]
  )
  const startSession = (lineId: string, text: string, anchor: HTMLElement): void => {
    if (projectId && projects.some((p) => p.id === projectId)) {
      void startFor(lineId, text, projectId)
    } else {
      setProjectAsk({ lineId, text, anchor })
    }
  }

  // ---- Editing the list ----
  const addLine = (text: string, sessionIds: string[]): DayLine => {
    const line: DayLine = {
      id: uid(),
      text,
      done: false,
      sessionIds,
      ticketKey: ticketKeyIn(text) ?? undefined,
      createdAt: Date.now()
    }
    update((d) => ({ ...d, lines: [...d.lines, line] }))
    return line
  }
  const patchLine = (id: string, patch: Partial<DayLine>): void =>
    update((d) => ({ ...d, lines: d.lines.map((l) => (l.id === id ? { ...l, ...patch } : l)) }))
  const toggleDone = (line: DayLine): void =>
    patchLine(
      line.id,
      line.done ? { done: false, doneAt: undefined } : { done: true, doneAt: stamp() }
    )
  const removeLine = (line: DayLine): void => {
    const index = dayRef.current?.lines.findIndex((l) => l.id === line.id) ?? -1
    update((d) => ({ ...d, lines: d.lines.filter((l) => l.id !== line.id) }))
    pushToast?.('Removed the line.', {
      action: {
        label: 'Undo',
        onClick: () =>
          update((d) => {
            const lines = d.lines.slice()
            lines.splice(Math.min(Math.max(index, 0), lines.length), 0, line)
            return { ...d, lines }
          })
      }
    })
  }

  const [editingId, setEditingId] = useState<string | null>(null)
  const [ticketFor, setTicketFor] = useState<DayLine | null>(null)

  // ---- Copy for standup ----
  const [copied, setCopied] = useState<string | null>(null)
  const copyAnchor = useRef<HTMLElement | null>(null)
  const copyStandup = async (anchor: HTMLElement): Promise<void> => {
    if (!day) return
    const blockedLineIds = day.lines
      .filter((l) => {
        const s = statusOf(l)
        return s === 'needs_attention' || s === 'errored'
      })
      .map((l) => l.id)
    const text = standupText({ yesterday: previous?.day ?? null, today: day, blockedLineIds })
    const r = await copyText(text)
    if (!r.ok) {
      pushToast?.(`Could not copy: ${r.error ?? 'unknown error'}`)
      return
    }
    copyAnchor.current = anchor
    setCopied(text)
  }

  const [recentOpen, setRecentOpen] = useStoredState<boolean>('home-day-recent-open', false)

  const layout = settings.homeLayout ?? 'document'
  const look = settings.homeLook ?? 'standard'
  const chiefOn = settings.homeChief !== false
  const cycleReady = Boolean(board && jiraProjects.length > 0)
  const widgets = useMemo(
    () => normalizeGrid(settings.homeGrid, (k) => k !== 'cycle' || cycleReady),
    [settings.homeGrid, cycleReady]
  )
  const showDock = layout === 'document' && Boolean(dock) && chiefOn && !narrow
  const inGrid = layout === 'grid'
  const terminal = look === 'terminal' && layout === 'document'
  // A docked chief is on screen: the title bar's chief button and ⌘J go to its
  // box instead of sliding a second copy over the page.
  const chiefDocked = showDock || (inGrid && widgets.some((w) => w.kind === 'chief'))
  const { mode: chiefMode, setMode: setChiefMode } = chiefUi
  useEffect(() => {
    if (!chiefDocked || chiefMode !== 'panel') return
    setChiefMode('closed')
    document
      .querySelector<HTMLElement>('.chief--docked .chief-input, .term--chief .term-input')
      ?.focus()
  }, [chiefDocked, chiefMode, setChiefMode])

  const saveGrid = useCallback((next: HomeWidget[]): void => {
    setSettings((cur) => ({ ...cur, homeGrid: next }))
    void setAppSettings({ homeGrid: next })
  }, [])

  const saveEdit = (line: DayLine, text: string, sessionIds: string[]): void => {
    patchLine(line.id, {
      text,
      sessionIds,
      ticketKey: line.ticketKey ?? ticketKeyIn(text) ?? undefined
    })
    setEditingId(null)
  }

  if (!day) return <div ref={setRootEl} className="home-screen home-screen--day" />

  const date = parseDayKey(today)
  const heading = `${WEEKDAYS[date.getDay()]} ${date.getDate()} ${MONTHS[date.getMonth()]}`
  const carry = carryCandidates(previous?.day ?? null, day)
  const carryDay = previous ? WEEKDAYS[parseDayKey(previous.date).getDay()] : ''
  const wrapEnabled = settings.homeWrapUp !== false
  const wrapTime = settings.homeWrapUpTime ?? DEFAULT_WRAP_TIME
  const wrapDue = wrapUpDue(now, wrapTime, wrapEnabled, day)
  const projectChoices = projects.map((p) => ({
    value: p.id,
    label: p.name,
    icon: <Icon name={p.id === 'general' ? 'Terminal' : 'Folder'} size={14} />
  }))

  const saveWrapUp = async (carryIds: string[], wants: string[]): Promise<void> => {
    const tomorrowKey = nextDayKey(today)
    const tomorrow = await getDay(tomorrowKey)
    const result = wrapUp(day, tomorrow, carryIds, wants, Date.now())
    await saveDay(tomorrowKey, result.tomorrow)
    commit(result.today)
    pushToast?.('Saved for tomorrow.')
  }

  // ---- The pieces, drawn once and placed by whichever layout is on ----
  const wrapCard = wrapDue && (
    <WrapUpCard
      day={day}
      onSave={(ids, wants) => void saveWrapUp(ids, wants)}
      onSkip={() => update((d) => ({ ...d, wrapUpDone: true }))}
      onCopy={(el) => void copyStandup(el)}
    />
  )

  const carryCard = carry.length > 0 && !terminal && (
    <section className="day-carry" data-day-carry>
      <div className="day-section-head">
        <h2 className="day-section-title">From {carryDay}</h2>
        <button
          type="button"
          className="day-link"
          onClick={() => update((d) => keepCarried(d, carry, [], Date.now()))}
        >
          Keep all
        </button>
      </div>
      {carry.map((l) => (
        <div key={l.id} className="day-carry-line" data-carry-line>
          <span className="day-dot" aria-hidden />
          <span className="day-carry-text">{l.text}</span>
          <Button
            variant="ghost"
            size="compact"
            onClick={() => update((d) => keepCarried(d, [l], [], Date.now()))}
          >
            Keep
          </Button>
          <Button
            variant="ghost"
            size="compact"
            onClick={() => update((d) => keepCarried(d, [], [l], Date.now()))}
          >
            Drop
          </Button>
        </div>
      ))}
    </section>
  )

  const todayList = (
    <section className="day-list" aria-label="Today">
      <h2 className="day-section-title">Today</h2>
      {day.lines.map((line) => (
        <DayRow
          key={line.id}
          line={line}
          sessions={linked(line)}
          status={statusOf(line)}
          ticketMerged={issueOf(line.ticketKey)?.pullRequests === 'merged'}
          editing={editingId === line.id}
          allSessions={sessions}
          canMakeTicket={Boolean(board && jiraProjects.length > 0)}
          onToggleDone={() => toggleDone(line)}
          onEdit={() => setEditingId(line.id)}
          onCancelEdit={() => setEditingId(null)}
          onSaveEdit={(text, sessionIds) => saveEdit(line, text, sessionIds)}
          onDelete={() => removeLine(line)}
          onStart={(anchor) => startSession(line.id, line.text, anchor)}
          onOpenSession={(s) => onOpenSession?.(s.key)}
          onOpenTicket={(key) => onOpenTicket?.(key)}
          onMakeTicket={() => setTicketFor(line)}
        />
      ))}
      <NewLine
        sessions={sessions}
        onAdd={(text, ids) => {
          addLine(text, ids)
        }}
        onAddAndStart={(text, ids, anchor) => {
          const line = addLine(text, ids)
          startSession(line.id, text, anchor)
        }}
      />
    </section>
  )

  const notes = (
    <HomeNotes value={day.notes} onChange={(value) => update((d) => ({ ...d, notes: value }))} />
  )

  const recent = (
    <Disclosure
      className="day-recent"
      label="Recent sessions and your tickets"
      open={recentOpen}
      onToggle={setRecentOpen}
    >
      <HomeRecent
        sessions={sessions}
        board={board}
        ticketLinks={ticketLinks}
        onOpenSession={onOpenSession}
        onViewAllSessions={onViewAllSessions}
        onSessionsChanged={onSessionsChanged}
        onStartTicketSession={onStartTicketSession}
        onOpenTicket={onOpenTicket}
        pushToast={pushToast}
      />
    </Disclosure>
  )

  const copyButton = (
    <Button
      variant="outlined"
      size="compact"
      data-day-standup
      onClick={(e) => void copyStandup(e.currentTarget)}
    >
      <Icon name="Copy" size={14} />
      Copy for standup
    </Button>
  )

  // The Chief button for a page too narrow to dock it.
  const chiefButton = dock && chiefOn && narrow && !inGrid && (
    <Button variant="outlined" size="compact" data-day-chief onClick={() => setChiefMode('panel')}>
      <Icon name="ChefHat" size={14} />
      Chief{chiefUi.chief.waiting > 0 ? ` · ${chiefUi.chief.waiting} waiting` : ''}
    </Button>
  )

  const header = (
    <header className="day-header">
      <h1 className="day-title">{heading}</h1>
      <div className="day-header-actions">
        {chiefButton}
        {copyButton}
      </div>
    </header>
  )

  const renderWidget = (kind: WidgetKind): React.ReactNode => {
    switch (kind) {
      case 'today':
        return todayList
      case 'notes':
        return notes
      case 'chief':
        return <ChiefPanel variant="docked" />
      case 'needs':
        return <NeedsYouWidget />
      case 'working':
        return <WorkingNowWidget sessions={sessions} onOpenSession={(k) => onOpenSession?.(k)} />
      case 'cycle':
        return <ThisCycleWidget board={board} onOpenTicket={onOpenTicket} />
      case 'saved':
        return <SavedWidget onOpenSession={(k) => onOpenSession?.(k)} />
    }
  }

  // ---- The terminal look draws the same lines with the same actions ----
  const termRows: TermRow[] = day.lines
    .filter((l) => l.text.trim())
    .map((line) => ({ line, status: statusOf(line), sessions: linked(line) }))
  const termActions: TermActions = {
    toggleDone,
    edit: (line) => setEditingId(line.id),
    remove: removeLine,
    open: (row, anchor) =>
      row.sessions.length > 0
        ? onOpenSession?.(row.sessions[0].key)
        : startSession(row.line.id, row.line.text, anchor),
    ticket: (row) => {
      if (row.line.ticketKey) onOpenTicket?.(row.line.ticketKey)
      else if (board && jiraProjects.length > 0) setTicketFor(row.line)
    },
    copy: (anchor) => void copyStandup(anchor)
  }

  const body = terminal ? (
    <div className="day-column day-column--term">
      {wrapCard}
      <TermDay
        date={date}
        day={day}
        rows={termRows}
        carry={carry.map((l) => ({ id: l.id, text: l.text }))}
        carryDay={carryDay}
        actions={termActions}
        editingId={editingId}
        renderEditor={(line) => (
          <LineInput
            initialText={line.text}
            initialSessionIds={line.sessionIds}
            sessions={sessions}
            autoFocus
            onSubmit={(text, ids) => (text ? saveEdit(line, text, ids) : setEditingId(null))}
            onCancel={() => setEditingId(null)}
          />
        )}
        newLine={
          <LineInput
            placeholder="add something for today"
            sessions={sessions}
            keepFocus
            onSubmit={(text, ids) => {
              addLine(text, ids)
            }}
            onSubmitAndStart={(text, ids, anchor) => {
              const line = addLine(text, ids)
              startSession(line.id, text, anchor)
            }}
          />
        }
        onNotes={(value) => update((d) => ({ ...d, notes: value }))}
        onKeepCarried={(id) =>
          update((d) =>
            keepCarried(d, id ? carry.filter((l) => l.id === id) : carry, [], Date.now())
          )
        }
        onDropCarried={(id) =>
          update((d) =>
            keepCarried(
              d,
              [],
              carry.filter((l) => l.id === id),
              Date.now()
            )
          )
        }
        active={zone === 'list' || !showDock}
        onActivate={() => setZone('list')}
        onGoChief={showDock ? () => setZone('chief') : undefined}
      />
    </div>
  ) : inGrid ? (
    <div className="day-column day-column--wide">
      {header}
      {wrapCard}
      {carryCard}
      <HomeGrid
        widgets={widgets}
        onChange={saveGrid}
        render={renderWidget}
        available={(k) => k !== 'cycle' || cycleReady}
      />
    </div>
  ) : (
    <div className="day-column">
      {header}
      {wrapCard}
      {carryCard}
      {todayList}
      {notes}
      {recent}
    </div>
  )

  return (
    <div
      ref={setRootEl}
      className={`home-screen home-screen--day${showDock ? ' home-screen--docked' : ''}${terminal ? ' home-screen--term' : ''}`}
    >
      <div className="day-page" data-home-day data-home-layout={layout} data-home-look={look}>
        {body}
        {showDock && (
          <aside className="day-dock">
            {terminal ? (
              <TermChief
                active={zone === 'chief'}
                onActivate={() => setZone('chief')}
                onLeave={() => setZone('list')}
              />
            ) : (
              dock
            )}
          </aside>
        )}
      </div>

      {projectAsk && (
        <Picker
          anchor={projectAsk.anchor}
          title="Project for this session"
          placeholder="Find a project…"
          emptyText="No projects yet"
          options={projectChoices}
          onPick={(id) => {
            setProjectId(id)
            void startFor(projectAsk.lineId, projectAsk.text, id)
          }}
          onClose={() => setProjectAsk(null)}
        />
      )}

      <Popover
        open={copied !== null}
        onClose={() => setCopied(null)}
        anchorRef={copyAnchor}
        placement="bottom-end"
        role="dialog"
        className="day-copied"
        aria-label="Copied for standup"
      >
        <p className="day-copied-title">
          <Icon name="Check" size={14} /> Copied for standup
        </p>
        <pre className="day-copied-text" data-day-copied>
          {copied}
        </pre>
      </Popover>

      {ticketFor && board && (
        <CreateTicket
          projects={jiraProjects}
          board={board}
          defaultInCycle={false}
          initialSummary={ticketFor.text}
          onCreated={(issue, skipped) => {
            patchLine(ticketFor.id, { ticketKey: issue.key })
            setBoard((b) => (b ? { ...b, issues: [issue, ...b.issues] } : b))
            pushToast?.(
              skipped.length
                ? `Created ${issue.key}. Jira wouldn’t set: ${skipped.join(', ')}`
                : `Created ${issue.key}`
            )
          }}
          onClose={() => setTicketFor(null)}
        />
      )}
    </div>
  )
}

// ---- One line ------------------------------------------------------------

function DayRow({
  line,
  sessions,
  status,
  ticketMerged,
  editing,
  allSessions,
  canMakeTicket,
  onToggleDone,
  onEdit,
  onCancelEdit,
  onSaveEdit,
  onDelete,
  onStart,
  onOpenSession,
  onOpenTicket,
  onMakeTicket
}: {
  line: DayLine
  sessions: LiveSession[]
  status: LineStatus | null
  ticketMerged: boolean
  editing: boolean
  allSessions: LiveSession[]
  canMakeTicket: boolean
  onToggleDone: () => void
  onEdit: () => void
  onCancelEdit: () => void
  onSaveEdit: (text: string, sessionIds: string[]) => void
  onDelete: () => void
  onStart: (anchor: HTMLElement) => void
  onOpenSession: (s: LiveSession) => void
  onOpenTicket: (key: string) => void
  onMakeTicket: () => void
}): React.JSX.Element {
  const menuAnchor = useRef<HTMLDivElement>(null)
  const [menuOpen, setMenuOpen] = useState(false)
  const unread = sessions.some((s) => s.unread)
  // Every linked session finished, or the ticket's pull request merged: offer
  // to tick the line. Never ticks it itself.
  const finished = (status === 'done' && sessions.length > 0) || ticketMerged
  const offerDone = !line.done && finished

  if (editing) {
    return (
      <div className="day-line day-line--editing" data-day-line>
        <span className={`day-dot${line.done ? ' day-dot--done' : ''}`} aria-hidden />
        <LineInput
          initialText={line.text}
          initialSessionIds={line.sessionIds}
          sessions={allSessions}
          autoFocus
          onSubmit={(text, ids) => (text ? onSaveEdit(text, ids) : onCancelEdit())}
          onCancel={onCancelEdit}
        />
      </div>
    )
  }

  return (
    <div className={`day-line${line.done ? ' day-line--done' : ''}`} data-day-line>
      <button
        type="button"
        className="day-dot-button"
        aria-label={line.done ? 'Mark not done' : 'Mark done'}
        aria-pressed={line.done}
        onClick={onToggleDone}
      >
        {line.done ? (
          <span className="day-dot day-dot--done" data-day-dot="done">
            <Icon name="Check" size={10} />
          </span>
        ) : status ? (
          <StatusDot status={DOT_STATUS[status]} size={10} read={!unread} data-day-dot={status} />
        ) : (
          <span className="day-dot" data-day-dot="none" />
        )}
      </button>
      <span className="day-line-text">{line.text}</span>
      {line.ticketKey && (
        <button
          type="button"
          className="day-key"
          data-day-key
          onClick={() => onOpenTicket(line.ticketKey!)}
        >
          {line.ticketKey}
        </button>
      )}
      {offerDone && (
        <button type="button" className="day-mark-done" data-day-mark-done onClick={onToggleDone}>
          Mark done?
        </button>
      )}
      <span className="day-words">
        {!line.done && status && (
          <span className="day-status-word" data-day-word={status}>
            {statusWord(DOT_STATUS[status])}
          </span>
        )}
      </span>
      <div className="day-actions" data-day-actions>
        <IconButton icon="Pencil" label="Edit" size={28} onClick={onEdit} />
        <IconButton
          icon="Check"
          label={line.done ? 'Not done' : 'Done'}
          size={28}
          onClick={onToggleDone}
        />
        <IconButton icon="Trash2" label="Delete" size={28} onClick={onDelete} />
        <span className="day-actions-divider" aria-hidden />
        {sessions.length === 1 ? (
          <Button variant="ghost" size="compact" onClick={() => onOpenSession(sessions[0])}>
            Open session
          </Button>
        ) : sessions.length > 1 ? (
          <div ref={menuAnchor}>
            <Button variant="ghost" size="compact" onClick={() => setMenuOpen((v) => !v)}>
              Open session
              <Icon name="ChevronDown" size={14} />
            </Button>
            <Popover
              open={menuOpen}
              onClose={() => setMenuOpen(false)}
              anchorRef={menuAnchor}
              placement="bottom-end"
              role="menu"
              className="day-menu"
              aria-label="Linked sessions"
            >
              {sessions.map((s) => (
                <button
                  key={s.key}
                  type="button"
                  role="menuitem"
                  className="cr-popover-item"
                  onClick={() => {
                    setMenuOpen(false)
                    onOpenSession(s)
                  }}
                >
                  <StatusDot status={s.status} size={8} read />
                  <span className="day-menu-title">{sessionTitle(s)}</span>
                </button>
              ))}
            </Popover>
          </div>
        ) : (
          <Button variant="ghost" size="compact" onClick={(e) => onStart(e.currentTarget)}>
            Start session
          </Button>
        )}
        {line.ticketKey ? (
          <Button variant="ghost" size="compact" onClick={() => onOpenTicket(line.ticketKey!)}>
            Open {line.ticketKey}
          </Button>
        ) : (
          canMakeTicket && (
            <Button variant="ghost" size="compact" onClick={onMakeTicket}>
              Make a ticket
            </Button>
          )
        )}
      </div>
    </div>
  )
}

// ---- The empty line at the end of the list ------------------------------

function NewLine({
  sessions,
  onAdd,
  onAddAndStart
}: {
  sessions: LiveSession[]
  onAdd: (text: string, sessionIds: string[]) => void
  onAddAndStart: (text: string, sessionIds: string[], anchor: HTMLElement) => void
}): React.JSX.Element {
  return (
    <div className="day-line day-line--new">
      <span className="day-dot" aria-hidden />
      <LineInput
        placeholder="Add something for today"
        sessions={sessions}
        keepFocus
        onSubmit={(text, ids) => onAdd(text, ids)}
        onSubmitAndStart={onAddAndStart}
      />
    </div>
  )
}

/**
 * A text line you type into. Typing @ opens a picker over your sessions and
 * links the one you choose; Enter saves, ⌘↵ saves and starts a session.
 */
function LineInput({
  initialText = '',
  initialSessionIds = [],
  placeholder,
  sessions,
  autoFocus,
  keepFocus,
  onSubmit,
  onSubmitAndStart,
  onCancel
}: {
  initialText?: string
  initialSessionIds?: string[]
  placeholder?: string
  sessions: LiveSession[]
  autoFocus?: boolean
  /** Clear and stay focused after a submit, for the empty line at the end. */
  keepFocus?: boolean
  onSubmit: (text: string, sessionIds: string[]) => void
  onSubmitAndStart?: (text: string, sessionIds: string[], anchor: HTMLElement) => void
  onCancel?: () => void
}): React.JSX.Element {
  const [text, setText] = useState(initialText)
  const [ids, setIds] = useState<string[]>(initialSessionIds)
  const [pickerAt, setPickerAt] = useState<HTMLElement | null>(null)
  const input = useRef<HTMLInputElement>(null)
  // Escape cancels, and the blur that follows must not save.
  const cancelled = useRef(false)

  const choices = sessions
    .filter((s) => s.record && !ids.includes(s.record.id) && s.status !== 'missing')
    .map((s) => ({
      value: s.record!.id,
      label: sessionTitle(s),
      icon: <StatusDot status={s.status} size={8} read />
    }))
  const titleOf = (id: string): string => {
    const s = sessions.find((x) => x.record?.id === id)
    return s ? sessionTitle(s) : 'Session'
  }

  const submit = (start: boolean): void => {
    const value = text.trim()
    if (!value) {
      if (!keepFocus) onSubmit('', ids)
      return
    }
    if (start && onSubmitAndStart && input.current) onSubmitAndStart(value, ids, input.current)
    else onSubmit(value, ids)
    if (keepFocus) {
      setText('')
      setIds([])
    }
  }

  return (
    <div className="day-input-wrap">
      <input
        ref={input}
        className="day-input"
        data-day-input={keepFocus ? 'new' : 'edit'}
        aria-label={keepFocus ? 'New line' : 'Edit line'}
        placeholder={placeholder}
        value={text}
        autoFocus={autoFocus}
        onChange={(e) => {
          const value = e.target.value
          if (value.endsWith('@') && !pickerAt) {
            setText(value.slice(0, -1))
            setPickerAt(e.target)
          } else setText(value)
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return
          if (e.key === 'Enter') {
            e.preventDefault()
            submit(e.metaKey || e.ctrlKey)
          } else if (e.key === 'Escape' && onCancel) {
            e.preventDefault()
            cancelled.current = true
            onCancel()
          }
        }}
        onBlur={() => {
          // Editing in place saves on leaving; the picker taking focus is not leaving.
          if (!keepFocus && !pickerAt && !cancelled.current) submit(false)
        }}
      />
      {ids.map((id) => (
        <span key={id} className="day-chip" data-day-chip>
          {titleOf(id)}
          <button
            type="button"
            aria-label={`Unlink ${titleOf(id)}`}
            onClick={() => setIds(ids.filter((x) => x !== id))}
          >
            <Icon name="X" size={12} />
          </button>
        </span>
      ))}
      {pickerAt && (
        <Picker
          anchor={pickerAt}
          title="Link a session"
          placeholder="Find a session…"
          emptyText="No sessions to link"
          options={choices}
          onPick={(id) => setIds((cur) => (cur.includes(id) ? cur : [...cur, id]))}
          onClose={() => {
            setPickerAt(null)
            requestAnimationFrame(() => input.current?.focus())
          }}
        />
      )}
    </div>
  )
}

// ---- The evening card ----------------------------------------------------

function WrapUpCard({
  day,
  onSave,
  onSkip,
  onCopy
}: {
  day: DayDoc
  onSave: (carryIds: string[], wants: string[]) => void
  onSkip: () => void
  onCopy: (anchor: HTMLElement) => void
}): React.JSX.Element {
  const { done, total } = progress(day)
  const open = day.lines.filter((l) => !l.done && l.text.trim())
  const [skipped, setSkipped] = useState<string[]>([])
  const [wants, setWants] = useState<string[]>([''])
  const carryIds = open.filter((l) => !skipped.includes(l.id)).map((l) => l.id)
  const setWant = (i: number, value: string): void =>
    setWants((cur) => cur.map((w, j) => (j === i ? value : w)))

  return (
    <section className="day-wrap" data-day-wrap>
      <h2 className="day-wrap-title">
        Wrapping up <span aria-hidden>·</span> {done} of {total} done
      </h2>
      {open.length > 0 && (
        <div className="day-wrap-group">
          <p className="day-wrap-label">Carry over to tomorrow</p>
          {open.map((l) => (
            <label key={l.id} className="day-wrap-check">
              <input
                type="checkbox"
                checked={!skipped.includes(l.id)}
                onChange={(e) =>
                  setSkipped((cur) =>
                    e.target.checked ? cur.filter((x) => x !== l.id) : [...cur, l.id]
                  )
                }
              />
              <span>{l.text}</span>
            </label>
          ))}
        </div>
      )}
      <div className="day-wrap-group">
        <p className="day-wrap-label">Tomorrow I want to…</p>
        {wants.map((w, i) => (
          <input
            key={i}
            className="day-input day-wrap-input"
            aria-label="Tomorrow I want to"
            data-day-want
            value={w}
            placeholder={i === 0 ? 'Add something for tomorrow' : ''}
            onChange={(e) => setWant(i, e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && w.trim() && i === wants.length - 1) {
                e.preventDefault()
                setWants((cur) => [...cur, ''])
              }
            }}
            autoFocus={i > 0}
          />
        ))}
      </div>
      <div className="day-wrap-buttons">
        <Button variant="filled" size="compact" onClick={() => onSave(carryIds, wants)}>
          Save for tomorrow
        </Button>
        <Button variant="ghost" size="compact" onClick={onSkip}>
          Skip
        </Button>
        <Button variant="ghost" size="compact" onClick={(e) => onCopy(e.currentTarget)}>
          Copy for standup
        </Button>
      </div>
    </section>
  )
}
