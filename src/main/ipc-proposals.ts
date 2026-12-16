import { BrowserWindow, ipcMain } from 'electron'
import { tmpdir } from 'node:os'
import { randomUUID } from 'node:crypto'
import { getState, mutate } from './store/store'
import { log } from './log'
import { run } from './exec/run'
import { resolveClaudeBinary } from './exec/claude'
import { headlessHaikuArgs } from './exec/ticketDraft'
import { lastAssistantMessage } from './exec/handoffNote'
import { inboxView } from './engine/inbox'
import { dayKey } from './days'
import { addMessage, feedFromInbox, type ChiefMessage } from './engine/chiefLogic'
import {
  DRAFT_SYSTEM_PROMPT,
  draftPrompt,
  isLive,
  keyOf,
  mergeOffers,
  orderPrs,
  parseDrafts,
  type DraftEntry,
  type Proposal,
  type ProposalAction,
  type ProposalCandidate,
  type ProposalPr,
  type ProposalState
} from './engine/proposals'

const ACTIONS: ProposalAction[] = [
  'reply',
  'fix',
  'ship',
  'merge',
  'clean-up',
  'start',
  'nudge',
  'send',
  'close',
  'ticket'
]
const DOTS = ['needs_attention', 'errored', 'ready', 'done', 'idle', 'working']

const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.slice(0, max) : '')
const strings = (v: unknown, max = 200): string[] =>
  Array.isArray(v)
    ? v
        .filter((x): x is string => typeof x === 'string')
        .map((x) => x.slice(0, 300))
        .slice(0, max)
    : []

function list(): Proposal[] {
  return getState().proposals ?? []
}

function broadcast(): void {
  const all = list()
  for (const win of BrowserWindow.getAllWindows()) win.webContents.send('proposals:changed', all)
}

function save(next: Proposal[]): void {
  mutate((d) => {
    d.proposals = next
  })
  broadcast()
}

/** A candidate from the renderer, checked: known sessions only, text clipped. Null when it is not one. */
function clean(raw: unknown, now: number): ProposalCandidate | null {
  const c = raw as Partial<ProposalCandidate> | null
  if (!c || typeof c !== 'object') return null
  if (!ACTIONS.includes(c.action as ProposalAction)) return null
  const known = new Set(
    getState()
      .sessions.filter((s) => !s.deletedAt)
      .map((s) => s.id)
  )
  const sessionId = typeof c.sessionId === 'string' && known.has(c.sessionId) ? c.sessionId : null
  if (c.action !== 'start' && c.action !== 'ticket' && !sessionId) return null
  const prs: ProposalPr[] | undefined = Array.isArray(c.prs)
    ? c.prs
        .filter(
          (p): p is ProposalPr =>
            Boolean(p) &&
            typeof p.url === 'string' &&
            /^https:\/\/github\.com\//.test(p.url) &&
            typeof p.sessionId === 'string' &&
            known.has(p.sessionId)
        )
        .map((p) => ({
          number: typeof p.number === 'number' ? p.number : null,
          url: p.url,
          sessionId: p.sessionId,
          title: str(p.title, 120),
          at: typeof p.at === 'number' ? Math.min(p.at, now) : now
        }))
    : undefined
  if (c.action === 'merge' && (!prs || prs.length === 0)) return null
  const target = str(c.target, 2000)
  if (!target) return null
  return {
    action: c.action as ProposalAction,
    target,
    sessionId,
    title: str(c.title, 120),
    dot: (DOTS.includes(String(c.dot)) ? c.dot : 'idle') as ProposalCandidate['dot'],
    what: str(c.what, 300),
    payload: str(c.payload, 2000),
    reason: str(c.reason, 200),
    ...(prs ? { prs } : {}),
    ...(Array.isArray(c.options) && c.options.length ? { options: strings(c.options, 10) } : {}),
    ...(Array.isArray(c.files)
      ? { files: strings(c.files), skippedFiles: strings(c.skippedFiles) }
      : {}),
    ...(typeof c.projectId === 'string' ? { projectId: c.projectId } : {}),
    ...(typeof c.lineId === 'string' ? { lineId: c.lineId } : {}),
    covers: strings(c.covers),
    createdAt: typeof c.createdAt === 'number' ? Math.min(c.createdAt, now) : now,
    ...(c.manual ? { manual: true } : {}),
    ...(c.inBrief ? { inBrief: true } : {})
  }
}

/** Merges land in the order the sessions' own words say, else the oldest approval first. */
function ordered(c: ProposalCandidate): ProposalCandidate {
  if (c.action !== 'merge' || !c.prs || c.prs.length < 2 || c.manual) return c
  const sessions = getState().sessions
  const texts = [...new Set(c.prs.map((p) => p.sessionId))]
    .map((id) => lastAssistantMessage(sessions.find((s) => s.id === id)?.claudeSessionId ?? null))
    .filter((t): t is string => Boolean(t))
  const prs = orderPrs(c.prs, texts)
  const names = prs.map((p) => (p.number !== null ? `#${p.number}` : p.title))
  return {
    ...c,
    prs,
    payload: `Merge ${names.join(', then ')}. Each lands before the next starts.`,
    reason: texts.some((t) => /\b(then|before|first|after)\b|->|→/i.test(t))
      ? 'Order taken from what the session said.'
      : c.reason
  }
}

