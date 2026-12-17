import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Button,
  Count,
  EmptyState,
  Icon,
  Input,
  Pill,
  Popover,
  StatusDot,
  Tooltip
} from '../components/primitives'
import { PickCheck, SelectionAction, SelectionBar } from '../components/selection'
import { statusWord } from '../lib/statusWords'
import { useSessions } from '../state/useSessions'
import { useDismissible } from '../keyboard'
import type { IconName } from '../components/primitives'
import { Meta, MetaItem } from '../components/primitives/Meta'
import Modal from '../components/primitives/Modal'
import type { MenuItem } from '../components/MenuItems'
import { Picker, type PickerOption } from './backlog/Picker'
import { OverflowMenu } from './SessionsScreen'
import SavedMessages from './SavedMessages'
import {
  addArtifact,
  addJiraArtifactLink,
  copyText,
  getArtifactPreview,
  getJiraStatus,
  loadJiraBoard,
  openExternal,
  removeArtifact,
  renameArtifact,
  type Artifact
} from '../api'
import type { JiraIssue } from '../../../main/exec/jira'
import type { SessionStatus } from '../../../main/store/types'
import { ARTIFACT_LINK, artifactName } from '../state/useArtifacts'
import { DRAG_ARTIFACT, dragChip, inPlace, useArtifactLibrary } from '../state/artifactLibrary'
import { useStoredState } from '../state/useStoredState'
import type { ComposerSeed } from './backlog/ticketSessions'
import { relativeTime } from '../lib/format-time'
import './sessions-list.css'
import './artifacts.css'
import type { PushToast } from '../state/useToasts'

/** Yours: a session published it, or claude.ai says you own it. */
type Kind = 'yours' | 'shared' | 'other'
const KINDS: { id: Kind; label: string; title: string }[] = [
  { id: 'yours', label: 'Yours', title: 'Published by you' },
  { id: 'shared', label: 'Shared with you', title: 'Someone else’s, shared with you' },
  { id: 'other', label: 'Other', title: 'Added by link, without saying whose it is' }
]

type SortMode = 'recent' | 'name' | 'kind'
const SORT_OPTIONS: { value: SortMode; label: string }[] = [
  { value: 'recent', label: 'Recent' },
  { value: 'name', label: 'Name' },
  { value: 'kind', label: 'Kind' }
]

/** What sort of page it is, in words: its Artifact type, else "Page". */
const kindWord = (a: Artifact): string => a.kind ?? 'Page'

function compareArtifacts(mode: SortMode): (a: Artifact, b: Artifact) => number {
  const name = (a: Artifact, b: Artifact): number =>
    artifactName(a).localeCompare(artifactName(b), undefined, { sensitivity: 'base' })
  if (mode === 'name') return name
  if (mode === 'kind') return (a, b) => kindWord(a).localeCompare(kindWord(b)) || name(a, b)
  return (a, b) => (b.at ?? '').localeCompare(a.at ?? '')
}

function kindOf(a: Artifact): Kind {
  if (a.source === 'made' || a.owned === true) return 'yours'
  if (a.owned === false) return 'shared'
  return 'other'
}

/** Whose it is, in words, for the gallery. */
function kindLabel(a: Artifact): string {
  const k = kindOf(a)
  return k === 'yours' ? 'Yours' : k === 'shared' ? 'Shared with you' : 'Added by link'
}

/** Who can see it, in words. Null when claude.ai never said. */
function audienceWords(a: Artifact): string | null {
  if (a.owned === false) return 'Shared with you'
  if (a.audience === 'owner') return 'Only you'
  if (a.audience === 'org') return 'Your organisation'
  if (a.audience === 'public' || a.audience === 'link') return 'Anyone with the link'
  if (a.audience) return a.audience
  return null
}

/** The publisher's icon word, as one of ours; an emoji stays an emoji. */
const ICONS: Record<string, IconName> = {
  chart: 'ChartColumn',
  graph: 'ChartLine',
  calculator: 'Calculator',
  map: 'Map',
  calendar: 'Calendar',
  code: 'Code',
  table: 'Table',
  list: 'List',
  doc: 'FileText',
  document: 'FileText',
  report: 'FileText',
  plan: 'ClipboardList',
  slides: 'Presentation',
  deck: 'Presentation',
  design: 'Palette',
  dashboard: 'LayoutDashboard',
  form: 'ClipboardPen',
  game: 'Gamepad2',
  recipe: 'ChefHat',
  book: 'BookOpen',
  money: 'Banknote',
  people: 'Users',
  diagram: 'Workflow'
}

function ArtifactGlyph({ a, size }: { a: Artifact; size: number }): React.JSX.Element {
  const word = (a.icon ?? '').toLowerCase()
  if (word && !/^[a-z-]+$/.test(word)) {
    return (
      <span className="artifacts-emoji" style={{ fontSize: size }} aria-hidden>
        {a.icon}
      </span>
    )
  }
  const kindIcon: IconName | undefined = a.kind
    ? /slide|deck/i.test(a.kind)
      ? 'Presentation'
      : /design/i.test(a.kind)
        ? 'Palette'
        : /doc/i.test(a.kind)
          ? 'FileText'
          : /data|dashboard/i.test(a.kind)
            ? 'LayoutDashboard'
            : undefined
    : undefined
  return <Icon name={ICONS[word] ?? kindIcon ?? 'AppWindow'} size={size} />
}

// Pictures already drawn, by url, so scrolling back doesn't ask again.
const drawn = new Map<string, string | null>()

/** The picture of an artifact's page: undefined while it's drawn, null when there's none. */
function usePreview(a: Artifact): string | null | undefined {
  const [src, setSrc] = useState<string | null | undefined>(() =>
    a.preview ? drawn.get(a.url) : null
  )
  useEffect(() => {
    if (!a.preview || drawn.has(a.url)) return
    let live = true
    void getArtifactPreview(a.url).then((s) => {
      drawn.set(a.url, s)
      if (live) setSrc(s)
    })
    return () => {
      live = false
    }
  }, [a.url, a.preview])
  return a.preview ? (src ?? drawn.get(a.url)) : null
}

