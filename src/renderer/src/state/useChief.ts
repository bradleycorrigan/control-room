import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import {
  addChiefMessage,
  askChief,
  continueWithSession,
  createJiraIssue,
  getAppSettings,
  getChiefDays,
  getJiraStatus,
  linkSessionToTicket,
  loadJiraBoard,
  loadJiraIssueTypes,
  onChiefChanged,
  onSettingsChanged
} from '../api'
import {
  chiefKinds,
  feedFromInbox,
  flatMessages,
  isToday,
  mentionName,
  messageBody,
  mergeTimeline,
  parseMentions,
  parseTicketRequest,
  waitingOn,
  type ChiefKinds,
  type ChiefMessage,
  type ChiefTarget,
  type FeedItem,
  type NamedSession,
  type Timeline
} from '../../../main/engine/chiefLogic'
import type { PendingPrompt, PromptAnswer } from '../../../main/engine/prompts'
import { parseMergeRequest } from '../../../main/engine/proposals'
import { useProposals, type ProposalsController } from './useProposals'
import type { LiveSession } from '../../../main/store/types'
import type { JiraIssue } from '../api'
import { getPullRequestStatus, mergePullRequest } from '../api-sessions'
import type { InboxController } from './useInbox'
import type { ReviewQueue } from './useReviewQueue'

/** A send waiting for your yes: the exact words and where they go. */
export interface PendingSend {
  text: string
  targets: ChiefTarget[]
  /** The feed item it answers, read once it is sent. */
  itemId: string | null
}

/** A ticket the chief offers to make: nothing is created until you say so. */
export interface TicketDraft {
  title: string
  description: string
  /** The session the ticket will be linked to, if you named one. */
  session: NamedSession | null
  busy: boolean
  error: string | null
}

/** What a stored choice from the New ticket form holds, read without the form. */
function storedChoice<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key)
    return raw === null ? fallback : (JSON.parse(raw) as T)
  } catch {
    return fallback
  }
}

export interface ChiefController {
  feed: FeedItem[]
  /** The time, kept current to the minute, so "today" turns over at midnight. */
  now: number
  /** Feed messages not handled yet: the count on the title bar. */
  waiting: number
  messages: ChiefMessage[]
  timeline: Timeline[]
  prompts: PendingPrompt[]
  /** Sessions you can name with @ or send to. */
  named: NamedSession[]
  /** The message a reply goes to: the one you picked, else the newest open question. */
  selectedId: string | null
  /** The same message, when it is one you can reply to. */
  replyTo: FeedItem | null
  /** Pick the message a reply goes to; null stops replying to a session and asks the chief. */
  select: (id: string | null) => void
  pending: PendingSend | null
  asking: boolean
  error: string | null
  /** Takes what you typed: sends it, asks the chief, or asks you to confirm. Returns false when nothing was done. */
  submit: (text: string) => Promise<boolean>
  confirm: () => Promise<void>
  cancel: () => void
  /** Offers the chief's own suggestion as a send to confirm. */
  offerSuggestion: (message: ChiefMessage) => void
  /** Answers a held prompt, and marks the message it came from as handled. */
  answerPrompt: (promptId: string, answer: PromptAnswer, itemId: string) => Promise<void>
  markHandled: (itemIds: string[]) => void
  /** A ticket waiting for your yes. */
  ticketDraft: TicketDraft | null
  /** Makes the drafted ticket with the form's own defaults, and links its session. */
  createTicket: () => Promise<void>
  /** A ticket made some other way (the Edit form): says so and links its session. */
  ticketCreated: (issue: JiraIssue, skipped: string[]) => Promise<void>
  dropTicket: () => void
  /** Merges pull requests, each by its own session, and says what happened. */
  mergePrs: (items: FeedItem[]) => Promise<void>
  /** Whether every one of these pull requests can be merged from here. */
  canMerge: (items: FeedItem[]) => boolean
  /** What the chief has drafted for you to approve. */
  proposals: ProposalsController
  /** Writes a brief now: what happened, and a plan to tick. */
  brief: () => Promise<void>
}

/**
 * The chief's feed and conversation. The feed is the Inbox's rows worked into
 * questions, errors and ready-to-ship; the conversation is kept in main by day.
 * Sending goes to the session through the same call as the session's own
 * message box, so a stopped session resumes.
 */
