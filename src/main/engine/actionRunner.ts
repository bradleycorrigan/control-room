// Runs a chief card in main, so it works with no window open. The renderer
// used to run each approved card by calling many IPCs and report back with
// proposals:set; now it asks for proposals:run and shows the answer.
//
// Each run: claim the card (one caller wins), do the action with the same main
// functions the renderer's IPCs reach, then write what happened (the card's
// state and a proposal.ran / proposal.failed event). Undo is declared here too.

import { randomUUID } from 'node:crypto'
import { getState } from '../store/store'
import { applyPatch, claimProposal, listProposals } from '../ipc-proposals'
import { markDay } from '../ipc-days'
import { append, askChiefNow, makeMessage } from '../ipc-chief'
import { dayKey } from '../days'
import { sendToSession } from './sessionDelivery'
import { liveSessionsSnapshot } from './inbox'
import { answerPrompt, listPrompts } from './prompts'
import { promptAnswers } from './promptAnswers'
import { createSession } from './sessions'
import { archiveSessionRecord, cleanupPreview, cleanupRun, shipFiles } from './sessionOps'
import type { LiveSession } from '../store/types'
import { noteEffect } from './effectLog'
import type { EventActor } from './eventLog'
import { prName, type Proposal, type ProposalPr } from './proposals'
import { isPullRequestUrl } from '../exec/pullRequests'
import { mergePullRequest, pullRequestStatus } from '../exec/prActions'
import { stashPut } from '../exec/gitActions'
import { createIssue, issueTypes, jiraStatus, linkSessionToTicket, loadBoard } from '../exec/jira'

/** What the renderer can add to a run: choices only a screen holds. */
export interface RunHints {
  /**
   * The New ticket form's remembered project and type; or, from the chat's
   * draft box (`draft`), the project, title, sprint and assignee you picked.
   */
  ticket?: {
    project?: string
    typeId?: string
    draft?: boolean
    title?: string
    sprintId?: number | null
    assignToMe?: boolean
  }
  /** Clean-up: the choice made in the dialog, or the line to show when it was declined. */
  cleanup?: { choice?: 'aside' | 'discard' | 'force'; declined?: string }
}

export interface RunOutcome {
  ok: boolean
  /** What happened, in a line, as stored on the card. */
  result?: string
  error?: string
  /** Not run: another run has it, it already ran, or it is not there. */
  refused?: boolean
  /** Clean-up has unsaved changes: ask in the dialog, then run again with the choice. */
  needsUi?: 'cleanup'
  /** Merge: the pull requests that landed, for the screen's own caches. */
  merged?: ProposalPr[]
}

interface Done {
  ok: boolean
  result: string
  sentTo?: string
  sentPayload?: string
  startedSessionId?: string
  merged?: ProposalPr[]
}

const note = (text: string): void => void append(makeMessage({ role: 'note', text }))
const isStr = (v: unknown): v is string => typeof v === 'string'

function hintsOf(raw: unknown): RunHints {
  const h = (raw ?? {}) as RunHints
  const out: RunHints = {}
  if (h.ticket && typeof h.ticket === 'object')
    out.ticket = {
      ...(isStr(h.ticket.project) ? { project: h.ticket.project } : {}),
      ...(isStr(h.ticket.typeId) ? { typeId: h.ticket.typeId } : {}),
      ...(h.ticket.draft === true ? { draft: true } : {}),
      ...(isStr(h.ticket.title) && h.ticket.title.trim()
        ? { title: h.ticket.title.trim().slice(0, 250) }
        : {}),
      ...(typeof h.ticket.sprintId === 'number' || h.ticket.sprintId === null
        ? { sprintId: h.ticket.sprintId }
        : {}),
      ...(typeof h.ticket.assignToMe === 'boolean' ? { assignToMe: h.ticket.assignToMe } : {})
    }
  if (h.cleanup && typeof h.cleanup === 'object')
    out.cleanup = {
      ...(h.cleanup.choice === 'aside' ||
      h.cleanup.choice === 'discard' ||
      h.cleanup.choice === 'force'
        ? { choice: h.cleanup.choice }
        : {}),
      ...(isStr(h.cleanup.declined) ? { declined: h.cleanup.declined.slice(0, 300) } : {})
    }
  return out
}

const liveOf = (sessionId: string | null): LiveSession | undefined =>
  sessionId ? liveSessionsSnapshot().find((s) => s.record?.id === sessionId) : undefined

// ---- one function per action -------------------------------------------------