/** What sort of page it is, for its cover's colour and shape. */
type Shape = 'slides' | 'sheets' | 'docs' | 'design' | 'data' | 'page'
function shapeOf(a: Artifact): Shape {
  const k = `${a.kind ?? ''} ${a.icon ?? ''}`.toLowerCase()
  if (/slide|deck|present/.test(k)) return 'slides'
  if (/sheet|table|spreadsheet/.test(k)) return 'sheets'
  if (/design|palette|whiteboard|motion/.test(k)) return 'design'
  if (/data|dashboard|chart|graph|calculator|money/.test(k)) return 'data'
  if (/doc|report|plan|book|list/.test(k)) return 'docs'
  return 'page'
}

/**
 * A card's cover, as Claude's own Artifacts page draws them: a short band in
 * the colour of the page's type, with the page as a sheet set into it and cut
 * off at the bottom. The sheet holds a picture of the page when there is one,
 * else an outline in the shape of its type (slides, a table, lines of text),
 * so a card without a picture still says what it is at a glance.
 */
function Cover({ a }: { a: Artifact }): React.JSX.Element {
  const src = usePreview(a)
  const shape = shapeOf(a)
  return (
    <div
      className="artifacts-cover"
      data-shape={shape}
      data-artifact-thumb={src ? 'picture' : src === undefined ? 'drawing' : 'none'}
    >
      <div className={`artifacts-sheet artifacts-sheet--${shape}`}>
        {src ? (
          <img src={src} alt="" draggable={false} />
        ) : (
          <div className="artifacts-sheet-outline" aria-hidden>
            <span className="artifacts-sheet-title">{artifactName(a)}</span>
            {shape === 'sheets' ? (
              <span className="artifacts-sheet-grid">
                {Array.from({ length: 12 }, (_, i) => (
                  <i key={i} />
                ))}
              </span>
            ) : shape === 'design' ? (
              <span className="artifacts-sheet-blocks">
                <i />
                <i />
                <i />
              </span>
            ) : shape === 'data' ? (
              <span className="artifacts-sheet-bars">
                {[40, 70, 55, 90, 65].map((h, i) => (
                  <i key={i} style={{ height: `${h}%` }} />
                ))}
              </span>
            ) : (
              <span className="artifacts-sheet-lines">
                <i />
                <i />
                <i />
                <i />
              </span>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

function Thumb({ a, large }: { a: Artifact; large?: boolean }): React.JSX.Element {
  const src = usePreview(a)
  return (
    <div
      className={`artifacts-thumb${large ? ' artifacts-thumb--large' : ''}`}
      data-artifact-thumb={src ? 'picture' : src === undefined ? 'drawing' : 'none'}
    >
      {src ? (
        <img src={src} alt="" draggable={false} />
      ) : (
        <div className="artifacts-thumb-blank">
          <ArtifactGlyph a={a} size={large ? 40 : 28} />
          {src === undefined ? <span>Drawing a preview…</span> : a.kind && <span>{a.kind}</span>}
        </div>
      )}
    </div>
  )
}

/** A focused card's keys: the menu action whose shortcut is the key pressed. */
function runShortcut(e: React.KeyboardEvent, actions: MenuItem[]): void {
  if (e.metaKey || e.ctrlKey || e.altKey || e.target !== e.currentTarget) return
  const hit = actions.find((x) => x.shortcut && x.shortcut.toLowerCase() === e.key.toLowerCase())
  if (!hit) return
  e.preventDefault()
  e.stopPropagation()
  hit.onClick()
}

/** "Published 3d ago", "Opened 2h ago": what happened last, and when. */
function lastWords(a: Artifact): string {
  const verb =
    a.source === 'made'
      ? 'Published'
      : a.source === 'opened'
        ? 'Opened'
        : a.source === 'added'
          ? 'Added'
          : 'Updated'
  return a.at ? `${verb} ${relativeTime(new Date(a.at).getTime())}` : verb
}

function dateWords(iso: string | null): string {
  if (!iso) return '-'
  return new Date(iso).toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric'
  })
}

/**
 * Every Claude artifact Control Room can see: what your sessions published,
 * what they opened (often someone else's, shared with you), what claude.ai
 * listed for them, and links you added. Each opens a preview with what's
 * known about it; from there, open it, start a session about it, or put it
 * on a ticket.
 */
export default function ArtifactsScreen(props: ArtifactsScreenProps): React.JSX.Element {
  const { place } = useArtifactLibrary()
  if (place.type === 'saved') return <SavedMessages onOpenSession={props.onOpenSession} />
  return <ArtifactsBrowser {...props} />
}

interface ArtifactsScreenProps {
  onOpenSession: (liveKey: string) => void
  onOpenTicket: (key: string) => void
  onStartSession: (seed: ComposerSeed) => void
  pushToast: PushToast
}

function ArtifactsBrowser({
  onOpenSession,
  onOpenTicket,
  onStartSession,
  pushToast
}: ArtifactsScreenProps): React.JSX.Element {
  const lib = useArtifactLibrary()
  const { artifacts, refresh, place } = lib
  const set = (): void => refresh()
  const [kind, setKind] = useState<Kind | null>(null)
  const [query, setQuery] = useState('')
  const [view, setView] = useStoredState<'grid' | 'list' | 'gallery'>('cr.artifacts.view', 'grid')
  const [sortMode, setSortMode] = useStoredState<SortMode>('cr.artifacts.sort', 'recent')
  const [sortOpen, setSortOpen] = useState(false)
  const sortAnchor = useRef<HTMLDivElement>(null)
  // Artifacts picked with X, ⌘-click or ⇧-click, for changing several at once.
  const [picked, setPicked] = useState<string[]>([])
  const lastPicked = useRef<string | null>(null)
  const { sessions: liveSessions } = useSessions()
  const statusOf = useMemo(() => {
    const m = new Map<string, SessionStatus>()
    for (const s of liveSessions) if (s.record) m.set(s.record.id, s.status)
    return m
  }, [liveSessions])
  const [adding, setAdding] = useState(false)
  const [renaming, setRenaming] = useState<string | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  // One chooser at a time, at the row it acts on: a ticket, a folder, tags.
  const [picker, setPicker] = useState<{
    anchor: HTMLElement
    title: string
    options: PickerOption[]
    onPick: (value: string) => void
    custom?: (text: string) => string | null
    emptyText?: string
  } | null>(null)
  const [board, setBoard] = useState<JiraIssue[] | null>(null)
  const [jira, setJira] = useState(false)
  useEffect(() => {
    void getJiraStatus().then((s) => {
      setJira(s.configured)
      if (s.configured) void loadJiraBoard().then((r) => setBoard(r.ok ? r.value.issues : []))
    })
  }, [])

  const all = useMemo(() => artifacts ?? [], [artifacts])
  // Which tickets carry each artifact, from their Jira web links.
  const ticketsOf = useMemo(() => {
    const m = new Map<string, string[]>()
    for (const issue of board ?? []) {
      for (const l of issue.links) {
        const url = ARTIFACT_LINK.exec(l.url)?.[0]
        if (!url) continue
        const keys = m.get(url) ?? []
        if (!keys.includes(issue.key)) m.set(url, [...keys, issue.key])
      }
    }
    return m
  }, [board])
  const here = useMemo(() => all.filter((a) => inPlace(a, place)), [all, place])
  // In a folder: its own subfolders, each with how many artifacts sit anywhere under it.
  const subfolders =
    place.type === 'folder'
      ? lib.folders
          .filter((f) => f.parent === place.id)
          .sort((x, y) => x.name.localeCompare(y.name))
          .map((f) => {
            const ids = lib.within(f.id)
            return {
              f,
              count: all.filter((a) => !a.hidden && a.folder && ids.has(a.folder)).length
            }
          })
      : []
  const counts = useMemo(() => {
    const m = new Map<Kind, number>()
    for (const a of here) m.set(kindOf(a), (m.get(kindOf(a)) ?? 0) + 1)
    return m
  }, [here])
  const shown = here
    .filter((a) => {
      if (kind && kindOf(a) !== kind) return false
      const q = query.trim().toLowerCase()
      if (!q) return true
      return [artifactName(a), a.url, a.description ?? '', a.kind ?? '', ...a.tags]
        .concat(a.sessions.flatMap((s) => [s.title, s.project ?? '']))
        .concat(ticketsOf.get(a.url) ?? [])
        .some((t) => t.toLowerCase().includes(q))
    })
    .sort(compareArtifacts(sortMode))
  // The core view (All artifacts, no filter, no search) lifts what you pinned
  // into a line of its own above the rest. With a filter or search it lists
  // everything in one run, since a pinned line would hide what matched. The
  // Pinned place keeps the order you pinned in.
  const core = place.type === 'all' && !kind && !query.trim()
  const byPin = (x: Artifact, y: Artifact): number =>
    (x.pinnedAt ?? '').localeCompare(y.pinnedAt ?? '')
  const pinnedLine = core ? shown.filter((a) => a.pinnedAt).sort(byPin) : []
  const rest = core ? shown.filter((a) => !a.pinnedAt) : shown
  const listed = place.type === 'pinned' ? [...shown].sort(byPin) : rest
  const order = useMemo(
    () => [...pinnedLine, ...listed].map((a) => a.url),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [shown, core, place.type]
  )
  const pick = (url: string, mode: 'toggle' | 'range'): void => {
    // Read now: the updater below runs later, after lastPicked has moved on.
    const from = lastPicked.current
    setPicked((cur) => {
      if (mode === 'range' && from && order.includes(from)) {
        const a = order.indexOf(from)
        const b = order.indexOf(url)
        return [...new Set([...cur, ...order.slice(Math.min(a, b), Math.max(a, b) + 1)])]
      }
      return cur.includes(url) ? cur.filter((u) => u !== url) : [...cur, url]
    })
    lastPicked.current = url
  }
  // Only what's still on screen stays picked.
  const pickedHere = picked.filter((u) => order.includes(u))
  const pickedArtifacts = [...pinnedLine, ...listed].filter((a) => pickedHere.includes(a.url))
  const picking = pickedHere.length > 0
  useDismissible(picking && !open && !picker, 'overlay', () => setPicked([]))

  const opened = open ? all.find((a) => a.url === open) : undefined

  const copy = (a: Artifact): void => {
    void copyText(a.link).then((r) =>
      pushToast(r.ok ? 'Link copied.' : (r.error ?? 'Could not copy the link.'))
    )
  }
  const startAbout = (a: Artifact): void => {
    const name = artifactName(a)
    setOpen(null)
    onStartSession({
      prompt: `${name}: ${a.link}\n\n`,
      branch: `artifact-${name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 40)}`,
      title: name,
      jiraProject: ''
    })
  }
  const addToTicket = (targets: Artifact[], anchor: HTMLElement | null): void => {
    if (!anchor) return
    setPicker({
      anchor,
      title: 'Add to ticket',
      emptyText: board === null ? 'Loading tickets…' : 'No match',
      options: (board ?? []).map((t) => ({ value: t.key, label: `${t.key} ${t.summary}` })),
      onPick: (key) =>
        void Promise.all(
          targets.map((a) => addJiraArtifactLink(key, a.link, artifactName(a)))
        ).then((rs) => {
          const bad = rs.find((r) => !r.ok)
          pushToast(bad && !bad.ok ? `Jira: ${bad.error}` : `Added to ${key}.`)
          if (rs.some((r) => r.ok))
            void loadJiraBoard().then((b) => b.ok && setBoard(b.value.issues))
        })
    })
  }
  const moveToFolder = (targets: Artifact[], anchor: HTMLElement | null): void => {
    if (!anchor) return
    const urls = targets.map((t) => t.url)
    const [a] = targets
    const same = targets.every((t) => t.folder === a.folder)
    setPicker({
      anchor,
      title: 'Move to folder',
      options: [
        {
          value: '',
          label: 'No folder',
          icon: <Icon name="Inbox" size={14} />,
          checked: same && !a.folder
        },
        ...lib.folders
          .map((f) => ({ f, path: lib.pathOf(f.id) }))
          .sort((x, y) => x.path.localeCompare(y.path))
          .map(({ f, path }) => ({
            value: f.id,
            label: path,
            icon: <Icon name="Folder" size={14} />,
            checked: same && a.folder === f.id
          }))
      ],
      custom: (text) => `New folder “${text}”`,
      onPick: (value) => {
        if (value === '' || lib.folders.some((f) => f.id === value)) {
          void lib.file(urls, value || null)
          return
        }
        void lib.createFolder(value, null).then((f) => {
          if (f) void lib.file(urls, f.id)
        })
      }
    })
  }
  const editTags = (a: Artifact, anchor: HTMLElement | null): void => {
    if (!anchor) return
    const known = lib.tags.map((t) => t.tag)
    const options = [...new Set([...a.tags, ...known])].map((t) => ({
      value: t,
      label: t,
      icon: <Icon name="Hash" size={14} />,
      checked: a.tags.includes(t)
    }))
    setPicker({
      anchor,
      title: 'Tags',
      options,
      emptyText: 'Type a tag',
      custom: (text) => `Add tag “${text}”`,
      onPick: (tag) =>
        void lib.setTags(
          a.url,
          a.tags.includes(tag) ? a.tags.filter((t) => t !== tag) : [...a.tags, tag]
        )
    })
  }
  const rowAnchor = (a: Artifact): HTMLElement | null =>
    document.querySelector<HTMLElement>(`[data-artifact-row="${CSS.escape(a.url)}"]`)

  const actions = (a: Artifact): MenuItem[] => [
    { label: 'Open in browser', icon: 'ExternalLink', onClick: () => void openExternal(a.link) },
    { label: 'Copy link', icon: 'Link', onClick: () => copy(a) },
    { label: 'Start a session about it', icon: 'MessageSquarePlus', onClick: () => startAbout(a) },
    ...(jira
      ? [
          {
            label: 'Add to a ticket',
            icon: 'Ticket' as const,
            onClick: () => addToTicket([a], rowAnchor(a))
          }
        ]
      : []),
    {
      label: 'Move to folder…',
      icon: 'FolderInput',
      group: 'organise',
      shortcut: 'M',
      onClick: () => moveToFolder([a], rowAnchor(a))
    },
    {
      label: 'Tags…',
      icon: 'Hash',
      group: 'organise',
      shortcut: 'T',
      onClick: () => editTags(a, rowAnchor(a))
    },
    ...(a.hidden
      ? []
      : [
          {
            label: a.pinnedAt ? 'Unpin' : 'Pin',
            icon: a.pinnedAt ? ('PinOff' as const) : ('Pin' as const),
            group: 'organise',
            shortcut: 'P',
            onClick: () => void lib.pin(a.url, !a.pinnedAt)
          }
        ]),
    {
      label: 'Rename',
      icon: 'Pencil',
      group: 'edit',
      onClick: () => {
        setView('list')
        setRenaming(a.url)
      }
    },
    a.hidden
      ? {
          label: 'Show again',
          icon: 'Eye',
          group: 'edit',
          shortcut: 'H',
          onClick: () => void lib.hide(a.url, false)
        }
      : {
          label: 'Hide',
          icon: 'EyeOff',
          group: 'edit',
          shortcut: 'H',
          onClick: () => {
            void lib.hide(a.url, true)
            pushToast(`Hid ${artifactName(a)}. It’s under Hidden in the side panel.`)
          }
        },
    ...(a.source === 'added'
      ? [
          {
            label: 'Remove from list',
            icon: 'Trash2' as const,
            group: 'edit',
            onClick: () => void removeArtifact(a.url).then(set)
          }
        ]
      : [])
  ]

  const hidePicked = (): void => {
    const n = pickedArtifacts.length
    for (const a of pickedArtifacts) void lib.hide(a.url, true)
    setPicked([])
    pushToast(`Hid ${n} artifact${n === 1 ? '' : 's'}. They’re under Hidden in the side panel.`)
  }
  const allPickedPinned = pickedArtifacts.length > 0 && pickedArtifacts.every((a) => a.pinnedAt)
  const pinPicked = (): void => {
    const n = pickedArtifacts.length
    const pin = !allPickedPinned
    for (const a of pickedArtifacts) void lib.pin(a.url, pin)
    setPicked([])
    pushToast(`${pin ? 'Pinned' : 'Unpinned'} ${n} artifact${n === 1 ? '' : 's'}.`)
  }
  const onPickedKey = (e: KeyboardEvent): void => {
    if (!picking || open || picker || e.metaKey || e.ctrlKey || e.altKey) return
    const t = e.target as HTMLElement | null
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return
    const k = e.key.toLowerCase()
    if (k === 'm') {
      e.preventDefault()
      moveToFolder(pickedArtifacts, document.querySelector<HTMLElement>('.cr-selection-bar button'))
    } else if (k === 'h') {
      e.preventDefault()
      hidePicked()
    } else if (k === 'p') {
      e.preventDefault()
      pinPicked()
    }
  }
  // M, P and H act on everything picked, as they do on a focused card.
  useEffect(() => {
    window.addEventListener('keydown', onPickedKey)
    return () => window.removeEventListener('keydown', onPickedKey)
  })

  const renderItem = (a: Artifact): React.JSX.Element =>
    view !== 'list' ? (
      <ArtifactCard
        key={a.url}
        artifact={a}
        gallery={view === 'gallery'}
        picked={pickedHere.includes(a.url)}
        picking={picking}
        onPick={(mode) => pick(a.url, mode)}
        tickets={ticketsOf.get(a.url) ?? []}
        actions={actions(a)}
        onOpen={() => setOpen(a.url)}
        onOpenTicket={onOpenTicket}
      />
    ) : (
      <ArtifactRow
        key={a.url}
        artifact={a}
        tickets={ticketsOf.get(a.url) ?? []}
        renaming={renaming === a.url}
        picked={pickedHere.includes(a.url)}
        picking={picking}
        onPick={(mode) => pick(a.url, mode)}
        actions={actions(a)}
        onOpen={() => setOpen(a.url)}
        onOpenSession={(id) => onOpenSession(`record:${id}`)}
        onOpenTicket={onOpenTicket}
        onRename={(title) => {
          setRenaming(null)
          if (title !== null) void renameArtifact(a.url, title).then(set)
        }}
      />
    )

  return (
    <div className="sessions-main artifacts-screen" data-artifacts-screen>
      <div className="sessions-main-header">
        <div className="sessions-main-heading">
          <h1 className="sessions-main-title">
            {place.type === 'folder'
              ? lib.pathOf(place.id)
              : place.type === 'tag'
                ? `#${place.tag}`
                : place.type === 'unfiled'
                  ? 'Unfiled'
                  : place.type === 'hidden'
                    ? 'Hidden'
                    : place.type === 'pinned'
                      ? 'Pinned'
                      : 'Artifacts'}
          </h1>
          {(kind || query) && artifacts && (
            <p className="sessions-main-caption">
              {shown.length} of {here.length} artifact{here.length === 1 ? '' : 's'}
            </p>
          )}
        </div>
        <div className="sessions-main-controls">
          <Button variant="ghost" size="compact" onClick={() => setAdding(true)}>
            <Icon name="Plus" size={12} />
            Add link
          </Button>
          {here.length > 0 && (
            <div className="sessions-sort" ref={sortAnchor}>
              <button
                type="button"
                className="sessions-sort-button"
                aria-haspopup="menu"
                aria-expanded={sortOpen}
                aria-label="Sort artifacts"
                data-artifacts-sort
                onClick={() => setSortOpen((v) => !v)}
              >
                <Icon name="ArrowUpDown" size={14} />
                {SORT_OPTIONS.find((o) => o.value === sortMode)?.label}
                <Icon name="ChevronDown" size={14} />
              </button>
              <Popover
                open={sortOpen}
                onClose={() => setSortOpen(false)}
                anchorRef={sortAnchor}
                placement="bottom-end"
                className="sessions-sort-menu"
                aria-label="Sort artifacts"
              >
                {SORT_OPTIONS.map((o) => (
                  <button
                    key={o.value}
                    type="button"
                    role="menuitemradio"
                    aria-checked={sortMode === o.value}
                    className="cr-popover-item sessions-sort-item"
                    onClick={() => {
                      setSortMode(o.value)
                      setSortOpen(false)
                    }}
                  >
                    <span>Sort by {o.label.toLowerCase()}</span>
                    {sortMode === o.value && <Icon name="Check" size={14} />}
                  </button>
                ))}
              </Popover>
            </div>
          )}
          <div className="sessions-view-toggle" role="radiogroup" aria-label="View">
            {(
              [
                { value: 'grid', icon: 'LayoutGrid', label: 'Grid view' },
                { value: 'gallery', icon: 'Image', label: 'Gallery view' },
                { value: 'list', icon: 'List', label: 'List view' }
              ] as const
            ).map((o) => (
              <Tooltip key={o.value} label={o.label}>
                <button
                  type="button"
                  role="radio"
                  aria-checked={view === o.value}
                  aria-label={o.label}
                  className={
                    view === o.value
                      ? 'sessions-view-option sessions-view-option--selected'
                      : 'sessions-view-option'
                  }
                  onClick={() => setView(o.value)}
                >
                  <Icon name={o.icon} size={16} />
                </button>
              </Tooltip>
            ))}
          </div>
        </div>
      </div>

      {subfolders.length > 0 && (
        <div className="artifacts-subfolders" role="group" aria-label="Folders in this folder">
          {subfolders.map(({ f, count }) => (
            <Pill
              key={f.id}
              size={28}
              data-subfolder={f.name}
              onClick={() => lib.setPlace({ type: 'folder', id: f.id })}
            >
              <Icon name="Folder" size={12} />
              {f.name}
              {count > 0 && <span className="artifacts-subfolder-count">{count}</span>}
            </Pill>
          ))}
        </div>
      )}

      {here.length > 0 && (
        <div className="sessions-filters">
          <div className="sessions-filter-tabs" role="group" aria-label="Filter artifacts">
            <button
              type="button"
              aria-pressed={kind === null}
              className={
                kind === null
                  ? 'sessions-filter-tab sessions-filter-tab--selected'
                  : 'sessions-filter-tab'
              }
              onClick={() => setKind(null)}
            >
              All
              <Count className="sessions-filter-count" value={here.length} />
            </button>
            {KINDS.filter((k) => (counts.get(k.id) ?? 0) > 0 || kind === k.id).map((k) => (
              <button
                key={k.id}
                type="button"
                title={k.title}
                aria-pressed={kind === k.id}
                className={
                  kind === k.id
                    ? 'sessions-filter-tab sessions-filter-tab--selected'
                    : 'sessions-filter-tab'
                }
                onClick={() => setKind(kind === k.id ? null : k.id)}
              >
                {k.label}
                <Count className="sessions-filter-count" value={counts.get(k.id) ?? 0} />
              </button>
            ))}
          </div>
          <div className="sessions-filter-row">
            <label className="sessions-search">
              <Icon name="Search" size={14} />
              <input
                type="search"
                aria-label="Search artifacts"
                placeholder="Search artifacts"
                title="Matches the name, description, session, project or ticket"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    e.stopPropagation()
                    setQuery('')
                    e.currentTarget.blur()
                  }
                }}
              />
            </label>
          </div>
        </div>
      )}

      {artifacts === undefined ? null : all.length === 0 ? (
        <EmptyState
          icon="AppWindow"
          art="no-artifacts"
          title="No artifacts yet"
          body="Pages your sessions publish or open with Claude’s Artifact tool show up here. You can also add a link someone sent you."
        />
      ) : here.length === 0 && subfolders.length > 0 ? (
        <p className="sessions-list-empty">No artifacts directly in this folder.</p>
      ) : here.length === 0 ? (
        <EmptyState
          icon={
            place.type === 'folder'
              ? 'Folder'
              : place.type === 'hidden'
                ? 'EyeOff'
                : place.type === 'pinned'
                  ? 'Pin'
                  : 'Hash'
          }
          title={
            place.type === 'folder'
              ? 'Nothing in this folder yet'
              : place.type === 'hidden'
                ? 'Nothing hidden'
                : place.type === 'pinned'
                  ? 'Nothing pinned'
                  : 'Nothing here'
          }
          body={
            place.type === 'folder'
              ? 'Drag an artifact onto the folder in the side panel, or use Move to folder in its menu.'
              : place.type === 'pinned'
                ? 'Pin an artifact from its menu and it shows up here, and first in All artifacts.'
                : 'Artifacts you file, tag, pin or hide show up here.'
          }
        />
      ) : shown.length === 0 ? (
        <p className="sessions-list-empty">Nothing matches.</p>
      ) : (
        <>
          {pinnedLine.length > 0 && (
            <section className="artifacts-pinned" aria-label="Pinned" data-artifacts-pinned>
              <h2 className="artifacts-pinned-label">Pinned</h2>
              <div
                className={
                  view === 'list'
                    ? 'artifacts-list'
                    : `artifacts-pinned-line artifacts-pinned-line--${view}`
                }
              >
                {pinnedLine.map(renderItem)}
              </div>
              {listed.length > 0 && <hr className="artifacts-pinned-divider" />}
            </section>
          )}
          {listed.length > 0 &&
            (view === 'list' ? (
              <div className="artifacts-list">{listed.map(renderItem)}</div>
            ) : (
              <div className={view === 'gallery' ? 'artifacts-gallery' : 'artifacts-grid'}>
                {listed.map(renderItem)}
              </div>
            ))}
        </>
      )}

      {picking && (
        <SelectionBar
          count={pickedHere.length}
          noun="picked"
          label="Picked artifacts"
          onClear={() => setPicked([])}
        >
          <SelectionAction shortcut="M" onClick={(el) => moveToFolder(pickedArtifacts, el)}>
            Move to folder…
          </SelectionAction>
          {jira && (
            <SelectionAction onClick={(el) => addToTicket(pickedArtifacts, el)}>
              Attach to ticket…
            </SelectionAction>
          )}
          <SelectionAction shortcut="P" onClick={pinPicked}>
            {allPickedPinned ? 'Unpin' : 'Pin'}
          </SelectionAction>
          <SelectionAction shortcut="H" onClick={hidePicked}>
            Hide
          </SelectionAction>
        </SelectionBar>
      )}

      {opened && (
        <ArtifactPreview
          artifact={opened}
          statusOf={statusOf}
          tickets={ticketsOf.get(opened.url) ?? []}
          jira={jira}
          onClose={() => setOpen(null)}
          onCopy={() => copy(opened)}
          onStartSession={() => startAbout(opened)}
          onAddToTicket={(anchor) => addToTicket([opened], anchor)}
          folderName={opened.folder ? lib.pathOf(opened.folder) : null}
          onMoveToFolder={(anchor) => moveToFolder([opened], anchor)}
          onOpenSession={(id) => {
            setOpen(null)
            onOpenSession(`record:${id}`)
          }}
          onOpenTicket={(key) => {
            setOpen(null)
            onOpenTicket(key)
          }}
        />
      )}

      {picker && (
        <Picker
          anchor={picker.anchor}
          title={picker.title}
          options={picker.options}
          custom={picker.custom}
          emptyText={picker.emptyText}
          onClose={() => setPicker(null)}
          onPick={picker.onPick}
        />
      )}

      {adding && (
        <AddLink
          onClose={() => setAdding(false)}
          onAdded={(a) => {
            setAdding(false)
            refresh()
            pushToast(`Added ${artifactName(a)}.`)
          }}
        />
      )}
    </div>
  )
}

/** The facts under a title: when, who can see it, versions, project and tickets. */
function Facts({
  a,
  tickets,
  onOpenTicket
}: {
  a: Artifact
  tickets: string[]
  onOpenTicket: (key: string) => void
}): React.JSX.Element {
  const audience = audienceWords(a)
  const session = a.sessions[a.sessions.length - 1]
  return (
    <Meta className="artifacts-facts">
      <MetaItem icon="Clock">{lastWords(a)}</MetaItem>
      {a.pinnedAt && !a.hidden && <MetaItem icon="Pin">Pinned</MetaItem>}
      {audience && (
        <MetaItem
          icon={a.owned === false ? 'UserRound' : a.audience === 'owner' ? 'Lock' : 'Users'}
        >
          {audience}
        </MetaItem>
      )}
      {a.versions && a.versions > 1 && <MetaItem icon="History">{a.versions} versions</MetaItem>}
      {session?.project && <MetaItem icon="FolderGit2">{session.project}</MetaItem>}
      {tickets.map((k) => (
        <button
          key={k}
          type="button"
          className="sessions-ticket-pill cr-tag"
          title={`Open ${k} in Tickets`}
          onClick={(e) => {
            e.stopPropagation()
            onOpenTicket(k)
          }}
          onKeyDown={(e) => e.stopPropagation()}
        >
          {k}
        </button>
      ))}
    </Meta>
  )
}

/** A click's pick: ⇧ for the run up to it, ⌘ to add one, or any click once picking. */
function pickMode(e: React.MouseEvent, picking: boolean): 'toggle' | 'range' | null {
  if (e.shiftKey) return 'range'
  if (e.metaKey || e.ctrlKey || picking) return 'toggle'
  return null
}

/** X on a focused card or row picks it (⇧X for the run up to it). */
function pickKey(e: React.KeyboardEvent, onPick: (mode: 'toggle' | 'range') => void): boolean {
  if (e.key.toLowerCase() !== 'x' || e.metaKey || e.ctrlKey || e.altKey) return false
  if (e.target !== e.currentTarget) return false
  e.preventDefault()
  onPick(e.shiftKey ? 'range' : 'toggle')
  return true
}

function ArtifactCard({
  artifact: a,
  gallery,
  picked,
  picking,
  onPick,
  tickets,
  actions,
  onOpen
}: {
  artifact: Artifact
  gallery: boolean
  picked: boolean
  picking: boolean
  onPick: (mode: 'toggle' | 'range') => void
  tickets: string[]
  actions: MenuItem[]
  onOpen: () => void
  onOpenTicket: (key: string) => void
}): React.JSX.Element {
  return (
    <div
      className={[
        'artifacts-card',
        gallery ? 'artifacts-card--gallery' : '',
        picked ? 'artifacts-card--picked' : '',
        picking ? 'artifacts-card--picking' : ''
      ]
        .filter(Boolean)
        .join(' ')}
      role="button"
      tabIndex={0}
      draggable
      aria-pressed={picking ? picked : undefined}
      data-artifact-row={a.url}
      data-picked={picked || undefined}
      onDragStart={(e) => {
        e.dataTransfer.setData(DRAG_ARTIFACT, a.url)
        dragChip(e, artifactName(a), 'artifact')
        e.dataTransfer.effectAllowed = 'move'
      }}
      onClick={(e) => {
        const mode = pickMode(e, picking)
        if (mode) onPick(mode)
        else onOpen()
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          if (picking) onPick('toggle')
          else onOpen()
        } else if (!pickKey(e, onPick)) runShortcut(e, actions)
      }}
    >
      <Cover a={a} />
      <PickCheck
        on={picked}
        label={`Pick ${artifactName(a)}`}
        className="artifacts-card-pick"
        onToggle={() => onPick('toggle')}
      />
      <div className="artifacts-card-body">
        <div className="artifacts-card-title-row">
          <span className="sessions-row-title" title={a.description ?? undefined}>
            {artifactName(a)}
          </span>
          <OverflowMenu
            actions={actions}
            label={`${artifactName(a)} actions`}
            className="sessions-row-overflow"
          />
        </div>
        {gallery && <span className="artifacts-card-owner">{kindLabel(a)}</span>}
        <div className="artifacts-card-meta">
          <span className="artifacts-card-when">
            {[
              lastWords(a),
              a.versions && a.versions > 1 ? `${a.versions} versions` : null,
              ...tickets
            ]
              .filter(Boolean)
              .join(' · ')}
          </span>
          {a.pinnedAt && !a.hidden && (
            <span className="artifacts-card-audience" title="Pinned" data-artifact-pin-mark>
              <Icon name="Pin" size={13} />
            </span>
          )}
          {audienceWords(a) && (
            <span className="artifacts-card-audience" title={audienceWords(a) ?? undefined}>
              <Icon
                name={a.owned === false ? 'UserRound' : a.audience === 'owner' ? 'Lock' : 'Users'}
                size={13}
              />
            </span>
          )}
        </div>
        <Filing a={a} />
      </div>
    </div>
  )
}