export function useChief(
  inbox: InboxController,
  sessions: LiveSession[],
  review: ReviewQueue
): ChiefController {
  const [days, setDays] = useState<Record<string, ChiefMessage[]>>({})
  const [kinds, setKinds] = useState<ChiefKinds>(chiefKinds(undefined))
  const [prompts, setPrompts] = useState<PendingPrompt[]>([])
  const [pickedId, setPickedId] = useState<string | null>(null)
  const [replyOff, setReplyOff] = useState(false)
  const [pending, setPending] = useState<PendingSend | null>(null)
  const [asking, setAsking] = useState(false)
  const [ticketDraft, setTicketDraft] = useState<TicketDraft | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    void getChiefDays().then(setDays)
    return onChiefChanged(setDays)
  }, [])
  useEffect(() => {
    void getAppSettings().then((s) => setKinds(chiefKinds(s.chiefKinds)))
    return onSettingsChanged((s) => setKinds(chiefKinds(s.chiefKinds)))
  }, [])
  useEffect(() => {
    void window.api.invoke<PendingPrompt[]>('prompts:list').then(setPrompts)
    return window.api.on('prompts:changed', (p) => setPrompts(p as PendingPrompt[]))
  }, [])

  const { changedFiles } = review
  // Whether a finished turn is ready to ship depends on its changed files, so
  // a new finished row has them read again rather than wait for window focus.
  const finishedIds = inbox.view.items
    .filter((i) => i.kind === 'finished')
    .map((i) => i.id)
    .join('\n')
  const { refresh: refreshReview } = review
  useEffect(() => {
    if (finishedIds) refreshReview()
  }, [finishedIds, refreshReview])
  const feed = useMemo(
    () => feedFromInbox(inbox.view.items, { changedFiles }, kinds),
    [inbox.view.items, changedFiles, kinds]
  )
  const messages = useMemo(() => flatMessages(days), [days])
  const timeline = useMemo(() => mergeTimeline(feed, messages), [feed, messages])
  const named = useMemo<NamedSession[]>(
    () =>
      sessions
        .filter((s) => s.record && !s.record.deletedAt)
        .map((s) => ({ sessionId: s.record!.id, title: s.record!.title })),
    [sessions]
  )

  // A message stands for every Inbox row behind it, so handling it handles them all.
  const { read } = inbox
  const markHandled = useCallback(
    (itemIds: string[]) => {
      const all = new Set(itemIds)
      for (const f of feed) if (f.ids.some((x) => all.has(x))) f.ids.forEach((x) => all.add(x))
      read([...all])
    },
    [feed, read]
  )

  const proposals = useProposals({
    feed,
    inboxItems: inbox.view.items,
    inboxLoaded: inbox.loaded,
    review,
    sessions,
    prompts,
    markHandled
  })

  const brief = useCallback(async (): Promise<void> => {
    await window.api.invoke('proposals:brief', new Date().getHours() < 12 ? 'morning' : 'away')
  }, [])
  // Coming back after time away, with proposals waiting: one brief, once per absence.
  const briefedFor = useRef<number | null>(null)
  const away = inbox.view.awaySince
  const waitingProposals = proposals.live.length + proposals.inBrief.length
  const haveBrief = messages.some((m) => m.brief && away !== null && m.at >= away)
  useEffect(() => {
    if (!inbox.loaded || away === null || briefedFor.current === away) return
    if (haveBrief) {
      briefedFor.current = away
      return
    }
    if (waitingProposals === 0) return
    briefedFor.current = away
    void brief()
  }, [inbox.loaded, away, haveBrief, waitingProposals, brief])

  // With no message picked, a reply goes to the newest question from a session.
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000)
    return () => clearInterval(t)
  }, [])
  const replyTo = useMemo(() => {
    const picked = feed.find((f) => f.id === pickedId && f.sessionId)
    if (picked) return picked
    if (replyOff) return null
    return (
      feed.find((f) => f.kind === 'question' && !f.handled && f.sessionId && isToday(f.at, now)) ??
      null
    )
  }, [feed, pickedId, replyOff, now])
  const selectedId = replyTo?.id ?? null
  const select = useCallback((id: string | null) => {
    setPickedId(id)
    setReplyOff(id === null)
  }, [])

  const sendTo = useCallback(
    async (p: PendingSend): Promise<void> => {
      const results = await Promise.all(
        p.targets.map(async (t) => ({ t, r: await continueWithSession(t.sessionId, p.text, []) }))
      )
      const sent = results.filter((x) => x.r.ok).map((x) => x.t)
      const failed = results.filter((x) => !x.r.ok)
      if (sent.length > 0) {
        await addChiefMessage(
          'you',
          p.text,
          sent.map((t) => t.sessionId)
        )
        await addChiefMessage('note', `Sent to ${sent.map((t) => t.title).join(', ')}`)
        if (p.itemId) markHandled([p.itemId])
      }
      setError(
        failed.length > 0
          ? `Could not reach ${failed.map((f) => f.t.title).join(', ')}: ${failed[0].r.error ?? 'no answer'}`
          : null
      )
    },
    [markHandled]
  )

  const submit = useCallback(
    async (raw: string): Promise<boolean> => {
      const text = raw.trim()
      if (!text || asking) return false
      setError(null)
      // "merge 552 and 641": a proposal to approve, never a merge on the spot.
      const mergeNumbers = parseMergeRequest(text)
      if (mergeNumbers) {
        await addChiefMessage('you', text)
        const r = await proposals.requestMerge(mergeNumbers)
        await addChiefMessage(
          'note',
          r.ok
            ? `Drafted a merge for you to approve: ${r.proposal.payload}`
            : `I can't find pull request #${r.missing} among the ones I know about.`
        )
        return true
      }
      if (/\bwhile i was away\b|^\s*(?:brief me|morning brief)\b/i.test(text)) {
        await addChiefMessage('you', text)
        await brief()
        return true
      }
      const ticket = parseTicketRequest(text, named)
      if (ticket) {
        await addChiefMessage('you', text)
        const status = await getJiraStatus()
        if (!status.configured) {
          await addChiefMessage('note', 'Jira is not set up, so I cannot make a ticket.')
          return true
        }
        setTicketDraft({
          title: ticket.title,
          description: text,
          session: ticket.session,
          busy: false,
          error: null
        })
        return true
      }
      const { targets: mentioned, unknown } = parseMentions(text, named)
      if (unknown.length > 0) {
        setError(`No session matches @${unknown[0]}.`)
        return false
      }
      const item = replyTo
      const selected = item?.sessionId ? named.find((n) => n.sessionId === item.sessionId) : null
      const targets: ChiefTarget[] = mentioned.length > 0 ? mentioned : selected ? [selected] : []
      if (targets.length === 0) {
        setAsking(true)
        try {
          await askChief(text)
        } finally {
          setAsking(false)
        }
        return true
      }
      const body = mentioned.length > 0 ? messageBody(text) : text
      if (!body) {
        setError('Say what to tell them.')
        return false
      }
      const send: PendingSend = {
        text: body,
        targets,
        itemId: mentioned.length > 0 ? null : (item?.id ?? null)
      }
      if (targets.length > 1) {
        setPending(send)
        return true
      }
      await sendTo(send)
      select(null)
      setReplyOff(false)
      return true
    },
    [asking, named, replyTo, select, sendTo, proposals, brief]
  )

  const confirm = useCallback(async () => {
    if (!pending) return
    const p = pending
    setPending(null)
    await sendTo(p)
    select(null)
    setReplyOff(false)
  }, [pending, select, sendTo])

  const offerSuggestion = useCallback((m: ChiefMessage) => {
    if (!m.suggestion) return
    setPending({ text: m.suggestion.text, targets: m.suggestion.targets, itemId: null })
  }, [])

  const answerPrompt = useCallback(
    async (promptId: string, answer: PromptAnswer, itemId: string) => {
      const r = await window.api.invoke<{ ok: boolean; error: string | null }>(
        'prompts:answer',
        promptId,
        answer
      )
      setError(r.ok ? null : r.error)
      if (r.ok) markHandled([itemId])
    },
    [markHandled]
  )

  const ticketCreated = useCallback(
    async (issue: JiraIssue, skipped: string[]): Promise<void> => {
      const session = ticketDraft?.session ?? null
      if (session) await linkSessionToTicket(session.sessionId, issue.key)
      const text = `✓ Created ${issue.key}: ${issue.summary}${session ? `, linked to ${session.title}` : ''}${
        skipped.length ? `. Jira would not set: ${skipped.join(', ')}` : ''
      }`
      await addChiefMessage('note', text, [], { word: issue.key, url: issue.url })
      setTicketDraft(null)
    },
    [ticketDraft]
  )

  // The same defaults the New ticket form opens with: its last project, that
  // project's last type (else Task), Medium priority, assigned to you.
  const createTicket = useCallback(async (): Promise<void> => {
    if (!ticketDraft || ticketDraft.busy) return
    setTicketDraft({ ...ticketDraft, busy: true, error: null })
    const fail = (message: string): void =>
      setTicketDraft((d) => (d ? { ...d, busy: false, error: message } : d))
    const status = await getJiraStatus()
    const project = storedChoice<string>('backlog-create-project', status.projects[0] ?? '')
    if (!status.projects.includes(project) && !status.projects[0])
      return fail('No Jira project to make it in.')
    const inProject = status.projects.includes(project) ? project : status.projects[0]
    const [types, board] = await Promise.all([loadJiraIssueTypes(inProject), loadJiraBoard()])
    if (!types.ok) return fail(types.error)
    const remembered = storedChoice<Record<string, string>>('backlog-create-types', {})
    const type =
      types.value.find((t) => t.id === remembered[inProject]) ??
      types.value.find((t) => /^task$/i.test(t.name)) ??
      types.value.find((t) => t.name !== 'Epic') ??
      types.value[0]
    if (!type) return fail('No ticket type to use.')
    const priorities = board.ok ? board.value.priorities : []
    const made = await createJiraIssue({
      project: inProject,
      issueTypeId: type.id,
      summary: ticketDraft.title,
      descriptionWiki: ticketDraft.description,
      priority: priorities.includes('Medium') ? 'Medium' : (priorities[0] ?? null),
      parentKey: null,
      labels: [],
      sprintId: null,
      assignToMe: true,
      estimate: null
    })
    if (!made.ok) return fail(made.error)
    await ticketCreated(made.value.issue, made.value.skipped)
  }, [ticketDraft, ticketCreated])

  const canMerge = useCallback(
    (items: FeedItem[]) => items.length > 0 && items.every((i) => i.sessionId && i.url),
    []
  )

  const mergePrs = useCallback(
    async (items: FeedItem[]): Promise<void> => {
      setError(null)
      const merged: FeedItem[] = []
      const problems: string[] = []
      for (const it of items) {
        const name = it.prNumber ? `#${it.prNumber}` : it.title
        if (!it.sessionId || !it.url) {
          problems.push(`${name}: no session to merge it from`)
          continue
        }
        const st = await getPullRequestStatus(it.sessionId, it.url)
        if (!st.ok) {
          problems.push(`${name}: ${st.error}`)
          continue
        }
        if (!st.value.method || st.value.blocked) {
          problems.push(`${name}: ${st.value.blocked ?? 'this repo allows no merge method'}`)
          continue
        }
        const r = await mergePullRequest(it.sessionId, it.url, st.value.method, false)
        if (r.ok) merged.push(it)
        else problems.push(`${name}: ${r.error ?? 'merge failed'}`)
      }
      if (merged.length > 0) {
        markHandled(merged.flatMap((m) => m.ids))
        await addChiefMessage(
          'note',
          `✓ Merged ${plural(merged.length, 'pull request', 'pull requests')}`
        )
      }
      if (problems.length > 0) setError(`Could not merge ${problems.join('; ')}`)
    },
    [markHandled]
  )

  const coveredIds = new Set(proposals.live.flatMap((p) => p.covers))
  const waiting =
    proposals.live.length +
    proposals.inBrief.length +
    waitingOn(feed).filter((f) => !f.ids.some((id) => coveredIds.has(id))).length

  return {
    feed,
    now,
    // One count everywhere: proposals waiting on you, plus what else is waiting that no proposal covers.
    waiting: waiting,
    messages,
    timeline,
    prompts,
    named,
    selectedId,
    replyTo,
    select,
    pending,
    asking,
    error,
    submit,
    confirm,
    cancel: () => setPending(null),
    offerSuggestion,
    answerPrompt,
    markHandled,
    mergePrs,
    canMerge,
    proposals,
    brief,
    ticketDraft,
    createTicket,
    ticketCreated,
    dropTicket: () => setTicketDraft(null)
  }
}

/** What the panel needs from the app around it: opening things, and being open. */
export interface ChiefUi {
  chief: ChiefController
  /** Where the panel is: closed, a slide-in panel, or full screen. */
  mode: 'closed' | 'panel' | 'max'
  setMode: (mode: 'closed' | 'panel' | 'max') => void
  openSession: (item: FeedItem) => void
  /** Every session, so a title in the chief's words can link to it. */
  sessions: LiveSession[]
  /** Opens a session by its live key, closing the panel. */
  openSessionKey: (liveKey: string) => void
  /** The live session a feed message is about, if it is still running. */
  sessionFor: (item: FeedItem) => LiveSession | null
  /** A feed item's session opens on its branch; with no item, the review list. */
  openReview: (item?: FeedItem) => void
  /** Inbox rows not read yet, and a way to open the Inbox, which holds what the chief does not. */
  inboxUnread: number
  openInbox: () => void
}

export const ChiefContext = createContext<ChiefUi | null>(null)

export function useChiefUi(): ChiefUi {
  const ui = useContext(ChiefContext)
  if (!ui) throw new Error('ChiefPanel needs a ChiefContext above it')
  return ui
}

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`

export { mentionName }
