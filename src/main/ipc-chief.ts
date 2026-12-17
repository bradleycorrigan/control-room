import { BrowserWindow, ipcMain } from 'electron'
import { randomUUID } from 'node:crypto'
import { getState, mutate } from './store/store'
import { appendEvent } from './engine/eventLog'
import { ensureChief, chiefStatus, restartChief, sendToChief } from './engine/chiefAgent'
import {
  entryIds,
  findSent,
  followReply,
  retryDelivery,
  sendToSession
} from './engine/sessionDelivery'
import { addMessage, pruneDays, type ChiefMessage, type ChiefTarget } from './engine/chiefLogic'

const MAX_TEXT = 8000

function broadcast(): void {
  const chief = getState().chief ?? {}
  for (const win of BrowserWindow.getAllWindows()) win.webContents.send('chief:changed', chief)
}

export function append(message: ChiefMessage): ChiefMessage {
  mutate((d) => {
    d.chief = addMessage(d.chief ?? {}, message)
  })
  broadcast()
  return message
}

export const makeMessage = (over: Omit<ChiefMessage, 'id' | 'at'>): ChiefMessage => ({
  id: randomUUID(),
  at: Date.now(),
  ...over
})

/** Changes a message already in the thread (a delivery moving from sending to replied). */
export function patchMessage(id: string, patch: Partial<ChiefMessage>): void {
  mutate((d) => {
    for (const day of Object.keys(d.chief ?? {}))
      d.chief![day] = d.chief![day].map((m) => (m.id === id ? { ...m, ...patch } : m))
  })
  broadcast()
}

function targetsOf(v: unknown): ChiefTarget[] {
  if (!Array.isArray(v)) return []
  const known = new Map(getState().sessions.map((s) => [s.id, s.title]))
  return v
    .map((t) => (t as { sessionId?: unknown })?.sessionId)
    .filter((id): id is string => typeof id === 'string' && known.has(id))
    .map((sessionId) => ({ sessionId, title: known.get(sessionId) as string }))
}

/**
 * One question to the chief session. It is typed into the chief's own pane,
 * like anything typed in the Chief tab, and its reply is copied into the
 * thread when its turn ends. If the turn runs long, the thread says so and
 * the reply still lands when it comes.
 */
async function ask(question: string): Promise<ChiefMessage> {
  const before = entryIds(getState().chiefAgent?.claudeSessionId ?? null)
  const sent = await sendToChief(question)
  if (!sent.ok)
    return append(
      makeMessage({ role: 'chief', text: sent.error ?? 'The chief is not running.', failed: true })
    )
  const claudeId = getState().chiefAgent?.claudeSessionId ?? null
  const deadline = Date.now() + 15_000
  let found = findSent(claudeId, question, before)
  while (!found.entry && !found.queued && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 500))
    found = findSent(claudeId, question, before)
  }
  if (!found.entry)
    return append(
      makeMessage({
        role: 'chief',
        text: 'I typed it to the chief but it did not show up in its conversation.',
        failed: true
      })
    )
  const reply = await followReply({
    claudeId,
    afterId: found.entry.id,
    timeoutMs: 4 * 60_000,
    isWorking: async () => (await chiefStatus()).working
  })
  if (reply.text) return append(makeMessage({ role: 'chief', text: reply.text.slice(0, 20_000) }))
  return append(
    makeMessage({
      role: 'chief',
      text: 'The chief is still working on it. Its answer will be in the Chief tab.'
    })
  )
}

/** Your words land in the chat as a message, then the chief's answer follows. Also how an Ask card runs. */
export async function askChiefNow(
  question: unknown,
  actor: 'you' | 'chief' = 'you'
): Promise<ChiefMessage | null> {
  if (typeof question !== 'string' || !question.trim()) return null
  append(makeMessage({ role: 'you', text: question.slice(0, MAX_TEXT) }))
  appendEvent({ type: 'you.asked_chief', actor, detail: question.trim() })
  return ask(question.trim().slice(0, MAX_TEXT))
}

/** The chief's handlers. Registered from registerIpcHandlers (ipc.ts). */
export function registerChiefIpc(): void {
  ipcMain.handle('chief:get', (): Record<string, ChiefMessage[]> => {
    const kept = pruneDays(getState().chief ?? {}, Date.now())
    return kept
  })

  // A message you wrote, or a note ("Sent to ...").
  ipcMain.handle(
    'chief:append',
    (_evt, role: unknown, text: unknown, targets: unknown, link: unknown) => {
      if ((role !== 'you' && role !== 'note') || typeof text !== 'string' || !text.trim())
        return null
      const t = targetsOf(targets)
      const l = link as { word?: unknown; url?: unknown } | null
      const linked =
        l &&
        typeof l.word === 'string' &&
        typeof l.url === 'string' &&
        /^https:\/\//.test(l.url) &&
        text.includes(l.word)
          ? { word: l.word, url: l.url }
          : null
      return append(
        makeMessage({
          role,
          text: text.slice(0, MAX_TEXT),
          ...(t.length ? { targets: t } : {}),
          ...(linked ? { link: linked } : {})
        })
      )
    }
  )

  // A question for the chief session. Records it, then the answer.
  ipcMain.handle('chief:ask', (_evt, question: unknown) => askChiefNow(question))

  ipcMain.handle('chief:status', () => chiefStatus())
  ipcMain.handle('chief:start', () => ensureChief())
  ipcMain.handle('chief:restart', () => restartChief())
  // Earlier days' chief sessions, newest first, to read back.
  ipcMain.handle('chief:previousDays', () =>
    [...(getState().chiefAgent?.previous ?? [])]
      .reverse()
      .map((p) => ({ day: p.day, claudeSessionId: p.claudeSessionId }))
  )

  // A message to a session, with delivery states shown in the thread.
  ipcMain.handle('delivery:send', async (_evt, sessionId: unknown, text: unknown) => {
    if (typeof sessionId !== 'string' || typeof text !== 'string' || !text.trim()) return null
    return sendToSession(sessionId, text.trim().slice(0, MAX_TEXT))
  })
  // Removes a session's thread from the conversation (for a session that no longer exists).
  ipcMain.handle('delivery:dismissThread', (_evt, sessionId: unknown) => {
    if (typeof sessionId !== 'string') return false
    mutate((d) => {
      for (const day of Object.keys(d.chief ?? {}))
        d.chief![day] = d.chief![day].filter((m) => m.delivery?.sessionId !== sessionId)
    })
    broadcast()
    return true
  })
  ipcMain.handle('delivery:retry', (_evt, messageId: unknown) =>
    typeof messageId === 'string' ? retryDelivery(messageId) : null
  )
}
