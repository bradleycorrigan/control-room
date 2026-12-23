// The chief's proposals: actions it drafts and you approve with a tap. Nothing
// here reads a file, calls Claude or acts on anything, so scripts/verify-proposals.ts
// runs it as it is. The renderer works out what could be proposed from what it
// already knows (generateProposals); main keeps the list (mergeOffers), asks the
// model for better wording, and the renderer acts only when you tap.

import type { FeedItem, FeedKind } from './chiefLogic'
import type { HandledRecord } from '../days'

export type ProposalAction =
  | 'reply'
  | 'fix'
  | 'ship'
  | 'merge'
  | 'clean-up'
  | 'start'
  // A question from a Today line, sent to the chief as if you had typed it.
  | 'ask'
  | 'nudge'
  // What only the chief session proposes: a message of its own to a session,
  // closing one, and a ticket to make.
  | 'send'
  | 'close'
  | 'ticket'

/** open: waiting on you. sent: you approved it and it ran. skipped: you passed. failed: you approved it and it could not run. */
export type ProposalState = 'open' | 'sent' | 'skipped' | 'failed'

/** Whose words the payload is: the template, the model's draft, or yours. */
export type ProposalDraft = 'template' | 'model' | 'you'

export interface ProposalPr {
  number: number | null
  url: string
  sessionId: string
  /** The session's title, for the line you read. */
  title: string
  /** When the pull request was approved or last changed, epoch ms. */
  at: number
}

export interface Proposal {
  id: string
  action: ProposalAction
  /** What the action is about, for telling two apart: a session id, pull request addresses, a Today line. */
  target: string
  sessionId: string | null
  /** Who: the session's title, or "Pull requests". */
  title: string
  /** The session's status, for its dot. */
  dot: 'needs_attention' | 'errored' | 'ready' | 'done' | 'idle' | 'working'
  /** What happened, in a line. */
  what: string
  /** The exact text, or in words what will be done. */
  payload: string
  /** Why the chief suggests it, in a line. */
  reason: string
  /** Merge: the pull requests in the order they will merge. */
  prs?: ProposalPr[]
  /** Reply: the choices the session offered. A draft is one of them, exactly as written. */
  options?: string[]
  /** Ship: the files to commit. Key files are never in it. */
  files?: string[]
  /** Ship: key files left out, by name. */
  skippedFiles?: string[]
  /** Start: the project to start in, and the Today line it belongs to. */
  projectId?: string
  lineId?: string
  /** The Inbox rows this proposal answers, so the feed does not show them twice. */
  covers: string[]
  /** When the thing it is about happened (epoch ms), not when it was noticed. */
  createdAt: number
  /** You asked for it by typing it: it stays until you act on it. */
  manual?: boolean
  /** Starts from a Today line: shown inside the brief, not as its own message. */
  inBrief?: boolean
  drafted: ProposalDraft
  state: ProposalState
  handledAt?: number
  /** After you approved: what happened, in a line ("Sent to DMS auto-resume"). */
  result?: string
  /** The exact words that were sent, and to whom, for the log. */
  sentPayload?: string
  sentTo?: string
  /** Start: the session it made, so Undo can close it. */
  startedSessionId?: string
  /** Undone after it ran. */
  undone?: boolean
  /** The chief made it through its tools: it is told how it ended. */
  byChief?: boolean
  /** Start: the user wants to hear back, so the new session is watched once it exists. */
  reportBack?: boolean
  /** Ticket: the Jira project the chief chose. Unset when it wasn't sure, and you pick it in the draft. */
  jiraProject?: string
  /** The user asked the chief for this in chat, so the app runs it without a tap. */
  asked?: boolean
  /** The app has taken an asked proposal to run, so no second window runs it again. */
  claimed?: boolean
  /** main is running it now (set by the runner, cleared when it ends or the app restarts). */
  running?: boolean
}

export type ProposalCandidate = Omit<Proposal, 'id' | 'state' | 'drafted'>

