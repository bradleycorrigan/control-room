import { useEffect, useState } from 'react'
import type { LiveSession } from '../../../main/store/types'
import { getLastReply } from '../api'
import { getShipInfo, type ShipInfo } from '../api-sessions'
import { relativeTime } from '../lib/format-time'
import { splitByRanges } from '../lib/paletteMatch'
import { statusWord } from '../lib/statusWords'
import type { PaletteItem, PaletteTicket } from './commandPaletteTypes'
import { Button, StatusDot } from './primitives'

interface Props {
  item: PaletteItem | null
  /** Ticket keys by session record id. */
  ticketLinks: Record<string, string>
  tickets: Map<string, PaletteTicket>
  sessions: LiveSession[]
  /** Open the item itself, as Enter does. */
  onOpen: () => void
  /** Present only where the app can show Review. */
  onReview?: () => void
  onOpenTicket: (key: string) => void
}

interface SessionPreviewData {
  ship: ShipInfo | null
  reply: string | null
}

/** What a session looks like in the preview: loaded once per session, kept for the palette's life. */
function useSessionPreview(recordId: string | null): SessionPreviewData | null {
  const [cache, setCache] = useState<Record<string, SessionPreviewData>>({})
  const known = recordId !== null && recordId in cache
  useEffect(() => {
    if (!recordId || known) return
    let live = true
    // A short pause, so arrowing down the list doesn't run git for every row passed.
    const timer = setTimeout(() => {
      void Promise.all([
        getShipInfo(recordId).catch(() => null),
        getLastReply(recordId).catch(() => null)
      ]).then(([ship, reply]) => {
        if (live) setCache((prev) => ({ ...prev, [recordId]: { ship, reply } }))
      })
    }, 120)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [recordId, known])
  return recordId ? (cache[recordId] ?? null) : null
}

const clip = (text: string, max: number): string =>
  text.length > max ? `${text.slice(0, max).trimEnd()}…` : text

/** The right-hand pane: a closer look at the selected result. */
export default function PalettePreview({
  item,
  ticketLinks,
  tickets,
  sessions,
  onOpen,
  onReview,
  onOpenTicket
}: Props): React.JSX.Element {
  const session = item?.session ?? null
  const recordId = session?.record?.id ?? null
  const data = useSessionPreview(recordId)

  // A branch that one of your sessions is on shows that session's commits.
  const branchSession =
    item?.branch &&
    sessions.find(
      (s) =>
        s.record &&
        s.record.projectId === item.branch?.projectId &&
        s.record.branch === item.branch?.entry.name
    )
  const branchData = useSessionPreview(branchSession?.record?.id ?? null)

  if (!item) return <aside className="command-palette-preview" data-palette-preview="none" />

  if (item.section === 'ask') {
    return (
      <aside className="command-palette-preview" data-palette-preview="ask">
        <div className="command-palette-preview-title">Ask the chief</div>
        <div className="command-palette-preview-quote">
          The chief reads a summary of every session and answers here. It never sends anything on
          its own.
        </div>
      </aside>
    )
  }

  if (session) {
    const record = session.record
    const linked = record ? ticketLinks[record.id] : undefined
    const git = data?.ship?.git ?? null
    return (
      <aside className="command-palette-preview" data-palette-preview="session">
        <div className="command-palette-preview-status">
          <StatusDot status={session.status} size={8} read />
          <span>{statusWord(session.status)}</span>
          {session.activityAt != null && (
            <span className="command-palette-preview-faint">
              · {relativeTime(session.activityAt)}
            </span>
          )}
        </div>
        <div className="command-palette-preview-title">{item.label}</div>
        {record && !record.investigation && (
          <div className="command-palette-preview-mono">
            {record.branch}
            {git && git.filesChanged > 0 && (
              <>
                {' '}
                · {git.filesChanged} {git.filesChanged === 1 ? 'file' : 'files'}{' '}
                <span className="command-palette-preview-added">+{git.added}</span>{' '}
                <span className="command-palette-preview-removed">−{git.removed}</span>
              </>
            )}
          </div>
        )}
        {data?.reply && (
          <div className="command-palette-preview-quote" data-palette-last-reply>
            <span className="command-palette-preview-cap">Last from Claude</span>
            {clip(data.reply, 360)}
          </div>
        )}
        <div className="command-palette-preview-buttons">
          <Button variant="outlined" size="compact" onClick={onOpen}>
            Open
          </Button>
          {onReview && (session.status === 'ready' || session.status === 'done') && (
            <Button variant="ghost" size="compact" onClick={onReview}>
              Review
            </Button>
          )}
          {linked && (
            <Button variant="ghost" size="compact" onClick={() => onOpenTicket(linked)}>
              Open {linked}
            </Button>
          )}
        </div>
      </aside>
    )
  }

  if (item.ticket) {
    const t = tickets.get(item.ticket.key) ?? item.ticket
    return (
      <aside className="command-palette-preview" data-palette-preview="ticket">
        <div className="command-palette-preview-status">
          <span className="command-palette-preview-key">{t.key}</span>
          <span className="command-palette-preview-faint">· {t.status}</span>
          {t.cycle && <span className="command-palette-preview-faint">· {t.cycle}</span>}
        </div>
        <div className="command-palette-preview-title">{t.summary}</div>
        {t.description && (
          <div className="command-palette-preview-quote">{clip(t.description, 420)}</div>
        )}
        <div className="command-palette-preview-buttons">
          <Button variant="outlined" size="compact" onClick={onOpen}>
            Open
          </Button>
        </div>
      </aside>
    )
  }

  if (item.message) {
    const hit = item.message
    return (
      <aside className="command-palette-preview" data-palette-preview="message">
        <div className="command-palette-preview-status">
          <span>{hit.role === 'user' ? 'You' : 'Claude'}</span>
          <span className="command-palette-preview-faint">in {hit.sessionTitle}</span>
        </div>
        <div className="command-palette-preview-quote command-palette-preview-lines">
          {splitByRanges(hit.snippet.text, hit.snippet.ranges).map((part, i) =>
            part.match ? (
              <mark key={i} className="command-palette-snippet-match">
                {part.text}
              </mark>
            ) : (
              <span key={i}>{part.text}</span>
            )
          )}
        </div>
        <div className="command-palette-preview-buttons">
          <Button variant="outlined" size="compact" onClick={onOpen}>
            Open at this message
          </Button>
        </div>
      </aside>
    )
  }

  if (item.branch) {
    const { entry, projectName } = item.branch
    const commits = branchData?.ship?.git?.commits ?? []
    return (
      <aside className="command-palette-preview" data-palette-preview="branch">
        <div className="command-palette-preview-status">
          <span>{entry.where === 'remote' ? 'On GitHub' : 'On this computer'}</span>
          <span className="command-palette-preview-faint">· {projectName}</span>
        </div>
        <div className="command-palette-preview-title command-palette-preview-mono-title">
          {entry.name}
        </div>
        {entry.pr && (
          <div className="command-palette-preview-quote">
            <span className="command-palette-preview-cap">Pull request #{entry.pr.number}</span>
            {entry.pr.title}
          </div>
        )}
        {commits.length > 0 && (
          <ul className="command-palette-preview-commits" data-palette-commits>
            {commits.slice(0, 5).map((c) => (
              <li key={c.sha}>{c.subject}</li>
            ))}
          </ul>
        )}
        <div className="command-palette-preview-buttons">
          <Button variant="outlined" size="compact" onClick={onOpen}>
            Start a session here
          </Button>
        </div>
      </aside>
    )
  }

  return (
    <aside className="command-palette-preview" data-palette-preview="plain">
      <div className="command-palette-preview-title">{item.label}</div>
      {item.sublabel && <div className="command-palette-preview-mono">{item.sublabel}</div>}
      <div className="command-palette-preview-buttons">
        <Button variant="outlined" size="compact" onClick={onOpen}>
          {item.section === 'commands' ? 'Run' : 'Open'}
        </Button>
      </div>
    </aside>
  )
}
