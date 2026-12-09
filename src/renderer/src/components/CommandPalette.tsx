import { useEffect, useMemo, useRef, useState } from 'react'
import type { LiveSession, Project } from '../../../main/store/types'
import { allThemes } from '../theme/themes'
import { findTicket, listCheckoutBranches, type CheckoutBranch } from '../api-palette'
import { getJiraStatus, listWorktreePullRequests } from '../api'
import { getAllSessionPrNumbers } from '../api-sessions'
import { useEditorName } from '../state/useEditorName'
import { KEYBOARD_MAP, type KeyboardActionId } from '../keyboard'
import { matchRanges, matchScore, shortcutKeys, splitByRanges } from '../lib/paletteMatch'
import { Icon } from './primitives'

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
}

type SectionId = 'tickets' | 'tabs' | 'sessions' | 'projects' | 'commands' | 'branches' | 'themes'

// The order the groups appear in. A resolved ticket is the most deliberate
// match there is, so it leads; branches need 3+ characters, so they trail.
const SECTIONS: Array<{ id: SectionId; title: string }> = [
  { id: 'tickets', title: 'Tickets' },
  { id: 'tabs', title: 'Open tabs' },
  { id: 'sessions', title: 'Sessions' },
  { id: 'projects', title: 'Projects' },
  { id: 'commands', title: 'Commands' },
  { id: 'branches', title: 'Branches' },
  { id: 'themes', title: 'Themes' }
]

/** The keyboard map's combo for an action, where it has one. */
const comboFor = (id: KeyboardActionId): string | undefined =>
  KEYBOARD_MAP.find((e) => e.id === id)?.combo

