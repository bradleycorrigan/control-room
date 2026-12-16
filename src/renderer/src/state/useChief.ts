import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import {
  addChiefMessage,
  askChief,
  continueWithSession,
  getAppSettings,
  getChiefDays,
  onChiefChanged,
  onSettingsChanged
} from '../api'
import {
  chiefKinds,
  feedFromInbox,
  flatMessages,
  mentionName,
  messageBody,
  mergeTimeline,
  parseMentions,
  waitingOn,
  type ChiefKinds,
  type ChiefMessage,
  type ChiefTarget,
  type FeedItem,
  type NamedSession,
  type Timeline
} from '../../../main/engine/chiefLogic'
import type { PendingPrompt, PromptAnswer } from '../../../main/engine/prompts'
import type { LiveSession } from '../../../main/store/types'
import type { InboxController } from './useInbox'
import type { ReviewQueue } from './useReviewQueue'

/** A send waiting for your yes: the exact words and where they go. */
export interface PendingSend {
  text: string
  targets: ChiefTarget[]
  /** The feed item it answers, read once it is sent. */
  itemId: string | null
}

export interface ChiefController {
  feed: FeedItem[]
  /** Feed messages not handled yet: the count on the title bar. */
  waiting: number
  messages: ChiefMessage[]
  timeline: Timeline[]
  prompts: PendingPrompt[]
  /** Sessions you can name with @ or send to. */
  named: NamedSession[]
  selectedId: string | null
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
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [pending, setPending] = useState<PendingSend | null>(null)
  const [asking, setAsking] = useState(false)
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

  const changedFiles = useMemo(
    () => Object.fromEntries(review.groups.map((g) => [g.sessionId, g.files.length])),
    [review.groups]
  )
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

  const markHandled = inbox.read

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
      const { targets: mentioned, unknown } = parseMentions(text, named)
      if (unknown.length > 0) {
        setError(`No session matches @${unknown[0]}.`)
        return false
      }
      const item = feed.find((f) => f.id === selectedId) ?? null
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
      setSelectedId(null)
      return true
    },
    [asking, feed, named, selectedId, sendTo]
  )

  const confirm = useCallback(async () => {
    if (!pending) return
    const p = pending
    setPending(null)
    await sendTo(p)
    setSelectedId(null)
  }, [pending, sendTo])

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

  return {
    feed,
    waiting: waitingOn(feed).length,
    messages,
    timeline,
    prompts,
    named,
    selectedId,
    select: setSelectedId,
    pending,
    asking,
    error,
    submit,
    confirm,
    cancel: () => setPending(null),
    offerSuggestion,
    answerPrompt,
    markHandled
  }
}

/** What the panel needs from the app around it: opening things, and being open. */
export interface ChiefUi {
  chief: ChiefController
  /** Where the panel is: closed, a slide-in panel, or full screen. */
  mode: 'closed' | 'panel' | 'max'
  setMode: (mode: 'closed' | 'panel' | 'max') => void
  openSession: (item: FeedItem) => void
  /** The live session a feed message is about, if it is still running. */
  sessionFor: (item: FeedItem) => LiveSession | null
  openReview: () => void
}

export const ChiefContext = createContext<ChiefUi | null>(null)

export function useChiefUi(): ChiefUi {
  const ui = useContext(ChiefContext)
  if (!ui) throw new Error('ChiefPanel needs a ChiefContext above it')
  return ui
}

export { mentionName }
