import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Button, KeyChips, Modal, StatusDot } from '../components/primitives'
import { SidebarPortal } from '../components/SidebarSlot'
import { SidebarSection } from '../components/SidebarSection'
import { useChiefUi } from '../state/useChief'
import { useQueue } from '../state/useQueue'
import type { ReviewQueue, ReviewGroup } from '../state/useReviewQueue'
import { listProjects } from '../api'
import { dayKey } from '../../../main/days'
import type { SessionStatus } from '../../../main/store/types'
import { primaryLabel, type Proposal } from '../../../main/engine/proposals'
import { queueAge, type QueueKind, type QueueRow } from '../lib/queueRows'
import { clock } from '../lib/lanes'
import { keysFree } from '../lib/keysFree'
import { ProposalMessage } from './ChiefProposals'
import ChiefBatchCard from './ChiefBatchCard'
import './queue.css'

type Filter = 'needs' | 'running' | 'snoozed' | 'done' | null

const HOUR = 60 * 60_000

/** Which dot a row wears: the shared status dot, or a plain one where nothing is running. */
const DOT: Partial<Record<QueueKind, SessionStatus>> = {
  asks: 'needs_attention',
  review: 'ready',
  failed: 'errored',
  draft: 'shell',
  done: 'done'
}

type Undo =
  | { t: 'skip'; ps: Proposal[] }
  | { t: 'mark'; group: ReviewGroup }
  | { t: 'line'; lineId: string }
  | { t: 'dismiss'; key: string }
  | { t: 'snooze'; key: string }

function Row({
  row,
  selected,
  now,
  onSelect,
  onOpen,
  primary
}: {
  row: QueueRow
  selected: boolean
  now: number
  onSelect: () => void
  onOpen: () => void
  primary: { label: string; keys: string; run: () => void } | null
}): React.JSX.Element {
  const dim = row.kind === 'running' || row.kind === 'done'
  const status = DOT[row.kind]
  return (
    <div
      className={`queue-row${selected ? ' queue-row--selected' : ''}${dim ? ' queue-row--dim' : ''}`}
      role="listitem"
      aria-current={selected ? 'true' : undefined}
      data-queue-row={row.key}
      data-kind={row.kind}
      onClick={onSelect}
      onDoubleClick={onOpen}
    >
      <span className={`queue-status queue-status--${row.kind}`}>
        {status ? (
          <StatusDot status={status} size={8} read={row.kind === 'done'} />
        ) : (
          <span className="queue-dot" aria-hidden="true" />
        )}
        <span className="queue-word">{row.word}</span>
      </span>
      <span className="queue-main">
        <span className="queue-name">{row.title}</span>
        <span className="queue-what">{row.what}</span>
      </span>
      <span className="queue-tags">
        {primary && selected ? (
          <Button
            variant="filled"
            size="compact"
            className="queue-primary"
            data-queue-primary
            onClick={(e) => {
              e.stopPropagation()
              primary.run()
            }}
          >
            {primary.label}
            <KeyChips keys={primary.keys} />
          </Button>
        ) : (
          row.tags.map((t) => (
            <span key={t} className="cr-tag">
              {t}
            </span>
          ))
        )}
      </span>
      <span className="queue-age">
        {row.kind === 'running'
          ? ''
          : row.kind === 'done'
            ? clock(row.at)
            : row.snoozedUntil
              ? `until ${clock(row.snoozedUntil)}`
              : queueAge(row.at, now)}
      </span>
    </div>
  )
}

/**
 * The queue: one list of everything that needs you. One row per session, in
 * three groups (needs you, running, done today). J/K move, Enter opens, E
 * clears, Z takes the last one back.
 */