/** Its folder and tags, as chips that take you there. */
function Filing({ a }: { a: Artifact }): React.JSX.Element | null {
  const lib = useArtifactLibrary()
  // Inside a folder every card is in it, so its chip says nothing there.
  const folder = lib.place.type === 'folder' && lib.place.id === a.folder ? undefined : a.folder
  if (!folder && a.tags.length === 0) return null
  const go = (e: React.MouseEvent, p: Parameters<typeof lib.setPlace>[0]): void => {
    e.stopPropagation()
    lib.setPlace(p)
  }
  return (
    <span className="artifacts-filing">
      {folder && (
        <button
          type="button"
          className="cr-tag artifacts-chip"
          title={`Open ${lib.pathOf(folder)}`}
          onClick={(e) => go(e, { type: 'folder', id: folder })}
          onKeyDown={(e) => e.stopPropagation()}
        >
          <Icon name="Folder" size={11} />
          {/* The folder's own name, cut with "…" if it still doesn't fit: the
              full path was clipped mid-word on a card. The path is in the tooltip. */}
          <span className="artifacts-chip-text">{lib.pathOf(folder).split(' / ').pop()}</span>
        </button>
      )}
      {a.tags.map((t) => (
        <button
          key={t}
          type="button"
          className="cr-tag artifacts-chip"
          data-artifact-chip-tag={t}
          title={`Everything tagged ${t}`}
          onClick={(e) => go(e, { type: 'tag', tag: t })}
          onKeyDown={(e) => e.stopPropagation()}
        >
          #{t}
        </button>
      ))}
    </span>
  )
}