export const ACTION_WORD: Record<ProposalAction, string> = {
  reply: 'Reply',
  fix: 'Fix',
  ship: 'Ship',
  merge: 'Merge',
  'clean-up': 'Clean up',
  start: 'Start',
  ask: 'Ask',
  nudge: 'Nudge',
  send: 'Send',
  close: 'Close',
  ticket: 'Ticket'
}

/** The main button's words. */
export function primaryLabel(p: Pick<Proposal, 'action' | 'prs'>): string {
  const n = p.prs?.length ?? 0
  switch (p.action) {
    case 'reply':
    case 'nudge':
    case 'send':
      return 'Send'
    case 'close':
      return 'Close session'
    case 'ticket':
      return 'Make ticket'
    case 'fix':
      return 'Send to session'
    case 'ship':
      return 'Ship'
    case 'merge':
      return n > 2 ? `Merge ${n}, in order` : n === 2 ? 'Merge both, in order' : 'Merge'
    case 'clean-up':
      return 'Clean up'
    case 'start':
      return 'Start session'
    case 'ask':
      return 'Ask chief'
  }
}

/** Whether the payload is words you can rewrite. A merge is a list of numbers, a clean-up a fixed job. */
export const isEditable = (p: Pick<Proposal, 'action'>): boolean =>
  p.action !== 'merge' && p.action !== 'clean-up'

/** Waiting on you: open, or approved and failed (it stays, with the error, to try again). */
export const isLive = (p: Pick<Proposal, 'state'>): boolean =>
  p.state === 'open' || p.state === 'failed'

export const keyOf = (p: Pick<Proposal, 'action' | 'target'>): string => `${p.action}:${p.target}`

const clip = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1)}…` : s)
const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`

export const prName = (p: Pick<ProposalPr, 'number' | 'title'>): string =>
  p.number !== null ? `#${p.number}` : p.title

/** "#552", "#552 and #641", "#1, #2 and #3". */
export function listNames(names: string[]): string {
  if (names.length <= 1) return names[0] ?? ''
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
}

// ---- what could be proposed -------------------------------------------------

export interface GenGroup {
  sessionId: string
  title: string
  finishedAt: number | null
  /** Changed tracked files, then new ones that are not junk. Key files are not in it. */
  files: string[]
  keyFiles: string[]
  added: number
  removed: number
  merged: boolean
}

export interface GenMerged {
  sessionId: string
  title: string
  branch: string
  prNumber: number | null
  /** When the pull request merged, epoch ms; null when gh did not say. */
  mergedAt: number | null
}

export interface GenIdle {
  sessionId: string
  title: string
  status: string
  /** When the session last did anything, epoch ms. */
  activityAt: number | null
  /** It has changed files waiting. Not used to decide a nudge any more; kept for the ship check. */
  hasChanges: boolean
}

export interface GenInput {
  now: number
  /** Hours idle before a nudge. 0 turns nudges off. */
  nudgeHours: number
  feed: FeedItem[]
  groups: GenGroup[]
  merged: GenMerged[]
  idle: GenIdle[]
  /** Option labels of the question each session is holding, by session id. */
  options: Record<string, string[]>
}

const SENTENCE_END = /[.!?]$/

/** A short commit and pull request title from a session's title. */
export function shipTitle(title: string): string {
  const t = title.replace(/\s+/g, ' ').trim()
  return clip(t, 72)
}

