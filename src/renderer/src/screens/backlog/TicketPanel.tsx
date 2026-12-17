import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import type { LiveSession } from '../../../../main/store/types'
import {
  Button,
  Icon,
  IconButton,
  Input,
  Popover,
  StatusDot,
  Textarea,
  Tooltip,
  KeyChips,
  SegmentedControl
} from '../../components/primitives'
import { STATUS_WORDS } from '../../components/primitives/Badge'
import Card from '../../components/primitives/Card'
import {
  addJiraComment,
  addJiraSlackLink,
  addJiraArtifactLink,
  searchJiraPeople,
  getGitStatus,
  loadJiraDetail,
  openExternal,
  updateJiraText,
  type BlockDirection,
  type JiraBlockLink,
  type JiraBoardData,
  type JiraIssue,
  type JiraPerson,
  type JiraIssueDetail,
  type JiraResult
} from '../../api'
import { useDismissible } from '../../keyboard'
import {
  Avatar,
  EpicMark,
  PriorityGlyph,
  GitHubGlyph,
  SlackGlyph,
  StatusGlyph,
  WikiText
} from '../backlogGlyphs'
import { LinkedSession } from './LinkedSession'
import WikiEditor from './WikiEditor'
import { ActivityTimeline, type ActivityLine } from './ActivityTimeline'
import NoteMentions from '../../components/NoteMentions'
import { Picker, type PickerOption } from './Picker'
import { ArtifactPicker } from '../../components/ArtifactPicker'
import { TicketDock } from '../../components/TicketDock'
import { useTicketDocked } from '../../components/useTicketDocked'
import { ARTIFACT_LINK } from '../../state/useArtifacts'
import { branchFor, type SessionEntry } from './ticketSessions'
import AttachmentChips from '../../components/AttachmentChips'
import { AttachMenu } from '../../components/AttachMenu'
import { useAttachments } from '../../components/useAttachments'
import Select from '../../components/Select'
import {
  Actions,
  ISSUE_KEY,
  OPEN_IN_JIRA_TIP,
  StatusOption,
  fullDate,
  inFilterChip,
  isSlack,
  openInJira,
  slackLink,
  typeName,
  useTicketPullRequests,
  when
} from './shared'
import { AgeMark, Pill } from './ListRows'

/** Right-click on a ticket: everything you can do to it, without opening it. */
export function IssueMenu({
  issue,
  x,
  y,
  statuses,
  activeSprint,
  upcoming,
  sessions,
  onClose,
  onOpen,
  onStartSession,
  onOpenSession,
  actions,
  copy
}: {
  issue: JiraIssue
  x: number
  y: number
  statuses: StatusOption[]
  activeSprint: { id: number; name: string } | null
  upcoming: { id: number; name: string }[]
  sessions: SessionEntry[]
  onClose: () => void
  onOpen: () => void
  onStartSession: () => void
  onOpenSession: (liveKey: string) => void
  actions: Actions
  copy: (text: string, what: string) => void
}): React.JSX.Element {
  const anchor = useRef<HTMLDivElement>(null)
  const slack = slackLink(issue)
  const inCurrent = issue.sprint?.state === 'active'
  const item = (
    label: string,
    run: (e: React.MouseEvent) => void,
    extra?: React.ReactNode
  ): React.JSX.Element => (
    <button
      type="button"
      role="menuitem"
      className="cr-popover-item backlog-menu-item"
      onClick={(e) => {
        onClose()
        run(e)
      }}
    >
      <span>{label}</span>
      {extra}
    </button>
  )
  return (
    <>
      <div ref={anchor} className="backlog-menu-anchor" style={{ left: x, top: y }} />
      <Popover
        open
        onClose={onClose}
        anchorRef={anchor}
        placement="bottom-start"
        gap={2}
        className="backlog-menu backlog-context-menu"
        aria-label={`${issue.key} actions`}
      >
        <div className="backlog-menu-heading">{issue.key}</div>
        {item('Open', onOpen, <KeyChips keys="↵" />)}
        {sessions[0]
          ? item(
              'Open session',
              () => onOpenSession(sessions[0].session.key),
              <KeyChips keys="O" />
            )
          : item('Start session', onStartSession, <KeyChips keys="O" />)}
        <div className="backlog-menu-separator" role="separator" />
        <div className="backlog-menu-heading">
          Status <KeyChips keys="S" />
        </div>
        {statuses.map((s) => (
          <button
            key={s.name}
            type="button"
            role="menuitemradio"
            aria-checked={issue.status === s.name}
            className="cr-popover-item backlog-menu-item"
            onClick={() => {
              onClose()
              void actions.status(issue, s)
            }}
          >
            <span className="backlog-menu-item-label">
              <StatusGlyph name={s.name} category={s.category} />
              {s.name}
            </span>
            {issue.status === s.name && <Icon name="Check" size={14} />}
          </button>
        ))}
        <div className="backlog-menu-separator" role="separator" />
        {item(
          issue.assignedToMe ? 'Unassign me' : 'Assign to me',
          () => void actions.assign(issue),
          <KeyChips keys="A" />
        )}
        {activeSprint &&
          (inCurrent
            ? item('Move to backlog', () => void actions.cycle(issue, null), <KeyChips keys="M" />)
            : item(
                'Move to current cycle',
                () => void actions.cycle(issue, activeSprint.id),
                <KeyChips keys="M" />
              ))}
        {upcoming
          .filter((sp) => issue.sprint?.id !== sp.id)
          .map((sp) => (
            <Fragment key={sp.id}>
              {item(`Move to ${sp.name}`, () => void actions.cycle(issue, sp.id))}
            </Fragment>
          ))}
        {!activeSprint &&
          issue.sprint &&
          item('Move to backlog', () => void actions.cycle(issue, null))}
        <div className="backlog-menu-separator" role="separator" />
        {item('Copy key', () => copy(issue.key, issue.key))}
        {item('Copy link', () => copy(issue.url, 'the link'))}
        {item('Copy branch name', () => copy(branchFor(issue), 'the branch name'))}
        <div className="backlog-menu-separator" role="separator" />
        {item('Open in Jira', (e) => openInJira(e, issue.url, copy))}
        {slack && item('Open in Slack', () => void openExternal(slack))}
      </Popover>
    </>
  )
}
// ---------------------------------------------------------------------------