async function runSend(p: Proposal): Promise<Done> {
  const sid = p.sessionId
  if (!sid) return { ok: false, result: 'Failed: no session' }
  const title = p.title
  const text = p.payload.trim()
  if (p.action === 'reply') {
    const claudeId = liveOf(sid)?.claudeSessionId
    const prompt = listPrompts().find((x) => x.claudeSessionId && x.claudeSessionId === claudeId)
    const hit = prompt
      ? promptAnswers(prompt).find((a) => a.label.toLowerCase() === text.toLowerCase())
      : undefined
    if (prompt && hit) {
      await noteEffect('prompts:answer', prompt.id, hit.answer)
      const r = answerPrompt(prompt.id, hit.answer)
      return {
        ok: r.ok,
        result: r.ok ? `Answered ${title}: ${hit.label}` : (r.error ?? 'Failed: no answer'),
        sentTo: title,
        sentPayload: text
      }
    }
  }
  // Typed into the session and looked for in its own transcript. The card only
  // says "Sent" once it is there; otherwise it says why not and stays to try again.
  await noteEffect('delivery:send', sid, text)
  const d = text ? await sendToSession(sid, text.slice(0, 8000)) : null
  const ok = Boolean(d) && d!.state !== 'failed'
  return {
    ok,
    result: ok ? `Sent to ${title}` : `Undeliverable: ${d?.reason ?? 'no answer'}`,
    sentTo: title,
    sentPayload: text
  }
}

async function runClose(p: Proposal, actor: EventActor): Promise<Done> {
  if (!p.sessionId) return { ok: false, result: 'Failed: no session' }
  await noteEffect('sessions:archive', p.sessionId)
  const r = archiveSessionRecord(p.sessionId, actor)
  return {
    ok: r.ok,
    result: r.ok ? `Closed ${p.title}` : (r.error ?? 'Failed: not closed'),
    sentTo: p.title
  }
}

/** A ticket with the New ticket form's defaults: its last project and type (sent by the screen), else the first project, type Task, Medium priority, assigned to you. */
async function runTicket(p: Proposal, hints: RunHints): Promise<Done> {
  const status = jiraStatus()
  if (!status.configured) return { ok: false, result: 'Jira is not set up.' }
  // Your pick in the draft box wins; then the project the chief chose; then the form's last one.
  const t = hints.ticket
  const wanted = (t?.draft ? t.project : (p.jiraProject ?? t?.project)) ?? ''
  if (t?.draft && !status.projects.includes(wanted))
    return { ok: false, result: 'Choose a project first.' }
  const project = status.projects.includes(wanted) ? wanted : status.projects[0]
  if (!project) return { ok: false, result: 'No Jira project to make it in.' }
  const [types, board] = await Promise.all([issueTypes(project), loadBoard()])
  if (!types.ok) return { ok: false, result: types.error }
  const type =
    types.value.find((t) => t.id === hints.ticket?.typeId) ??
    types.value.find((t) => /^task$/i.test(t.name)) ??
    types.value.find((t) => t.name !== 'Epic') ??
    types.value[0]
  if (!type) return { ok: false, result: 'No ticket type to use.' }
  const priorities = board.ok ? board.value.priorities : []
  const made = await createIssue({
    project,
    issueTypeId: type.id,
    summary: t?.draft && t.title ? t.title : p.title,
    descriptionWiki: p.payload,
    priority: priorities.includes('Medium') ? 'Medium' : (priorities[0] ?? null),
    parentKey: null,
    labels: [],
    sprintId: t?.draft ? (t.sprintId ?? null) : null,
    assignToMe: t?.draft ? t.assignToMe !== false : true,
    estimate: null
  })
  if (!made.ok) return { ok: false, result: made.error }
  if (p.sessionId) linkSessionToTicket(p.sessionId, made.value.issue.key)
  return {
    ok: true,
    result: `Made ${made.value.issue.key}: ${made.value.issue.summary}`,
    sentTo: made.value.issue.key,
    sentPayload: p.payload
  }
}

async function runShip(p: Proposal): Promise<Done> {
  const sid = p.sessionId
  if (!sid) return { ok: false, result: 'Failed: no session' }
  const subject = /“([^”]+)”/.exec(p.payload)?.[1]?.trim() || p.title
  const files = p.files ?? []
  if (files.length === 0) return { ok: false, result: 'Failed: no files' }
  const opened = await shipFiles(sid, files, subject)
  if (!opened.ok) return { ok: false, result: opened.error }
  const n = opened.pr?.number
  return {
    ok: true,
    result: `Shipped ${p.title}${n ? `: PR #${n}` : ''}`,
    sentTo: p.title,
    sentPayload: p.payload
  }
}