/** What each source of proposals offers, in template words. The model may reword them. */
export function generateProposals(input: GenInput): ProposalCandidate[] {
  const out: ProposalCandidate[] = []
  const { feed, now } = input
  const open = feed.filter((f) => !f.handled)

  // A session asks a question: draft an answer.
  for (const f of open) {
    if (f.kind !== 'question' || !f.sessionId) continue
    const opts = input.options[f.sessionId] ?? []
    out.push({
      action: 'reply',
      target: f.sessionId,
      sessionId: f.sessionId,
      title: f.title,
      dot: 'needs_attention',
      what: `asks: “${clip(f.detail, 140)}”`,
      payload: opts[0] ?? 'Go ahead.',
      ...(opts.length > 0 ? { options: opts } : {}),
      reason:
        opts.length > 0 ? 'Picked from the choices it offered.' : 'Drafted from its question.',
      covers: f.ids,
      createdAt: f.at
    })
  }

  // A pull request's checks failed: send the failure back.
  for (const f of open) {
    if (f.kind !== 'pr' || f.pr !== 'failed' || !f.sessionId) continue
    const name = f.prNumber !== null ? `#${f.prNumber}` : 'the pull request'
    out.push({
      action: 'fix',
      target: f.url ?? f.sessionId,
      sessionId: f.sessionId,
      title: f.title.replace(/^Pull request \d+$/, 'Pull request'),
      dot: 'errored',
      what: `${name} checks failed`,
      payload: `Checks failed on ${name}.${f.prNumber !== null ? ` Run gh pr checks ${f.prNumber}, read the failing log,` : ' Read the failing log,'} fix it, push, and tell me when checks are green.`,
      reason: 'The pull request’s checks are failing.',
      covers: f.ids,
      createdAt: f.at
    })
  }

  // Pull requests approved with green checks: merge them, in order.
  const ready = open.filter((f) => f.kind === 'pr' && f.pr === 'merge' && f.sessionId && f.url)
  if (ready.length > 0) {
    const prs: ProposalPr[] = ready
      .map((f) => ({
        number: f.prNumber,
        url: f.url as string,
        sessionId: f.sessionId as string,
        title: f.title,
        at: f.at
      }))
      .sort((a, b) => a.at - b.at || (a.number ?? 0) - (b.number ?? 0))
    out.push(
      mergeCandidate(
        prs,
        ready.flatMap((f) => f.ids)
      )
    )
  }

  // A session finished with real changes and no pull request: ship them.
  const inPr = new Set(open.filter((f) => f.kind === 'pr' && f.sessionId).map((f) => f.sessionId))
  for (const g of input.groups) {
    if (g.merged || g.files.length === 0 || g.finishedAt === null || inPr.has(g.sessionId)) continue
    out.push({
      action: 'ship',
      target: g.sessionId,
      sessionId: g.sessionId,
      title: g.title,
      dot: 'ready',
      what: `finished · ${plural(g.files.length, 'file', 'files')}, +${g.added} −${g.removed}`,
      payload: `Commit as “${shipTitle(g.title)}”, push, open a PR.`,
      reason:
        g.keyFiles.length > 0
          ? `Skips the key ${g.keyFiles.length === 1 ? 'file' : 'files'} ${listNames(g.keyFiles)}.`
          : 'Nothing else is in the way.',
      files: g.files,
      skippedFiles: g.keyFiles,
      covers: feed
        .filter((f) => f.sessionId === g.sessionId && f.kind === 'ready')
        .flatMap((f) => f.ids),
      createdAt: g.finishedAt
    })
  }

  // A merged pull request whose folder is still there: clean up.
  for (const m of input.merged) {
    out.push({
      action: 'clean-up',
      target: m.sessionId,
      sessionId: m.sessionId,
      title: m.title,
      dot: 'done',
      what: `${m.prNumber !== null ? `#${m.prNumber}` : 'its pull request'} merged · folder still here`,
      payload: `Remove the folder and delete the branch ${m.branch}.`,
      reason: 'Its work is in the default branch. Refuses if anything is not saved.',
      covers: [],
      createdAt: m.mergedAt ?? now - 1
    })
  }

  // A session stuck mid-work: still marked working, with nothing from it for hours. Nudge.
  // A session that finished and waits for you is your turn, not Claude's: nothing to nudge.
  if (input.nudgeHours > 0) {
    for (const s of input.idle) {
      if (s.status !== 'working' || s.activityAt === null) continue
      const age = (now - s.activityAt) / 3_600_000
      if (age < input.nudgeHours) continue
      const hours = Math.max(1, Math.floor(age))
      out.push({
        action: 'nudge',
        target: s.sessionId,
        sessionId: s.sessionId,
        title: s.title,
        dot: 'working',
        what: `no sign of life for ${hours}h while working`,
        payload: 'Still on this? Tell me where you are, and what is stopping you.',
        reason: `Nothing from it in ${hours} hours, and it has not stopped.`,
        covers: [],
        createdAt: s.activityAt
      })
    }
  }
  return out
}

