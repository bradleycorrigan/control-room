// Telling a session something, with proof. The old path answered "sent" the
// moment it started waiting for a prompt to appear, then gave up silently if
// the screen never looked like one (a footer under the input box was enough),
// so "Sent to X" could be on screen with nothing in X. This one types the
// message, then looks for it in the session's own transcript, and reports
// each step: sending, delivered (seen there), replied, or why not.

import { getState } from '../store/store'
import { log } from '../log'
import { readChat } from '../exec/chatTranscript'
import { forgetTranscriptMiss } from '../exec/transcripts'
import { deliverPrompt, listPanes } from '../exec/tmux'
import { liveSessionsSnapshot } from './inbox'
import { listPrompts } from './prompts'
import { append, makeMessage, patchMessage } from '../ipc-chief'
import type { Delivery, ChiefMessage } from './chiefLogic'
import type { ChatEntry } from '../exec/chatTranscript'

const SHELLS = new Set(['zsh', 'bash', 'fish', 'sh', '-zsh', '-bash', 'login'])
const SEEN_WITHIN_MS = 12_000
const REPLY_WITHIN_MS = 15 * 60_000

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
const norm = (s: string): string => s.replace(/\s+/g, ' ').trim()

/** The user entry carrying this text, if it is new since `known`. */
export function findSent(
  claudeId: string | null,
  sent: string,
  known: Set<string>
): { entry: Extract<ChatEntry, { kind: 'user' }> | null; queued: boolean; readable: boolean } {
  if (claudeId) forgetTranscriptMiss(claudeId)
  const chat = readChat(claudeId)
  if (!chat?.entries) return { entry: null, queued: false, readable: false }
  const key = norm(sent).slice(0, 60)
  const entry = chat.entries.find(
    (e): e is Extract<ChatEntry, { kind: 'user' }> =>
      e.kind === 'user' && !known.has(e.id) && norm(e.text).includes(key)
  )
  const queued = (chat.queued ?? []).some((q) => norm(q.text).includes(key))
  return { entry: entry ?? null, queued, readable: true }
}

export const entryIds = (claudeId: string | null): Set<string> =>
  new Set(readChat(claudeId)?.entries?.map((e) => e.id) ?? [])

/**
 * What came after a message: the text Claude said since, and whether it is
 * still going. Polls until it stops (two quiet looks in a row) or time runs out.
 */
export async function followReply(opts: {
  claudeId: string | null
  afterId: string
  isWorking: () => Promise<boolean>
  timeoutMs: number
}): Promise<{ text: string | null; done: boolean }> {
  const deadline = Date.now() + opts.timeoutMs
  let quiet = 0
  let text: string | null = null
  while (Date.now() < deadline) {
    await sleep(1000)
    if (opts.claudeId) forgetTranscriptMiss(opts.claudeId)
    const entries = readChat(opts.claudeId)?.entries ?? []
    const at = entries.findIndex((e) => e.id === opts.afterId)
    const said = entries
      .slice(at + 1)
      .filter((e): e is Extract<ChatEntry, { kind: 'assistant' }> => e.kind === 'assistant')
    text = said.length ? said.map((e) => e.text).join('\n\n') : null
    quiet = (await opts.isWorking()) ? 0 : quiet + 1
    if (text && quiet >= 2) return { text, done: true }
  }
  return { text, done: false }
}

function patch(messageId: string, d: Delivery): void {
  patchMessage(messageId, { delivery: d })
}

/**
 * Sends `text` to a session. The thread message appears at once as "sending"
 * and is updated in place. Resolves when the message is delivered or has
 * failed; the reply is followed after that, in the background.
 */
export async function sendToSession(
  sessionId: string,
  text: string,
  existing?: ChiefMessage
): Promise<Delivery> {
  const record = getState().sessions.find((s) => s.id === sessionId)
  let d: Delivery = {
    id:
      existing?.delivery?.id ??
      `d-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    sessionId,
    title: record?.title ?? 'session',
    text,
    state: 'sending'
  }
  const message =
    existing ??
    append(
      makeMessage({
        role: 'you',
        text,
        targets: record ? [{ sessionId, title: record.title }] : [],
        delivery: d
      })
    )
  const fail = (reason: string, canResume = false): Delivery => {
    d = { ...d, state: 'failed', reason, canResume }
    patch(message.id, d)
    log.warn('delivery: failed', { reason })
    return d
  }
  patch(message.id, d)

  if (!record || record.deletedAt) return fail('That session was deleted.')
  const live = liveSessionsSnapshot().find((l) => l.record?.id === sessionId)
  const status = live?.status ?? 'stopped'
  if (status === 'external')
    return fail('It runs in a terminal Control Room did not start, so there is nowhere to type.')
  if (!live || ['stopped', 'missing', 'shell', 'unknown'].includes(status) || !live.tmux)
    return fail('Its Claude is not running.', true)
  // A question or permission box is open: typed words would land in it, not in the conversation.
  if (listPrompts().some((x) => x.claudeSessionId && x.claudeSessionId === live.claudeSessionId))
    return fail('It has a question open. Answer that one (the card offers its choices).')
  const pane = (await listPanes()).find((p) => p.paneId === live.tmux?.paneId)
  if (!pane) return fail('Its terminal window is gone.', true)
  if (SHELLS.has(pane.paneCommand)) return fail('Claude has exited in its terminal.', true)

  const claudeId = live.claudeSessionId ?? record.claudeSessionId
  const known = entryIds(claudeId)
  const typed = await deliverPrompt(pane.paneId, text)
  if (!typed.ok) return fail(typed.error ?? 'The terminal did not take it.')

  const until = Date.now() + SEEN_WITHIN_MS
  let found = findSent(claudeId, text, known)
  while (!found.entry && !found.queued && Date.now() < until) {
    await sleep(500)
    found = findSent(claudeId, text, known)
  }
  if (!found.entry && !found.queued)
    return fail(
      found.readable
        ? 'It was typed into the terminal but never showed up in its conversation.'
        : 'I could not read its conversation to confirm it arrived.'
    )
  d = { ...d, state: 'delivered' }
  patch(message.id, d)

  // The reply, in the background: it lands in the same thread.
  void (async () => {
    let afterId = found.entry?.id ?? null
    // A queued message becomes an entry once Claude takes it in.
    for (let i = 0; !afterId && i < 120; i++) {
      await sleep(2000)
      afterId = findSent(claudeId, text, known).entry?.id ?? null
    }
    if (!afterId) return
    const reply = await followReply({
      claudeId,
      afterId,
      timeoutMs: REPLY_WITHIN_MS,
      isWorking: async () =>
        liveSessionsSnapshot().find((l) => l.record?.id === sessionId)?.status === 'working'
    })
    if (reply.text) {
      d = { ...d, state: 'replied', reply: reply.text.slice(0, 6000) }
      patch(message.id, d)
    }
  })()
  return d
}

/** Tries a failed send again (after Resume brought the session back). */
export async function retryDelivery(messageId: string): Promise<Delivery | null> {
  const all = Object.values(getState().chief ?? {}).flat()
  const message = all.find((m) => m.id === messageId)
  const d = message?.delivery
  if (!message || !d || d.state !== 'failed') return null
  // Resume takes a few seconds to show a running terminal.
  for (let i = 0; i < 30; i++) {
    const live = liveSessionsSnapshot().find((l) => l.record?.id === d.sessionId)
    if (live?.tmux && live.status !== 'stopped') break
    await sleep(1000)
  }
  // Claude needs a moment after it starts before it takes a message.
  await sleep(4000)
  return sendToSession(d.sessionId, d.text, message)
}