/** A merge that stopped part way: what landed, and what did not and why. */
function mergeStopped(done: ProposalPr[], why: string): Done {
  if (done.length > 0) markDay(dayKey(new Date()), { tick: done.map((d) => d.sessionId) })
  const said = `${done.length > 0 ? `Merged ${done.map(prName).join(', ')}. ` : ''}Could not merge ${why}`
  note(said)
  return { ok: false, result: said, merged: done }
}

async function runMerge(p: Proposal): Promise<Done> {
  const done: ProposalPr[] = []
  for (const pr of p.prs ?? []) {
    const name = prName(pr)
    const record = getState().sessions.find((s) => s.id === pr.sessionId)
    if (!record) return mergeStopped(done, `${name}: Session not found.`)
    if (!isPullRequestUrl(pr.url)) return mergeStopped(done, `${name}: No pull request.`)
    const st = await pullRequestStatus(record.worktreePath, pr.url)
    if (!st.ok) return mergeStopped(done, `${name}: ${st.error}`)
    if (!st.value.method || st.value.blocked)
      return mergeStopped(
        done,
        `${name}: ${st.value.blocked ?? 'this repo allows no merge method'}`
      )
    // Each merge returns once GitHub has merged it, so the next starts after it landed.
    await noteEffect('sessions:prMerge', pr.sessionId, pr.url, st.value.method, false)
    const r = await mergePullRequest(record.worktreePath, pr.url, st.value.method, false)
    if (!r.ok) return mergeStopped(done, `${name}: ${r.error ?? 'merge failed'}`)
    done.push(pr)
  }
  markDay(dayKey(new Date()), { tick: done.map((d) => d.sessionId) })
  return {
    ok: true,
    result: `Merged ${done.map(prName).join(', ')}`,
    sentTo: done.map(prName).join(', '),
    sentPayload: p.payload,
    merged: done
  }
}

async function runCleanUp(p: Proposal, hints: RunHints): Promise<Done> {
  const sid = p.sessionId
  const record = getState().sessions.find((s) => s.id === sid)
  const projectId = p.projectId ?? record?.projectId
  if (!sid || !projectId) return { ok: false, result: 'Failed: no session' }
  const live = liveOf(sid)
  if (live && (live.status === 'working' || live.status === 'needs_attention'))
    return { ok: false, result: 'Not cleaned up: still working' }
  const sent = { sentTo: p.title, sentPayload: p.payload }
  if (hints.cleanup?.declined) return { ok: false, result: hints.cleanup.declined, ...sent }
  const preview = await cleanupPreview(sid)
  if (!preview.ok) return { ok: false, result: String(preview.error ?? 'Could not check it.') }
  const unpushed = Number(preview.unpushed ?? 0)
  const choice = hints.cleanup?.choice ?? null
  // Remove anyway keeps the commits (a backup tag) and the changes (put aside).
  const force = choice === 'force'
  if (unpushed > 0 && !force)
    return {
      ok: false,
      result: `Not cleaned up: it has ${unpushed} unpushed commit${unpushed === 1 ? '' : 's'}.`
    }
  if (Number(preview.changed ?? 0) > 0 && !choice)
    return { ok: false, result: 'Not cleaned up: unsaved changes.', ...sent }
  if (choice === 'aside' || (force && Number(preview.changed ?? 0) > 0)) {
    const root = record?.worktreePath
    const a = root
      ? await stashPut(root, 'Put aside before clean-up')
      : { ok: false, error: 'unknown checkout' }
    if (!a.ok) return { ok: false, result: a.error ?? 'Could not put the changes aside.' }
  }
  const opts = {
    discardChanges: choice === 'discard',
    closeSession: choice ? Boolean(preview.inUse) || force : true,
    keepCommits: force
  }
  await noteEffect('git:cleanup', sid, opts)
  const r = await cleanupRun(sid, opts)
  return {
    ok: r.ok,
    result: r.ok
      ? `Cleaned up ${p.title}${r.backupTag ? ` · commits kept as ${r.backupTag}` : ''}`
      : (r.error ?? 'Clean-up failed.'),
    ...sent
  }
}

async function runAsk(p: Proposal, actor: EventActor): Promise<Done> {
  // The same call the chief's composer makes: your words land in the chat as a message, then the answer. It arrives in the chat, so this does not wait for it.
  await noteEffect('chief:ask', p.payload)
  void askChiefNow(p.payload, actor === 'chief' ? 'chief' : 'you').catch(() => undefined)
  return { ok: true, result: 'Asked the chief', sentTo: 'the chief', sentPayload: p.payload }
}