/** One merge proposal for pull requests already in the order they should land. */
export function mergeCandidate(
  prs: ProposalPr[],
  covers: string[],
  manual = false
): ProposalCandidate {
  const names = prs.map(prName)
  const urls = [...prs.map((p) => p.url)].sort().join(' ')
  return {
    action: 'merge',
    target: urls,
    sessionId: prs[0]?.sessionId ?? null,
    title: prs.length === 1 ? 'Pull request' : 'Pull requests',
    dot: 'ready',
    what:
      prs.length === 1
        ? `${names[0]} approved, checks pass`
        : `${listNames([...names].sort())} approved, checks pass`,
    payload:
      prs.length === 1
        ? `Merge ${names[0]}.`
        : `Merge ${names.join(', then ')}. Each lands before the next starts.`,
    reason:
      prs.length === 1
        ? 'Approved, and every check is green.'
        : 'All approved, every check is green. Oldest first unless a session said otherwise.',
    prs,
    covers,
    createdAt: Math.max(...prs.map((p) => p.at)),
    ...(manual ? { manual: true } : {})
  }
}

/**
 * The order pull requests should merge in. A session saying "#552 then #641"
 * (or "552 before 641", "552 -> 641") decides; with no word on it, the oldest
 * approval goes first. Texts are each session's last words.
 */