/** Whether the ticket panel is expanded, across the remount each ticket gets. */
let panelWide = false
export function IssueDrawer({
  issue,
  board,
  people,
  myName,
  sessions,
  linkedSessions,
  position,
  onStep,
  onClose,
  onExpand,
  write,
  actions,
  statuses,
  copy,
  onError,
  onLink,
  onStartSession,
  onOpenSession,
  onOpenKey,
  onAddSubtask,
  onAddBlock,
  onRemoveBlock
}: {
  issue: JiraIssue
  board: JiraBoardData
  /** Everyone the ticket can be assigned to; @-mentions add the ticket's own people. */
  people: JiraPerson[]
  myName: string
  sessions: LiveSession[]
  linkedSessions: SessionEntry[]
  position: { index: number; total: number }
  /** Left out when there's no list to step through (the panel over a session). */
  onStep?: (delta: number) => void
  onClose: () => void
  /** Shown as "Open in Tickets" when the panel sits over another screen. */
  onExpand?: () => void
  write: (run: () => Promise<JiraResult<JiraIssue>>, optimistic?: JiraIssue) => Promise<boolean>
  actions: Actions
  /** The statuses this ticket's project has. */
  statuses: StatusOption[]
  copy: (text: string, what: string) => void
  onError: (message: string) => void
  onLink: (recordId: string, issueKey: string | null) => Promise<void>
  onStartSession: () => void
  onOpenSession: (liveKey: string) => void
  /** Opens a different ticket (a sub-task) in this same panel. */
  onOpenKey: (key: string) => void
  onAddSubtask: (issue: JiraIssue, summary: string) => Promise<boolean>
  onAddBlock: (issue: JiraIssue, other: string, direction: BlockDirection) => Promise<boolean>
  onRemoveBlock: (issue: JiraIssue, link: JiraBlockLink) => Promise<boolean>
}): React.JSX.Element {
  const [detail, setDetail] = useState<JiraIssueDetail | null>(null)
  const [detailError, setDetailError] = useState<string | null>(null)
  const [editingSummary, setEditingSummary] = useState(false)
  const [summary, setSummary] = useState(issue.summary)
  const [editingDescription, setEditingDescription] = useState(false)
  const [description, setDescription] = useState('')
  const [comment, setComment] = useState('')
  // Internal notes by default: only the team sees them. Reply is for the
  // person who raised the ticket (service desk projects).
  const [asNote, setAsNote] = useState(true)
  // Images and files on the comment: paste, drop or the paperclip. They go up
  // to the ticket when it's sent and are embedded at the end.
  const attach = useAttachments((m) => m && onError(m), { longPasteAsFile: false })
  // @-mentions in the comment box: the names you picked, and the one being typed.
  const [mentions, setMentions] = useState<Record<string, string>>({})
  const [mention, setMention] = useState<{ query: string; start: number; index: number } | null>(
    null
  )
  // Anyone on the Jira site matching what's typed after @, looked up once
  // the typing pauses.
  const [found, setFound] = useState<{ query: string; people: JiraPerson[] }>({
    query: '',
    people: []
  })
  const mentionQuery = mention?.query ?? null
  useEffect(() => {
    if (mentionQuery === null || mentionQuery.length < 2) return
    let live = true
    const t = setTimeout(() => {
      void searchJiraPeople(mentionQuery).then((r) => {
        if (live && r.ok) setFound({ query: mentionQuery, people: r.value })
      })
    }, 250)
    return () => {
      live = false
      clearTimeout(t)
    }
  }, [mentionQuery])
  // Who @ offers: everyone on this ticket first (the person who raised it
  // usually can't be assigned it, so the team list alone missed them), then
  // the team, then whoever the site search found.
  const mentionMatches = ((): JiraPerson[] => {
    if (!mention) return []
    const q = mention.query.toLowerCase()
    const named = (p: JiraPerson): boolean => p.name.toLowerCase().includes(q)
    const candidates = [
      ...(detail?.participants ?? []).filter(named),
      ...people.filter(named),
      ...(found.query === mention.query ? found.people : [])
    ]
    return candidates
      .filter((p, i) => candidates.findIndex((x) => x.accountId === p.accountId) === i)
      .slice(0, 6)
  })()
  const pickMention = (person: JiraPerson, el: HTMLTextAreaElement | null): void => {
    if (!mention) return
    const end = mention.start + 1 + mention.query.length
    const next = `${comment.slice(0, mention.start)}@${person.name} ${comment.slice(end)}`
    setComment(next)
    setMentions((m) => ({ ...m, [person.name]: person.accountId }))
    setMention(null)
    const caret = mention.start + person.name.length + 2
    requestAnimationFrame(() => el?.setSelectionRange(caret, caret))
  }
  const [busy, setBusy] = useState(false)
  const [addingSubtask, setAddingSubtask] = useState(false)
  const [subtaskSummary, setSubtaskSummary] = useState('')
  const panel = useRef<HTMLElement>(null)
  // Expanded: the same panel as a wide reading view over the page, for a
  // long description. Kept while you step from ticket to ticket (each one
  // remounts the panel); the app starts with the panel every time.
  const [wide, setWide] = useState(() => panelWide)
  const docked = useTicketDocked(wide)
  const toggleWide = (): void => {
    panelWide = !wide
    setWide(panelWide)
  }
  // Escape drops an edited summary; the blur that follows must not save it.
  const dropSummary = useRef(false)

  useEffect(() => {
    let cancelled = false
    void loadJiraDetail(issue.key).then((r) => {
      if (cancelled) return
      if (r.ok) {
        setDetail(r.value)
        setDescription(r.value.descriptionWiki)
      } else setDetailError(r.error)
    })
    return () => {
      cancelled = true
    }
  }, [issue.key])

  // The timeline follows the ticket: when a status, assignee or the like
  // changes here, ask Jira for the history again.
  const seen = useRef<string | null>(null)
  const changeMark = [
    issue.key,
    issue.status,
    issue.assignee,
    issue.priority,
    issue.sprint?.id,
    issue.parent?.key
  ].join('|')
  useEffect(() => {
    const first = seen.current === null || seen.current.split('|')[0] !== issue.key
    seen.current = changeMark
    if (first) return
    let cancelled = false
    void loadJiraDetail(issue.key).then((r) => {
      if (!cancelled && r.ok) setDetail((d) => (d ? { ...d, activity: r.value.activity } : d))
    })
    return () => {
      cancelled = true
    }
  }, [changeMark, issue.key])

  const activity: ActivityLine[] = [
    ...(detail?.activity ?? []),
    ...linkedSessions.flatMap(({ session }) =>
      session.record
        ? [
            {
              id: `session-${session.key}`,
              at: new Date(session.record.createdAt).toISOString(),
              text: `Session linked: ${session.record.title}`
            }
          ]
        : []
    )
  ].sort((a, b) => Date.parse(b.at) - Date.parse(a.at))

  // Escape leaves a field first (dropping a half-edited summary), and only
  // closes the panel from outside one — so a half-typed comment survives a
  // stray press. Anything stacked above (a menu) takes the press before this.
  useDismissible(true, 'overlay', () => {
    const active = document.activeElement as HTMLElement | null
    // In the filter chip, Escape is the chip's: it clears the filter.
    if (inFilterChip()) return false
    if (
      active &&
      panel.current?.contains(active) &&
      (active.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName))
    ) {
      if (editingSummary) {
        dropSummary.current = true
        setSummary(issue.summary)
        setEditingSummary(false)
      }
      active.blur()
      return true
    }
    // Expanded, Escape goes back to the panel first.
    if (wide) {
      toggleWide()
      return true
    }
    onClose()
    return true
  })

  const run = async (fn: () => Promise<boolean>): Promise<void> => {
    setBusy(true)
    await fn()
    setBusy(false)
  }

  const saveSummary = (): void => {
    if (dropSummary.current) {
      dropSummary.current = false
      return
    }
    const next = summary.trim()
    if (!next || next === issue.summary) {
      setSummary(issue.summary)
      setEditingSummary(false)
      return
    }
    setEditingSummary(false)
    void write(() => updateJiraText(issue.key, { summary: next }), { ...issue, summary: next })
  }

  const files = attach.readyPaths()
  const canSend =
    Boolean(detail) && !attach.pending && (comment.trim() !== '' || attach.chips.length > 0)
  const sendComment = (): void => {
    if (!canSend || busy) return
    void run(async () => {
      // @Name → [~accountid:…], which Jira shows as a mention and notifies.
      let body = attach.withArtifacts(comment)
      for (const [name, id] of Object.entries(mentions)) {
        body = body.split(`@${name}`).join(`[~accountid:${id}]`)
      }
      const r = await addJiraComment(issue.key, body, asNote, files)
      if (r.ok) {
        // The files are on the ticket now: reload so their images show.
        if (files.length) void loadJiraDetail(issue.key).then((x) => x.ok && setDetail(x.value))
        setDetail((d) =>
          d
            ? {
                ...d,
                comments: [...d.comments, r.value],
                people: {
                  ...d.people,
                  ...Object.fromEntries(Object.entries(mentions).map(([n, id]) => [id, n]))
                }
              }
            : d
        )
        setComment('')
        setMentions({})
        attach.clear()
      } else onError(`Jira: ${r.error}`)
      return r.ok
    })
  }

  // File name → its link, for images embedded in the description and comments.
  const images = useMemo(
    () =>
      Object.fromEntries(
        (detail?.attachments ?? []).flatMap((a) =>
          a.image && a.contentUrl ? [[a.name, a.contentUrl]] : []
        )
      ),
    [detail?.attachments]
  )
  const links = detail?.links ?? issue.links
  const slack = links.find((l) => isSlack(l.url))
  const artifactLinks = links.filter((l) => ARTIFACT_LINK.test(l.url))
  const linkable = sessions.filter(
    (s) => s.record && !s.record.deletedAt && !linkedSessions.some((l) => l.session.key === s.key)
  )
  const prs = useTicketPullRequests(issue, linkedSessions)
  const noteWithLink = async (body: string): Promise<boolean> => {
    const r = await addJiraComment(issue.key, body, true)
    if (r.ok) setDetail((d) => (d ? { ...d, comments: [...d.comments, r.value] } : d))
    else onError(`Jira: ${r.error}`)
    return r.ok
  }
  // The header's GitHub button opens the PR that matters most: an open one,
  // else the latest merged one.
  const headPr =
    prs.rows.find((r) => r.state === 'open' || r.state === 'draft') ??
    prs.rows.find((r) => r.state === 'merged') ??
    prs.rows[0]
  const priorities = board.priorities.includes(issue.priority ?? '')
    ? board.priorities
    : [...(issue.priority ? [issue.priority] : []), ...board.priorities]

  return (
    <TicketDock floating={wide}>
      {wide && (
        // Click outside the expanded view to go back to the panel.
        <div className="backlog-drawer-scrim" aria-hidden="true" onClick={toggleWide} />
      )}
      <Card
        level="floating"
        as="aside"
        ref={panel}
        className={
          wide
            ? 'backlog-drawer backlog-drawer--wide'
            : docked
              ? 'backlog-drawer backlog-drawer--docked'
              : 'backlog-drawer'
        }
        role="dialog"
        aria-label={`${issue.key} ${issue.summary}`}
      >
        <div className="backlog-drawer-header">
          <div className="backlog-drawer-nav">
            {onStep && (
              <>
                <IconButton
                  icon="ChevronUp"
                  label="Previous ticket"
                  tooltip="Previous ticket (K)"
                  size={28}
                  variant="ghost"
                  disabled={position.index <= 0}
                  onClick={() => onStep(-1)}
                />
                <IconButton
                  icon="ChevronDown"
                  label="Next ticket"
                  tooltip="Next ticket (J)"
                  size={28}
                  variant="ghost"
                  disabled={position.index < 0 || position.index >= position.total - 1}
                  onClick={() => onStep(1)}
                />
              </>
            )}
          </div>
          <div className="backlog-drawer-header-actions">
            <IconButton
              icon={wide ? 'Minimize2' : 'Maximize2'}
              label={wide ? 'Back to the panel' : 'Expand'}
              tooltip={wide ? 'Back to the panel (Esc)' : 'Expand to read'}
              size={28}
              variant="ghost"
              data-drawer-expand
              onClick={toggleWide}
            />
            {onExpand && (
              <IconButton
                icon="PanelRight"
                label="Open in Tickets"
                tooltip="Open in Tickets"
                size={28}
                variant="ghost"
                onClick={onExpand}
              />
            )}
            {headPr && (
              <Tooltip
                label={`Open ${headPr.number || 'pull request'} in GitHub (${headPr.state})`}
              >
                <button
                  type="button"
                  className="cr-icon-button cr-icon-button--28 cr-icon-button--ghost"
                  aria-label="Open in GitHub"
                  onClick={() => void openExternal(headPr.url)}
                >
                  <GitHubGlyph size={15} />
                </button>
              </Tooltip>
            )}
            {slack ? (
              <Tooltip label="Open in Slack">
                <button
                  type="button"
                  className="cr-icon-button cr-icon-button--28 cr-icon-button--ghost"
                  aria-label="Open in Slack"
                  onClick={() => void openExternal(slack.url)}
                >
                  <SlackGlyph size={15} />
                </button>
              </Tooltip>
            ) : (
              <AddSlackLink
                onAdd={async (url) => {
                  const ok = await write(() => addJiraSlackLink(issue.key, url))
                  if (ok)
                    setDetail((d) =>
                      d ? { ...d, links: [...d.links, { url, title: 'Open in Slack' }] } : d
                    )
                  return ok
                }}
              />
            )}
            <IconButton
              icon="ExternalLink"
              label={`Open ${issue.key} in Jira`}
              tooltip={OPEN_IN_JIRA_TIP}
              size={28}
              variant="ghost"
              data-open-in-jira
              onClick={(e) => openInJira(e, issue.url, copy)}
            />
            <IconButton
              icon="X"
              label="Close"
              tooltip="Close (Esc)"
              size={28}
              variant="ghost"
              onClick={onClose}
            />
          </div>
        </div>

        {/* Where it sits: its epic, its parent ticket for a sub-task, then
          its own key. */}
        {(() => {
          const parentIssue = issue.isSubtask
            ? board.issues.find((i) => i.key === issue.parent?.key)
            : null
          const epic = issue.isSubtask ? parentIssue?.parent : issue.parent
          return (
            <span className="backlog-drawer-crumbs">
              {epic && (
                <span className="backlog-drawer-crumb" title={`Epic ${epic.key}`}>
                  <EpicMark />
                  <span className="backlog-drawer-crumb-text">{epic.summary}</span>
                </span>
              )}
              {issue.isSubtask && issue.parent && (
                <button
                  type="button"
                  className="backlog-drawer-crumb backlog-drawer-crumb--link"
                  title={issue.parent.summary}
                  onClick={() => onOpenKey(issue.parent!.key)}
                >
                  {issue.parent.key}
                </button>
              )}
              <button
                type="button"
                className="backlog-drawer-key"
                title="Copy key"
                onClick={() => copy(issue.key, issue.key)}
              >
                {issue.key}
              </button>
            </span>
          )
        })()}

        <LinkedSession entries={linkedSessions} onOpenSession={onOpenSession} />
        <NoteMentions targets={[issue.key]} sessions={sessions} onOpenSession={onOpenSession} />

        {editingSummary ? (
          <form
            className="backlog-drawer-summary-form"
            onSubmit={(e) => {
              e.preventDefault()
              saveSummary()
            }}
          >
            <Input
              autoFocus
              aria-label="Summary"
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
              onBlur={saveSummary}
            />
            <Button
              variant="outlined"
              size="compact"
              type="submit"
              disabled={!summary.trim()}
              onMouseDown={(e) => e.preventDefault()}
            >
              Save
            </Button>
          </form>
        ) : (
          <h2
            className="backlog-drawer-summary"
            title="Click to edit"
            tabIndex={0}
            onClick={() => {
              setSummary(issue.summary)
              setEditingSummary(true)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                setSummary(issue.summary)
                setEditingSummary(true)
              }
            }}
          >
            {issue.summary}
          </h2>
        )}

        <p className="backlog-drawer-byline">
          <span className="backlog-person">
            <Pill>{typeName(issue)}</Pill>
            <Avatar name={issue.reporter} size={16} />
            <span title={issue.created ? fullDate(issue.created) : undefined}>
              {issue.reporter ?? 'Someone'} reported this
              {issue.created ? ` ${when(issue.created)}` : ''}
            </span>
          </span>
          {issue.updated && (
            <span title={fullDate(issue.updated)}>Updated {when(issue.updated)}</span>
          )}
          <AgeMark issue={issue} long />
        </p>

        {/* The ticket's fields as a ruled grid, label over value, each cell as wide
          as its content needs: small values in thirds, people and labels in
          halves, cycle and epic across. */}
        <div className="backlog-props">
          <div className="backlog-prop backlog-prop--third">
            <span className="backlog-prop-label">Status</span>
            <div className="backlog-prop-value">
              <StatusGlyph name={issue.status} category={issue.statusCategory} />
              <Select
                aria-label="Status"
                className="backlog-select"
                icons={Object.fromEntries(
                  statuses.map((s) => [
                    s.name,
                    <StatusGlyph key={s.name} name={s.name} category={s.category} size={12} />
                  ])
                )}
                value={issue.status}
                onChange={(e) => {
                  const s = statuses.find((x) => x.name === e.target.value)
                  if (s) void actions.status(issue, s)
                }}
              >
                {statuses.map((s) => (
                  <option key={s.name} value={s.name}>
                    {s.name}
                  </option>
                ))}
              </Select>
            </div>
          </div>
          <div className="backlog-prop backlog-prop--third">
            <span className="backlog-prop-label">Priority</span>
            <div className="backlog-prop-value">
              <PriorityGlyph priority={issue.priority} />
              <Select
                aria-label="Priority"
                className="backlog-select"
                icons={Object.fromEntries(
                  priorities.map((p) => [p, <PriorityGlyph key={p} priority={p} />])
                )}
                value={issue.priority ?? ''}
                onChange={(e) => void actions.priority(issue, e.target.value)}
              >
                {!issue.priority && <option value="">No priority</option>}
                {priorities.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </Select>
            </div>
          </div>
          <div className="backlog-prop backlog-prop--third">
            <span className="backlog-prop-label">Estimate</span>
            <div className="backlog-prop-value">
              <EstimateField issue={issue} onSave={(v) => actions.estimate(issue, v)} />
            </div>
          </div>
          <div className="backlog-prop">
            <span className="backlog-prop-label">Assignee</span>
            <div className="backlog-prop-value">
              <Avatar name={issue.assignee} size={20} />
              {people.length > 0 ? (
                <Select
                  aria-label="Assignee"
                  title="Assign to"
                  className="backlog-select"
                  icons={{
                    none: <Avatar name={null} size={16} />,
                    me: <Avatar name={myName} size={16} />,
                    other: <Avatar name={issue.assignee} size={16} />,
                    ...Object.fromEntries(
                      people.map((p) => [
                        p.accountId,
                        <Avatar key={p.accountId} name={p.name} size={16} />
                      ])
                    )
                  }}
                  value={
                    issue.assignedToMe
                      ? 'me'
                      : (people.find((p) => p.name === issue.assignee)?.accountId ??
                        (issue.assignee ? 'other' : 'none'))
                  }
                  onChange={(e) => {
                    const v = e.target.value
                    const person = people.find((p) => p.accountId === v)
                    if (v === 'me' || v === 'none') void actions.setAssignee(issue, v)
                    else if (person) void actions.setAssignee(issue, person)
                  }}
                >
                  <option value="none">Unassigned</option>
                  <option value="me">{myName === 'You' ? 'You' : `${myName} (you)`}</option>
                  {issue.assignee &&
                    !issue.assignedToMe &&
                    !people.some((p) => p.name === issue.assignee) && (
                      <option value="other">{issue.assignee}</option>
                    )}
                  {people
                    .filter((p) => p.name !== myName)
                    .map((p) => (
                      <option key={p.accountId} value={p.accountId}>
                        {p.name}
                      </option>
                    ))}
                </Select>
              ) : (
                <span className="backlog-person backlog-prop-text">
                  {issue.assignee ?? 'Unassigned'}
                </span>
              )}
              <button
                type="button"
                className="backlog-link backlog-link--quiet backlog-prop-action"
                onClick={() => void actions.assign(issue)}
              >
                {issue.assignedToMe ? 'Unassign' : 'Assign to me'}
              </button>
            </div>
          </div>
          {/* Cycle sits beside Assignee: both are one short value. */}
          {issue.isSubtask ? (
            <div className="backlog-prop">
              <span className="backlog-prop-label">Cycle</span>
              <div className="backlog-prop-value">
                <Icon name={issue.sprint ? 'RefreshCw' : 'Inbox'} size={14} />
                <span className="backlog-drawer-field-note">
                  {issue.sprint ? `Follows ${issue.parent?.key ?? 'its parent'}` : 'Backlog'}
                </span>
              </div>
            </div>
          ) : (
            <div className="backlog-prop">
              <span className="backlog-prop-label">Cycle</span>
              <div className="backlog-prop-value">
                <Icon name={issue.sprint ? 'RefreshCw' : 'Inbox'} size={14} />
                <Select
                  aria-label="Cycle"
                  className="backlog-select"
                  icons={Object.fromEntries([
                    ['', <Icon key="b" name="Inbox" size={14} />],
                    ...board.sprints.map((sp) => [
                      String(sp.id),
                      <Icon key={sp.id} name="RefreshCw" size={14} />
                    ])
                  ])}
                  value={issue.sprint ? String(issue.sprint.id) : ''}
                  disabled={board.sprints.length === 0}
                  onChange={(e) =>
                    void actions.cycle(issue, e.target.value ? Number(e.target.value) : null)
                  }
                >
                  <option value="">Backlog</option>
                  {issue.sprint && !board.sprints.some((sp) => sp.id === issue.sprint!.id) && (
                    <option value={String(issue.sprint.id)}>{issue.sprint.name}</option>
                  )}
                  {board.sprints.map((sp) => (
                    <option key={sp.id} value={String(sp.id)}>
                      {sp.state === 'active'
                        ? `Current cycle · ${sp.name}`
                        : `${sp.name} · upcoming`}
                    </option>
                  ))}
                </Select>
              </div>
            </div>
          )}
          {/* Labels get a row of their own: they wrap, and a wrapped half
              cell stretched the Assignee cell beside it to match. */}
          <div className="backlog-prop backlog-prop--wide">
            <span className="backlog-prop-label">Labels</span>
            <div className="backlog-prop-value">
              <LabelsField
                issue={issue}
                suggestions={board.labels}
                onSave={(labels) => actions.labels(issue, labels)}
              />
            </div>
          </div>
          {issue.isSubtask ? (
            <div className="backlog-prop backlog-prop--wide">
              <span className="backlog-prop-label">Parent</span>
              <div className="backlog-prop-value">
                {issue.parent ? (
                  <button
                    type="button"
                    className="backlog-link backlog-prop-text"
                    onClick={() => onOpenKey(issue.parent!.key)}
                  >
                    {issue.parent.key} {issue.parent.summary}
                  </button>
                ) : (
                  <span className="backlog-drawer-field-note">None</span>
                )}
              </div>
            </div>
          ) : (
            <div className="backlog-prop backlog-prop--wide">
              <span className="backlog-prop-label">Epic</span>
              <div className="backlog-prop-value">
                {issue.parent ? <EpicMark /> : <span className="backlog-drawer-field-blank" />}
                <Select
                  aria-label="Parent"
                  title="Epic"
                  className="backlog-select"
                  icons={Object.fromEntries(
                    board.epics.map((ep) => [ep.key, <EpicMark key={ep.key} />])
                  )}
                  value={issue.parent?.key ?? ''}
                  onChange={(e) => void actions.parent(issue, e.target.value || null)}
                >
                  <option value="">No epic</option>
                  {issue.parent && !board.epics.some((ep) => ep.key === issue.parent!.key) && (
                    <option value={issue.parent.key}>
                      {issue.parent.summary} ({issue.parent.key})
                    </option>
                  )}
                  {board.epics.map((ep) => (
                    <option key={ep.key} value={ep.key}>
                      {ep.summary} ({ep.key})
                    </option>
                  ))}
                </Select>
              </div>
            </div>
          )}
          {/* Last in the grid and across it, so it's in view without scrolling
            past everything else. Long ones still fold. */}
          <div className="backlog-prop backlog-prop--wide backlog-prop--description">
            <span className="backlog-prop-label">Description</span>
            {!editingDescription && detail && (
              <button
                type="button"
                className="backlog-link backlog-link--quiet backlog-prop-action"
                onClick={() => setEditingDescription(true)}
              >
                Edit
              </button>
            )}
            {detailError && <p className="backlog-error">{detailError}</p>}
            {!detail && !detailError && <p className="backlog-note">Loading…</p>}
            {detail &&
              (editingDescription ? (
                <>
                  <WikiEditor
                    wiki={detail.descriptionWiki}
                    people={detail.people}
                    onChange={setDescription}
                    onSubmit={() =>
                      (
                        panel.current?.querySelector('[data-save]') as HTMLButtonElement | null
                      )?.click()
                    }
                  />
                  <div className="backlog-drawer-buttons">
                    <Button
                      variant="ghost"
                      size="compact"
                      onClick={() => {
                        setDescription(detail.descriptionWiki)
                        setEditingDescription(false)
                      }}
                    >
                      Cancel
                    </Button>
                    <Button
                      variant="outlined"
                      size="compact"
                      data-save=""
                      disabled={busy}
                      onClick={() =>
                        void run(async () => {
                          const ok = await write(() =>
                            updateJiraText(issue.key, { descriptionWiki: description })
                          )
                          if (ok) {
                            setDetail((d) => (d ? { ...d, descriptionWiki: description } : d))
                            setEditingDescription(false)
                          }
                          return ok
                        })
                      }
                    >
                      Save
                    </Button>
                  </div>
                </>
              ) : detail.descriptionWiki.trim() ? (
                // Keyed by ticket, so the next ticket starts folded.
                <FoldedText key={issue.key}>
                  <WikiText
                    source={detail.descriptionWiki}
                    people={detail.people}
                    images={images}
                  />
                </FoldedText>
              ) : (
                <p className="backlog-note">No description.</p>
              ))}
          </div>
        </div>

        {/* One click to the next steps in the workflow, alongside the dropdown. */}
        {(() => {
          const at = statuses.findIndex((st) => st.name === issue.status)
          const next = at >= 0 ? statuses.slice(at + 1, at + 3) : []
          if (!next.length) return null
          return (
            <div className="backlog-next-status" role="group" aria-label="Move to">
              <span className="backlog-next-status-label">Move to</span>
              {next.map((st) => (
                <button
                  key={st.name}
                  type="button"
                  className="backlog-next-status-option"
                  onClick={() => void actions.status(issue, st)}
                >
                  <StatusGlyph name={st.name} category={st.category} size={12} />
                  {st.name}
                </button>
              ))}
            </div>
          )
        })()}

        {/* Work: the sessions on this ticket and their pull requests, in one box. */}
        <section className="backlog-drawer-group" aria-label="Work">
          {/* Heading first, then what to do. With sessions, the adds are quiet
            and sit beside the heading; with none, Start session is the body. */}
          {(() => {
            const linkSelect = linkable.length > 0 && (
              <Select
                aria-label="Link a session"
                className="backlog-select backlog-select--flat"
                value=""
                onChange={(e) => {
                  const id = e.target.value
                  if (id) void onLink(id, issue.key)
                }}
              >
                <option value="">Link a session…</option>
                {linkable.map((s) => (
                  <option key={s.key} value={s.record!.id}>
                    {s.record!.title}
                  </option>
                ))}
              </Select>
            )
            const artifactAdd = (
              <ArtifactPicker
                label="Add artifact"
                exclude={artifactLinks.map((l) => ARTIFACT_LINK.exec(l.url)?.[0] ?? l.url)}
                onPick={(a) => {
                  void write(() => addJiraArtifactLink(issue.key, a.link, a.title)).then((ok) => {
                    if (ok)
                      setDetail((d) =>
                        d && !d.links.some((l) => l.url === a.link)
                          ? { ...d, links: [...d.links, { url: a.link, title: a.title }] }
                          : d
                      )
                  })
                }}
              />
            )
            return linkedSessions.length > 0 || prs.rows.length > 0 || artifactLinks.length > 0 ? (
              <div className="backlog-drawer-section-head">
                <h3>
                  Work{' '}
                  {linkedSessions.length > 1 && (
                    <span className="backlog-group-count">{linkedSessions.length}</span>
                  )}
                </h3>
                <div className="backlog-drawer-section-actions">
                  <Button variant="ghost" size="compact" onClick={onStartSession}>
                    <Icon name="Plus" size={12} />
                    Start session
                  </Button>
                  {linkSelect}
                  {artifactAdd}
                </div>
              </div>
            ) : (
              <>
                <div className="backlog-drawer-section-head">
                  <h3>Work</h3>
                </div>
                <div className="backlog-work-empty">
                  <Button variant="filled" size="compact" onClick={onStartSession}>
                    Start session
                  </Button>
                  {linkSelect}
                  {artifactAdd}
                </div>
              </>
            )
          })()}
          {(linkedSessions.length > 0 ||
            prs.rows.length > 0 ||
            prs.jiraError ||
            artifactLinks.length > 0) && (
            <div className="backlog-work">
              {linkedSessions.map(({ session, linked }) => (
                <div key={session.key} className="backlog-work-item">
                  <div className="backlog-work-row">
                    <button
                      type="button"
                      className="backlog-work-open"
                      onClick={() => onOpenSession(session.key)}
                    >
                      <StatusDot
                        status={session.status}
                        size={8}
                        read={!session.unread}
                        aria-label={session.unread ? 'unread' : undefined}
                      />
                      <span className="backlog-work-title">{session.record?.title}</span>
                      <span className="backlog-state-chip">{STATUS_WORDS[session.status]}</span>
                    </button>
                    {/* Always laid out, shown on hover: nothing shifts as you point. */}
                    <span className="backlog-work-tools">
                      {session.record?.branch && !session.record.investigation && (
                        <BranchCopy
                          branch={session.record.branch}
                          projectId={session.record.projectId}
                          recordId={session.record.id}
                          hasPr={prs.ownRecordId === session.record.id}
                          onCopy={(b) => copy(b, 'Branch name')}
                        />
                      )}
                      {linked && (
                        <IconButton
                          icon="Unlink"
                          label="Unlink this session"
                          tooltip="Unlink"
                          size={28}
                          variant="ghost"
                          onClick={() => void onLink(session.record!.id, null)}
                        />
                      )}
                    </span>
                  </div>
                </div>
              ))}
              <TicketPullRequests prs={prs} show="all" onComment={noteWithLink} />
              {artifactLinks.map((l) => (
                <div key={l.url} className="backlog-work-item" data-ticket-artifact>
                  <div className="backlog-work-row">
                    <button
                      type="button"
                      className="backlog-work-open"
                      title={`Open ${l.title} in your browser`}
                      onClick={() => void openExternal(l.url)}
                    >
                      <Icon name="AppWindow" size={14} />
                      <span className="backlog-work-title">{l.title}</span>
                      <span className="backlog-state-chip">Artifact</span>
                    </button>
                    <span className="backlog-work-tools">
                      <IconButton
                        icon="Link"
                        label="Copy link"
                        tooltip="Copy link"
                        size={28}
                        variant="ghost"
                        onClick={() => copy(l.url, 'Artifact link')}
                      />
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {!issue.isSubtask && ((issue.subtasks?.length ?? 0) > 0 || addingSubtask) && (
          <section className="backlog-drawer-section">
            <div className="backlog-drawer-section-head">
              <h3>
                Sub-tasks{' '}
                {(issue.subtasks?.length ?? 0) > 0 && (
                  <span className="backlog-group-count">{issue.subtasks!.length}</span>
                )}
              </h3>
              {!addingSubtask && (
                <Button variant="ghost" size="compact" onClick={() => setAddingSubtask(true)}>
                  Add sub-task
                </Button>
              )}
            </div>
            {(issue.subtasks ?? [])
              .map((k) => board.issues.find((i) => i.key === k))
              .filter((i): i is JiraIssue => Boolean(i))
              .map((sub) => (
                <button
                  key={sub.key}
                  type="button"
                  className="backlog-drawer-subtask"
                  onClick={() => onOpenKey(sub.key)}
                >
                  <StatusGlyph name={sub.status} category={sub.statusCategory} size={12} />
                  <span className="backlog-row-key">{sub.key}</span>
                  <span className="backlog-drawer-subtask-summary">{sub.summary}</span>
                </button>
              ))}
            {addingSubtask && (
              <form
                className="backlog-drawer-summary-form"
                onSubmit={(e) => {
                  e.preventDefault()
                  const text = subtaskSummary.trim()
                  if (!text) return
                  void onAddSubtask(issue, text).then((ok) => {
                    if (ok) {
                      setSubtaskSummary('')
                      setAddingSubtask(false)
                    }
                  })
                }}
              >
                <Input
                  autoFocus
                  aria-label="Sub-task summary"
                  placeholder="Sub-task summary"
                  value={subtaskSummary}
                  onChange={(e) => setSubtaskSummary(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      e.stopPropagation()
                      setAddingSubtask(false)
                      setSubtaskSummary('')
                    }
                  }}
                />
                <Button
                  variant="outlined"
                  size="compact"
                  type="submit"
                  disabled={!subtaskSummary.trim()}
                >
                  Add
                </Button>
              </form>
            )}
          </section>
        )}

        {(['blockedBy', 'blocking'] as const)
          .filter((direction) => issue[direction].length > 0)
          .map((direction) => (
            <BlockSection
              key={direction}
              issue={issue}
              direction={direction}
              board={board}
              onOpenKey={onOpenKey}
              onAdd={(other) => onAddBlock(issue, other, direction)}
              onRemove={(link) => onRemoveBlock(issue, link)}
            />
          ))}

        {/* What's empty and rarely used takes one row of adds, not a section
          each. A section appears once it has something in it. */}
        {((!issue.isSubtask && (issue.subtasks?.length ?? 0) === 0 && !addingSubtask) ||
          issue.blockedBy.length === 0 ||
          issue.blocking.length === 0) && (
          <div className="backlog-drawer-adds" role="group" aria-label="Add to this ticket">
            {!issue.isSubtask && (issue.subtasks?.length ?? 0) === 0 && !addingSubtask && (
              <Button
                variant="ghost"
                size="compact"
                aria-label="Add sub-task"
                onClick={() => setAddingSubtask(true)}
              >
                <Icon name="Plus" size={12} />
                Sub-task
              </Button>
            )}
            {(['blockedBy', 'blocking'] as const)
              .filter((direction) => issue[direction].length === 0)
              .map((direction) => (
                <BlockSection
                  key={direction}
                  inline
                  issue={issue}
                  direction={direction}
                  board={board}
                  onOpenKey={onOpenKey}
                  onAdd={(other) => onAddBlock(issue, other, direction)}
                  onRemove={(link) => onRemoveBlock(issue, link)}
                />
              ))}
          </div>
        )}

        {issue.why && (
          <section className="backlog-drawer-section">
            <div className="backlog-drawer-section-head">
              <h3 title="Jira calls this field “Data source”">Why it matters</h3>
            </div>
            <WikiText source={issue.why} />
          </section>
        )}

        {detail && detail.attachments.length > 0 && (
          <section className="backlog-drawer-section">
            <div className="backlog-drawer-section-head">
              <h3>
                Attachments <span className="backlog-group-count">{detail.attachments.length}</span>
              </h3>
            </div>
            <div className="backlog-pills">
              {detail.attachments.map((a) => (
                <button
                  key={a.name}
                  type="button"
                  className="backlog-pill backlog-pill--link"
                  title="Open in Jira"
                  onClick={() => void openExternal(a.url)}
                >
                  <Icon name="Paperclip" size={12} />
                  {a.name}
                </button>
              ))}
            </div>
          </section>
        )}

        <section className="backlog-drawer-section">
          <div className="backlog-drawer-section-head">
            <h3>
              Comments{' '}
              {detail && <span className="backlog-group-count">{detail.comments.length}</span>}
            </h3>
          </div>
          <div
            className={`backlog-comment-box${attach.dragOver ? ' backlog-comment-box--drag-over' : ''}`}
            {...attach.dropProps}
          >
            <Textarea
              aria-label="Add a comment"
              className="backlog-drawer-textarea"
              placeholder={
                asNote
                  ? 'Add an internal note. Type @ to mention someone'
                  : 'Reply to the person who raised this. Type @ to mention someone'
              }
              value={comment}
              onChange={(e) => {
                setComment(e.target.value)
                // An @ at the start or after a space, then the name so far.
                const upTo = e.target.value.slice(0, e.target.selectionStart ?? 0)
                const m = /(^|\s)@([^\s@]{0,30})$/.exec(upTo)
                setMention(
                  m ? { query: m[2], start: upTo.length - m[2].length - 1, index: 0 } : null
                )
              }}
              onKeyDown={(e) => {
                if (mention && mentionMatches.length) {
                  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                    e.preventDefault()
                    const step = e.key === 'ArrowDown' ? 1 : -1
                    const n = mentionMatches.length
                    setMention({ ...mention, index: (mention.index + step + n) % n })
                    return
                  }
                  if ((e.key === 'Enter' && !e.metaKey) || e.key === 'Tab') {
                    e.preventDefault()
                    pickMention(mentionMatches[mention.index] ?? mentionMatches[0], e.currentTarget)
                    return
                  }
                  if (e.key === 'Escape') {
                    e.preventDefault()
                    e.stopPropagation()
                    setMention(null)
                    return
                  }
                }
                if (e.key === 'Enter' && e.metaKey) {
                  e.preventDefault()
                  sendComment()
                }
              }}
              onBlur={() => setMention(null)}
              onPaste={attach.onPaste}
              rows={3}
            />
            <AttachmentChips attachments={attach} pasteNote="added to the ticket when you send" />
            {mention && mentionMatches.length > 0 && (
              <div className="backlog-mention-list" role="listbox" aria-label="Mention someone">
                {mentionMatches.map((p, i) => (
                  <button
                    key={p.accountId}
                    type="button"
                    role="option"
                    aria-selected={i === mention.index}
                    className={
                      i === mention.index
                        ? 'backlog-mention-option backlog-mention-option--active'
                        : 'backlog-mention-option'
                    }
                    // mousedown, not click: the textarea's blur would close the list first.
                    onMouseDown={(e) => {
                      e.preventDefault()
                      pickMention(
                        p,
                        e.currentTarget
                          .closest('.backlog-comment-box')
                          ?.querySelector('textarea') ?? null
                      )
                    }}
                  >
                    <Avatar name={p.name} size={18} />
                    {p.name}
                  </button>
                ))}
              </div>
            )}
          </div>
          <div className="backlog-drawer-buttons">
            <AttachMenu
              disabled={busy}
              onFiles={() => void attach.pick()}
              onArtifact={attach.addArtifact}
            />
            <SegmentedControl<'note' | 'reply'>
              aria-label="Comment type"
              options={[
                { value: 'note', label: 'Internal note' },
                { value: 'reply', label: 'Reply' }
              ]}
              value={asNote ? 'note' : 'reply'}
              onChange={(v) => setAsNote(v === 'note')}
            />
            <span className="backlog-note">⌘↩ to send</span>
            <Button
              variant="outlined"
              size="compact"
              disabled={busy || !canSend}
              onClick={sendComment}
            >
              {asNote ? 'Add note' : 'Reply'}
            </Button>
          </div>
          {/* Newest first, like a feed; the box to add one sits above them. */}
          {[...(detail?.comments ?? [])].reverse().map((c) => (
            <div
              key={c.id}
              className={
                c.internal ? 'backlog-comment backlog-comment--internal' : 'backlog-comment'
              }
            >
              <div className="backlog-comment-head">
                <span className="backlog-person">
                  <Avatar name={c.author} size={18} />
                  <strong>{c.author}</strong>
                  {c.internal && <span className="backlog-comment-tag">Internal note</span>}
                </span>
                <span title={fullDate(c.created)}>{when(c.created)}</span>
              </div>
              <div className="backlog-drawer-text">
                <WikiText source={c.body} people={detail?.people} images={images} />
              </div>
            </div>
          ))}
        </section>

        <ActivityTimeline lines={activity} when={when} fullDate={fullDate} />
      </Card>
    </TicketDock>
  )
}
// ---------------------------------------------------------------------------

/** For tickets without a Slack thread: paste one, and it goes on the ticket in Jira. */
export function AddSlackLink({
  onAdd
}: {
  onAdd: (url: string) => Promise<boolean>
}): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const [url, setUrl] = useState('')
  const [busy, setBusy] = useState(false)
  const anchor = useRef<HTMLDivElement>(null)
  // Loose on purpose: main parses every shape Slack hands out, with or
  // without https://, and says if it can't.
  const valid = /(^|[/.])slack\.com\//i.test(url.trim())
  const submit = async (): Promise<void> => {
    if (!valid || busy) return
    setBusy(true)
    const ok = await onAdd(url.trim())
    setBusy(false)
    if (ok) {
      setUrl('')
      setOpen(false)
    }
  }
  return (
    <div ref={anchor}>
      <Tooltip label="Add Slack link">
        <button
          type="button"
          className="cr-icon-button cr-icon-button--28 cr-icon-button--ghost backlog-slack-add"
          aria-label="Add Slack link"
          onClick={() => setOpen(true)}
        >
          <SlackGlyph size={15} />
          <Icon name="Plus" size={10} />
        </button>
      </Tooltip>
      <Popover
        open={open}
        onClose={() => setOpen(false)}
        anchorRef={anchor}
        placement="bottom-end"
        role="dialog"
        className="backlog-menu backlog-save-view"
        aria-label="Add Slack link"
      >
        <input
          autoFocus
          className="backlog-picker-input"
          aria-label="Slack message link"
          placeholder="Paste a Slack message link"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              void submit()
            }
          }}
        />
        <p className="backlog-note">
          {url.trim() && !valid
            ? 'That isn’t a Slack link. In Slack, open the message’s More actions menu and choose Copy link.'
            : 'It’s added in Jira the way the Zapier links are, so it shows there too.'}
        </p>
        <div className="backlog-drawer-buttons">
          <Button
            variant="filled"
            size="compact"
            disabled={!valid || busy}
            onClick={() => void submit()}
          >
            {busy ? 'Adding…' : 'Add link'}
          </Button>
        </div>
      </Popover>
    </div>
  )
}
/**
 * Pull request rows for the Work tree: `own` is the one from a linked
 * session's branch (it sits under that branch, with what to do next),
 * `others` the ones Jira knows of from anywhere else.
 */