async function runStart(p: Proposal): Promise<Done> {
  if (!p.projectId) return { ok: false, result: 'Failed: no project' }
  const input = {
    creationId: randomUUID(),
    projectId: p.projectId,
    basedOn: 'new' as const,
    title: p.title,
    prompt: p.payload
  }
  await noteEffect('sessions:create', input)
  const r = await createSession(input)
  if (!r.ok || !r.record) return { ok: false, result: r.error ?? 'Failed: not started' }
  if (p.lineId) {
    const today = dayKey(new Date())
    // The line's ticket goes with it, as it does when you start one from Home.
    const key = getState().days?.[today]?.lines.find((l) => l.id === p.lineId)?.ticketKey
    if (key) linkSessionToTicket(r.record.id, key)
    markDay(today, { link: { lineId: p.lineId, sessionId: r.record.id } })
  }
  return {
    ok: true,
    result: `Started ${p.title}`,
    sentTo: p.title,
    sentPayload: p.payload,
    startedSessionId: r.record.id
  }
}

async function execute(p: Proposal, actor: EventActor, hints: RunHints): Promise<Done> {
  switch (p.action) {
    case 'reply':
    case 'fix':
    case 'nudge':
    case 'send':
      return runSend(p)
    case 'close':
      return runClose(p, actor)
    case 'ticket':
      return runTicket(p, hints)
    case 'ship':
      return runShip(p)
    case 'merge':
      return runMerge(p)
    case 'clean-up':
      return runCleanUp(p, hints)
    case 'ask':
      return runAsk(p, actor)
    case 'start':
      return runStart(p)
  }
}

// ---- running and undoing -----------------------------------------------------

/**
 * Runs a card. Refused (nothing done, nothing written) when it is not open or
 * failed, or another run has it. Otherwise claims it, does the action, and
 * writes the outcome.
 */
export async function runProposal(
  id: string,
  actor: EventActor,
  rawHints?: unknown
): Promise<RunOutcome> {
  const hints = hintsOf(rawHints)
  const before = listProposals().find((x) => x.id === id)
  if (!before) return { ok: false, refused: true, error: 'No such card.' }
  // Clean-up with unsaved changes needs the dialog first: say so without claiming.
  if (before.action === 'clean-up' && !hints.cleanup && before.sessionId && !before.running) {
    const live = liveOf(before.sessionId)
    const working = live && (live.status === 'working' || live.status === 'needs_attention')
    if (!working) {
      const pv = await cleanupPreview(before.sessionId)
      if (pv.ok && (Number(pv.unpushed ?? 0) > 0 || Number(pv.changed ?? 0) > 0))
        return { ok: false, needsUi: 'cleanup' }
    }
  }
  const p = claimProposal(id, actor)
  if (!p) return { ok: false, refused: true, error: 'Already running or already handled.' }
  let done: Done
  try {
    done = await execute(p, actor, hints)
  } catch (err) {
    done = { ok: false, result: `Failed: ${String((err as Error)?.message ?? err).slice(0, 120)}` }
  }
  applyPatch(
    id,
    {
      state: done.ok ? 'sent' : 'failed',
      result: done.result,
      ...(done.sentTo ? { sentTo: done.sentTo } : {}),
      ...(done.sentPayload ? { sentPayload: done.sentPayload } : {}),
      ...(done.startedSessionId ? { startedSessionId: done.startedSessionId } : {})
    },
    actor
  )
  if (p.asked)
    note(done.ok ? `✓ ${done.result || p.title} (asked)` : `${done.result || 'Failed'} (asked)`)
  return {
    ok: done.ok,
    result: done.result,
    ...(done.ok ? {} : { error: done.result }),
    ...(done.merged ? { merged: done.merged } : {})
  }
}

/** What a card can take back. Start closes the session it made; a skip is put back; nothing else has an undo. */
export function canUndo(p: Proposal): boolean {
  if (p.undone) return false
  if (p.state === 'skipped') return true
  return p.state === 'sent' && p.action === 'start' && Boolean(p.startedSessionId)
}

export async function undoProposal(
  id: string,
  actor: EventActor
): Promise<{ ok: boolean; error?: string }> {
  const p = listProposals().find((x) => x.id === id)
  if (!p || p.running || !canUndo(p)) return { ok: false, error: 'Nothing to undo.' }
  if (p.state === 'skipped') {
    // Writes proposal.reopened.
    return { ok: applyPatch(id, { state: 'open' }, actor) }
  }
  const sid = p.startedSessionId as string
  await noteEffect('sessions:archive', sid)
  const r = archiveSessionRecord(sid, actor)
  if (!r.ok) return { ok: false, error: r.error }
  // Writes proposal.undone.
  applyPatch(id, { state: 'skipped', undone: true }, actor)
  return { ok: true }
}