interface PaletteItem {
  id: string
  section: SectionId
  label: string
  sublabel?: string
  searchText: string
  /** Shown as key chips on the right. */
  shortcut?: string
  /** Choosing it opens something inside the palette, so the palette stays open. */
  stay?: boolean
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
  onSelectBranch
}: Props): React.JSX.Element | null {
  const [query, setQuery] = useState('')
  const [highlighted, setHighlighted] = useState(0)
  // "Change theme…" swaps the list for the themes, inside the palette.
  const [themeMode, setThemeMode] = useState(false)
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
      setBranchesPending(0)
      setFocusAsk((n) => n + 1)
      setBranchCache([])
      setTicketLookup(null)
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

  const commandsOnly = !themeMode && query.startsWith('>')
  const searchTerm = commandsOnly ? query.slice(1).trim() : query.trim()
  const ticketKey = !commandsOnly ? ticketKeyIn(searchTerm, knownProjects) : null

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

  const editor = useEditorName()

  const ticketItem = useMemo<PaletteItem | null>(() => {
    if (!ticketKey || ticketLookup?.key !== ticketKey || !ticketLookup.result) return null
    const res = ticketLookup.result
    if (!res.ok) return null
    const { key, summary } = res.value
    return {
      id: `ticket:${key}`,
      section: 'tickets',
      label: `${key} · ${summary}`,
      searchText: key,
      run: () => onSelectTicket(key)
    }
  }, [ticketKey, ticketLookup, onSelectTicket])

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
        label: entry.branch.name,
        sublabel: entry.projectName,
        searchText: entry.branch.name,
        run: () => onSelectBranch(entry.projectId, entry.branch.name)
      }))
  }, [commandsOnly, searchTerm, branchCache, onSelectBranch])

  const items = useMemo<PaletteItem[]>(() => {
    const list: PaletteItem[] = []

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
        const sublabel = [branch, prHit ? `PR #${prHit}` : ''].filter(Boolean).join(' · ')
        list.push({
          id: `session:${session.key}`,
          section: isTab ? 'tabs' : 'sessions',
          label,
          sublabel: sublabel || undefined,
          searchText: `${label} ${branch} ${prs.map((n) => `#${n}`).join(' ')}`,
          run: () => onSelectSession(session.key)
        })
      }

      for (const project of projects) {
        list.push({
          id: `project:${project.id}`,
          section: 'projects',
          label: project.name,
          sublabel: project.repoPath,
          searchText: project.name,
          run: () => onSelectProject(project.id)
        })
      }
    }

    if (onReopenClosedTab) {
      list.push({
        id: 'cmd:reopen-tab',
        section: 'commands',
        label: 'Reopen closed tab',
        searchText: 'reopen closed tab undo',
        run: onReopenClosedTab
      })
    }
    list.push(
      {
        id: 'cmd:new-session',
        section: 'commands',
        label: 'New session',
        searchText: 'new session',
        shortcut: comboFor('new-session'),
        run: onNewSession
      },
      {
        id: 'cmd:open-ide',
        section: 'commands',
        label: `Open in ${editor}`,
        searchText: `open in ide editor ${editor.toLowerCase()}`,
        shortcut: comboFor('open-ide'),
        run: onOpenInIde
      },
      {
        id: 'cmd:install-hooks',
        section: 'commands',
        label: 'Install hooks',
        searchText: 'install hooks',
        run: onInstallHooks
      },
      {
        id: 'cmd:inbox',
        section: 'commands',
        label: 'Inbox',
        searchText: 'inbox unread cleared finished questions pull requests tickets',
        shortcut: comboFor('inbox'),
        run: onOpenInbox
      },
      {
        id: 'cmd:settings',
        section: 'commands',
        label: 'Settings',
        searchText: 'settings preferences',
        shortcut: comboFor('settings'),
        run: onOpenSettings
      },
      {
        id: 'cmd:open-data-folder',
        section: 'commands',
        label: 'Open data folder',
        searchText: 'open data folder finder',
        run: onOpenDataFolder
      },
      {
        id: 'cmd:setup',
        section: 'commands',
        label: 'Set up Control Room',
        searchText: 'setup set up editor tools hooks onboarding',
        run: onOpenSetup
      },
      {
        id: 'cmd:grid',
        section: 'commands',
        label: gridViewActive ? 'Hide grid' : 'Show grid',
        searchText: 'show hide grid view sessions',
        shortcut: comboFor('grid'),
        run: onToggleGrid
      },
      {
        id: 'cmd:keyboard-help',
        section: 'commands',
        label: 'Keyboard shortcuts',
        searchText: 'keyboard shortcuts help keys',
        shortcut: comboFor('help'),
        run: onOpenKeyboardHelp
      },
      {
        id: 'cmd:change-theme',
        section: 'commands',
        label: 'Change theme…',
        searchText: 'change theme colours appearance',
        stay: true,
        run: () => {
          setThemeMode(true)
          setQuery('')
          // A mouse click leaves focus on the button that is about to go.
          setFocusAsk((n) => n + 1)
        }
      }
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
    onReopenClosedTab
  ])

  // The theme sub-list: the same filter, over the themes.
  const themeItems = useMemo<PaletteItem[]>(
    () =>
      allThemes().map((theme) => ({
        id: `theme:${theme.id}`,
        section: 'themes' as const,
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

  // Grouped under headings in a fixed order; best match first inside each.
  const results = useMemo(() => {
    const all = themeMode
      ? filtered
      : [...(ticketItem ? [ticketItem] : []), ...filtered, ...branchItems]
    return SECTIONS.flatMap((sec) => all.filter((item) => item.section === sec.id))
  }, [themeMode, ticketItem, filtered, branchItems])

  // A lookup still running shows its heading with a spinner, so a pause reads
  // as "looking" rather than "nothing there".
  const loading: Partial<Record<SectionId, boolean>> = themeMode
    ? {}
    : {
        tickets: Boolean(ticketKey) && ticketLookup?.key !== ticketKey,
        branches: startBranchFetch && branchesPending > 0
      }

  const [prevQuery, setPrevQuery] = useState(query)
  if (query !== prevQuery) {
    setPrevQuery(query)
    setHighlighted(0)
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

  if (!open) return null

  const runItem = (item: PaletteItem): void => {
    item.run()
    if (!item.stay) onClose()
  }

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>): void => {
    if (e.key === 'Escape') {
      e.preventDefault()
      // Inside the theme list, Esc steps back to the main list first.
      if (themeMode) {
        setThemeMode(false)
        setQuery('')
        return
      }
      onClose()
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
    if (e.key === 'Enter') {
      e.preventDefault()
      const item = results[highlighted]
      if (item) runItem(item)
    }
  }

  return (
    <div className="command-palette-backdrop" onClick={onClose}>
      <div
        className="command-palette"
        role="dialog"
        aria-modal="true"
        aria-label="Command palette"
        onClick={(e) => e.stopPropagation()}
      >
        <input
          ref={inputRef}
          className="command-palette-input"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder={
            themeMode
              ? 'Change theme…'
              : commandsOnly
                ? 'Commands…'
                : 'Search sessions and projects, or type > for commands'
          }
        />
        <div className="command-palette-list" role="listbox">
          {results.length === 0 && !Object.values(loading).some(Boolean) && (
            <div className="command-palette-empty">No matches.</div>
          )}
          {SECTIONS.map((sec) => {
            const rows = results
              .map((item, index) => ({ item, index }))
              .filter(({ item }) => item.section === sec.id)
            if (rows.length === 0 && !loading[sec.id]) return null
            return (
              <div key={sec.id} role="group" aria-label={sec.title} data-palette-section={sec.id}>
                <div className="command-palette-heading">
                  <span>{sec.title}</span>
                  {loading[sec.id] && (
                    <Icon
                      name="Loader2"
                      size={12}
                      className="command-palette-spinner"
                      aria-label="Looking"
                    />
                  )}
                </div>
                {rows.map(({ item, index }) => (
                  <button
                    key={item.id}
                    type="button"
                    role="option"
                    aria-selected={index === highlighted}
                    className={`command-palette-item${index === highlighted ? ' command-palette-item-highlighted' : ''}`}
                    // Only a pointer that really moved takes the highlight.
                    // Enter fires when the list scrolls under a resting
                    // pointer, and the browser sends a move without any
                    // movement when a theme preview restyles the page: either
                    // way the row under the mouse took the highlight back
                    // from the arrow keys, and the preview with it.
                    onMouseMove={(e) => {
                      const last = pointerAt.current
                      pointerAt.current = { x: e.screenX, y: e.screenY }
                      if (last && last.x === e.screenX && last.y === e.screenY) return
                      if (index !== highlighted) setHighlighted(index)
                    }}
                    onClick={() => runItem(item)}
                  >
                    <span className="command-palette-item-label">
                      <Emphasised label={item.label} query={searchTerm} />
                    </span>
                    {item.sublabel && (
                      <span className="command-palette-item-sublabel">{item.sublabel}</span>
                    )}
                    {item.shortcut && (
                      <span className="command-palette-keys" aria-label={item.shortcut}>
                        {shortcutKeys(item.shortcut).map((k, n) => (
                          <kbd key={n} className="command-palette-key">
                            {k}
                          </kbd>
                        ))}
                      </span>
                    )}
                  </button>
                ))}
              </div>
            )
          })}
        </div>
      </div>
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
