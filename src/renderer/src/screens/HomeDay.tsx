import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ChiefDockContext } from '../components/chiefDockContext'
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
  stepDay,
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
  getWrittenDays,
  linkSessionToTicket,
  loadJiraBoard,
  onSettingsChanged,
  saveDay,
  setAppSettings,
  type JiraBoardData
} from '../api'
import {
  Button,
  Disclosure,
  Icon,
  IconButton,
  Popover,
  SegmentedControl,
  StatusDot
} from '../components/primitives'
import { statusWord } from '../lib/statusWords'
import { sessionTitle } from '../lib/session-title'
import { useProjects } from '../state/useProjects'
import { useStoredState } from '../state/useStoredState'
import type { PushToast } from '../state/useToasts'
import type { ComposerSeed } from './backlog/ticketSessions'
import { Picker } from './backlog/Picker'
import { TicketPicker } from './backlog/TicketPicker'
import TabGroupPill, { GroupSwatch } from '../components/TabGroupPill'
import { useTabLayoutInfo } from '../state/TabLayoutContext'
import type { TabGroup } from '../lib/tabLayout'
import { CreateTicket } from './backlog/CreateTicket'
import HomeRecent from './HomeRecent'
import HomeNotes from './HomeNotes'
import { keysFree } from '../lib/keysFree'
import { resolveNoteLink } from '../lib/noteLinks'
import HomeGrid from './HomeGrid'
import { getAllSessionPrNumbers } from '../api-sessions'
import ChiefPanel from './ChiefPanel'
import { useNeedCount } from '../state/useQueue'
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
  // A past day being looked at; null is the real today.
  const [viewed, setViewed] = useState<string | null>(null)
  const shown = viewed && viewed < today ? viewed : today
  const isPast = shown !== today
  const [written, setWritten] = useState<string[]>([])
  const [day, setDay] = useState<DayDoc | null>(null)
  const [previous, setPrevious] = useState<{ date: string; day: DayDoc } | null>(null)
  const [settings, setSettings] = useState<Partial<AppSettings>>({})
  const chiefUi = useChiefUi()
  // The queue's rows: the same number as the title bar's "N need you".
  const needYou = useNeedCount(chiefUi.chief.waiting)
  // The page's own width, not the window's: the sidebar takes some of it.
  const [rootEl, setRootEl] = useState<HTMLElement | null>(null)
  const [narrow, setNarrow] = useState(false)
  // Where the grid puts Edit layout: on the date's row.
  const [actionsEl, setActionsEl] = useState<HTMLElement | null>(null)
  // The chief column takes room from this page, so count it back in: the page
  // is narrow when it would be without the column.
  const dockCol = useContext(ChiefDockContext)
  const dockRoom = dockCol.width
  useEffect(() => {
    if (!rootEl) return
    const measure = (): void => setNarrow(rootEl.clientWidth + dockRoom < NARROW_BELOW)
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(rootEl)
    return () => ro.disconnect()
  }, [rootEl, dockRoom])
  // Terminal look: which side single keys belong to.
  const [zone, setZone] = useState<'list' | 'chief'>('list')

  // The newest copy of the day, so a save never writes a stale one.
  const dayRef = useRef<DayDoc | null>(null)
  const dateRef = useRef(shown)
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
    dateRef.current = shown
    void Promise.all([getDay(shown), getDayBefore(shown), getWrittenDays()]).then(
      ([loaded, before, keys]) => {
        if (cancelled) return
        setWritten(keys)
        dayRef.current = loaded
        dirty.current = false
        setDay(loaded)
        setPrevious(before)
      }
    )
    return () => {
      cancelled = true
    }
  }, [shown, flush])
  useEffect(() => flush, [flush])
  // The chief linked or ticked a line: take the saved copy, unless you are mid-edit.
  useEffect(
    () =>
      window.api.on('days:changed', (date) => {
        if (date !== dateRef.current || dirty.current) return
        void getDay(dateRef.current).then((fresh) => {
          if (dirty.current) return
          dayRef.current = fresh
          setDay(fresh)
        })
      }),
    []
  )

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
        pushToast?.(`Couldn’t start the session: ${result.error ?? 'unknown error'}`)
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
  const [ticketPick, setTicketPick] = useState<{ line: DayLine; anchor: HTMLElement } | null>(null)
  const [groupPick, setGroupPick] = useState<{ line: DayLine; anchor: HTMLElement } | null>(null)

  // ---- Groups: the tab groups from the Open sidebar ----
  const tabLayout = useTabLayoutInfo()
  const [grouped, setGrouped] = useStoredState<boolean>('home-day-grouped', true)
  const groupById = (id: string | undefined): TabGroup | null =>
    id ? (tabLayout.groups.find((g) => g.id === id) ?? null) : null
  // A line's group: the one picked by hand ('' is none), else its session's,
  // else that of a session linked to its ticket.
  const groupOfLine = (line: DayLine): TabGroup | null => {
    if (line.groupId !== undefined) return groupById(line.groupId)
    const own = linked(line)
      .map((s) => groupById(tabLayout.groupOf[s.key]))
      .find(Boolean)
    if (own) return own
    if (!line.ticketKey) return null
    const viaTicket = sessions
      .filter((s) => s.record && ticketLinks[s.record.id] === line.ticketKey)
      .map((s) => groupById(tabLayout.groupOf[s.key]))
      .find(Boolean)
    return viaTicket ?? null
  }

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
    // A done line's newest pull request, from the sessions linked to it.
    const bySession = await getAllSessionPrNumbers().catch(() => ({}) as Record<string, number[]>)
    const linePrs: Record<string, number> = {}
    for (const l of [...(previous?.day.lines ?? []), ...day.lines]) {
      const numbers = l.sessionIds.flatMap((id) => bySession[id] ?? [])
      if (l.done && numbers.length > 0) linePrs[l.id] = Math.max(...numbers)
    }
    const text = standupText({
      yesterday: previous?.day ?? null,
      today: day,
      blockedLineIds,
      linePrs
    })
    const r = await copyText(text)
    if (!r.ok) {
      pushToast?.(`Couldn’t copy: ${r.error ?? 'unknown error'}`)
      return
    }
    copyAnchor.current = anchor
    setCopied(text)
  }

  // [ and ] step through days when no text box has the keys.
  useEffect(() => {
    const on = (e: KeyboardEvent): void => {
      if ((e.key !== '[' && e.key !== ']') || !keysFree(e)) return
      const to =
        e.key === '['
          ? stepDay(written, shown, 'back', today)
          : stepDay(written, shown, 'forward', today)
      if (to === null) return
      e.preventDefault()
      setViewed(to === today ? null : to)
    }
    window.addEventListener('keydown', on)
    return () => window.removeEventListener('keydown', on)
  }, [written, shown, today])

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
  // The terminal look restyles the grid's widgets too; only the document is rebuilt as text.
  const termLook = look === 'terminal'
  const terminal = termLook && layout === 'document'
  // A docked chief is on screen: the title bar's chief button and ⌘J go to its
  // box instead of sliding a second copy over the page.
  const chiefDocked = showDock || (inGrid && widgets.some((w) => w.kind === 'chief'))
  const { mode: chiefMode, setMode: setChiefMode } = chiefUi
  // Home hands the docked chief to the column on the right of the frame.
  const { claim: claimDock, collapsed: dockFolded, setCollapsed: setDockFolded } = dockCol
  useEffect(() => {
    if (!showDock) return
    claimDock(true)
    return () => claimDock(false)
  }, [showDock, claimDock])
  useEffect(() => {
    if (!chiefDocked || chiefMode !== 'panel') return
    setChiefMode('closed')
    if (showDock && dockFolded) {
      setDockFolded(false)
      return
    }
    document
      .querySelector<HTMLElement>('.chief--docked .chief-input, .term--chief .term-input')
      ?.focus()
  }, [chiefDocked, chiefMode, setChiefMode, showDock, dockFolded, setDockFolded])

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

  const date = parseDayKey(shown)
  const heading = `${WEEKDAYS[date.getDay()]} ${date.getDate()} ${MONTHS[date.getMonth()]}`
  const carry = isPast ? [] : carryCandidates(previous?.day ?? null, day)
  const carryDay = previous ? WEEKDAYS[parseDayKey(previous.date).getDay()] : ''
  const wrapEnabled = settings.homeWrapUp !== false
  const wrapTime = settings.homeWrapUpTime ?? DEFAULT_WRAP_TIME
  const wrapDue = !isPast && wrapUpDue(now, wrapTime, wrapEnabled, day)
  const projectChoices = projects.map((p) => ({
    value: p.id,
    label: p.name,
    icon: <Icon name={p.id === 'general' ? 'Terminal' : 'Folder'} size={14} />
  }))

  const saveWrapUp = async (carryIds: string[], wants: string[]): Promise<void> => {
    const tomorrowKey = nextDayKey(shown)
    const tomorrow = await getDay(tomorrowKey)
    const result = wrapUp(day, tomorrow, carryIds, wants, Date.now())
    await saveDay(tomorrowKey, result.tomorrow)
    commit(result.today)
    pushToast?.('Saved for tomorrow.')
  }

  // ---- Browsing old days ----
  const prevDay = stepDay(written, shown, 'back', today)
  const nextDay = stepDay(written, shown, 'forward', today)
  const goTo = (date: string | null): void => {
    if (date === null) return
    setViewed(date === today ? null : date)
  }
  const dayNav = (
    <div className="day-nav" data-day-nav>
      <IconButton
        icon="ChevronLeft"
        label="Previous day"
        size={28}
        variant="ghost"
        disabled={prevDay === null}
        data-day-prev
        onClick={() => goTo(prevDay)}
      />
      {isPast && (
        <IconButton
          icon="ChevronRight"
          label="Next day"
          size={28}
          variant="ghost"
          data-day-next
          onClick={() => goTo(nextDay)}
        />
      )}
      {isPast && (
        <button type="button" className="day-link" data-day-back-today onClick={() => goTo(today)}>
          Back to today
        </button>
      )}
    </div>
  )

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

  const copyButton = (
    <Button
      variant="ghost"
      size="compact"
      data-day-standup
      onClick={(e) => void copyStandup(e.currentTarget)}
    >
      <Icon name="Copy" size={14} />
      Copy for standup
    </Button>
  )

  const renderLine = (line: DayLine): React.JSX.Element => (
    <DayRow
      key={line.id}
      group={groupOfLine(line)}
      line={line}
      sessions={linked(line)}
      status={statusOf(line)}
      ticketMerged={issueOf(line.ticketKey)?.pullRequests === 'merged'}
      editing={editingId === line.id}
      allSessions={sessions}
      onToggleDone={() => toggleDone(line)}
      onEdit={() => setEditingId(line.id)}
      onCancelEdit={() => setEditingId(null)}
      onSaveEdit={(text, sessionIds) => saveEdit(line, text, sessionIds)}
      onDelete={() => removeLine(line)}
      onStart={(anchor) => startSession(line.id, line.text, anchor)}
      onOpenSession={(s) => onOpenSession?.(s.key)}
      onOpenTicket={(key) => onOpenTicket?.(key)}
      canLinkTicket={Boolean(board)}
      hasGroups={tabLayout.groups.length > 0}
      onTicket={(anchor) => setTicketPick({ line, anchor })}
      onGroup={(anchor) => setGroupPick({ line, anchor })}
    />
  )

  // Grouped: each group's lines under its heading, in the order the groups
  // appear in the sidebar, then the lines with no group. As written: one list.
  const anyGrouped = day.lines.some((l) => groupOfLine(l))
  // Ticked lines sink below the open ones in their list, each keeping its order.
  const doneLast = (ls: DayLine[]): DayLine[] => [
    ...ls.filter((l) => !l.done),
    ...ls.filter((l) => l.done)
  ]
  const sections: { group: TabGroup | null; lines: DayLine[] }[] =
    grouped && anyGrouped
      ? [
          ...tabLayout.groups
            .map((g) => ({ group: g, lines: day.lines.filter((l) => groupOfLine(l)?.id === g.id) }))
            .filter((x) => x.lines.length > 0),
          { group: null, lines: day.lines.filter((l) => !groupOfLine(l)) }
        ].filter((x) => x.group || x.lines.length > 0)
      : [{ group: null, lines: day.lines }]
  for (const sec of sections) sec.lines = doneLast(sec.lines)

  const todayList = (
    <section className="day-list" aria-label="Today">
      <div className="day-section-head">
        <h2 className="day-section-title">Today</h2>
        <div className="day-section-tools">
          {anyGrouped && (
            <SegmentedControl
              aria-label="Today order"
              value={grouped ? 'grouped' : 'written'}
              onChange={(v) => setGrouped(v === 'grouped')}
              options={[
                { value: 'grouped' as const, label: 'Grouped' },
                { value: 'written' as const, label: 'As written' }
              ]}
            />
          )}
          {copyButton}
        </div>
      </div>
      {sections.map((sec) => (
        <div
          key={sec.group?.id ?? 'none'}
          className={`day-group${sec.group ? ' day-group--named' : ''}`}
          data-day-group={sec.group?.id}
          style={
            sec.group
              ? ({ '--tab-colour': `var(--label-${sec.group.colour})` } as React.CSSProperties)
              : undefined
          }
        >
          {sec.group && (
            <div className="day-group-head">
              <TabGroupPill group={sec.group} hidden={[]} />
            </div>
          )}
          {sec.lines.map(renderLine)}
        </div>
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

  // [[PROJ-101]] opens that ticket, [[session name]] opens that session.
  const followNoteLink = (target: string): void => {
    const hit = resolveNoteLink(target, sessions)
    if (hit?.kind === 'ticket') onOpenTicket?.(hit.key)
    else if (hit?.kind === 'session') onOpenSession?.(hit.liveKey)
  }
  const notes = (
    <HomeNotes
      value={day.notes}
      onChange={(value) => update((d) => ({ ...d, notes: value }))}
      onLink={followNoteLink}
    />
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

  // The Chief button for a page too narrow to dock it.
  const chiefButton = dock && chiefOn && narrow && !inGrid && (
    <Button variant="outlined" size="compact" data-day-chief onClick={() => setChiefMode('panel')}>
      <Icon name="ChefHat" size={14} />
      Chief{needYou > 0 ? `, ${needYou} waiting` : ''}
    </Button>
  )

  const workingNow = sessions.filter((s) => s.status === 'working' && !s.record?.archivedAt).length
  const subline = [
    needYou > 0 ? `${needYou} ${needYou === 1 ? 'needs' : 'need'} you` : '',
    workingNow > 0 ? `${workingNow} session${workingNow === 1 ? '' : 's'} working` : ''
  ]
    .filter(Boolean)
    .join(', ')

  const header = (
    <header className="day-header">
      <div className="day-heading">
        <div className="day-title-row">
          <h1 className="day-title">{heading}</h1>
          {dayNav}
        </div>
        {subline && <p className="day-subline">{subline}</p>}
      </div>
      <div className="day-header-actions" ref={setActionsEl}>
        {chiefButton}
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
        return <NeedsYouWidget sessions={sessions} onOpenSession={(k) => onOpenSession?.(k)} />
      case 'working':
        return <WorkingNowWidget sessions={sessions} onOpenSession={(k) => onOpenSession?.(k)} />
      case 'cycle':
        return (
          <ThisCycleWidget
            board={board}
            sessions={sessions}
            ticketLinks={ticketLinks}
            onOpenTicket={onOpenTicket}
            onOpenSession={(k) => onOpenSession?.(k)}
          />
        )
      case 'saved':
        return <SavedWidget />
    }
  }

  // ---- The terminal look draws the same lines with the same actions ----
  // In the document's own order: by group when it's grouped, ticked lines last.
  const termRows: TermRow[] = sections.flatMap((sec) =>
    sec.lines
      .filter((l) => l.text.trim())
      .map((line) => ({
        line,
        status: statusOf(line),
        sessions: linked(line),
        group: sec.group,
        offerDone: canTick(
          line,
          statusOf(line),
          linked(line),
          issueOf(line.ticketKey)?.pullRequests === 'merged'
        )
      }))
  )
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
      {header}
      {wrapCard}
      <TermDay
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
        onNoteLink={followNoteLink}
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
        onGoChief={showDock && !dockFolded ? () => setZone('chief') : undefined}
      />
      {recent}
    </div>
  ) : inGrid ? (
    <div className="day-column day-column--wide">
      {header}
      {wrapCard}
      {carryCard}
      <HomeGrid
        widgets={widgets}
        onChange={saveGrid}
        toolbarHost={actionsEl}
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
      className={`home-screen home-screen--day${showDock ? ' home-screen--docked' : ''}${termLook ? ' home-screen--term' : ''}`}
    >
      <div
        className="day-page"
        data-home-day
        data-home-layout={layout}
        data-home-look={look}
        data-date-size={settings.homeDateSize ?? 'large'}
      >
        {body}
      </div>
      {showDock &&
        !dockFolded &&
        dockCol.slot &&
        createPortal(
          <aside className={`chief-dock-panel${terminal ? ' chief-dock-panel--term' : ''}`}>
            {terminal ? (
              <TermChief
                active={zone === 'chief'}
                onActivate={() => setZone('chief')}
                onLeave={() => setZone('list')}
              />
            ) : (
              dock
            )}
          </aside>,
          dockCol.slot
        )}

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

      {ticketPick && board && (
        <TicketPicker
          anchor={ticketPick.anchor}
          board={board}
          canCreate={jiraProjects.length > 0}
          onLink={(key) => {
            patchLine(ticketPick.line.id, { ticketKey: key })
            pushToast?.(`Linked ${key}`)
          }}
          onCreate={() => setTicketFor(ticketPick.line)}
          onClose={() => setTicketPick(null)}
        />
      )}
      {groupPick && (
        <Picker
          anchor={groupPick.anchor}
          title="Group"
          options={[
            ...tabLayout.groups.map((g) => ({
              value: g.id,
              label: g.name.trim() || g.colour,
              icon: <GroupSwatch colour={g.colour} />,
              checked: groupPick.line.groupId === g.id
            })),
            { value: '', label: 'No group', checked: groupPick.line.groupId === '' },
            ...(groupPick.line.groupId !== undefined
              ? [{ value: AUTO_GROUP, label: 'Automatic' }]
              : [])
          ]}
          onPick={(value) =>
            patchLine(groupPick.line.id, { groupId: value === AUTO_GROUP ? undefined : value })
          }
          onClose={() => setGroupPick(null)}
        />
      )}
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

const AUTO_GROUP = '__auto__'

// ---- One line ------------------------------------------------------------

/**
 * Every linked session finished, or the ticket's pull request merged: offer to
 * tick the line. Never ticks it itself.
 */
function canTick(
  line: DayLine,
  status: LineStatus | null,
  sessions: LiveSession[],
  ticketMerged: boolean
): boolean {
  return !line.done && ((status === 'done' && sessions.length > 0) || ticketMerged)
}

function DayRow({
  line,
  sessions,
  status,
  ticketMerged,
  editing,
  allSessions,
  canLinkTicket,
  hasGroups,
  group,
  onToggleDone,
  onEdit,
  onCancelEdit,
  onSaveEdit,
  onDelete,
  onStart,
  onOpenSession,
  onOpenTicket,
  onTicket,
  onGroup
}: {
  line: DayLine
  sessions: LiveSession[]
  status: LineStatus | null
  ticketMerged: boolean
  editing: boolean
  allSessions: LiveSession[]
  canLinkTicket: boolean
  hasGroups: boolean
  group: TabGroup | null
  onToggleDone: () => void
  onEdit: () => void
  onCancelEdit: () => void
  onSaveEdit: (text: string, sessionIds: string[]) => void
  onDelete: () => void
  onStart: (anchor: HTMLElement) => void
  onOpenSession: (s: LiveSession) => void
  onOpenTicket: (key: string) => void
  onTicket: (anchor: HTMLElement) => void
  onGroup: (anchor: HTMLElement) => void
}): React.JSX.Element {
  const menuAnchor = useRef<HTMLDivElement>(null)
  // Pickers opened from the More menu anchor to the whole line, not the More
  // button: the hover actions hide once the menu closes, and a hidden anchor
  // measures 0,0, which put the picker in the window's top-left corner.
  const lineAnchor = (): HTMLElement =>
    (menuAnchor.current?.closest<HTMLElement>('.day-line') ?? menuAnchor.current)!
  const [menuOpen, setMenuOpen] = useState(false)
  const unread = sessions.some((s) => s.unread)
  const offerDone = canTick(line, status, sessions, ticketMerged)

  if (editing) {
    return (
      <div className="day-line day-line--editing" data-day-line>
        <span className="day-dot-button" aria-hidden>
          <span className={`day-dot${line.done ? ' day-dot--done' : ''}`} />
        </span>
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
    <div
      className={`day-line${line.done ? ' day-line--done' : ''}`}
      data-day-line
      data-day-line-group={group?.id}
    >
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
          className="day-key cr-tag"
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
        <div ref={menuAnchor}>
          <IconButton
            icon="MoreHorizontal"
            label="More"
            size={28}
            data-day-more
            onClick={() => setMenuOpen((v) => !v)}
          />
          <Popover
            open={menuOpen}
            onClose={() => setMenuOpen(false)}
            anchorRef={menuAnchor}
            placement="bottom-end"
            role="menu"
            className="day-menu"
            aria-label="More for this line"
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
                <span className="day-menu-title">
                  {sessions.length === 1 ? 'Open session' : sessionTitle(s)}
                </span>
              </button>
            ))}
            {sessions.length === 0 && (
              <button
                type="button"
                role="menuitem"
                className="cr-popover-item"
                data-day-start
                onClick={() => {
                  setMenuOpen(false)
                  onStart(lineAnchor())
                }}
              >
                Start session
              </button>
            )}
            {line.ticketKey ? (
              <button
                type="button"
                role="menuitem"
                className="cr-popover-item"
                onClick={() => {
                  setMenuOpen(false)
                  onOpenTicket(line.ticketKey!)
                }}
              >
                Open {line.ticketKey}
              </button>
            ) : (
              canLinkTicket && (
                <button
                  type="button"
                  role="menuitem"
                  className="cr-popover-item"
                  data-day-ticket
                  onClick={() => {
                    setMenuOpen(false)
                    onTicket(lineAnchor())
                  }}
                >
                  Ticket…
                </button>
              )
            )}
            {hasGroups && (
              <button
                type="button"
                role="menuitem"
                className="cr-popover-item"
                data-day-group-pick
                onClick={() => {
                  setMenuOpen(false)
                  onGroup(lineAnchor())
                }}
              >
                Group…
              </button>
            )}
          </Popover>
        </div>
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
      <span className="day-dot-button" aria-hidden>
        <span className="day-dot" />
      </span>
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
        <span key={id} className="day-chip cr-tag" data-day-chip>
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