function ArtifactRow({
  artifact: a,
  picked,
  picking,
  onPick,
  tickets,
  renaming,
  actions,
  onOpen,
  onOpenSession,
  onOpenTicket,
  onRename
}: {
  artifact: Artifact
  picked: boolean
  picking: boolean
  onPick: (mode: 'toggle' | 'range') => void
  tickets: string[]
  renaming: boolean
  actions: MenuItem[]
  onOpen: () => void
  onOpenSession: (recordId: string) => void
  onOpenTicket: (key: string) => void
  /** The new name, or null to leave it as it was. */
  onRename: (title: string | null) => void
}): React.JSX.Element {
  const [name, setName] = useState(a.title)
  const session = a.sessions[a.sessions.length - 1]
  return (
    <div
      className={[
        'sessions-row sessions-row-clickable artifacts-row',
        picked ? 'sessions-row--picked' : '',
        picking ? 'sessions-row--picking' : ''
      ]
        .filter(Boolean)
        .join(' ')}
      role="button"
      tabIndex={0}
      draggable={!renaming}
      aria-pressed={picking ? picked : undefined}
      data-artifact-row={a.url}
      data-picked={picked || undefined}
      onDragStart={(e) => {
        e.dataTransfer.setData(DRAG_ARTIFACT, a.url)
        dragChip(e, artifactName(a), 'artifact')
        e.dataTransfer.effectAllowed = 'move'
      }}
      title={a.link}
      onClick={(e) => {
        if (renaming) return
        const mode = pickMode(e, picking)
        if (mode) onPick(mode)
        else onOpen()
      }}
      onKeyDown={(e) => {
        if (renaming) return
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          if (picking) onPick('toggle')
          else onOpen()
        } else if (!pickKey(e, onPick)) runShortcut(e, actions)
      }}
    >
      <PickCheck
        on={picked}
        label={`Pick ${artifactName(a)}`}
        className="sessions-row-pick"
        onToggle={() => onPick('toggle')}
      />
      <div className="sessions-row-line1">
        <span className="artifacts-card-glyph">
          <ArtifactGlyph a={a} size={14} />
        </span>
        {renaming ? (
          <form
            className="sessions-row-rename-form"
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => {
              e.preventDefault()
              onRename(name)
            }}
          >
            <Input
              autoFocus
              aria-label="Artifact name"
              value={name}
              placeholder={artifactName({ ...a, title: '' })}
              onChange={(e) => setName(e.target.value)}
              onBlur={() => onRename(name)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.stopPropagation()
                  onRename(null)
                } else if (e.key === 'Enter') {
                  e.preventDefault()
                  onRename(name)
                }
              }}
            />
          </form>
        ) : (
          <span className="sessions-row-title">{artifactName(a)}</span>
        )}
        <OverflowMenu
          actions={actions}
          label={`${artifactName(a)} actions`}
          className="sessions-row-overflow"
        />
      </div>
      {a.description && <p className="artifacts-description">{a.description}</p>}
      <div className="sessions-row-line2">
        <Facts a={a} tickets={tickets} onOpenTicket={onOpenTicket} />
        <Filing a={a} />
        {session && (
          <button
            type="button"
            className="artifacts-row-session"
            title={`Open the session “${session.title}”`}
            onClick={(e) => {
              e.stopPropagation()
              onOpenSession(session.recordId)
            }}
          >
            <Icon name="SquareTerminal" size={12} />
            <span>{session.title}</span>
          </button>
        )}
      </div>
    </div>
  )
}