export function TicketPullRequests({
  prs,
  show,
  onComment
}: {
  prs: ReturnType<typeof useTicketPullRequests>
  show: 'own' | 'others' | 'all'
  onComment: (body: string) => Promise<boolean>
}): React.JSX.Element | null {
  const { own, jiraError } = prs
  const [commented, setCommented] = useState(false)
  const rows = prs.rows.filter((r) =>
    show === 'all' ? true : show === 'own' ? r.url === own?.url : r.url !== own?.url
  )
  if (!rows.length && !(show !== 'own' && jiraError)) return null

  return (
    <>
      {!rows.length && jiraError && (
        <p className="backlog-note backlog-work-note">
          Couldn’t load pull requests from Jira: {jiraError}
        </p>
      )}
      {rows.map((pr) => (
        <div key={pr.url} className="backlog-work-row backlog-ticket-pr">
          <button
            type="button"
            className="backlog-work-open"
            title={`Open ${pr.number || 'the pull request'} on GitHub`}
            onClick={() => void openExternal(pr.url)}
          >
            <Icon
              name={pr.state === 'merged' ? 'GitMerge' : 'GitPullRequest'}
              size={14}
              className={`backlog-pr--${pr.state}`}
            />
            {pr.number && <span className="backlog-ticket-pr-number">{pr.number}</span>}
            <span className="backlog-work-title">{pr.title}</span>
            <span className={`backlog-state-chip backlog-state-chip--${pr.state}`}>{pr.state}</span>
          </button>
          <span className="backlog-work-tools">
            {own && own.state === 'OPEN' && pr.url === own.url && !commented && (
              <IconButton
                icon="MessageSquarePlus"
                label="Add note with link"
                tooltip="Add an internal note with this PR's link"
                size={28}
                variant="ghost"
                onClick={() =>
                  void onComment(`Pull request: [#${own.number} ${own.title}|${own.url}]`).then(
                    (ok) => ok && setCommented(true)
                  )
                }
              />
            )}
          </span>
        </div>
      ))}
    </>
  )
}
/**
 * Long text folds to about eight lines. Show more (or a click on the faded
 * text) opens it in full; both appear only when the text is actually cut off.
 */
