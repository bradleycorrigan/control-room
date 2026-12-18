// What the app tells the chief session as it happens. Not everything: only
// sessions the chief was asked to watch (its `watch` tool), and things that
// need the person (a question, a failure, a pull request ready to merge or
// failing). Notes are batched: at most one every minute.

import { randomUUID } from 'node:crypto'
import { getState, mutate } from '../store/store'
import { log } from '../log'
import { deliverPrompt } from '../exec/tmux'
import { setInboxListener } from './inbox'
import { chiefStatus } from './chiefAgent'
import { appendEvent } from './eventLog'
import type { InboxItem } from './inboxEvents'
import type { ChiefWatch } from '../store/types'

const BATCH_MS = 60_000
const SETTLE_MS = 2_000

let pending: string[] = []
let timer: NodeJS.Timeout | null = null
let lastSentAt = 0
/** Something other than a note about the chief's own cards is waiting: only that rides the one-a-minute limit. */
let eventsPending = false

const EVENT_OF: Record<string, ChiefWatch['event'] | undefined> = {
  question: 'asked',
  failed: 'errored',
  finished: 'finished',
  pr: 'pr'
}

/** Does this row need the person, whether or not anyone watches it? */
function needsPerson(i: InboxItem): boolean {
  if (i.kind === 'question' || i.kind === 'failed') return true
  if (i.kind === 'pr') return /fail|approved|merged|changes requested/i.test(i.detail)
  return false
}

export function noteFor(i: InboxItem): string {
  const what =
    i.kind === 'question'
      ? `asked: ${i.detail}`
      : i.kind === 'failed'
        ? `failed: ${i.detail}`
        : i.kind === 'finished'
          ? `finished: ${i.detail}`
          : `${i.prNumber ? `#${i.prNumber} ` : ''}${i.detail}`
  const line = `"${i.title}" ${what}`.replace(/\s+/g, ' ').slice(0, 300)
  // The id lets the chief look the session up, and the chat link the line to it.
  return i.sessionId ? `${line} (session id ${i.sessionId})` : line
}

export async function flushChiefEvents(): Promise<void> {
  timer = null
  if (pending.length === 0) return
  const status = await chiefStatus()
  if (status.state !== 'running' || !status.paneId) {
    pending = []
    return
  }
  const lines = pending
  pending = []
  if (eventsPending) lastSentAt = Date.now()
  eventsPending = false
  const text = `[Control Room] ${lines.length === 1 ? 'Something happened' : `${lines.length} things happened`}:\n${lines.map((l) => `- ${l}`).join('\n')}`
  const r = await deliverPrompt(status.paneId, text)
  log[r.ok ? 'info' : 'warn']('chief: event note', { count: lines.length, ok: r.ok })
}

function schedule(): void {
  if (timer) return
  const wait = eventsPending ? Math.max(SETTLE_MS, lastSentAt + BATCH_MS - Date.now()) : SETTLE_MS
  timer = setTimeout(() => void flushChiefEvents(), wait)
}

export function onNewRows(items: InboxItem[]): void {
  const agent = getState().chiefAgent
  if (!agent) return
  for (const i of items) {
    if (i.read || i.cleared) continue
    const event = EVENT_OF[i.kind]
    if (!event) continue
    const watch = agent.watches.find(
      (w) => w.event === event && i.sessionId !== null && w.sessionId === i.sessionId
    )
    if (!watch && !needsPerson(i)) continue
    if (watch)
      mutate((d) => {
        if (d.chiefAgent)
          d.chiefAgent.watches = d.chiefAgent.watches.filter((w) => w.id !== watch.id)
      })
    pending.push(noteFor(i))
    eventsPending = true
  }
  if (pending.length > 0) schedule()
}

export function startChiefEvents(): void {
  setInboxListener(onNewRows)
}

/** Watches a session for these events, replacing any the chief already had for it. The `watch` tool and a start with report_back both use it. */
export function addWatches(sessionId: string, title: string, events: ChiefWatch['event'][]): void {
  mutate((d) => {
    const agent = d.chiefAgent
    if (!agent) return
    agent.watches = [
      ...agent.watches.filter((w) => !(w.sessionId === sessionId && events.includes(w.event))),
      ...events.map((event) => ({
        id: randomUUID(),
        sessionId,
        title,
        event,
        createdAt: Date.now()
      }))
    ]
  })
}

/** Tells the chief something that happened to a card it made, in the next batched note. */
export function noteChief(line: string): void {
  const text = line.replace(/\s+/g, ' ').slice(0, 300)
  pending.push(text)
  appendEvent({ type: 'chief.note', actor: 'app', detail: text })
  schedule()
}