/**
 * One artifact up close: a large picture of the page, what's known about
 * it, and what you can do with it.
 */
function ArtifactPreview({
  artifact: a,
  statusOf,
  tickets,
  jira,
  onClose,
  onCopy,
  onStartSession,
  onAddToTicket,
  folderName,
  onMoveToFolder,
  onOpenSession,
  onOpenTicket
}: {
  artifact: Artifact
  /** Each session's status by record id. */
  statusOf: Map<string, SessionStatus>
  tickets: string[]
  jira: boolean
  onClose: () => void
  onCopy: () => void
  onStartSession: () => void
  onAddToTicket: (anchor: HTMLElement) => void
  /** The folder it's filed in, as a path, or null when unfiled. */
  folderName: string | null
  onMoveToFolder: (anchor: HTMLElement) => void
  onOpenSession: (recordId: string) => void
  onOpenTicket: (key: string) => void
}): React.JSX.Element {
  const audience = audienceWords(a)
  const rows: [string, React.ReactNode][] = [
    ...(audience ? [['Who can see it', audience] as [string, React.ReactNode]] : []),
    ['Last change', a.at ? `${lastWords(a)}, ${dateWords(a.at)}` : '-'],
    ['First seen', dateWords(a.firstAt)],
    ...(a.versions ? [['Versions', String(a.versions)] as [string, React.ReactNode]] : []),
    ...(a.kind ? [['Made from', a.kind] as [string, React.ReactNode]] : [])
  ]
  return (
    <Modal title={artifactName(a)} icon="AppWindow" width={880} onClose={onClose}>
      <div className="artifacts-preview" data-artifact-preview>
        <button
          type="button"
          className="artifacts-preview-picture"
          title="Open in your browser"
          onClick={() => void openExternal(a.link)}
        >
          <Thumb a={a} large />
        </button>
        {a.description && <p className="artifacts-preview-description">{a.description}</p>}
        <div className="artifacts-preview-actions">
          <Button variant="filled" size="compact" onClick={() => void openExternal(a.link)}>
            <Icon name="ExternalLink" size={12} />
            Open in browser
          </Button>
          <Button variant="ghost" size="compact" onClick={onStartSession}>
            <Icon name="MessageSquarePlus" size={12} />
            Start a session about it
          </Button>
          {jira && (
            <Button variant="ghost" size="compact" onClick={(e) => onAddToTicket(e.currentTarget)}>
              <Icon name="Ticket" size={12} />
              Add to a ticket
            </Button>
          )}
          <Button
            variant="ghost"
            size="compact"
            data-preview-folder
            title={folderName ? `In ${folderName}. Move to another folder` : undefined}
            onClick={(e) => onMoveToFolder(e.currentTarget)}
          >
            <Icon name="Folder" size={12} />
            {/* Just the folder's own name: a full path pushed Copy link onto a
                second line. The path is in the tooltip and under Filed under. */}
            {folderName?.split(' / ').pop() ?? 'Add to folder'}
          </Button>
          <Button variant="ghost" size="compact" onClick={onCopy}>
            <Icon name="Link" size={12} />
            Copy link
          </Button>
        </div>
        <dl className="artifacts-preview-facts">
          {rows.map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
          {a.sessions.length > 0 && (
            <div>
              <dt>{a.source === 'made' ? 'Made in' : 'Opened in'}</dt>
              <dd className="artifacts-preview-links" data-artifact-made-in>
                {a.sessions.map((s) => (
                  <button
                    key={s.recordId}
                    type="button"
                    className="artifacts-row-session"
                    title={`Open the session “${s.title}”`}
                    onClick={() => onOpenSession(s.recordId)}
                  >
                    <StatusDot status={statusOf.get(s.recordId) ?? 'stopped'} size={8} />
                    <span className="artifacts-session-status">
                      {statusWord(statusOf.get(s.recordId) ?? 'stopped')}
                    </span>
                    <span>{s.title}</span>
                    {s.project && <span className="artifacts-muted">· {s.project}</span>}
                  </button>
                ))}
              </dd>
            </div>
          )}
          {(a.folder || a.tags.length > 0) && (
            <div>
              <dt>Filed under</dt>
              <dd>
                <Filing a={a} />
              </dd>
            </div>
          )}
          {tickets.length > 0 && (
            <div>
              <dt>Tickets</dt>
              <dd className="artifacts-preview-links">
                {tickets.map((k) => (
                  <button
                    key={k}
                    type="button"
                    className="sessions-ticket-pill cr-tag"
                    onClick={() => onOpenTicket(k)}
                  >
                    {k}
                  </button>
                ))}
              </dd>
            </div>
          )}
        </dl>
      </div>
    </Modal>
  )
}

function AddLink({
  onClose,
  onAdded
}: {
  onClose: () => void
  onAdded: (a: Artifact) => void
}): React.JSX.Element {
  const [link, setLink] = useState('')
  const [title, setTitle] = useState('')
  const [error, setError] = useState<string | null>(null)
  const valid = ARTIFACT_LINK.test(link)
  return (
    <Modal title="Add an artifact" icon="AppWindow" width={520} onClose={onClose}>
      <form
        className="artifacts-add"
        onSubmit={(e) => {
          e.preventDefault()
          if (!valid) return
          void addArtifact(link, title).then((r) => {
            if (r.ok) onAdded(r.artifact)
            else setError(r.error)
          })
        }}
      >
        <label className="artifacts-add-field">
          <span>Link</span>
          <Input
            autoFocus
            aria-label="Artifact link"
            placeholder="https://claude.ai/artifact/…"
            value={link}
            onChange={(e) => {
              setLink(e.target.value)
              setError(null)
            }}
          />
        </label>
        <label className="artifacts-add-field">
          <span>Name</span>
          <Input
            aria-label="Artifact name"
            placeholder="What it’s called (optional)"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
        </label>
        {error ? (
          <p className="artifacts-add-error" role="alert">
            {error}
          </p>
        ) : (
          link.trim() &&
          !valid && <p className="artifacts-add-error">That isn’t a claude.ai artifact link.</p>
        )}
        <div className="artifacts-add-actions">
          <Button variant="ghost" size="compact" type="button" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="filled" size="compact" type="submit" disabled={!valid}>
            Add
          </Button>
        </div>
      </form>
    </Modal>
  )
}