export function FoldedText({ children }: { children: React.ReactNode }): React.JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  const content = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const [long, setLong] = useState(false)
  useEffect(() => {
    // Open, there's no fold to measure against: keep the last answer.
    if (open) return
    const el = ref.current
    const inner = content.current
    if (!el || !inner) return
    const measure = (): void => setLong(inner.offsetHeight > el.clientHeight + 4)
    // Watch the text as well as the box: once folded, the box stays the
    // same height however much the text inside it grows.
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    ro.observe(inner)
    return () => ro.disconnect()
  }, [open])
  const clipped = long && !open
  return (
    <>
      <div
        ref={ref}
        data-folded={clipped || undefined}
        className={
          open
            ? 'backlog-drawer-text'
            : `backlog-drawer-text backlog-drawer-text--folded${clipped ? ' backlog-drawer-text--clipped' : ''}`
        }
        onClick={(e) => {
          // A link in the text still opens; a click anywhere else opens the text.
          if (clipped && !(e.target as Element).closest('a, button')) setOpen(true)
        }}
      >
        <div ref={content}>{children}</div>
      </div>
      {(long || open) && (
        <button
          type="button"
          className="backlog-link backlog-link--quiet backlog-fold-toggle"
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
        >
          {open ? 'Show less' : 'Show more'}
        </button>
      )}
    </>
  )
}
/**
 * A session's branch, as a small icon that copies its name. The tooltip
 * says the name and, before there's a PR, how far it got.
 */