export function orderPrs(prs: ProposalPr[], texts: string[]): ProposalPr[] {
  const byNumber = new Map(prs.filter((p) => p.number !== null).map((p) => [p.number as number, p]))
  const hinted: number[] = []
  for (const text of texts) {
    if (!/\b(then|before|first|after)\b|->|→|=>/i.test(text)) continue
    const seq: number[] = []
    for (const m of text.matchAll(/#(\d{1,7})/g)) {
      const n = Number(m[1])
      if (byNumber.has(n) && !seq.includes(n)) seq.push(n)
    }
    if (seq.length < 2) continue
    // "641 after 552" puts 552 first.
    const reversed = /\bafter\b/i.test(text) && !/\b(then|before)\b|->|→|=>/i.test(text)
    for (const n of reversed ? seq.reverse() : seq) if (!hinted.includes(n)) hinted.push(n)
  }
  const rest = prs
    .filter((p) => p.number === null || !hinted.includes(p.number))
    .sort((a, b) => a.at - b.at || (a.number ?? 0) - (b.number ?? 0))
  return [...hinted.map((n) => byNumber.get(n) as ProposalPr), ...rest]
}

/** "merge 552 and 641" typed to the chief: the numbers, in the order written. */
export function parseMergeRequest(text: string): number[] | null {
  const m = /^\s*(?:please\s+|can you\s+)?merge\s+(.+?)\s*[.!]?\s*$/i.exec(text)
  if (!m) return null
  const rest = m[1].replace(/\b(pull requests?|prs?|and|then|&)\b/gi, ' ').replace(/[,#]/g, ' ')
  const parts = rest.split(/\s+/).filter(Boolean)
  if (parts.length === 0 || !parts.every((p) => /^\d{1,7}$/.test(p))) return null
  const nums = parts.map(Number)
  return nums.filter((n, i) => nums.indexOf(n) === i)
}

// ---- keeping the list -------------------------------------------------------

const KEEP_HANDLED_MS = 30 * 24 * 3_600_000

let counter = 0
const makeId = (c: ProposalCandidate): string =>
  `p-${c.action}-${c.createdAt.toString(36)}-${(counter++).toString(36)}`

/**
 * What the list becomes after the renderer says what could be proposed now.
 * A new idea is added once per target and action. One you already handled
 * stays handled until something newer happens. An open one whose cause is gone
 * (the question was answered, the pull request merged) is dropped, unless you
 * typed it yourself. An open one still true keeps your wording.
 */
export function mergeOffers(
  list: Proposal[],
  candidates: ProposalCandidate[],
  now: number,
  /** The actions the candidates speak for. An open one of any other action is left alone. */
  scope?: ProposalAction[]
): Proposal[] {
  const next = [...list]
  const wanted = new Set<string>()
  for (const c of candidates) {
    const key = keyOf(c)
    wanted.add(key)
    const same = next.filter((p) => keyOf(p) === key).sort((a, b) => b.createdAt - a.createdAt)
    const latest = same[0]
    if (latest && isLive(latest)) {
      Object.assign(latest, {
        title: c.title,
        dot: c.dot,
        what: c.what,
        covers: c.covers,
        ...(c.files ? { files: c.files, skippedFiles: c.skippedFiles } : {})
      })
      continue
    }
    if (latest && c.createdAt <= latest.createdAt) continue
    next.push({ ...c, id: makeId(c), state: 'open', drafted: 'template' })
  }
  const kept = next.filter(
    (p) =>
      (!isLive(p) ||
        p.manual ||
        p.inBrief ||
        (scope && !scope.includes(p.action)) ||
        wanted.has(keyOf(p))) &&
      (isLive(p) || (p.handledAt ?? p.createdAt) > now - KEEP_HANDLED_MS)
  )
  return kept
}

/**
 * Waiting starts and asks whose Today line no longer wants them: the line is
 * done, already has a session, or isn't on today's list (it belongs to an
 * earlier day; a line you carried over has its own). One that is running, or
 * that you typed yourself, stays.
 */
export function staleLineProposals(
  list: Proposal[],
  todayLines: readonly { id: string; done: boolean }[],
  hasSession: (lineId: string) => boolean
): string[] {
  const byId = new Map(todayLines.map((l) => [l.id, l]))
  return list
    .filter((p) => {
      if (!p.lineId || !isLive(p) || p.running || p.manual) return false
      const line = byId.get(p.lineId)
      return !line || line.done || hasSession(line.id)
    })
    .map((p) => p.id)
}

// ---- asking the model for wording -------------------------------------------

export interface DraftEntry {
  id: string
  action: ProposalAction
  session: string
  what: string
  template: string
  /** What the session last said, a few lines. */
  lastReply: string | null
  /** Option labels, for a question. */
  options: string[]
}

export const DRAFT_SYSTEM_PROMPT = `You draft actions for someone running several coding-agent sessions. For each proposal below, write the exact text they would send, in their voice: short, plain, first person, no greeting. Use their notes and the session's last words. Never invent facts. For a question that offers choices, the text is one of the choices exactly as written. Also write a reason: one short line saying where the draft came from.
Reply with only a JSON array: [{"id":"...","payload":"...","reason":"..."}], one object per proposal, same ids.`

/** The prompt for one batch of drafts. "Draft proposals:" marks it for the fixture's stand-in. */
export function draftPrompt(entries: DraftEntry[], notes: string): string {
  const blocks = entries.map((e) =>
    [
      `ID: ${e.id}`,
      `Action: ${e.action}`,
      `Session: ${e.session}`,
      `What happened: ${e.what}`,
      e.options.length ? `Choices: ${e.options.join(' | ')}` : null,
      e.lastReply ? `Its last words: ${clip(e.lastReply.replace(/\s+/g, ' '), 400)}` : null,
      `Template: ${e.template}`
    ]
      .filter(Boolean)
      .join('\n')
  )
  return `Draft proposals:\n\nTheir notes today:\n${notes.trim() || '(none)'}\n\n${blocks.join('\n\n')}`
}

/** The model's drafts, by id. Anything not a clean entry is ignored; the template stands. */
export function parseDrafts(raw: string): Map<string, { payload: string; reason: string }> {
  const out = new Map<string, { payload: string; reason: string }>()
  const start = raw.indexOf('[')
  const end = raw.lastIndexOf(']')
  if (start < 0 || end <= start) return out
  let parsed: unknown
  try {
    parsed = JSON.parse(raw.slice(start, end + 1))
  } catch {
    return out
  }
  if (!Array.isArray(parsed)) return out
  for (const e of parsed as Array<Record<string, unknown>>) {
    const payload = typeof e?.payload === 'string' ? e.payload.trim() : ''
    const reason = typeof e?.reason === 'string' ? e.reason.trim() : ''
    if (typeof e?.id === 'string' && payload)
      out.set(e.id, { payload: clip(payload, 2000), reason: clip(reason, 200) })
  }
  return out
}

// ---- the brief --------------------------------------------------------------

/** A brief: what happened while you were away, and a plan you tick. */
export interface Brief {
  /** "Morning brief" or "While you were away". */
  kind: 'morning' | 'away'
  /** What happened, one line each. */
  lines: string[]
  /** The same, in parts, for drawing: which session, what it did and when. Missing on old briefs. */
  items?: { kind: FeedKind; title: string; detail: string; at: number }[]
  /** More happened than the ones listed. */
  more?: number
  /** The proposals in the plan, in the order they run. */
  plan: string[]
  /** Today lines that are only notes: a tick box, nothing to run. By line id. */
  notes?: string[]
}

export function endsLikeSentence(text: string): string {
  return SENTENCE_END.test(text) ? text : `${text}.`
}

/** The plan as plain lines, for standup. */
export function standupText(brief: Brief, proposals: Proposal[]): string {
  const byId = new Map(proposals.map((p) => [p.id, p]))
  const plan = brief.plan
    .map((id) => byId.get(id))
    .filter((p): p is Proposal => Boolean(p))
    .map((p) => `- ${planLine(p)}`)
  return [
    ...(brief.lines.length ? ['Since yesterday', ...brief.lines.map((l) => `- ${l}`)] : []),
    ...(plan.length ? ['Today', ...plan] : [])
  ].join('\n')
}

/** One plan item in words: "Merge #552, then #641". */
export function planLine(p: Proposal): string {
  switch (p.action) {
    case 'merge': {
      const names = (p.prs ?? []).map(prName)
      return names.length > 1
        ? `Merge ${names.join(', then ')}`
        : `Merge ${names[0] ?? 'the pull request'}`
    }
    case 'fix':
      return `Send the check failure back to ${p.title}`
    case 'ship':
      return `Ship ${p.title}`
    case 'reply':
      return `Answer ${p.title}`
    case 'nudge':
      return `Nudge ${p.title}`
    case 'clean-up':
      return `Clean up ${p.title}`
    case 'start':
      return `Start “${p.title}”`
    case 'ask':
      return `Ask the chief: “${p.title}”`
    case 'send':
      return `Tell ${p.title}`
    case 'close':
      return `Close ${p.title}`
    case 'ticket':
      return `Make a ticket: ${p.title}`
  }
}

/** What happened to a proposal, as the one line that replaces it. */
export function handledLine(p: Proposal): string {
  if (p.state === 'skipped') return `Skipped · ${p.title}`
  if (p.state === 'failed') return `Couldn’t ${ACTION_WORD[p.action].toLowerCase()} ${p.title}`
  return p.result ? `✓ ${p.result}` : `✓ ${ACTION_WORD[p.action]} ${p.title}`
}

/** The short row for a handled proposal in the day's history: no tick, failures as "Failed: …". */
export function historyLine(p: Proposal): string {
  if (p.state === 'failed') {
    const r = (p.result ?? '').trim()
    if (!r) return `Failed: ${ACTION_WORD[p.action].toLowerCase()}`
    return /^(failed|could not|couldn[’']t|not |undeliverable)/i.test(r) ? r : `Failed: ${r}`
  }
  return handledLine(p).replace(/^✓ /, '')
}

/** What the day's history keeps of a handled proposal. Null while it is still open. */
export function handledRecord(p: Proposal): HandledRecord | null {
  if (p.state === 'open') return null
  return {
    id: p.id,
    at: p.handledAt ?? Date.now(),
    action: p.action,
    title: clip(p.title, 120),
    line: clip(p.undone ? `Undone · ${p.title}` : historyLine(p), 200),
    sessionId: p.startedSessionId ?? p.sessionId ?? p.prs?.[0]?.sessionId ?? null,
    state: p.state,
    ...(p.asked ? { asked: true } : {})
  }
}
