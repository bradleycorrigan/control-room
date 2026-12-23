import { keyText } from '../lib/platform'
import { useEffect, useMemo, useRef, useState } from 'react'
import ChiefText from './ChiefText'
import { attentionRank, type LiveSession, type Project } from '../../../main/store/types'
import { allThemes } from '../theme/themes'
import {
  findTicket,
  listCheckoutBranches,
  searchMessages,
  type CheckoutBranch,
  type MessageHit,
  type MessageSearchResult
} from '../api-palette'
import { jumpWhenOpened } from '../state/savedMessages'
import {
  askChief,
  getJiraStatus,
  getSessionTicketLinks,
  listWorktreePullRequests,
  loadJiraBoard,
  type ChiefMessage
} from '../api'
import { getAllSessionPrNumbers } from '../api-sessions'
import { useEditorName } from '../state/useEditorName'
import { KEYBOARD_MAP, type KeyboardActionId } from '../keyboard'
import { age } from '../lib/format-time'
import { needsYou } from '../lib/needsYou'
import { parseTicketRequest } from '../../../main/engine/chiefLogic'
import { parseMergeRequest } from '../../../main/engine/proposals'
import { matchRanges, matchScore, shortcutKeys, splitByRanges } from '../lib/paletteMatch'
import { sessionTitle } from '../lib/session-title'
import { statusWord } from '../lib/statusWords'
import type { PaletteItem, PaletteTicket, SectionId } from './commandPaletteTypes'
import PalettePreview from './PalettePreview'
import { Icon, IconTile, StatusDot } from './primitives'
import './command-palette.css'

interface Props {
  open: boolean
  onClose: () => void
  sessions: LiveSession[]
  projects: Project[]
  onSelectSession: (liveKey: string) => void
  onSelectProject: (projectId: string) => void
  currentThemeId: string
  onSelectTheme: (themeId: string) => void
  /** Shows a theme without saving it; null goes back to the saved one. */
  onPreviewTheme?: (themeId: string | null) => void
  onNewSession: () => void
  onOpenInIde: () => void
  onInstallHooks: () => void
  onOpenSettings: () => void
  onOpenInbox: () => void
  onOpenDataFolder: () => void
  onOpenSetup: () => void
  onOpenKeyboardHelp: () => void
  /** Flips the Sessions grid on or off, as ⌘G does. */
  onToggleGrid: () => void
  gridViewActive: boolean
  /** Open session tabs, in strip order — listed first, as "open tab". */
  openTabKeys: string[]
  /** Present only when there's a closed tab to bring back. */
  onReopenClosedTab?: () => void
  /** A ticket found on the loaded Backlog board — opens its panel there. */
  onSelectTicket: (key: string) => void
  /** A branch, picked from any project — opens the New session composer on it. */
  onSelectBranch: (projectId: string, branch: string) => void
  /** ⌘↵ on a session: opens it as a tab without leaving where you are. */
  onOpenInBackground?: (liveKey: string) => void
  /** Opens the Review page. */
  /** Opens the session's branch in Projects, by its record id. */
  onSeeChanges?: (recordId: string) => void
  /** Closes a session's tab. */
  onCloseTab?: (liveKey: string) => void
  /** Sends "make a ticket for …" to the chief and opens it, so the draft shows. */
  onAskChiefTicket?: (text: string) => void
}

type FilterId = 'all' | 'sessions' | 'tickets' | 'messages' | 'branches' | 'projects' | 'commands'

const FILTERS: Array<{ id: FilterId; title: string; sections: SectionId[] }> = [
  { id: 'all', title: 'All', sections: [] },
  { id: 'sessions', title: 'Sessions', sections: ['tabs', 'sessions'] },
  { id: 'tickets', title: 'Tickets', sections: ['tickets'] },
  { id: 'messages', title: 'Messages', sections: ['messages'] },
  { id: 'branches', title: 'Branches', sections: ['branches'] },
  { id: 'projects', title: 'Projects', sections: ['projects'] },
  { id: 'commands', title: 'Commands', sections: ['commands'] }
]

const TITLES: Record<SectionId, string> = {
  ask: 'Ask the chief',
  tickets: 'Tickets',
  tabs: 'Open tabs',
  sessions: 'Sessions',
  projects: 'Projects',
  commands: 'Commands',
  branches: 'Branches',
  messages: 'Messages',
  themes: 'Themes',
  needs: 'Needs you',
  recent: 'Recent sessions',
  mine: 'My tickets',
  do: 'Do something'
}

// The order the groups appear in: a question for the chief leads, then the
// things you have open or running, then everything else. A resolved ticket
// key is the most deliberate match there is, so it moves to the front.
const ORDER: SectionId[] = [
  'ask',
  'tabs',
  'sessions',
  'tickets',
  'projects',
  'commands',
  'branches',
  'messages',
  'themes'
]
const LAUNCHPAD_ORDER: SectionId[] = ['needs', 'recent', 'mine', 'do']

const KIND_ICON = {
  session: 'Terminal',
  ticket: 'Ticket',
  message: 'MessageSquare',
  branch: 'GitBranch',
  project: 'FolderGit2',
  command: 'Command',
  theme: 'Palette',
  ask: 'Sparkles'
} as const

/** The tile colour for a session, from its status. */
function sessionTone(status: LiveSession['status']): string {
  if (status === 'needs_attention') return 'var(--status-attention)'
  if (status === 'errored') return 'var(--status-error)'
  if (status === 'working') return 'var(--status-working)'
  if (status === 'ready' || status === 'idle') return 'var(--status-done)'
  return 'var(--text-muted)'
}

const QUESTION_WORDS = /^(who|what|which|when|why|how|did|is|are|can|show|list|find)\b/i

/** Reads like a question for the chief: ends with "?", or opens with a question word and has at least three words, so "show grid" still finds the command. */
function readsLikeQuestion(text: string): boolean {
  const t = text.trim()
  if (t.length < 2) return false
  if (t.endsWith('?')) return true
  return QUESTION_WORDS.test(t) && t.split(/\s+/).length >= 3
}

/** The chief's answer for a question, with the sessions it names so each can be opened. */
interface AskState {
  question: string
  phase: 'asking' | 'done'
  text: string
  failed: boolean
  links: Array<{ key: string; title: string }>
}

/** The comboFor helper: a keyboard-map combo for an action, where it has one. */
const comboFor = (id: KeyboardActionId): string | undefined =>
  KEYBOARD_MAP.find((e) => e.id === id)?.combo

interface PaletteAction {
  id: string
  label: string
  keys?: string
  run: () => void
}

/**
 * "PROJ-101", "proj101" or "proj-101" — a project key and a number, nothing
 * else. A project key can itself contain a digit ("AB2-14"), so a dash or
 * run-together form is always accepted; a bare space ("tab 2", "session 12")
 * is only treated as a key when the word before the number is a project this
 * app already knows about, so a plain two-word query doesn't fire a Jira
 * request on every keystroke.
 */
function ticketKeyIn(text: string, knownProjects: Set<string>): string | null {
  const m = text.trim().match(/^([a-z][a-z0-9]{1,9})([\s-]*)(\d{1,6})$/i)
  if (!m) return null
  const [, prefix, sep, digits] = m
  if (sep.trim() === '' && sep !== '' && !knownProjects.has(prefix.toUpperCase())) {
    // A space separator with an unrecognised prefix — most likely "tab 2".
    return null
  }
  return `${prefix.toUpperCase()}-${digits}`
}