export function BranchCopy({
  branch,
  projectId,
  recordId,
  hasPr,
  onCopy
}: {
  branch: string
  projectId: string
  recordId: string
  hasPr: boolean
  onCopy: (branch: string) => void
}): React.JSX.Element {
  const [progress, setProgress] = useState<string | null>(null)
  useEffect(() => {
    if (hasPr) return
    let live = true
    void getGitStatus(projectId, recordId).then((r) => {
      if (!live || !r) return
      setProgress(
        !r.upstream
          ? 'local only'
          : r.ahead > 0
            ? `${r.ahead} commit${r.ahead === 1 ? '' : 's'} not pushed`
            : 'pushed, no PR'
      )
    })
    return () => {
      live = false
    }
  }, [projectId, recordId, hasPr])
  return (
    <IconButton
      icon="GitBranch"
      label={`Copy branch ${branch}`}
      tooltip={`Copy ${branch}${progress ? `, ${progress}` : ''}`}
      size={28}
      variant="ghost"
      onClick={() => onCopy(branch)}
    />
  )
}
/**
 * "Blocked by" or "Blocking": the tickets on one side of this one's Blocks
 * links. Add picks a ticket off the board or takes a typed key (the other
 * ticket can be in any project); a row's X removes the link in Jira.
 */
