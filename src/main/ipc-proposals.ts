import { BrowserWindow, ipcMain } from 'electron'
import { tmpdir } from 'node:os'
import { randomUUID } from 'node:crypto'
import { getState, mutate } from './store/store'
import { log } from './log'
import { run } from './exec/run'
import { resolveClaudeBinary } from './exec/claude'
import { headlessHaikuArgs } from './exec/ticketDraft'
import { lastAssistantMessage } from './exec/handoffNote'
import { sessionTicketLinks } from './exec/jira'
import { inboxView } from './engine/inbox'
import { dayKey, type DayLine } from './days'
import { addWatches, noteChief } from './engine/chiefEvents'
import {
  appendEvent,
  eventsSince,
  handledAcrossDays,
  inboxItemsFromEvents,
  readDay,
  type EventActor,
  type EventType
} from './engine/eventLog'
import { runProposal, undoProposal } from './engine/actionRunner'
import { isPlanKind, planKind, type PlanKind } from './engine/planKind'
import { addMessage, feedFromInbox, type ChiefMessage } from './engine/chiefLogic'
import {
  DRAFT_SYSTEM_PROMPT,
  draftPrompt,
  handledRecord,
  isLive,
  keyOf,
  mergeOffers,
  orderPrs,
  parseDrafts,
  staleLineProposals,
  type Brief,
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
  'ask',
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

export function listProposals(): Proposal[] {
  return list()
}

function list(): Proposal[] {
  return getState().proposals ?? []
}

function broadcast(): void {
  const all = list()
  for (const win of BrowserWindow.getAllWindows()) win.webContents.send('proposals:changed', all)
}

function save(next: Proposal[]): void {
  const known = new Set(list().map((p) => p.id))
  mutate((d) => {
    d.proposals = next
  })
  for (const p of next) if (!known.has(p.id)) logMade(p)
  broadcast()
}

/** A new card goes in the event log once, when it first appears in the list. */
function logMade(p: Proposal): void {
  appendEvent({
    type: 'proposal.made',
    actor: p.byChief || p.drafted === 'model' ? 'chief' : p.manual ? 'you' : 'app',
    proposalId: p.id,
    ...(p.sessionId ? { sessionId: p.sessionId } : {}),
    title: p.title,
    detail: p.what,
    data: { action: p.action, ...(p.asked ? { asked: true } : {}), reason: p.reason.slice(0, 200) }
  })
}

/** What a change to a card means for the log: ran, failed, skipped, undone, or back to open. */
function logHandledEvent(
  before: Proposal | undefined,
  after: Proposal | undefined,
  actor?: EventActor
): void {
  if (!before || !after) return
  let type: EventType | null = null
  if (after.state === 'open') type = before.state !== 'open' ? 'proposal.reopened' : null
  else {
    const was = handledRecord(before)
    const rec = handledRecord(after)
    // A retry that fails the same way still counts: you pressed it, so log it.
    const retried = before.running === true && after.state === 'failed'
    if (rec && (retried || !was || was.state !== rec.state || was.line !== rec.line)) {
      type = after.undone
        ? 'proposal.undone'
        : after.state === 'failed'
          ? 'proposal.failed'
          : after.state === 'skipped'
            ? 'proposal.skipped'
            : 'proposal.ran'
    }
  }
  if (!type) return
  const rec = handledRecord(after)
  const sessionId = after.startedSessionId ?? after.sessionId ?? after.prs?.[0]?.sessionId
  appendEvent({
    type,
    actor: actor ?? (after.asked ? 'chief' : 'you'),
    proposalId: after.id,
    ...(sessionId ? { sessionId } : {}),
    title: after.title,
    data: {
      action: after.action,
      line: rec?.line ?? '',
      ...(after.asked ? { asked: true } : {}),
      ...(after.result ? { result: after.result.slice(0, 200) } : {}),
      ...(after.state === 'failed' ? { label: (rec?.line ?? '').slice(0, 120) } : {})
    }
  })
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
  if (c.action !== 'start' && c.action !== 'ticket' && c.action !== 'ask' && !sessionId) return null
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
    ...(c.reportBack === true ? { reportBack: true } : {}),
    ...(typeof c.jiraProject === 'string' && /^[A-Z][A-Z0-9]{0,19}$/.test(c.jiraProject)
      ? { jiraProject: c.jiraProject }
      : {}),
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
  const undrafted = (): Proposal[] =>
    list().filter(
      (p) =>
        p.drafted === 'template' && isLive(p) && p.action !== 'merge' && p.action !== 'clean-up'
    )
  const todo = undrafted()
  if (todo.length === 0) return
  drafting = true
  let more = false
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
    // One that came in while the model was writing wasn't asked about: ask again.
    more = undrafted().some((p) => !entries.some((e) => e.id === p.id))
  } catch (err) {
    log.warn('chief proposals: drafting failed', { error: String(err) })
  } finally {
    drafting = false
  }
  if (more) await draftTemplates()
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
  'ask',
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

/** What a Today line is: what you chose, else what its words say. */
export const kindOfLine = (line: DayLine): PlanKind =>
  line.kind ?? planKind(line.text, line.sessionIds.length > 0 || Boolean(line.ticketKey))

/** The proposal a Today line makes: a start for work, an ask for a question, none for a note. */
export function candidateForLine(line: DayLine, now: number): ProposalCandidate | null {
  const kind = kindOfLine(line)
  if (kind === 'note') return null
  const text = line.text.trim()
  const base = {
    target: line.id,
    sessionId: null,
    title: text.slice(0, 120),
    dot: 'idle' as const,
    what: 'on your Today list',
    payload: text,
    lineId: line.id,
    covers: [],
    createdAt: line.createdAt <= now ? line.createdAt : now,
    inBrief: true as const
  }
  if (kind === 'ask')
    return {
      ...base,
      action: 'ask',
      reason: 'Sends this to the chief. It looks it up and answers in the chat.'
    }
  const projectId = projectFor(line.text)
  if (!projectId) return null
  const project = getState().projects.find((p) => p.id === projectId)
  return {
    ...base,
    action: 'start',
    reason: `No session yet. Starts in ${project?.name ?? 'your project'}.`,
    projectId
  }
}

/** Whether a line already has a session: its own, or one linked to its ticket. */
function lineSessions(): (line: DayLine) => boolean {
  const links = sessionTicketLinks()
  const tickets = new Set(
    getState()
      .sessions.filter((s) => !s.deletedAt && links[s.id])
      .map((s) => links[s.id])
  )
  return (l) => l.sessionIds.length > 0 || Boolean(l.ticketKey && tickets.has(l.ticketKey))
}

/** Open Today lines with no session: each is a start, an ask or a plain note. */
function planLines(now: number): DayLine[] {
  const day = getState().days?.[dayKey(new Date(now))]
  const hasSession = lineSessions()
  return (day?.lines ?? []).filter((l) => !l.done && !hasSession(l) && l.text.trim())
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
 * waiting plus a start or an ask for each Today line with no session (a note
 * line gets a tick box and nothing to run). Nothing in it runs
 * until you tick and press "Do the N ticked".
 */
function makeBrief(kind: 'morning' | 'away', auto: boolean): ChiefMessage | null {
  const now = Date.now()
  syncLineProposals(dayKey(new Date(now)))
  const view = inboxView()
  const since = view.awaySince ?? now - 16 * 3_600_000
  // From the event log when today's has session or pull request events; else the Inbox rows.
  const fromLog = inboxItemsFromEvents(eventsSince(since, now))
  const useLog = inboxItemsFromEvents(readDay(dayKey(new Date(now)))).length > 0
  const feed = feedFromInbox(
    useLog ? fromLog : view.items.filter((i) => i.at >= since),
    { changedFiles: {} },
    { questions: true, errors: true, ready: true, finished: true }
  )
  const lines = feed
    .slice(0, 5)
    .map((f) => (f.kind === 'pr' ? f.detail : `${f.title}: ${f.detail}`).replace(/\s+/g, ' '))
  if (feed.length > 5) lines.push(`And ${feed.length - 5} more.`)
  const items = feed.slice(0, 5).map((f) => ({
    // Red checks are a failure to look at, not something ready.
    kind: f.kind === 'pr' && /checks failed/.test(f.detail) ? ('error' as const) : f.kind,
    title: f.kind === 'pr' && f.prNumber ? `#${f.prNumber}` : f.title,
    detail: f.detail.replace(/\s+/g, ' ').replace(/^Pull request #\d+: /, ''),
    at: f.at
  }))

  const todayLines = planLines(now)
  const starts = todayLines
    .map((l) => candidateForLine(l, now))
    .filter((c): c is ProposalCandidate => c !== null)
  if (starts.length > 0) save(mergeOffers(list(), starts, now, ['start', 'ask']))
  const notes = todayLines.filter((l) => kindOfLine(l) === 'note').map((l) => l.id)
  const plan = list()
    .filter(isLive)
    .sort((a, b) => ORDER.indexOf(a.action) - ORDER.indexOf(b.action) || a.createdAt - b.createdAt)
    .map((p) => p.id)

  // One brief a day, brought up to date. Coming back to nothing new leaves it alone.
  const today = dayKey(new Date(now))
  const old = (getState().chief?.[today] ?? []).filter((m) => m.brief)
  const last = old[old.length - 1]?.brief
  const news =
    lines.length > 0 ||
    plan.some((id) => !last?.plan.includes(id)) ||
    notes.some((id) => !last?.notes?.includes(id))
  if (auto && !news) return null
  if (!last && lines.length === 0 && plan.length === 0 && notes.length === 0)
    return appendMessage({
      id: randomUUID(),
      at: now,
      role: 'note',
      text: 'Nothing new since you last looked.'
    })
  // What the earlier one already dealt with stays, with its Undo.
  const byId = new Map(list().map((p) => [p.id, p]))
  const doneLines = new Set(
    (getState().days?.[today]?.lines ?? []).filter((l) => l.done).map((l) => l.id)
  )
  const handled = [...new Set(old.flatMap((m) => m.brief?.plan ?? []))].filter((id) => {
    const p = byId.get(id)
    return p !== undefined && !isLive(p)
  })
  const ticked = [...new Set(old.flatMap((m) => m.brief?.notes ?? []))].filter((id) =>
    doneLines.has(id)
  )
  const allNotes = [...notes, ...ticked]
  mutate((d) => {
    if (d.chief?.[today]) d.chief[today] = d.chief[today].filter((m) => !m.brief)
  })
  return appendMessage({
    id: old[old.length - 1]?.id ?? randomUUID(),
    at: now,
    role: 'chief',
    text: kind === 'morning' ? 'Morning brief' : 'Brief',
    brief: {
      kind,
      ...(lines.length > 0 || !last
        ? { lines, items, ...(feed.length > 5 ? { more: feed.length - 5 } : {}) }
        : { lines: last.lines, items: last.items, more: last.more }),
      plan: [...plan, ...handled],
      ...(allNotes.length ? { notes: allNotes } : {})
    }
  })
}

/**
 * You changed what a Today line is. Remembers it on the line, swaps the line's
 * waiting proposal for the one the new kind makes (none for a note), and
 * updates the briefs that listed the line, so the plan row changes in place.
 */
function setLineKind(date: string, lineId: string, kind: PlanKind): boolean {
  const day = getState().days?.[date]
  const line = day?.lines.find((l) => l.id === lineId)
  if (!day || !line) return false
  const now = Date.now()
  const updated: DayLine = { ...line, kind }
  mutate((d) => {
    d.days = {
      ...(d.days ?? {}),
      [date]: { ...day, lines: day.lines.map((l) => (l.id === lineId ? updated : l)) }
    }
  })
  for (const win of BrowserWindow.getAllWindows()) win.webContents.send('days:changed', date)
  const gone = list().filter((p) => p.lineId === lineId && isLive(p))
  const goneIds = new Set(gone.map((p) => p.id))
  const cand = candidateForLine(updated, now)
  let next = list().filter((p) => !goneIds.has(p.id))
  if (cand) next = mergeOffers(next, [cand], now, ['start', 'ask'])
  const made = cand ? next.find((p) => isLive(p) && keyOf(p) === keyOf(cand)) : undefined
  save(next)
  const chief = getState().chief ?? {}
  const touched = Object.values(chief).some((msgs) =>
    msgs.some(
      (m) =>
        m.brief && (m.brief.notes?.includes(lineId) || m.brief.plan.some((id) => goneIds.has(id)))
    )
  )
  if (touched) {
    mutate((d) => {
      for (const msgs of Object.values(d.chief ?? {}))
        for (const m of msgs) {
          const b = m.brief
          if (!b || !(b.notes?.includes(lineId) || b.plan.some((id) => goneIds.has(id)))) continue
          b.plan = b.plan.filter((id) => !goneIds.has(id))
          if (made) b.plan.push(made.id)
          const notes = (b.notes ?? []).filter((id) => id !== lineId)
          if (kind === 'note') notes.push(lineId)
          b.notes = notes
        }
    })
    for (const win of BrowserWindow.getAllWindows())
      win.webContents.send('chief:changed', getState().chief ?? {})
  }
  return true
}

/**
 * Keeps waiting plan items in step with today's lines. A line that is done,
 * has a session, or was left on an earlier day takes its waiting start or ask
 * away, from the list and from every brief. A line whose kind no longer matches its waiting item (made
 * before lines had kinds, or the wording changed) gets the right one.
 */
export function syncLineProposals(date: string = dayKey(new Date())): void {
  const lines = getState().days?.[date]?.lines ?? []
  const byId = new Map(lines.map((l) => [l.id, l]))
  const waiting = list().filter((p) => p.lineId && isLive(p) && byId.has(p.lineId))
  const today = getState().days?.[dayKey(new Date())]?.lines ?? []
  const lineHasSession = lineSessions()
  const taken = new Set(today.filter(lineHasSession).map((l) => l.id))
  const done = new Set(staleLineProposals(list(), today, (id) => taken.has(id)))
  if (done.size > 0) {
    save(list().filter((p) => !done.has(p.id)))
    mutate((d) => {
      for (const msgs of Object.values(d.chief ?? {}))
        for (const m of msgs) if (m.brief) m.brief.plan = m.brief.plan.filter((id) => !done.has(id))
    })
    for (const win of BrowserWindow.getAllWindows())
      win.webContents.send('chief:changed', getState().chief ?? {})
  }
  const want = (k: PlanKind): Proposal['action'] | null =>
    k === 'session' ? 'start' : k === 'ask' ? 'ask' : null
  for (const p of waiting) {
    if (done.has(p.id)) continue
    const line = byId.get(p.lineId!)!
    const kind = kindOfLine(line)
    if (want(kind) !== p.action) setLineKind(date, line.id, kind)
  }
}

/**
 * A line ticked done, or not done after all, from its row in the plan. The row
 * stays in the brief so you can undo it: a done line sits with the notes (which
 * need nothing run), and one put back gets its start or ask again.
 */
export function moveLineInBriefs(date: string, lineId: string, done: boolean): void {
  if (!done) {
    const line = getState().days?.[date]?.lines.find((l) => l.id === lineId)
    if (!line || kindOfLine(line) === 'note' || lineSessions()(line)) return
    const now = Date.now()
    const cand = candidateForLine(line, now)
    if (!cand) return
    const next = mergeOffers(list(), [cand], now, ['start', 'ask'])
    const made = next.find((p) => isLive(p) && keyOf(p) === keyOf(cand))
    save(next)
    if (made)
      editBriefs((b) => {
        if (!b.notes?.includes(lineId)) return false
        b.notes = b.notes.filter((id) => id !== lineId)
        b.plan = [...b.plan.filter((id) => id !== made.id), made.id]
        return true
      })
    return
  }
  const ids = new Set(
    list()
      .filter((p) => p.lineId === lineId && isLive(p))
      .map((p) => p.id)
  )
  editBriefs((b) => {
    if (!b.plan.some((id) => ids.has(id))) return false
    b.plan = b.plan.filter((id) => !ids.has(id))
    b.notes = [...(b.notes ?? []).filter((id) => id !== lineId), lineId]
    return true
  })
}

/** Changes every brief in the chat; tells the windows when one changed. */
function editBriefs(change: (b: Brief) => boolean): void {
  let touched = false
  mutate((d) => {
    for (const msgs of Object.values(d.chief ?? {}))
      for (const m of msgs) if (m.brief && change(m.brief)) touched = true
  })
  if (!touched) return
  for (const win of BrowserWindow.getAllWindows())
    win.webContents.send('chief:changed', getState().chief ?? {})
}

// ---- handlers ---------------------------------------------------------------

const PATCH_STATES: ProposalState[] = ['open', 'sent', 'skipped', 'failed']

/**
 * A proposal that stays until it is handled: one you typed, or one the chief
 * session drafted through its tools. A live one for the same target and
 * action is updated with the new wording rather than doubled.
 */
export function addManualProposal(
  raw: unknown,
  drafted: 'you' | 'model' = 'you',
  /** The user asked for it in chat: the app runs it without a tap. */
  asked = false
): Proposal | null {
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
                manual: true,
                ...(drafted === 'model' ? { byChief: true } : {}),
                ...(c.reportBack ? { reportBack: true } : {}),
                ...(asked ? { asked: true } : {})
              }
            : p
        )
      )
      if (asked) runAsked(dup.id)
    }
    return list().find((p) => p.id === dup.id) ?? dup
  }
  const next = mergeOffers(list(), [manual], now)
  const made = next.find((p) => isLive(p) && keyOf(p) === keyOf(manual)) ?? null
  save(
    drafted === 'model' && made
      ? next.map((p) =>
          p.id === made.id
            ? { ...p, drafted: 'model' as const, byChief: true, ...(asked ? { asked: true } : {}) }
            : p
        )
      : next
  )
  if (asked && made) runAsked(made.id)
  return list().find((p) => p.id === made?.id) ?? made
}