// ---- the model's drafts -----------------------------------------------------

const haikuBin = async (): Promise<string | null> =>
  process.env.CR_HAIKU_BIN ?? (process.env.CR_SESSIONS_DIR ? null : await resolveClaudeBinary())

let drafting = false

/** Asks the model for wording for every proposal still in template words. One call; the templates stand when it fails. */
async function draftTemplates(): Promise<void> {
  if (drafting) return
  const todo = list().filter(
    (p) => p.drafted === 'template' && isLive(p) && p.action !== 'merge' && p.action !== 'clean-up'
  )
  if (todo.length === 0) return
  drafting = true
  try {
    const bin = await haikuBin()
    if (!bin) return
    const state = getState()
    const entries: DraftEntry[] = todo.slice(0, 12).map((p) => {
      const record = state.sessions.find((s) => s.id === p.sessionId)
      return {
        id: p.id,
        action: p.action,
        session: p.title,
        what: p.what,
        template: p.payload,
        lastReply: lastAssistantMessage(record?.claudeSessionId ?? null),
        options: p.options ?? []
      }
    })
    const notes = state.days?.[dayKey(new Date())]?.notes ?? ''
    const started = Date.now()
    const res = await run(
      bin,
      headlessHaikuArgs(draftPrompt(entries, notes.slice(0, 1500)), DRAFT_SYSTEM_PROMPT),
      {
        cwd: tmpdir(),
        timeoutMs: 60_000
      }
    )
    let result = ''
    try {
      const outer = JSON.parse(res.stdout.trim()) as { is_error?: boolean; result?: string }
      if (!outer.is_error) result = String(outer.result ?? '')
    } catch {
      result = ''
    }
    const drafts = parseDrafts(result)
    log[drafts.size ? 'info' : 'warn']('chief proposals drafted', {
      ms: Date.now() - started,
      asked: entries.length,
      got: drafts.size
    })
    if (drafts.size === 0) return
    // Re-read: you may have edited or handled one while the model worked.
    const next = list().map((p) => {
      const d = drafts.get(p.id)
      if (!d || p.drafted !== 'template' || !isLive(p)) return p
      return { ...p, payload: d.payload, reason: d.reason || p.reason, drafted: 'model' as const }
    })
    save(next)
  } catch (err) {
    log.warn('chief proposals: drafting failed', { error: String(err) })
  } finally {
    drafting = false
  }
}

// ---- the brief --------------------------------------------------------------

const ORDER: ProposalAction[] = [
  'reply',
  'send',
  'fix',
  'merge',
  'ship',
  'clean-up',
  'close',
  'nudge',
  'ticket',
  'start'
]

function projectFor(text: string): string | null {
  const { projects, sessions } = getState()
  const lower = text.toLowerCase()
  const named = projects.find((p) => lower.includes(p.name.toLowerCase()))
  if (named) return named.id
  const recent = [...sessions]
    .filter((s) => !s.deletedAt)
    .sort((a, b) => b.createdAt - a.createdAt)[0]
  return recent?.projectId ?? projects[0]?.id ?? null
}

/** Today's lines with no session become start proposals, shown only in the brief. */
function startCandidates(now: number): ProposalCandidate[] {
  const day = getState().days?.[dayKey(new Date(now))]
  if (!day) return []
  const out: ProposalCandidate[] = []
  for (const line of day.lines) {
    if (line.done || line.sessionIds.length > 0 || !line.text.trim()) continue
    const projectId = projectFor(line.text)
    if (!projectId) continue
    const project = getState().projects.find((p) => p.id === projectId)
    out.push({
      action: 'start',
      target: line.id,
      sessionId: null,
      title: line.text.trim().slice(0, 120),
      dot: 'idle',
      what: 'on your Today list',
      payload: line.text.trim(),
      reason: `No session yet. Starts in ${project?.name ?? 'your project'}.`,
      projectId,
      lineId: line.id,
      covers: [],
      createdAt: line.createdAt <= now ? line.createdAt : now,
      inBrief: true
    })
  }
  return out
}

function appendMessage(message: ChiefMessage): ChiefMessage {
  mutate((d) => {
    d.chief = addMessage(d.chief ?? {}, message)
  })
  for (const win of BrowserWindow.getAllWindows())
    win.webContents.send('chief:changed', getState().chief ?? {})
  return message
}

/**
 * A brief: what happened since you last looked, then a plan of every proposal
 * waiting plus a start for each Today line with no session. Nothing in it runs
 * until you tick and press "Do the N ticked".
 */