export function BlockSection({
  issue,
  direction,
  board,
  inline = false,
  onOpenKey,
  onAdd,
  onRemove
}: {
  /** Nothing linked yet: just the add button, for the panel's row of adds. */
  inline?: boolean
  issue: JiraIssue
  direction: BlockDirection
  board: JiraBoardData
  onOpenKey: (key: string) => void
  onAdd: (other: string) => Promise<boolean>
  onRemove: (link: JiraBlockLink) => Promise<boolean>
}): React.JSX.Element {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const links = issue[direction]
  const title = direction === 'blockedBy' ? 'Blocked by' : 'Blocking'
  const linked = new Set(links.map((l) => l.key))
  const options: PickerOption[] = board.issues
    .filter((i) => i.key !== issue.key && !i.isEpic && !linked.has(i.key))
    .map((i) => ({
      value: i.key,
      label: `${i.key} ${i.summary}`,
      icon: <StatusGlyph name={i.status} category={i.statusCategory} size={12} />
    }))
  const picker = anchor && (
    <Picker
      anchor={anchor}
      title={direction === 'blockedBy' ? 'Blocked by which ticket' : 'Blocking which ticket'}
      options={options}
      emptyText="No tickets match. Type a key, like PROJ-123"
      custom={(text) =>
        ISSUE_KEY.test(text) && !linked.has(text.toUpperCase())
          ? `Link ${text.toUpperCase()}`
          : null
      }
      onPick={(value) => void onAdd(value)}
      onClose={() => setAnchor(null)}
    />
  )
  if (inline) {
    return (
      <>
        <Button
          variant="ghost"
          size="compact"
          aria-label={`Add ${title.toLowerCase()}`}
          onClick={(e) => setAnchor(e.currentTarget)}
        >
          <Icon name="Plus" size={12} />
          {title}
        </Button>
        {picker}
      </>
    )
  }
  return (
    <section className="backlog-drawer-section" data-blocks={direction}>
      <div className="backlog-drawer-section-head">
        <h3>
          {title} {links.length > 0 && <span className="backlog-group-count">{links.length}</span>}
        </h3>
        <Button
          variant="ghost"
          size="compact"
          aria-label={`Add ${title.toLowerCase()}`}
          onClick={(e) => setAnchor(e.currentTarget)}
        >
          Add
        </Button>
      </div>
      {links.map((link) => {
        const onBoard = board.issues.some((i) => i.key === link.key)
        return (
          <div key={link.linkId} className="backlog-drawer-block" data-block={link.key}>
            <button
              type="button"
              className="backlog-drawer-subtask"
              title={onBoard ? undefined : 'Not on this board: opens in Jira'}
              onClick={() =>
                onBoard
                  ? onOpenKey(link.key)
                  : void openExternal(issue.url.replace(/[^/]+$/, link.key))
              }
            >
              <StatusGlyph name={link.status} category={link.statusCategory} size={12} />
              <span className="backlog-row-key">{link.key}</span>
              <span className="backlog-drawer-subtask-summary">{link.summary}</span>
            </button>
            <IconButton
              icon="X"
              label={`Remove ${link.key} from ${title.toLowerCase()}`}
              tooltip="Remove link"
              size={28}
              className="backlog-drawer-block-remove"
              onClick={() => void onRemove(link)}
            />
          </div>
        )
      })}
      {picker}
    </section>
  )
}
/** The estimate: click to edit in Jira's shorthand; empty clears it. */
export function EstimateField({
  issue,
  onSave
}: {
  issue: JiraIssue
  onSave: (value: string | null) => Promise<boolean>
}): React.JSX.Element {
  const [editing, setEditing] = useState(false)
  const [value, setValue] = useState(issue.estimate ?? '')
  if (!editing) {
    return (
      <button
        type="button"
        className="backlog-pill backlog-pill--link"
        aria-label={issue.estimate ? `Estimate ${issue.estimate}, edit` : 'Add an estimate'}
        onClick={() => {
          setValue(issue.estimate ?? '')
          setEditing(true)
        }}
      >
        {issue.estimate ?? <span className="backlog-note">Add estimate</span>}
      </button>
    )
  }
  const save = (): void => {
    // Enter saves, then the field unmounts and blurs; save once.
    if (!editing) return
    setEditing(false)
    const next = value.trim() || null
    if (next !== issue.estimate) void onSave(next)
  }
  return (
    <input
      autoFocus
      className="backlog-inline-input"
      aria-label="Estimate"
      placeholder="4h, 1d, 1d 4h"
      value={value}
      onChange={(e) => setValue(e.target.value)}
      onBlur={save}
      onKeyDown={(e) => {
        // Save here rather than by blurring: a blur isn't delivered while the
        // window is in the background.
        if (e.key === 'Enter') {
          e.preventDefault()
          save()
        }
        if (e.key === 'Escape') {
          e.stopPropagation()
          setEditing(false)
        }
      }}
    />
  )
}
/** Labels as pills: × removes one, typing adds (with the site's labels suggested). */
export function LabelsField({
  issue,
  suggestions,
  onSave
}: {
  issue: JiraIssue
  suggestions: string[]
  onSave: (labels: string[]) => Promise<boolean>
}): React.JSX.Element {
  const [draft, setDraft] = useState('')
  const add = (): void => {
    const next = draft.trim().replace(/\s+/g, '-')
    setDraft('')
    if (next && !issue.labels.includes(next)) void onSave([...issue.labels, next])
  }
  return (
    <div className="backlog-pills">
      {issue.labels.map((l) => (
        <span key={l} className="backlog-pill backlog-pill--removable">
          {l}
          <button
            type="button"
            aria-label={`Remove label ${l}`}
            onClick={() => void onSave(issue.labels.filter((x) => x !== l))}
          >
            <Icon name="X" size={10} />
          </button>
        </span>
      ))}
      <input
        className="backlog-inline-input backlog-inline-input--label"
        aria-label="Add a label"
        placeholder="Add label"
        list="backlog-label-suggestions"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ',') {
            e.preventDefault()
            add()
          }
        }}
        onBlur={() => draft.trim() && add()}
      />
      <datalist id="backlog-label-suggestions">
        {suggestions
          .filter((l) => !issue.labels.includes(l))
          .map((l) => (
            <option key={l} value={l} />
          ))}
      </datalist>
    </div>
  )
}