/** An asked card runs by itself, with no window: the app takes it and runs it now. */
function runAsked(id: string): void {
  const p = list().find((x) => x.id === id)
  if (p?.asked && p.state === 'open' && !p.running) void runProposal(id, 'chief')
}

/** What a card's ending sets going: a watch on a session started with report_back, and a note to the chief about its own cards. */
function followUp(before: Proposal, after: Proposal): void {
  if (before.state === after.state) return
  if (
    after.state === 'sent' &&
    after.action === 'start' &&
    after.reportBack &&
    after.startedSessionId
  )
    addWatches(after.startedSessionId, after.title, ['finished', 'asked'])
  if (!after.byChief || after.state === 'open') return
  const rec = handledRecord(after)
  if (!rec) return
  const watched = after.reportBack && after.startedSessionId ? ', and I am watching it for you' : ''
  noteChief(
    after.state === 'skipped'
      ? `The user skipped your ${after.action} card: ${after.title}`
      : `${rec.line}${after.startedSessionId ? ` (session id ${after.startedSessionId}${watched})` : ''}${after.asked ? ' [asked by the user]' : ''}`
  )
}

/**
 * Records what happened to a card: sent, skipped, failed, or back to open.
 * The runner and the undo call this; so does the old renderer path (proposals:set).
 */