function makeBrief(kind: 'morning' | 'away'): ChiefMessage {
  const now = Date.now()
  const view = inboxView()
  const since = view.awaySince ?? now - 16 * 3_600_000
  const feed = feedFromInbox(
    view.items.filter((i) => i.at >= since),
    { changedFiles: {} },
    { questions: true, errors: true, ready: true, finished: true }
  )
  const lines = feed
    .slice(0, 5)
    .map((f) => (f.kind === 'pr' ? f.detail : `${f.title}: ${f.detail}`).replace(/\s+/g, ' '))
  if (feed.length > 5) lines.push(`And ${feed.length - 5} more.`)

  const starts = startCandidates(now)
  if (starts.length > 0) save(mergeOffers(list(), starts, now, ['start']))
  const plan = list()
    .filter(isLive)
    .sort((a, b) => ORDER.indexOf(a.action) - ORDER.indexOf(b.action) || a.createdAt - b.createdAt)
    .map((p) => p.id)
  return appendMessage({
    id: randomUUID(),
    at: now,
    role: 'chief',
    text: kind === 'morning' ? 'Morning brief' : 'Brief',
    brief: { kind, lines, plan }
  })
}

// ---- handlers ---------------------------------------------------------------

const PATCH_STATES: ProposalState[] = ['open', 'sent', 'skipped', 'failed']

/**
 * A proposal that stays until it is handled: one you typed, or one the chief
 * session drafted through its tools. A live one for the same target and
 * action is updated with the new wording rather than doubled.
 */
export function addManualProposal(raw: unknown, drafted: 'you' | 'model' = 'you'): Proposal | null {
  const now = Date.now()
  const c = clean(raw, now)
  if (!c) return null
  const manual = { ...c, manual: true, createdAt: now }
  const dup = list().find((p) => isLive(p) && keyOf(p) === keyOf(manual))
  if (dup) {
    if (drafted === 'model') {
      save(
        list().map((p) =>
          p.id === dup.id
            ? {
                ...p,
                payload: manual.payload,
                reason: manual.reason,
                what: manual.what,
                manual: true
              }
            : p
        )
      )
    }
    return list().find((p) => p.id === dup.id) ?? dup
  }
  const next = mergeOffers(list(), [manual], now)
  const made = next.find((p) => isLive(p) && keyOf(p) === keyOf(manual)) ?? null
  save(
    drafted === 'model' && made
      ? next.map((p) => (p.id === made.id ? { ...p, drafted: 'model' as const } : p))
      : next
  )
  return list().find((p) => p.id === made?.id) ?? made
}

export function registerProposalsIpc(): void {
  ipcMain.handle('proposals:list', (): Proposal[] => list())

  // The renderer says what could be proposed now. Nothing runs.
  ipcMain.handle('proposals:offer', (_evt, raw: unknown, scopeRaw: unknown): Proposal[] => {
    if (getState().settings?.chiefProposals === false) return list()
    const now = Date.now()
    const candidates = (Array.isArray(raw) ? raw : [])
      .map((c) => clean(c, now))
      .filter((c): c is ProposalCandidate => c !== null)
      .map(ordered)
    const scope = Array.isArray(scopeRaw)
      ? scopeRaw.filter((a): a is ProposalAction => ACTIONS.includes(a as ProposalAction))
      : undefined
    const before = list()
    const next = mergeOffers(before, candidates, now, scope)
    if (JSON.stringify(next) !== JSON.stringify(before)) {
      save(next)
      void draftTemplates()
    }
    return next
  })

  // An instruction you typed ("merge 552 and 641"): a proposal that stays until you act.
  ipcMain.handle('proposals:add', (_evt, raw: unknown): Proposal | null => addManualProposal(raw))

  ipcMain.handle('proposals:edit', (_evt, id: unknown, payload: unknown): boolean => {
    const text = str(payload, 2000).trim()
    if (typeof id !== 'string' || !text) return false
    const target = list().find((p) => p.id === id)
    if (!target || !isLive(target)) return false
    save(list().map((p) => (p.id === id ? { ...p, payload: text, drafted: 'you' as const } : p)))
    return true
  })

  // What happened after you tapped: sent, skipped, failed, or back to open (Undo on a skip).
  ipcMain.handle('proposals:set', (_evt, id: unknown, patch: unknown): boolean => {
    const p = patch as Record<string, unknown> | null
    if (typeof id !== 'string' || !p || !list().some((x) => x.id === id)) return false
    const state = PATCH_STATES.includes(p.state as ProposalState)
      ? (p.state as ProposalState)
      : null
    save(
      list().map((x) => {
        if (x.id !== id) return x
        const next: Proposal = { ...x }
        if (state) {
          next.state = state
          if (state === 'open') delete next.handledAt
          else next.handledAt = Date.now()
          if (state === 'open') delete next.result
        }
        if (typeof p.result === 'string') next.result = p.result.slice(0, 300)
        if (typeof p.sentPayload === 'string') next.sentPayload = p.sentPayload.slice(0, 2000)
        if (typeof p.sentTo === 'string') next.sentTo = p.sentTo.slice(0, 300)
        if (typeof p.startedSessionId === 'string') next.startedSessionId = p.startedSessionId
        if (p.undone === true) next.undone = true
        return next
      })
    )
    return true
  })

  // A brief, now: what happened and a plan to tick.
  ipcMain.handle('proposals:brief', (_evt, kind: unknown): ChiefMessage =>
    makeBrief(kind === 'morning' ? 'morning' : 'away')
  )
}