export default function QueueView({
  review,
  onCount
}: {
  review: ReviewQueue
  onCount: (n: number) => void
}): React.JSX.Element {
  const ui = useChiefUi()
  const pr = ui.chief.proposals
  const today = dayKey(new Date())
  const { queue, dismissed, setDismissed } = useQueue()
  const [projects, setProjects] = useState<{ id: string; name: string }[]>([])
  useEffect(() => {
    void listProjects().then((l) => setProjects(l.map((p) => ({ id: p.id, name: p.name }))))
  }, [])
  const [filter, setFilter] = useState<Filter>(null)
  const [project, setProject] = useState<string | null>(null)
  const [selectedKey, setSelectedKey] = useState<string | null>(null)
  const [card, setCard] = useState<QueueRow | null>(null)
  const undo = useRef<Undo[]>([])

  const now = ui.chief.now
  useEffect(() => onCount(queue.needs.length), [queue.needs.length, onCount])

  const inProject = useCallback(
    (rows: QueueRow[]): QueueRow[] =>
      project ? rows.filter((r) => r.projectId === project) : rows,
    [project]
  )
  const groups = useMemo(
    () => ({
      needs: filter === null || filter === 'needs' ? inProject(queue.needs) : [],
      running: filter === null || filter === 'running' ? inProject(queue.running) : [],
      snoozed: filter === 'snoozed' ? inProject(queue.snoozed) : [],
      done: filter === null || filter === 'done' ? inProject(queue.done) : []
    }),
    [filter, queue, inProject]
  )
  const shown = useMemo(
    () => [...groups.needs, ...groups.running, ...groups.snoozed, ...groups.done],
    [groups]
  )
  const selected = shown.find((r) => r.key === selectedKey) ?? shown[0] ?? null
  const selectedRef = useRef(selected)
  const shownRef = useRef(shown)
  useEffect(() => {
    selectedRef.current = selected
    shownRef.current = shown
  })

  const open = useCallback(
    (row: QueueRow): void => {
      if (row.group)
        window.dispatchEvent(new CustomEvent('cr:review-sheet', { detail: row.sessionId }))
      else if (row.proposals.length > 0) setCard(row)
      else if (row.kind === 'plan') ui.setMode('panel')
      else if (row.liveKey) ui.openSessionKey(row.liveKey)
      else if (row.sessionId) ui.openSessionKey(`record:${row.sessionId}`)
    },
    [ui]
  )

  const clear = useCallback(
    (row: QueueRow): void => {
      if (row.kind === 'running' || row.kind === 'done') return
      if (row.proposals.length > 0) {
        undo.current.push({ t: 'skip', ps: row.proposals })
        for (const p of row.proposals) void pr.skip(p)
      } else if (row.group) {
        undo.current.push({ t: 'mark', group: row.group })
        review.setMarked(row.group, true)
        if (row.feedIds.length) ui.chief.markHandled(row.feedIds)
      } else if (row.lineId) {
        undo.current.push({ t: 'line', lineId: row.lineId })
        void window.api.invoke('days:mark', today, { done: { lineId: row.lineId, done: true } })
      } else {
        undo.current.push({ t: 'dismiss', key: row.key })
        setDismissed({ ...dismissed, [row.key]: row.at })
        if (row.feedIds.length) ui.chief.markHandled(row.feedIds)
      }
    },
    [pr, review, ui.chief, today, dismissed, setDismissed]
  )

  const snooze = useCallback((row: QueueRow): void => {
    if (row.kind === 'running' || row.kind === 'done' || row.snoozedUntil) return
    undo.current.push({ t: 'snooze', key: row.key })
    void window.api.invoke('queue:snooze', row.key, Date.now() + HOUR, row.title, row.sessionId)
  }, [])

  const primaryOf = useCallback(
    (row: QueueRow): { label: string; keys: string; run: () => void } | null => {
      // A batch runs from its card, where you tick which ones: never all at once from here.
      if (row.batch) return { label: 'Review', keys: '⏎', run: () => open(row) }
      const p = row.proposals[0]
      if (p && !pr.busy.has(p.id))
        return { label: primaryLabel(p), keys: '⌘⏎', run: () => void pr.approve(p) }
      if (row.kind === 'running' || row.kind === 'done' || row.snoozedUntil) return null
      if (row.group) return { label: 'Review', keys: '⏎', run: () => open(row) }
      if (row.kind === 'plan') return { label: 'Ask chief', keys: '⏎', run: () => open(row) }
      return { label: 'Open', keys: '⏎', run: () => open(row) }
    },
    [pr, open]
  )

  const takeBack = useCallback((): void => {
    const u = undo.current.pop()
    if (!u) return
    if (u.t === 'skip') for (const p of u.ps) void pr.reopen(p)
    else if (u.t === 'mark') review.setMarked(u.group, false)
    else if (u.t === 'line')
      void window.api.invoke('days:mark', today, { done: { lineId: u.lineId, done: false } })
    else if (u.t === 'snooze') void window.api.invoke('queue:snooze', u.key, null)
    else {
      const next = { ...dismissed }
      delete next[u.key]
      setDismissed(next)
    }
  }, [pr, review, today, dismissed, setDismissed])

  const actions = useRef({ open, clear, takeBack, snooze, primaryOf })
  useEffect(() => {
    actions.current = { open, clear, takeBack, snooze, primaryOf }
  })

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      // ⌘Enter runs the selected row's drafted action.
      if (e.metaKey && e.key === 'Enter' && !e.shiftKey && !e.altKey && !e.ctrlKey) {
        const t = e.target as HTMLElement | null
        const typing = t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable)
        const cur = selectedRef.current
        const p = cur?.proposals[0]
        if (!typing && cur && p && !document.querySelector('[role="dialog"]')) {
          e.preventDefault()
          actions.current.primaryOf(cur)?.run()
        }
        return
      }
      if (!keysFree(e) || e.shiftKey || document.querySelector('.inbox-tray')) return
      const list = shownRef.current
      const cur = selectedRef.current
      const at = cur ? list.findIndex((r) => r.key === cur.key) : -1
      const move = (d: number): void => {
        e.preventDefault()
        const next = list[Math.min(list.length - 1, Math.max(0, at + d))]
        if (next) setSelectedKey(next.key)
      }
      const k = e.key.toLowerCase()
      if (k === 'j' || k === 'arrowdown') move(1)
      else if (k === 'k' || k === 'arrowup') move(-1)
      else if (k === 'enter' && cur) {
        e.preventDefault()
        actions.current.open(cur)
      } else if (k === 'e' && cur) {
        e.preventDefault()
        // The selection stays at the same place in the list.
        const after = list[at + 1] ?? list[at - 1]
        actions.current.clear(cur)
        if (after) setSelectedKey(after.key)
      } else if (k === 's' && cur) {
        e.preventDefault()
        const after = list[at + 1] ?? list[at - 1]
        actions.current.snooze(cur)
        if (after) setSelectedKey(after.key)
      } else if (k === 'z') {
        e.preventDefault()
        actions.current.takeBack()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const group = (id: string, title: string, rows: QueueRow[]): React.JSX.Element | null =>
    rows.length === 0 ? null : (
      <section className="queue-group" data-queue-group={id} key={id}>
        <div className="queue-caption">
          <span className="cr-caption">{title}</span>
          <span className="queue-count">{rows.length}</span>
        </div>
        {rows.map((r) => (
          <Row
            key={r.key}
            row={r}
            now={now}
            selected={selected?.key === r.key}
            onSelect={() => setSelectedKey(r.key)}
            onOpen={() => open(r)}
            primary={primaryOf(r)}
          />
        ))}
      </section>
    )

  const clearLine =
    queue.needs.length === 0 && (filter === null || filter === 'needs') ? (
      <div className="queue-clear" data-queue-clear>
        <span className="queue-clear-title">All clear.</span>
        {queue.running.length > 0 && (
          <span className="queue-clear-sub">
            {queue.running.length} running, latest {queue.running[0].title}
          </span>
        )}
      </div>
    ) : null

  const side = (id: Exclude<Filter, null>, label: string, n: number): React.JSX.Element => (
    <button
      type="button"
      className={`projects-rail-item${filter === id ? ' projects-rail-item-selected' : ''}`}
      data-queue-filter={id}
      aria-pressed={filter === id}
      onClick={() => setFilter(filter === id ? null : id)}
    >
      <span className="projects-rail-label-wrapper">
        <span className="projects-rail-label">{label}</span>
      </span>
      {n > 0 && <span className="projects-rail-count">{n}</span>}
    </button>
  )
  // Rows that are still open (needs you and running) per project.
  const projectRows = projects
    .map((p) => ({
      ...p,
      n: [...queue.needs, ...queue.running].filter((r) => r.projectId === p.id).length
    }))
    .filter((p) => p.n > 0)

  return (
    <>
      <SidebarPortal>
        <nav className="projects-rail queue-sidebar" aria-label="Queue sidebar">
          <SidebarSection id="queue-views" title="Queue" fold={false} first>
            <div className="projects-rail-items">
              {side('needs', 'Needs you', queue.needs.length)}
              {side('running', 'Running', queue.running.length)}
              {side('snoozed', 'Snoozed', queue.snoozed.length)}
              {side('done', 'Done today', queue.done.length)}
            </div>
          </SidebarSection>
          {projectRows.length > 0 && (
            <SidebarSection id="queue-projects" title="Projects" fold={false}>
              <div className="projects-rail-items">
                {projectRows.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    className={`projects-rail-item${project === p.id ? ' projects-rail-item-selected' : ''}`}
                    data-queue-project={p.id}
                    aria-pressed={project === p.id}
                    onClick={() => setProject(project === p.id ? null : p.id)}
                  >
                    <span className="projects-rail-label-wrapper">
                      <span className="projects-rail-label">{p.name}</span>
                    </span>
                    <span className="projects-rail-count">{p.n}</span>
                  </button>
                ))}
              </div>
            </SidebarSection>
          )}
        </nav>
      </SidebarPortal>
      <div className="queue-list" role="list" aria-label="Queue" data-queue-list>
        {clearLine}
        {group('needs', 'Needs you', groups.needs)}
        {group('running', 'Running', groups.running)}
        {group('snoozed', 'Snoozed', groups.snoozed)}
        {group('done', 'Done today', groups.done)}
      </div>
      {card && (
        <Modal title={card.title} onClose={() => setCard(null)} trapFocus>
          <div className="queue-card" data-queue-card>
            {card.batch ? (
              <ChiefBatchCard batch={card.batch} />
            ) : (
              card.proposals.map((p) => <ProposalMessage key={p.id} p={p} />)
            )}
          </div>
        </Modal>
      )}
    </>
  )
}

/** The key hints at the right of the queue's header. */
export function QueueHints(): React.JSX.Element {
  const item = (keys: string, label: string): React.JSX.Element => (
    <span className="queue-hint">
      <KeyChips keys={keys} />
      {label}
    </span>
  )
  return (
    <span className="queue-hints" data-queue-hints>
      {item('J K', 'move')}
      {item('⏎', 'open')}
      {item('E', 'done')}
      {item('S', 'snooze')}
      {item('Z', 'undo')}
    </span>
  )
}