export function applyPatch(id: string, patch: unknown, actor?: EventActor): boolean {
  const p = patch as Record<string, unknown> | null
  if (!p || !list().some((x) => x.id === id)) return false
  const state = PATCH_STATES.includes(p.state as ProposalState) ? (p.state as ProposalState) : null
  const before = list().find((x) => x.id === id)
  save(
    list().map((x) => {
      if (x.id !== id) return x
      const next: Proposal = { ...x }
      if (state) {
        next.state = state
        delete next.running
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
  const after = list().find((x) => x.id === id)
  logHandledEvent(before, after, actor)
  if (before && after) followUp(before, after)
  return true
}

/**
 * Takes a card to run: only an open or failed one that is not running now.
 * One synchronous step, so two callers in the same moment cannot both win.
 * Null when refused.
 */
export function claimProposal(id: string, actor: EventActor): Proposal | null {
  const p = list().find((x) => x.id === id)
  if (!p || p.running || (p.state !== 'open' && p.state !== 'failed')) return null
  save(list().map((x) => (x.id === id ? { ...x, running: true } : x)))
  appendEvent({
    type: 'proposal.claimed',
    actor,
    proposalId: id,
    ...(p.sessionId ? { sessionId: p.sessionId } : {}),
    title: p.title,
    data: { action: p.action, ...(p.asked ? { asked: true } : {}) }
  })
  return list().find((x) => x.id === id) ?? null
}

export function registerProposalsIpc(): void {
  // A card left running by a quit never finishes: let it be tried again.
  if (list().some((p) => p.running))
    save(list().map((p) => (p.running ? { ...p, running: false } : p)))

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
    // A session linked on Tickets, or a new day, can settle a line without the day changing.
    syncLineProposals()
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
  ipcMain.handle('proposals:set', (_evt, id: unknown, patch: unknown): boolean =>
    typeof id === 'string' ? applyPatch(id, patch) : false
  )

  // Runs a card in main, once: the runner claims it first, so a second call at the same time is refused.
  ipcMain.handle('proposals:run', (_evt, id: unknown, hints: unknown) =>
    typeof id === 'string'
      ? runProposal(id, 'you', hints)
      : { ok: false, refused: true, error: 'No card.' }
  )
  // Takes back a run (a start closes its session) or puts a skip back.
  ipcMain.handle('proposals:undo', (_evt, id: unknown) =>
    typeof id === 'string' ? undoProposal(id, 'you') : { ok: false, error: 'No card.' }
  )

  // What was handled on a day, oldest first.
  // Built from the event log; days before the log existed come from the old record.
  ipcMain.handle('days:handled', (_evt, date: unknown) =>
    typeof date === 'string'
      ? handledAcrossDays(date, readDay, getState().days?.[date]?.handled ?? [])
      : []
  )

  ipcMain.handle('proposals:lineKind', (_evt, date: unknown, lineId: unknown, kind: unknown) =>
    typeof date === 'string' && typeof lineId === 'string' && isPlanKind(kind)
      ? setLineKind(date, lineId, kind)
      : false
  )

  // A brief, now: what happened and a plan to tick.
  ipcMain.handle('proposals:brief', (_evt, kind: unknown, auto: unknown): ChiefMessage | null =>
    makeBrief(kind === 'morning' ? 'morning' : 'away', auto === true)
  )
}