const MIN_BRANCH_QUERY = 3
const MIN_MESSAGE_QUERY = 3
/** Messages shown under the heading; the rest are behind "Show all". */
const MESSAGES_SHOWN = 8
/** The most messages asked for, which "Show all" lists. */
const MESSAGES_ASKED = 100
/** Searches repeated while transcripts are still being read. */
const MESSAGE_RETRIES = 20

/** The day a message was said, the way a person says it: Today, Tuesday, 12 Dec. */
function messageDay(at: string | null, now: number = Date.now()): string {
  const ts = at ? Date.parse(at) : NaN
  if (Number.isNaN(ts)) return ''
  const d = new Date(ts)
  const n = new Date(now)
  const days = Math.round(
    (Date.UTC(n.getFullYear(), n.getMonth(), n.getDate()) -
      Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())) /
      86_400_000
  )
  if (days <= 0) return 'Today'
  if (days === 1) return 'Yesterday'
  if (days <= 6) return d.toLocaleDateString('en-GB', { weekday: 'long' })
  return d.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    ...(d.getFullYear() === n.getFullYear() ? {} : { year: 'numeric' })
  })
}

export default function CommandPalette({
  open,
  onClose,
  sessions,
  projects,
  onSelectSession,
  onSelectProject,
  currentThemeId,
  onSelectTheme,
  onPreviewTheme,
  onNewSession,
  onOpenInIde,
  onInstallHooks,
  onOpenSettings,
  onOpenInbox,
  onOpenDataFolder,
  onOpenSetup,
  onOpenKeyboardHelp,
  onToggleGrid,
  gridViewActive,
  openTabKeys,
  onReopenClosedTab,
  onSelectTicket,
  onAskChiefTicket,
  onSelectBranch,
  onOpenInBackground,
  onSeeChanges,
  onCloseTab
}: Props): React.JSX.Element | null {
  const [query, setQuery] = useState('')
  const [highlighted, setHighlighted] = useState(0)
  // "Change theme…" swaps the list for the themes, inside the palette.
  const [themeMode, setThemeMode] = useState(false)
  // "Show all" under Messages swaps the list for every message that matched.
  const [messagesMode, setMessagesMode] = useState(false)
  // The chip under the input that narrows results to one kind.
  const [filter, setFilter] = useState<FilterId>('all')
  // ⌘K on a result: its action list, over the results.
  const [actionsOpen, setActionsOpen] = useState(false)
  const [actionAt, setActionAt] = useState(0)
  // The chief's answer to the question in the box.
  const [ask, setAsk] = useState<AskState | null>(null)
  // Branch listings still on their way, one per project.
  const [branchesPending, setBranchesPending] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  // Where the pointer last was over the list, to tell a real move from one
  // the browser makes up (see the rows' onMouseMove).
  const pointerAt = useRef<{ x: number; y: number } | null>(null)
  // Branches across every project, refilled each time the dialog opens (see
  // the effect below) — declared up here so the open-transition reset can
  // clear it too.
  const [branchCache, setBranchCache] = useState<
    { projectId: string; projectName: string; branch: CheckoutBranch }[]
  >([])
  // Whether this open has started fetching branches yet — set the first time
  // the query reaches MIN_BRANCH_QUERY, not on open, so switching sessions
  // (the common case) never pays for a `git fetch --prune` per project.
  const branchFetchStarted = useRef(false)
  // Jira project keys this app knows about (e.g. "PROJ"), so "tab 2" isn't
  // mistaken for a ticket key — only a recognised prefix is.
  const [knownProjects, setKnownProjects] = useState<Set<string>>(new Set())
  // Typing a ticket key: looked up on every settle of the key (debounced —
  // a fetch per keystroke while it's still "PROJ-10" is wasted work), from
  // the loaded board first, else Jira itself. Declared up here so the
  // open-transition reset below can clear a stale result too.
  const [ticketLookup, setTicketLookup] = useState<{
    key: string
    result: Awaited<ReturnType<typeof findTicket>> | null
  } | null>(null)
  // The tickets on the loaded board, and which session each one is linked to.
  const [board, setBoard] = useState<Array<PaletteTicket & { mine: boolean }>>([])
  const [ticketLinks, setTicketLinks] = useState<Record<string, string>>({})

  // What was said, found for the query it was searched with.
  const [messageSearch, setMessageSearch] = useState<{
    query: string
    result: MessageSearchResult
  } | null>(null)

  // Reset to a clean slate every time the dialog transitions from closed to
  // open — adjusting state during render (React's own pattern for "reset
  // state when a prop changes") rather than in an effect, so it can't
  // cascade an extra render.
  const [wasOpen, setWasOpen] = useState(open)
  const [focusAsk, setFocusAsk] = useState(0)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) {
      setQuery('')
      setHighlighted(0)
      setThemeMode(false)
      setMessagesMode(false)
      setMessageSearch(null)
      setBranchesPending(0)
      setFocusAsk((n) => n + 1)
      setBranchCache([])
      setTicketLookup(null)
      setFilter('all')
      setActionsOpen(false)
      setAsk(null)
    }
  }

  // PR numbers for each session, by record id, so "1630" finds the session
  // that opened PR #1630: its branch's PR plus any its transcript links.
  // Both come from caches in main, so this asks again on every open.
  const [prNumbers, setPrNumbers] = useState<Record<string, number[]>>({})
  useEffect(() => {
    if (!open) return
    let live = true
    const projectIds = [
      ...new Set(sessions.map((s) => s.record?.projectId).filter((id): id is string => !!id))
    ]
    void (async () => {
      const [linked, byProject] = await Promise.all([
        getAllSessionPrNumbers().catch((): Record<string, number[]> => ({})),
        Promise.all(
          projectIds.map(
            async (id) => [id, await listWorktreePullRequests(id).catch(() => ({}))] as const
          )
        )
      ])
      if (!live) return
      const branchPrs = new Map(byProject)
      const out: Record<string, number[]> = {}
      for (const s of sessions) {
        const r = s.record
        if (!r) continue
        const own = r.branch ? branchPrs.get(r.projectId)?.[r.branch]?.number : undefined
        const all = [...new Set([...(own ? [own] : []), ...(linked[r.id] ?? [])])]
        if (all.length > 0) out[r.id] = all
      }
      setPrNumbers(out)
    })()
    return () => {
      live = false
    }
    // Sessions change every poll; the numbers only need asking once per open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  // The board (from main's cache) and the session-to-ticket links, once per
  // open: they feed ticket results, "My tickets" and the preview.
  useEffect(() => {
    if (!open) return
    let live = true
    void loadJiraBoard()
      .then((res) => {
        if (!live || !res.ok) return
        setBoard(
          res.value.issues
            .filter((i) => !i.isEpic)
            .map((i) => ({
              key: i.key,
              summary: i.summary,
              status: i.status,
              statusCategory: i.statusCategory,
              cycle: i.sprint?.name ?? null,
              description: i.description,
              mine: i.assignedToMe
            }))
        )
      })
      .catch(() => {
        /* no board: ticket results come from a typed key only */
      })
    void getSessionTicketLinks()
      .then((links) => {
        if (live) setTicketLinks(links)
      })
      .catch(() => {
        /* no links */
      })
    return () => {
      live = false
    }
  }, [open])

  // Focus once the dialog has rendered. Not requestAnimationFrame: that never
  // fires while the window is in the background, and typing after ⌘K went
  // nowhere (same bug and fix as the terminal find bar's searchAsk).
  useEffect(() => {
    if (focusAsk) inputRef.current?.focus()
  }, [focusAsk])

  // A ref, not state reset during render — refs are only ever read/written
  // outside render (React's own rule), so this clears in an effect keyed to
  // the same "just opened" signal as the focus effect above.
  useEffect(() => {
    if (focusAsk) branchFetchStarted.current = false
  }, [focusAsk])

  const commandsOnly = !themeMode && !messagesMode && query.startsWith('>')
  const searchTerm = commandsOnly ? query.slice(1).trim() : query.trim()
  const wantMessages = !commandsOnly && !themeMode && searchTerm.length >= MIN_MESSAGE_QUERY
  const ticketKey = !commandsOnly ? ticketKeyIn(searchTerm, knownProjects) : null
  // Nothing typed: the launchpad shows instead of a list.
  const launchpad = !themeMode && !messagesMode && !commandsOnly && searchTerm === ''

  // Fetched once when the dialog opens — the project keys Jira is configured
  // with, so ticketKeyIn can tell "proj 101" from "tab 2".
  useEffect(() => {
    if (!open) return
    let cancelled = false
    void getJiraStatus()
      .then((status) => {
        if (!cancelled) setKnownProjects(new Set(status.projects.map((p) => p.toUpperCase())))
      })
      .catch(() => {
        /* no Jira connection — no known projects, so only dash/joined keys resolve */
      })
    return () => {
      cancelled = true
    }
  }, [open])

  useEffect(() => {
    if (!ticketKey) return
    // `live` guards against a slower, earlier request (e.g. "PROJ-10") landing
    // after a faster, later one ("PROJ-101") and overwriting its result — the
    // effect's own cleanup, run when ticketKey changes or the dialog closes,
    // is what keeps this accurate rather than a ref checked after the fact.
    let live = true
    const timer = setTimeout(() => {
      void findTicket(ticketKey)
        .then((result) => {
          if (live) setTicketLookup({ key: ticketKey, result })
        })
        .catch(() => {
          if (live) setTicketLookup({ key: ticketKey, result: null })
        })
    }, 150)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [ticketKey])

  // Messages: asked for once typing settles (debounced like the ticket lookup).
  // Main reads transcripts it hasn't seen in the background; while some are
  // unread the answer says so, and this asks again until they are.
  const [messageTries, setMessageTries] = useState(0)
  const [prevMessageQuery, setPrevMessageQuery] = useState(searchTerm)
  if (searchTerm !== prevMessageQuery) {
    setPrevMessageQuery(searchTerm)
    setMessageTries(0)
  }
  useEffect(() => {
    if (!open || !wantMessages) return
    let live = true
    const timer = setTimeout(
      () => {
        void searchMessages(searchTerm, MESSAGES_ASKED)
          .then((result) => {
            if (!live) return
            setMessageSearch({ query: searchTerm, result })
            if (!result.complete && messageTries < MESSAGE_RETRIES) setMessageTries((n) => n + 1)
          })
          .catch(() => {
            if (live) setMessageSearch(null)
          })
      },
      messageTries === 0 ? 150 : 400
    )
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [open, wantMessages, searchTerm, messageTries])

  const editor = useEditorName()

  const boardByKey = useMemo(() => new Map(board.map((t) => [t.key, t])), [board])

  const ticketItem = useMemo<PaletteItem | null>(() => {
    if (!ticketKey || ticketLookup?.key !== ticketKey || !ticketLookup.result) return null
    const res = ticketLookup.result
    if (!res.ok) return null
    const { key, summary } = res.value
    return {
      id: `ticket:${key}`,
      section: 'tickets',
      icon: KIND_ICON.ticket,
      tone: 'var(--status-working)',
      label: `${key} · ${summary}`,
      searchText: key,
      ticket: boardByKey.get(key) ?? {
        key,
        summary,
        status: '',
        statusCategory: 'new',
        cycle: null,
        description: ''
      },
      run: () => onSelectTicket(key)
    }
  }, [ticketKey, ticketLookup, onSelectTicket, boardByKey])

  // Tickets on the loaded board that match what you typed.
  const boardItems = useMemo<PaletteItem[]>(() => {
    if (commandsOnly || searchTerm.length < 2) return []
    return board
      .map((t) => ({ t, score: matchScore(searchTerm, `${t.key} ${t.summary}`) }))
      .filter((s): s is { t: (typeof board)[number]; score: number } => s.score !== null)
      .sort((a, b) => a.score - b.score)
      .slice(0, 5)
      .filter(({ t }) => t.key !== ticketItem?.ticket?.key)
      .map(({ t }) => ({
        id: `ticket:${t.key}`,
        section: 'tickets' as const,
        icon: KIND_ICON.ticket,
        tone: 'var(--status-working)',
        label: `${t.key} · ${t.summary}`,
        sublabel: [t.status, t.cycle].filter(Boolean).join(' · ') || undefined,
        searchText: `${t.key} ${t.summary}`,
        ticket: t,
        run: () => onSelectTicket(t.key)
      }))
  }, [board, commandsOnly, searchTerm, ticketItem, onSelectTicket])

  // Fetched at most once per palette open (each project's listing does its
  // own `git fetch`, so this is not free) — and only once the query is long
  // enough that branch results would actually show, not on every open. Most
  // opens are "switch to a session", and paid for a `git fetch --prune` per
  // project, plus a gh lookup, that nothing on screen ever used.
  const startBranchFetch = searchTerm.length >= MIN_BRANCH_QUERY && !commandsOnly
  useEffect(() => {
    if (!open || !startBranchFetch || branchFetchStarted.current) return
    branchFetchStarted.current = true
    let cancelled = false
    const fetching = projects.filter((p) => p.id !== 'general')
    setBranchesPending(fetching.length)
    for (const project of fetching) {
      void listCheckoutBranches(project.id)
        .then((list) => {
          if (cancelled) return
          setBranchCache((prev) => [
            ...prev,
            ...list.map((branch) => ({ projectId: project.id, projectName: project.name, branch }))
          ])
        })
        .catch(() => {
          /* a project this palette can't fetch branches for just contributes none */
        })
        .finally(() => {
          if (!cancelled) setBranchesPending((n) => Math.max(0, n - 1))
        })
    }
    return () => {
      cancelled = true
    }
    // Starts once per open, the first time startBranchFetch turns true — not
    // on every project edit or keystroke after that (branchFetchStarted.current
    // guards re-entry once it has).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, startBranchFetch])

  const branchItems = useMemo<PaletteItem[]>(() => {
    if (commandsOnly || searchTerm.length < MIN_BRANCH_QUERY) return []
    return branchCache
      .map((entry) => ({ entry, score: matchScore(searchTerm, entry.branch.name) }))
      .filter((s): s is { entry: (typeof branchCache)[number]; score: number } => s.score !== null)
      .sort((a, b) => a.score - b.score)
      .slice(0, 6)
      .map(({ entry }) => ({
        id: `branch:${entry.projectId}:${entry.branch.name}`,
        section: 'branches' as const,
        icon: KIND_ICON.branch,
        tone: 'var(--status-attention)',
        label: entry.branch.name,
        sublabel: entry.projectName,
        searchText: entry.branch.name,
        branch: {
          projectId: entry.projectId,
          projectName: entry.projectName,
          entry: entry.branch
        },
        run: () => onSelectBranch(entry.projectId, entry.branch.name)
      }))
  }, [commandsOnly, searchTerm, branchCache, onSelectBranch])

  // Messages that matched this exact query. Choosing one opens its session in
  // Chat at that message, as Open chat does on a saved message.
  const messageHits = useMemo<MessageHit[]>(
    () => (wantMessages && messageSearch?.query === searchTerm ? messageSearch.result.hits : []),
    [wantMessages, messageSearch, searchTerm]
  )
  const messageTotal =
    wantMessages && messageSearch?.query === searchTerm ? messageSearch.result.total : 0
  const messageItems = useMemo<PaletteItem[]>(() => {
    const rows: PaletteItem[] = (
      messagesMode ? messageHits : messageHits.slice(0, MESSAGES_SHOWN)
    ).map((hit) => ({
      id: `message:${hit.sessionId}:${hit.entryId}`,
      section: 'messages' as const,
      icon: KIND_ICON.message,
      tone: 'var(--term-ansi-5)',
      label: hit.sessionTitle,
      searchText: hit.snippet.text,
      message: hit,
      run: () => {
        jumpWhenOpened(hit.claudeSessionId, hit.entryId)
        onSelectSession(`record:${hit.sessionId}`)
      }
    }))
    if (!messagesMode && messageTotal > MESSAGES_SHOWN)
      rows.push({
        id: 'messages:all',
        section: 'messages',
        label:
          messageTotal <= MESSAGES_ASKED
            ? `Show all ${messageTotal}`
            : `Show ${MESSAGES_ASKED} of ${messageTotal}`,
        searchText: '',
        stay: true,
        run: () => {
          setMessagesMode(true)
          setHighlighted(0)
          setFocusAsk((n) => n + 1)
        }
      })
    return rows
  }, [messagesMode, messageHits, messageTotal, onSelectSession])

  const items = useMemo<PaletteItem[]>(() => {
    const list: PaletteItem[] = []
    const projectName = (id: string | undefined): string =>
      projects.find((p) => p.id === id)?.name ?? ''

    if (!commandsOnly) {
      // Your open tabs first, in strip order: typing a name to jump to a tab
      // is the common case, and they're the sessions you're working in.
      const tabRank = (key: string): number => {
        const i = openTabKeys.indexOf(key)
        return i === -1 ? Number.MAX_SAFE_INTEGER : i
      }
      const ordered = [...sessions].sort((a, b) => tabRank(a.key) - tabRank(b.key))
      for (const session of ordered) {
        const label = session.record?.title ?? session.agentName ?? session.cwd
        const branch = session.record?.branch ?? ''
        const isTab = openTabKeys.includes(session.key)
        const prs = (session.record && prNumbers[session.record.id]) || []
        // A query that is a PR number names the PR beside the branch, so
        // it's clear why this row matched.
        const prQuery = searchTerm.replace(/^#/, '')
        const prHit = /^\d+$/.test(prQuery)
          ? prs.find((n) => String(n).includes(prQuery))
          : undefined
        const sublabel = [
          projectName(session.record?.projectId),
          branch,
          prHit ? `PR #${prHit}` : ''
        ]
          .filter(Boolean)
          .join(' · ')
        list.push({
          id: `session:${session.key}`,
          section: isTab ? 'tabs' : 'sessions',
          icon: KIND_ICON.session,
          tone: sessionTone(session.status),
          label,
          sublabel: sublabel || undefined,
          searchText: `${label} ${branch} ${prs.map((n) => `#${n}`).join(' ')}`,
          session,
          status: session.status,
          run: () => onSelectSession(session.key),
          runBackground: onOpenInBackground ? () => onOpenInBackground(session.key) : undefined
        })
      }

      for (const project of projects) {
        list.push({
          id: `project:${project.id}`,
          section: 'projects',
          icon: KIND_ICON.project,
          tone: 'var(--term-ansi-6)',
          label: project.name,
          sublabel: project.repoPath,
          searchText: project.name,
          run: () => onSelectProject(project.id)
        })
      }
    }

    const command = (c: Omit<PaletteItem, 'section' | 'icon' | 'tone'>): PaletteItem => ({
      ...c,
      section: 'commands',
      icon: KIND_ICON.command,
      tone: 'var(--text-muted)'
    })
    if (onReopenClosedTab) {
      list.push(
        command({
          id: 'cmd:reopen-tab',
          label: 'Reopen closed tab',
          searchText: 'reopen closed tab undo',
          run: onReopenClosedTab
        })
      )
    }
    list.push(
      command({
        id: 'cmd:new-session',
        label: 'New session',
        searchText: 'new session',
        shortcut: comboFor('new-session'),
        run: onNewSession
      }),
      command({
        id: 'cmd:open-ide',
        label: `Open in ${editor}`,
        searchText: `open in ide editor ${editor.toLowerCase()}`,
        shortcut: comboFor('open-ide'),
        run: onOpenInIde
      }),
      command({
        id: 'cmd:install-hooks',
        label: 'Install hooks',
        searchText: 'install hooks',
        run: onInstallHooks
      }),
      command({
        id: 'cmd:inbox',
        label: 'Updates',
        searchText: 'updates inbox unread ticket moves pull requests chief',
        shortcut: comboFor('inbox'),
        run: onOpenInbox
      }),
      command({
        id: 'cmd:settings',
        label: 'Settings',
        searchText: 'settings preferences',
        shortcut: comboFor('settings'),
        run: onOpenSettings
      }),
      command({
        id: 'cmd:open-data-folder',
        label: 'Open data folder',
        searchText: 'open data folder finder',
        run: onOpenDataFolder
      }),
      command({
        id: 'cmd:setup',
        label: 'Set up Control Room',
        searchText: 'setup set up editor tools hooks onboarding',
        run: onOpenSetup
      }),
      command({
        id: 'cmd:grid',
        label: gridViewActive ? 'Hide grid' : 'Show grid',
        searchText: 'show hide grid view sessions',
        shortcut: comboFor('grid'),
        run: onToggleGrid
      }),
      command({
        id: 'cmd:keyboard-help',
        label: 'Keyboard shortcuts',
        searchText: 'keyboard shortcuts help keys',
        shortcut: comboFor('help'),
        run: onOpenKeyboardHelp
      }),
      command({
        id: 'cmd:change-theme',
        label: 'Change theme…',
        searchText: 'change theme colours appearance',
        stay: true,
        run: () => {
          setThemeMode(true)
          setQuery('')
          // A mouse click leaves focus on the button that is about to go.
          setFocusAsk((n) => n + 1)
        }
      })
    )

    return list
  }, [
    commandsOnly,
    sessions,
    prNumbers,
    searchTerm,
    projects,
    gridViewActive,
    onToggleGrid,
    onSelectSession,
    onSelectProject,
    onNewSession,
    onOpenInIde,
    onInstallHooks,
    onOpenSettings,
    onOpenInbox,
    onOpenDataFolder,
    onOpenSetup,
    editor,
    onOpenKeyboardHelp,
    openTabKeys,
    onReopenClosedTab,
    onOpenInBackground
  ])

  // The theme sub-list: the same filter, over the themes.
  const themeItems = useMemo<PaletteItem[]>(
    () =>
      allThemes().map((theme) => ({
        id: `theme:${theme.id}`,
        section: 'themes' as const,
        icon: KIND_ICON.theme,
        tone: 'var(--term-ansi-5)',
        label: theme.name,
        sublabel: theme.id === currentThemeId ? 'current' : undefined,
        searchText: theme.name,
        run: () => onSelectTheme(theme.id)
      })),
    [currentThemeId, onSelectTheme]
  )

  const filtered = useMemo(() => {
    const pool = themeMode ? themeItems : items
    if (searchTerm === '') return pool
    const scored = pool
      .map((item) => ({ item, score: matchScore(searchTerm, item.searchText) }))
      .filter((s): s is { item: PaletteItem; score: number } => s.score !== null)
    scored.sort((a, b) => a.score - b.score)
    return scored.map((s) => s.item)
  }, [items, themeItems, themeMode, searchTerm])

  // Asking the chief: the answer lands in the row, with a link to each
  // session it names. The question and the answer also stay in the chief's
  // own conversation, as every question to it does.
  const startAsk = (question: string): void => {
    if (ask?.question === question) return
    setAsk({ question, phase: 'asking', text: '', failed: false, links: [] })
    const sent = question
    void askChief(sent)
      .then((reply: ChiefMessage | null) => {
        const text = reply?.text ?? 'No answer.'
        const lower = text.toLowerCase()
        const links = sessions
          .filter((s) => s.record && sessionTitle(s).length >= 4)
          .filter((s) => lower.includes(sessionTitle(s).toLowerCase()))
          .slice(0, 4)
          .map((s) => ({ key: s.key, title: sessionTitle(s) }))
        setAsk((cur) =>
          cur?.question === sent
            ? {
                question: sent,
                phase: 'done',
                text,
                failed: !reply || Boolean(reply.failed),
                links
              }
            : cur
        )
      })
      .catch(() => {
        setAsk((cur) =>
          cur?.question === sent
            ? {
                question: sent,
                phase: 'done',
                text: 'The chief did not answer.',
                failed: true,
                links: []
              }
            : cur
        )
      })
  }

  const matchesBase = useMemo(
    () => [
      ...(ticketItem ? [ticketItem] : []),
      ...boardItems,
      ...filtered,
      ...branchItems,
      ...messageItems
    ],
    [ticketItem, boardItems, filtered, branchItems, messageItems]
  )

  // Chips: only the kinds that have results, each with its count.
  const chips = useMemo(() => {
    if (themeMode || messagesMode || commandsOnly || launchpad) return []
    const counts = FILTERS.slice(1)
      .map((f) => {
        const n = matchesBase.filter(
          (i) => f.sections.includes(i.section) && i.id !== 'messages:all'
        ).length
        const count = f.id === 'messages' && messageTotal > n ? messageTotal : n
        return { ...f, count }
      })
      .filter((f) => f.count > 0)
    if (counts.length < 2) return []
    return [{ ...FILTERS[0], count: counts.reduce((sum, f) => sum + f.count, 0) }, ...counts]
  }, [themeMode, messagesMode, commandsOnly, launchpad, matchesBase, messageTotal])
  // A chip whose results have gone falls back to All.
  const activeFilter: FilterId = chips.some((c) => c.id === filter) ? filter : 'all'

  const wantsAsk =
    !themeMode &&
    !messagesMode &&
    !commandsOnly &&
    !launchpad &&
    (ask?.question === searchTerm || readsLikeQuestion(searchTerm) || matchesBase.length === 0)

  // "make a ticket for …" or "ticket: …" goes to the chief's ticket drafting.
  const ticketAskItem = useMemo<PaletteItem | null>(() => {
    if (!onAskChiefTicket || themeMode || messagesMode || commandsOnly || launchpad) return null
    if (!parseTicketRequest(searchTerm, [])) return null
    return {
      id: 'ask:ticket',
      section: 'ask',
      icon: KIND_ICON.ticket,
      tone: 'var(--accent)',
      label: 'Ask the chief to make a ticket',
      sublabel: searchTerm,
      searchText: searchTerm,
      run: () => onAskChiefTicket(searchTerm)
    }
  }, [onAskChiefTicket, themeMode, messagesMode, commandsOnly, launchpad, searchTerm])

  // "merge 552 and 641" becomes a proposal in the chief's feed, to approve there.
  const mergeAskItem = useMemo<PaletteItem | null>(() => {
    if (!onAskChiefTicket || themeMode || messagesMode || commandsOnly || launchpad) return null
    const numbers = parseMergeRequest(searchTerm)
    if (!numbers) return null
    return {
      id: 'ask:merge',
      section: 'ask',
      icon: KIND_ICON.ask,
      tone: 'var(--accent)',
      label: `Ask the chief to merge ${numbers.map((n) => `#${n}`).join(', then ')}`,
      sublabel: 'Drafts a proposal for you to approve',
      searchText: searchTerm,
      run: () => onAskChiefTicket(searchTerm)
    }
  }, [onAskChiefTicket, themeMode, messagesMode, commandsOnly, launchpad, searchTerm])

  const askItem = useMemo<PaletteItem | null>(() => {
    if (!wantsAsk || searchTerm.length < 2) return null
    return {
      id: 'ask:chief',
      section: 'ask',
      icon: KIND_ICON.ask,
      tone: 'var(--accent)',
      label: searchTerm,
      searchText: searchTerm,
      stay: true,
      run: () => startAsk(searchTerm)
    }
    // startAsk reads the sessions and the current answer; both are in the deps.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wantsAsk, searchTerm, ask, sessions])

  const launchItems = useMemo<PaletteItem[]>(() => {
    if (!launchpad) return []
    const asNeeds = (s: LiveSession): boolean =>
      !s.record?.archivedAt && (needsYou(s) || s.status === 'errored')
    const needs = sessions
      .filter(asNeeds)
      .sort(
        (a, b) =>
          attentionRank(a.status) - attentionRank(b.status) ||
          (b.activityAt ?? 0) - (a.activityAt ?? 0)
      )
      .slice(0, 3)
    const needKeys = new Set(needs.map((s) => s.key))
    const recent = sessions
      .filter((s) => s.record && !s.record.archivedAt && !needKeys.has(s.key))
      .sort((a, b) => (b.activityAt ?? 0) - (a.activityAt ?? 0))
      .slice(0, 3)
    const asSession = (s: LiveSession, section: SectionId, card: boolean): PaletteItem => ({
      id: `${section}:${s.key}`,
      section,
      card,
      icon: KIND_ICON.session,
      tone: sessionTone(s.status),
      label: sessionTitle(s),
      sublabel: card
        ? (s.waitingFor ?? (s.activityAt ? age(s.activityAt) : undefined))
        : [projects.find((p) => p.id === s.record?.projectId)?.name, s.record?.branch]
            .filter(Boolean)
            .join(' · ') || undefined,
      meta: card ? undefined : s.activityAt ? age(s.activityAt) : undefined,
      searchText: sessionTitle(s),
      session: s,
      status: s.status,
      run: () => onSelectSession(s.key),
      runBackground: onOpenInBackground ? () => onOpenInBackground(s.key) : undefined
    })
    const mine = board
      .filter((t) => t.mine && t.statusCategory !== 'done')
      .slice(0, 2)
      .map<PaletteItem>((t) => ({
        id: `mine:${t.key}`,
        section: 'mine',
        icon: KIND_ICON.ticket,
        tone: 'var(--status-working)',
        label: `${t.key} · ${t.summary}`,
        sublabel: t.status || undefined,
        searchText: t.summary,
        ticket: t,
        run: () => onSelectTicket(t.key)
      }))
    const doIds = ['cmd:new-session', 'cmd:change-theme', 'cmd:inbox']
    const doItems = doIds
      .map((id) => items.find((i) => i.id === id))
      .filter((i): i is PaletteItem => Boolean(i))
      .map((i) => ({ ...i, section: 'do' as const }))
    return [
      ...needs.map((s) => asSession(s, 'needs', true)),
      ...recent.map((s) => asSession(s, 'recent', false)),
      ...mine,
      ...doItems
    ]
  }, [
    launchpad,
    sessions,
    projects,
    board,
    items,
    onSelectSession,
    onOpenInBackground,
    onSelectTicket
  ])

  // Grouped under headings in a fixed order; best match first inside each.
  const results = useMemo(() => {
    if (launchpad)
      return LAUNCHPAD_ORDER.flatMap((id) => launchItems.filter((item) => item.section === id))
    if (messagesMode) return messageItems
    const all = themeMode
      ? filtered
      : [
          ...(ticketAskItem ? [ticketAskItem] : []),
          ...(mergeAskItem ? [mergeAskItem] : []),
          ...(askItem ? [askItem] : []),
          ...matchesBase
        ]
    const narrowed =
      activeFilter === 'all'
        ? all
        : all.filter(
            (i) =>
              i.section === 'ask' ||
              FILTERS.find((f) => f.id === activeFilter)?.sections.includes(i.section)
          )
    const order = ticketItem
      ? ['ask', 'tickets', ...ORDER.filter((s) => s !== 'tickets' && s !== 'ask')]
      : ORDER
    return (order as SectionId[]).flatMap((id) => narrowed.filter((item) => item.section === id))
  }, [
    launchpad,
    launchItems,
    messagesMode,
    messageItems,
    themeMode,
    filtered,
    askItem,
    ticketAskItem,
    mergeAskItem,
    matchesBase,
    activeFilter,
    ticketItem
  ])

  // A lookup still running shows its heading with a spinner, so a pause reads
  // as "looking" rather than "nothing there".
  const loading: Partial<Record<SectionId, boolean>> =
    themeMode || launchpad
      ? {}
      : {
          tickets: Boolean(ticketKey) && ticketLookup?.key !== ticketKey,
          branches: startBranchFetch && branchesPending > 0,
          messages:
            wantMessages && (messageSearch?.query !== searchTerm || !messageSearch.result.complete)
        }

  const [prevQuery, setPrevQuery] = useState(query)
  if (query !== prevQuery) {
    setPrevQuery(query)
    setHighlighted(0)
    setActionsOpen(false)
    if (ask && ask.question !== query.trim()) setAsk(null)
  }
  // The theme list opens on the theme you have, so nothing changes until you
  // move: the highlighted theme is shown at once (see below).
  const [prevThemeMode, setPrevThemeMode] = useState(themeMode)
  if (themeMode !== prevThemeMode) {
    setPrevThemeMode(themeMode)
    if (themeMode)
      setHighlighted(
        Math.max(
          0,
          allThemes().findIndex((t) => t.id === currentThemeId)
        )
      )
  }

  // Hovering or arrowing through the theme list shows each theme; leaving
  // the list or closing the palette without picking puts yours back.
  const previewId =
    open && themeMode && results[highlighted]?.id.startsWith('theme:')
      ? results[highlighted].id.slice('theme:'.length)
      : null
  useEffect(() => {
    onPreviewTheme?.(previewId)
  }, [previewId, onPreviewTheme])
  useEffect(() => () => onPreviewTheme?.(null), [onPreviewTheme])

  // Keep the highlighted row on screen as the arrow keys move it, including
  // when the theme list opens on a theme further down.
  useEffect(() => {
    if (!open) return
    document
      .querySelector('.command-palette-item-highlighted')
      ?.scrollIntoView({ block: 'nearest' })
  }, [open, highlighted, themeMode])

  const current = results[highlighted] ?? null

  // What ⌘K offers on the highlighted result: only things the app can do.
  const actions = useMemo<PaletteAction[]>(() => {
    if (!current || current.section === 'ask' || current.id === 'messages:all') return []
    const list: PaletteAction[] = []
    const copy =
      (text: string): (() => void) =>
      () =>
        void navigator.clipboard?.writeText(text)
    const s = current.session
    if (s) {
      list.push({ id: 'open', label: 'Open', keys: '↵', run: current.run })
      if (current.runBackground)
        list.push({ id: 'tab', label: 'Open in new tab', keys: '⌘↵', run: current.runBackground })
      if (onSeeChanges && s.record && !s.record.investigation && s.record.branch) {
        const recordId = s.record.id
        list.push({ id: 'changes', label: 'See changes', run: () => onSeeChanges(recordId) })
      }
      const linked = s.record ? ticketLinks[s.record.id] : undefined
      if (linked)
        list.push({ id: 'ticket', label: `Open ${linked}`, run: () => onSelectTicket(linked) })
      if (s.record && !s.record.investigation && s.record.branch)
        list.push({ id: 'copy', label: 'Copy branch name', run: copy(s.record.branch) })
      if (onCloseTab && openTabKeys.includes(s.key))
        list.push({ id: 'close', label: 'Close tab', run: () => onCloseTab(s.key) })
    } else if (current.ticket) {
      const key = current.ticket.key
      list.push({ id: 'open', label: 'Open', keys: '↵', run: current.run })
      list.push({ id: 'copy', label: 'Copy ticket key', run: copy(key) })
    } else if (current.branch) {
      const name = current.branch.entry.name
      list.push({ id: 'open', label: 'Start a session here', keys: '↵', run: current.run })
      list.push({ id: 'copy', label: 'Copy branch name', run: copy(name) })
    } else if (current.message) {
      list.push({ id: 'open', label: 'Open at this message', keys: '↵', run: current.run })
    }
    return list
  }, [current, onSeeChanges, onCloseTab, openTabKeys, ticketLinks, onSelectTicket])

  if (!open) return null

  const runItem = (item: PaletteItem): void => {
    item.run()
    if (!item.stay) onClose()
  }

  const setFilterBy = (step: number): void => {
    if (chips.length < 2) return
    const at = chips.findIndex((c) => c.id === activeFilter)
    setFilter(chips[(at + step + chips.length) % chips.length].id)
    setHighlighted(0)
  }

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>): void => {
    if (e.key === 'Escape') {
      e.preventDefault()
      // The action list closes first, then the theme list steps back to the
      // main list, then the full message list to its search.
      if (actionsOpen) {
        setActionsOpen(false)
        return
      }
      if (themeMode) {
        setThemeMode(false)
        setQuery('')
        return
      }
      if (messagesMode) {
        setMessagesMode(false)
        return
      }
      onClose()
      return
    }
    // ⌘K again closes the list it opened; the app's own ⌘K only opens.
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault()
      if (actionsOpen) setActionsOpen(false)
      else if (actions.length > 0) {
        setActionAt(0)
        setActionsOpen(true)
      }
      return
    }
    if (actionsOpen) {
      if (e.key === 'ArrowDown') {
        e.preventDefault()
        setActionAt((i) => Math.min(i + 1, actions.length - 1))
      } else if (e.key === 'ArrowUp') {
        e.preventDefault()
        setActionAt((i) => Math.max(i - 1, 0))
      } else if (e.key === 'Enter') {
        e.preventDefault()
        actions[actionAt]?.run()
        onClose()
      }
      return
    }
    if (e.key === 'Tab' && chips.length > 1) {
      e.preventDefault()
      setFilterBy(e.shiftKey ? -1 : 1)
      return
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setHighlighted((i) => Math.min(i + 1, results.length - 1))
      return
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault()
      setHighlighted((i) => Math.max(i - 1, 0))
      return
    }
    // Cards sit side by side on the launchpad.
    if ((e.key === 'ArrowRight' || e.key === 'ArrowLeft') && current?.card) {
      e.preventDefault()
      const step = e.key === 'ArrowRight' ? 1 : -1
      const next = results[highlighted + step]
      if (next?.card) setHighlighted(highlighted + step)
      return
    }
    if (e.key === 'Enter') {
      e.preventDefault()
      const item = results[highlighted]
      if (!item) return
      if ((e.metaKey || e.ctrlKey) && item.runBackground) {
        item.runBackground()
        onClose()
        return
      }
      runItem(item)
    }
  }

  const hasPreview = !launchpad && !themeMode && !commandsOnly
  const mode = launchpad ? 'launchpad' : hasPreview ? 'preview' : 'list'
  const order = launchpad ? LAUNCHPAD_ORDER : ORDER

  return (
    <div className="command-palette-backdrop" onClick={onClose}>
      <div
        className="command-palette"
        role="dialog"
        aria-modal="true"
        aria-label="Command palette"
        data-palette-mode={mode}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="command-palette-search">
          <Icon name="Search" size={18} className="command-palette-search-icon" />
          <input
            ref={inputRef}
            className="command-palette-input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={
              themeMode
                ? 'Change theme…'
                : messagesMode
                  ? 'Search messages…'
                  : commandsOnly
                    ? 'Commands…'
                    : 'Search, or ask the chief a question'
            }
          />
          <kbd className="command-palette-key command-palette-esc">esc</kbd>
        </div>
        {chips.length > 0 && (
          <div className="command-palette-chips" role="tablist" aria-label="Filter results">
            {chips.map((chip) => (
              <button
                key={chip.id}
                type="button"
                role="tab"
                tabIndex={-1}
                aria-selected={chip.id === activeFilter}
                data-palette-chip={chip.id}
                className={`command-palette-chip${chip.id === activeFilter ? ' command-palette-chip-active' : ''}`}
                // Keeps typing in the box: a click here is not a move of focus.
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  setFilter(chip.id)
                  setHighlighted(0)
                }}
              >
                {chip.title}
                <span className="command-palette-chip-count">{chip.count}</span>
              </button>
            ))}
          </div>
        )}
        <div className="command-palette-body">
          <div className="command-palette-list" role="listbox">
            {results.length === 0 && !Object.values(loading).some(Boolean) && (
              <div className="command-palette-empty">No matches.</div>
            )}
            {order.map((id) => {
              const rows = results
                .map((item, index) => ({ item, index }))
                .filter(({ item }) => item.section === id)
              if (rows.length === 0 && !loading[id]) return null
              const asCards = rows.length > 0 && rows.every(({ item }) => item.card)
              return (
                <div key={id} role="group" aria-label={TITLES[id]} data-palette-section={id}>
                  {id !== 'ask' && (
                    <div className="command-palette-heading cr-caption">
                      <span>{TITLES[id]}</span>
                      {loading[id] && (
                        <Icon
                          name="Loader2"
                          size={12}
                          className="command-palette-spinner"
                          aria-label="Looking"
                        />
                      )}
                    </div>
                  )}
                  <div className={asCards ? 'command-palette-cards' : undefined}>
                    {rows.map(({ item, index }) => {
                      const selected = index === highlighted
                      // Only a pointer that really moved takes the highlight.
                      // Enter fires when the list scrolls under a resting
                      // pointer, and the browser sends a move without any
                      // movement when a theme preview restyles the page: either
                      // way the row under the mouse took the highlight back
                      // from the arrow keys, and the preview with it.
                      const onMouseMove = (e: React.MouseEvent): void => {
                        const last = pointerAt.current
                        pointerAt.current = { x: e.screenX, y: e.screenY }
                        if (last && last.x === e.screenX && last.y === e.screenY) return
                        if (index !== highlighted) setHighlighted(index)
                      }
                      if (item.section === 'ask' && item.id !== 'ask:ticket')
                        return (
                          <AskRow
                            key={item.id}
                            item={item}
                            ask={ask}
                            sessions={sessions}
                            selected={selected}
                            onMouseMove={onMouseMove}
                            onRun={() => runItem(item)}
                            onOpen={(key) => {
                              onSelectSession(key)
                              onClose()
                            }}
                          />
                        )
                      return (
                        <PaletteRow
                          key={item.id}
                          item={item}
                          query={searchTerm}
                          selected={selected}
                          onMouseMove={onMouseMove}
                          onRun={() => runItem(item)}
                        />
                      )
                    })}
                  </div>
                </div>
              )
            })}
          </div>
          {hasPreview && results.length > 0 && (
            <PalettePreview
              item={current}
              ticketLinks={ticketLinks}
              tickets={boardByKey}
              sessions={sessions}
              onOpen={() => current && runItem(current)}
              onReview={
                onSeeChanges && current?.session?.record?.branch
                  ? () => {
                      onSeeChanges(current.session!.record!.id)
                      onClose()
                    }
                  : undefined
              }
              onOpenTicket={(key) => {
                onSelectTicket(key)
                onClose()
              }}
            />
          )}
        </div>
        {actionsOpen && actions.length > 0 && (
          <div className="command-palette-actions" role="menu" data-palette-actions>
            <div className="command-palette-actions-title">
              Actions on {current?.session ? sessionTitle(current.session) : current?.label}
            </div>
            {actions.map((a, i) => (
              <button
                key={a.id}
                type="button"
                role="menuitem"
                tabIndex={-1}
                data-palette-action={a.id}
                className={`command-palette-action${i === actionAt ? ' command-palette-action-highlighted' : ''}`}
                onMouseDown={(e) => e.preventDefault()}
                onMouseMove={() => setActionAt(i)}
                onClick={() => {
                  a.run()
                  onClose()
                }}
              >
                <span className="command-palette-action-label">{a.label}</span>
                {a.keys && <kbd className="command-palette-key">{a.keys}</kbd>}
              </button>
            ))}
          </div>
        )}
        <div className="command-palette-footer" data-palette-footer>
          <Hint keys="↑↓" label="move" />
          <Hint keys="↵" label={current?.section === 'ask' ? 'ask' : 'open'} />
          {current?.runBackground && <Hint keys="⌘↵" label="new tab" />}
          {actions.length > 0 && <Hint keys="⌘K" label="actions" />}
          <span className="command-palette-footer-gap" />
          {chips.length > 1 && <Hint keys="tab" label="next filter" />}
        </div>
      </div>
    </div>
  )
}

function Hint({ keys, label }: { keys: string; label: string }): React.JSX.Element {
  return (
    <span className="command-palette-hint">
      <kbd className="command-palette-key">{keyText(keys)}</kbd>
      {label}
    </span>
  )
}

/** The dot and word for a ticket's status, by Jira's category. */
function TicketStatus({ ticket }: { ticket: PaletteTicket }): React.JSX.Element | null {
  if (!ticket.status) return null
  const tone =
    ticket.statusCategory === 'done'
      ? 'var(--status-done)'
      : ticket.statusCategory === 'indeterminate'
        ? 'var(--status-working)'
        : 'var(--status-idle)'
  return (
    <span className="command-palette-status">
      <span className="command-palette-dot" style={{ background: tone }} aria-hidden />
      {ticket.status}
    </span>
  )
}

/** One result: a tile for its kind, the text, and what it is or its shortcut on the right. */
function PaletteRow({
  item,
  query,
  selected,
  onMouseMove,
  onRun
}: {
  item: PaletteItem
  query: string
  selected: boolean
  onMouseMove: (e: React.MouseEvent) => void
  onRun: () => void
}): React.JSX.Element {
  const className = `command-palette-item cr-list-row${item.message ? ' command-palette-message' : ''}${item.card ? ' command-palette-card' : ''}${selected ? ' command-palette-item-highlighted' : ''}`
  const status = item.session && (
    <span className="command-palette-status">
      <StatusDot status={item.session.status} size={8} read />
      {statusWord(item.session.status)}
    </span>
  )
  if (item.card)
    return (
      <button
        type="button"
        role="option"
        aria-selected={selected}
        className={className}
        onMouseMove={onMouseMove}
        onClick={onRun}
      >
        {status}
        <span className="command-palette-card-title">{item.label}</span>
        {item.sublabel && <span className="command-palette-card-sub">{item.sublabel}</span>}
      </button>
    )
  return (
    <button
      type="button"
      role="option"
      aria-selected={selected}
      data-palette-message={item.message ? item.message.entryId : undefined}
      className={className}
      onMouseMove={onMouseMove}
      onClick={onRun}
    >
      {item.icon && <IconTile icon={item.icon} size={28} tone={item.tone} />}
      <span className="command-palette-item-body">
        {item.message ? (
          <MessageRow hit={item.message} />
        ) : (
          <span className="command-palette-item-label">
            <Emphasised label={item.label} query={query} />
          </span>
        )}
        {item.sublabel && !item.message && (
          <span className="command-palette-item-sublabel">{item.sublabel}</span>
        )}
      </span>
      {status}
      {item.ticket && !item.session && item.section !== 'mine' && (
        <TicketStatus ticket={item.ticket} />
      )}
      {item.meta && <span className="command-palette-meta">{item.meta}</span>}
      {item.shortcut && (
        <span className="command-palette-keys" aria-label={item.shortcut}>
          {shortcutKeys(item.shortcut).map((k, n) => (
            <kbd key={n} className="command-palette-key">
              {k}
            </kbd>
          ))}
        </span>
      )}
      {selected && !item.shortcut && <kbd className="command-palette-key">↵</kbd>}
    </button>
  )
}

/** The "Ask the chief" row: the question, then the answer in the same row, with a link to each session it names. */
function AskRow({
  item,
  ask,
  selected,
  onMouseMove,
  sessions,
  onRun,
  onOpen
}: {
  item: PaletteItem
  ask: AskState | null
  sessions: LiveSession[]
  selected: boolean
  onMouseMove: (e: React.MouseEvent) => void
  onRun: () => void
  onOpen: (key: string) => void
}): React.JSX.Element {
  const mine = ask?.question === item.label ? ask : null
  return (
    <div
      role="option"
      aria-selected={selected}
      tabIndex={-1}
      data-palette-ask
      className={`command-palette-item cr-list-row command-palette-ask${selected ? ' command-palette-item-highlighted' : ''}`}
      onMouseMove={onMouseMove}
      onClick={() => {
        if (!mine) onRun()
      }}
    >
      <IconTile icon="Sparkles" size={28} tone="var(--accent)" />
      <div className="command-palette-item-body">
        <span className="command-palette-item-label">
          <span className="command-palette-ask-lead">Ask the chief: </span>
          {item.label}
        </span>
        {mine?.phase === 'asking' && (
          <span className="command-palette-ask-wait" data-palette-ask-answer="asking">
            <Icon name="Loader2" size={12} className="command-palette-spinner" />
            Asking…
          </span>
        )}
        {mine?.phase === 'done' && (
          <span
            className={`command-palette-ask-answer${mine.failed ? ' command-palette-ask-failed' : ''}`}
            data-palette-ask-answer="done"
          >
            <ChiefText text={mine.text} sessions={sessions} onOpenSession={onOpen} />
          </span>
        )}
        {mine?.phase === 'done' && mine.links.length > 0 && (
          <span className="command-palette-ask-links">
            {mine.links.map((l) => (
              <button
                key={l.key}
                type="button"
                tabIndex={-1}
                className="command-palette-ask-link"
                data-palette-ask-link
                onClick={(e) => {
                  e.stopPropagation()
                  onOpen(l.key)
                }}
              >
                Open {l.title}
              </button>
            ))}
          </span>
        )}
      </div>
      {!mine && selected && <kbd className="command-palette-key">↵</kbd>}
    </div>
  )
}

/** The label with the characters the query matched in bold. */
function Emphasised({ label, query }: { label: string; query: string }): React.JSX.Element {
  const ranges = query ? matchRanges(query, label) : null
  if (!ranges || ranges.length === 0) return <>{label}</>
  return (
    <>
      {splitByRanges(label, ranges).map((part, i) =>
        part.match ? (
          <mark key={i} className="command-palette-match">
            {part.text}
          </mark>
        ) : (
          <span key={i}>{part.text}</span>
        )
      )}
    </>
  )
}

/** A message that matched: its session, who said it and when, over a snippet with the words marked. */
function MessageRow({ hit }: { hit: MessageHit }): React.JSX.Element {
  const { text, ranges } = hit.snippet
  const day = messageDay(hit.at)
  return (
    <span className="command-palette-message-body">
      <span className="command-palette-message-head">
        <span className="command-palette-message-title">{hit.sessionTitle}</span>
        <span className="command-palette-message-meta">
          {hit.role === 'user' ? 'You' : 'Claude'}
          {day ? ` · ${day}` : ''}
        </span>
      </span>
      <span className="command-palette-snippet">
        {splitByRanges(text, ranges).map((part, i) =>
          part.match ? (
            <mark key={i} className="command-palette-snippet-match">
              {part.text}
            </mark>
          ) : (
            <span key={i}>{part.text}</span>
          )
        )}
      </span>
    </span>
  )
}
