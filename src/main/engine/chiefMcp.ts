// The tools the chief session has, served by the app on a local MCP server
// (mcpHttp.ts). Reading is free. Writing never acts: each write tool drafts a
// proposal in the same store the cards read, and says "proposed, waiting for
// the user". Only the person's tap on a card does anything, except when the
// person asked for exactly that in their last message: the tool is then given
// their words (user_asked), the app checks them, and runs it without a tap.

import { createHash, randomBytes } from 'node:crypto'
import { basename } from 'node:path'
import { getState } from '../store/store'
import { log } from '../log'
import { run } from '../exec/run'
import { readChat } from '../exec/chatTranscript'
import { sessionBranchSummary } from '../exec/sessionGit'
import { linkedPullRequests } from '../exec/pullRequests'
import { pullRequestsByBranch } from '../exec/git'
import { listTranscriptPrLinks } from '../exec/transcripts'
import { loadBoard } from '../exec/jira'
import { isSecretPath, isJunkPath } from '../exec/reviewFilter'
import { dayKey } from '../days'
import { inboxView, liveSessionsSnapshot } from './inbox'
import { listPrompts } from './prompts'
import { mergeCandidate, shipTitle, type ProposalCandidate, type ProposalPr } from './proposals'
import { addManualProposal } from '../ipc-proposals'
import { nudgeRefused } from './nudgeRule'
import { appendNote, setHandover } from './chiefNotes'
import { addWatches } from './chiefEvents'
import { isTypedByUser, quoteMatches } from './askedQuote'
import { startMcpServer, type McpServer, type McpTool } from './mcpHttp'
import {
  addComment,
  assignIssue,
  jiraStatus,
  assignablePeople,
  loadOneIssue,
  moveToSprint,
  moveToStatus,
  setEstimate,
  setLabels,
  setPriority,
  updateIssueText
} from '../exec/jira'
import { append, makeMessage } from '../ipc-chief'
import type { ChiefWatch, LiveSession, SessionRecord } from '../store/types'

let server: McpServer | null = null
const token = randomBytes(24).toString('hex')

export const chiefMcpToken = (): string => token
export const chiefMcpPort = (): number => server?.port ?? 0

const clip = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1)}…` : s)
const text = (v: unknown, max = 4000): string => (typeof v === 'string' ? v.slice(0, max) : '')

// ---- sessions ---------------------------------------------------------------

interface Known {
  record: SessionRecord
  live: LiveSession | null
}

function known(): Known[] {
  const live = liveSessionsSnapshot()
  return getState()
    .sessions.filter((r) => !r.deletedAt && !r.archivedAt)
    .map((record) => ({ record, live: live.find((l) => l.record?.id === record.id) ?? null }))
}

/** A session by its id or its title (whole, or a part that picks out one). */
function resolve(ref: unknown): Known {
  const q = text(ref, 200).trim().toLowerCase()
  if (!q) throw new Error('Name a session: its id or its title (see list_sessions).')
  const all = known()
  const byId = all.find((k) => k.record.id === q || k.record.id.startsWith(q))
  if (byId) return byId
  const exact = all.filter((k) => k.record.title.toLowerCase() === q)
  if (exact.length === 1) return exact[0]
  const part = all.filter((k) => k.record.title.toLowerCase().includes(q))
  if (part.length === 1) return part[0]
  if (part.length > 1 || exact.length > 1)
    throw new Error(
      `More than one session matches "${q}": ${(exact.length ? exact : part)
        .map((k) => `"${k.record.title}" (${k.record.id})`)
        .join(', ')}. Use the id.`
    )
  throw new Error(`No session matches "${q}". Call list_sessions.`)
}

const YOUR_TURN = new Set(['ready', 'done', 'idle'])

function turnOf(status: string): string {
  if (status === 'needs_attention') return 'blocked on you (a question or permission)'
  if (YOUR_TURN.has(status)) return 'your turn (Claude finished and waits for you)'
  if (status === 'errored') return 'errored'
  if (status === 'working') return 'Claude is working'
  return status
}

function summary(k: Known): Record<string, unknown> {
  const { record, live } = k
  const project = getState().projects.find((p) => p.id === record.projectId)
  const status = live?.status ?? 'stopped'
  return {
    id: record.id,
    title: record.title,
    project: project?.name ?? basename(record.worktreePath),
    status,
    turn: turnOf(status),
    branch: record.investigation ? null : record.branch,
    lastActivity: live?.activityAt ? new Date(live.activityAt).toISOString() : null,
    needsYou:
      status === 'needs_attention'
        ? (live?.waitingFor ?? live?.statusReason ?? 'waiting on an answer')
        : status === 'errored'
          ? (live?.lastEvent?.message ?? live?.statusReason ?? 'errored')
          : YOUR_TURN.has(status)
            ? 'finished, waiting for you'
            : null
  }
}

const json = (v: unknown): string => JSON.stringify(v, null, 1)

// ---- proposals --------------------------------------------------------------

/** A quote older than this no longer counts as "their last message". */
const ASKED_FRESH_MS = 60 * 60_000

/** The user's latest typed message in the chief chat, read from the chief's own transcript. Null when there is none or it is old. */
function latestUserMessage(): string | null {
  const chat = readChat(getState().chiefAgent?.claudeSessionId ?? null)
  const last = [...(chat?.entries ?? [])]
    .reverse()
    .find((e) => e.kind === 'user' && isTypedByUser(e.text))
  if (!last || last.kind !== 'user') return null
  const at = last.at ? Date.parse(last.at) : NaN
  if (Number.isFinite(at) && Date.now() - at > ASKED_FRESH_MS) return null
  return last.text
}

const askedArg = {
  type: 'string',
  description:
    'Only when the user directly asked for this action in their latest message: a short exact quote of their words (at least 3 words). Leave it out for anything you thought of yourself. The app checks the quote; if it matches, the action runs without a tap, except merge_prs, clean_up and close_session on a session with unsaved changes, which always wait for a tap.'
}

/**
 * Drafts the proposal. With a user_asked quote that is in the user's latest
 * message, and nothing that needs a tap, the app runs it now. `tap` is why this
 * one still needs a tap, when it does.
 */
function propose(
  c: Omit<ProposalCandidate, 'createdAt' | 'covers'> & { covers?: string[] },
  args?: Record<string, unknown>,
  tap?: string
): string {
  const quote = typeof args?.user_asked === 'string' ? args.user_asked.trim() : ''
  const verified = quote !== '' && quoteMatches(quote, latestUserMessage())
  const asked = verified && !tap
  const made = addManualProposal(
    { ...c, covers: c.covers ?? [], createdAt: Date.now() },
    'model',
    asked
  )
  if (!made)
    throw new Error('The app could not make that proposal. Check the session and the wording.')
  log.info('chief: proposed', { action: c.action, asked })
  if (asked)
    return `Doing it now (asked by the user), as ${c.action}. The result will show in their Chief tab.`
  const why = !quote
    ? ''
    : !verified
      ? ' Your user_asked quote was not found in the user’s latest message, so it is a normal proposal.'
      : ` It needs their tap even though they asked: ${tap}.`
  return `Proposed (${c.action}), waiting for the user. It is a card in their Chief tab; nothing has happened yet.${why}`
}

const hash = (s: string): string => createHash('sha1').update(s).digest('hex').slice(0, 8)

const dotOf = (k: Known): ProposalCandidate['dot'] => {
  const s = k.live?.status ?? 'stopped'
  return s === 'needs_attention' ||
    s === 'errored' ||
    s === 'ready' ||
    s === 'done' ||
    s === 'idle' ||
    s === 'working'
    ? s
    : 'idle'
}

async function changedFiles(
  record: SessionRecord
): Promise<{ files: string[]; skipped: string[] }> {
  const res = await run('git', ['-C', record.worktreePath, 'status', '--porcelain=v1', '-z'])
  const files: string[] = []
  const skipped: string[] = []
  if (res.code !== 0) return { files, skipped }
  for (const entry of res.stdout.split('\0')) {
    if (entry.length < 4) continue
    const path = entry.slice(3).replace(/\/+$/, '')
    if (isSecretPath(path)) skipped.push(path)
    else if (!isJunkPath(path)) files.push(path)
  }
  return { files, skipped }
}

// ---- tools ------------------------------------------------------------------

const sessionArg = {
  type: 'string',
  description: 'The session: its id or its exact title, from list_sessions.'
}
const obj = (
  properties: Record<string, unknown>,
  required: string[] = []
): Record<string, unknown> => ({ type: 'object', properties, required })

const ASK_NOTE =
  ' If the user directly asked for this in their latest message, pass user_asked with their words and the app does it at once; otherwise leave it out and it waits for their tap. Merging and cleaning up always wait for a tap, and so does closing a session with unsaved changes.'
const WRITE_TOOLS = new Set([
  'send_to_session',
  'answer_question',
  'start_session',
  'merge_prs',
  'ship',
  'clean_up',
  'make_ticket',
  'nudge',
  'close_session'
])

export function chiefTools(): McpTool[] {
  return all().map((t) =>
    WRITE_TOOLS.has(t.name) ? { ...t, description: t.description + ASK_NOTE } : t
  )
}

function all(): McpTool[] {
  return [
    {
      name: 'list_sessions',
      description:
        'Every session: id, title, project, status, branch, last activity, and why it needs the user. Call this first.',
      inputSchema: obj({}),
      run: () => json(known().map(summary))
    },
    {
      name: 'read_session',
      description:
        "The last messages of a session's conversation, with its tool calls as one line each.",
      inputSchema: obj(
        { session: sessionArg, messages: { type: 'number', description: 'How many, default 12.' } },
        ['session']
      ),
      run: (a) => {
        const k = resolve(a.session)
        const n = Math.min(Math.max(Number(a.messages) || 12, 1), 40)
        const chat = readChat(k.live?.claudeSessionId ?? k.record.claudeSessionId)
        if (!chat?.entries) return `No conversation found for "${k.record.title}" yet.`
        const rows = chat.entries
          .filter((e) => e.kind === 'user' || e.kind === 'assistant' || e.kind === 'tool')
          .slice(-n * 3)
          .map((e) =>
            e.kind === 'tool'
              ? `  (${e.label}${e.detail ? `: ${clip(e.detail, 100)}` : ''})`
              : `${e.kind === 'user' ? 'USER' : 'CLAUDE'}: ${clip(e.text, 1500)}`
          )
        return `${k.record.title} (${k.live?.status ?? 'stopped'})\n${rows.slice(-n * 2).join('\n')}`
      }
    },
    {
      name: 'session_changes',
      description: "A session's changed files and how far its branch is from the base.",
      inputSchema: obj({ session: sessionArg }, ['session']),
      run: async (a) => {
        const k = resolve(a.session)
        if (k.record.investigation)
          return 'This session has no branch of its own, so no changes to list.'
        const project = getState().projects.find((p) => p.id === k.record.projectId)
        const base = project?.baseRef ?? 'origin/main'
        const [sum, stat] = await Promise.all([
          sessionBranchSummary(k.record.worktreePath, base),
          run('git', ['-C', k.record.worktreePath, 'diff', '--stat', base])
        ])
        const files = await changedFiles(k.record)
        return json({
          branch: sum.branch,
          uncommittedFiles: files.files,
          keyFilesLeftOut: files.skipped,
          commitsNotPushed: sum.unpushed ?? sum.ahead,
          behindBase: sum.behindBase,
          diffStatAgainstBase: stat.stdout.trim().split('\n').slice(-15)
        })
      }
    },
    {
      name: 'pr_status',
      description:
        "Pull requests: for one session, each PR's state, checks and review. With no session, the PRs the app has seen change lately.",
      inputSchema: obj({ session: sessionArg }),
      run: async (a) => {
        if (!a.session) {
          return json(
            inboxView()
              .items.filter((i) => i.kind === 'pr')
              .slice(0, 20)
              .map((i) => ({
                pr: i.prNumber ? `#${i.prNumber}` : i.title,
                session: i.title,
                sessionId: i.sessionId,
                what: i.detail,
                review: i.prReview ?? null,
                checks: i.prChecks ?? null,
                url: i.url
              }))
          )
        }
        const k = resolve(a.session)
        const ids = [k.record.originalClaudeSessionId, k.record.claudeSessionId].filter(
          (x): x is string => Boolean(x)
        )
        const links = ids.flatMap((id) => listTranscriptPrLinks(id))
        if (links.length === 0) return `"${k.record.title}" has no pull request yet.`
        const details = await linkedPullRequests(links)
        return json(
          details.map((d) => ({
            pr: `#${d.number}`,
            title: d.title,
            state: d.state,
            draft: d.isDraft,
            checks: d.checks ?? null,
            review: d.review ?? null,
            url: d.url
          }))
        )
      }
    },
    {
      name: 'today',
      description: "The user's Today list and notes.",
      inputSchema: obj({}),
      run: () => {
        const day = getState().days?.[dayKey(new Date())]
        if (!day) return 'Nothing on today.'
        return json({
          lines: day.lines.map((l) => ({
            text: l.text,
            done: l.done,
            ticket: l.ticketKey ?? null,
            sessions: l.sessionIds
          })),
          notes: day.notes
        })
      }
    },
    {
      name: 'tickets',
      description: 'Tickets in the current cycle and ones assigned to the user.',
      inputSchema: obj({}),
      run: async () => {
        const board = await loadBoard(false)
        if (!board.ok) return `Jira is not available: ${board.error}`
        return json(
          board.value.issues
            .filter((i) => i.assignedToMe || i.sprint?.state === 'active')
            .slice(0, 40)
            .map((i) => ({
              key: i.key,
              summary: i.summary,
              status: i.status,
              assignee: i.assignee,
              cycle: i.sprint?.name ?? null
            }))
        )
      }
    },
    {
      name: 'recent_events',
      description:
        'What happened lately: sessions finishing, asking, failing, pull requests changing.',
      inputSchema: obj({}),
      run: () =>
        json(
          inboxView()
            .items.slice(0, 30)
            .map((i) => ({
              at: new Date(i.at).toISOString(),
              kind: i.kind,
              about: i.title,
              what: i.detail,
              sessionId: i.sessionId
            }))
        )
    },
    {
      name: 'watch',
      description:
        'Be told when something happens to a session. The app sends you a "[Control Room]" note when it does. Events: finished (a turn ends), asked (it needs an answer), errored, pr (its pull request changes).',
      inputSchema: obj(
        {
          session: sessionArg,
          event: { type: 'string', enum: ['finished', 'asked', 'errored', 'pr'] }
        },
        ['session', 'event']
      ),
      run: (a) => {
        const k = resolve(a.session)
        const event = a.event as ChiefWatch['event']
        if (!['finished', 'asked', 'errored', 'pr'].includes(event))
          throw new Error('event must be finished, asked, errored or pr.')
        addWatches(k.record.id, k.record.title, [event])
        return `Watching "${k.record.title}" for: ${event}. I will send you a note when it happens.`
      }
    },
    {
      name: 'remember',
      description:
        'Add one line to your standing notes: a preference, a rule or a name the person wants you to keep. Every new day starts by reading them.',
      inputSchema: obj({ text: { type: 'string' } }, ['text']),
      run: (a) => {
        const t = text(a.text, 500).trim()
        if (!t) throw new Error('Say what to remember.')
        return `Noted: ${appendNote(t)}`
      }
    },
    {
      name: 'handover',
      description:
        'Only when a [Control Room] note asks for it at the end of the day: your short handover for tomorrow (open threads, what you watch, open proposals, anything you were told to remember).',
      inputSchema: obj({ text: { type: 'string' } }, ['text']),
      run: (a) => {
        const t = text(a.text, 3000).trim()
        if (!t) throw new Error('Write the handover.')
        setHandover(t)
        return 'Handover received. You can stop.'
      }
    },
    {
      name: 'send_to_session',
      description:
        'Propose telling a session something. The user approves the exact words on a card; then the app types them into the session.',
      inputSchema: obj(
        {
          user_asked: askedArg,
          session: sessionArg,
          text: { type: 'string', description: 'The exact message, in the user’s voice.' },
          reason: { type: 'string', description: 'One line: why.' }
        },
        ['session', 'text']
      ),
      run: (a) => {
        const k = resolve(a.session)
        const body = text(a.text, 2000).trim()
        if (!body) throw new Error('Say what to send.')
        return propose(
          {
            action: 'send',
            target: `${k.record.id}:${hash(body)}`,
            sessionId: k.record.id,
            title: k.record.title,
            dot: dotOf(k),
            what: 'the chief suggests telling it something',
            payload: body,
            reason: text(a.reason, 200) || 'Suggested by the chief.'
          },
          a
        )
      }
    },
    {
      name: 'answer_question',
      description:
        'Propose an answer to the question or permission prompt a session is waiting on. If it offered choices, the text must be one of them exactly.',
      inputSchema: obj(
        {
          user_asked: askedArg,
          session: sessionArg,
          answer: { type: 'string' },
          reason: { type: 'string' }
        },
        ['session', 'answer']
      ),
      run: (a) => {
        const k = resolve(a.session)
        const prompt = listPrompts().find(
          (p) => p.claudeSessionId && p.claudeSessionId === k.live?.claudeSessionId
        )
        return propose(
          {
            action: 'reply',
            target: k.record.id,
            sessionId: k.record.id,
            title: k.record.title,
            dot: 'needs_attention',
            what: `asks: “${clip(k.live?.waitingFor ?? k.live?.statusReason ?? (prompt ? 'a question' : 'something'), 140)}”`,
            payload: text(a.answer, 2000).trim() || 'Go ahead.',
            reason: text(a.reason, 200) || 'Drafted by the chief from the question.'
          },
          a
        )
      }
    },
    {
      name: 'start_session',
      description: 'Propose starting a new session in a project with a first prompt.',
      inputSchema: obj(
        {
          user_asked: askedArg,
          project: { type: 'string', description: 'The project name.' },
          prompt: { type: 'string', description: 'The first prompt.' },
          title: { type: 'string' },
          reason: { type: 'string' },
          report_back: {
            type: 'boolean',
            description:
              'True when the user wants to hear what the session says or finds. The app then watches the new session as soon as it starts and sends you a note when it finishes or asks.'
          }
        },
        ['project', 'prompt']
      ),
      run: (a) => {
        const name = text(a.project, 200).toLowerCase()
        const projects = getState().projects.filter((p) => p.id !== 'general')
        const project =
          projects.find((p) => p.name.toLowerCase() === name) ??
          projects.find((p) => p.name.toLowerCase().includes(name))
        if (!project)
          throw new Error(
            `No project called "${name}". Projects: ${projects.map((p) => p.name).join(', ')}.`
          )
        const prompt = text(a.prompt, 2000).trim()
        if (!prompt) throw new Error('Give the first prompt.')
        return propose(
          {
            action: 'start',
            target: `start:${project.id}:${hash(prompt)}`,
            sessionId: null,
            title: text(a.title, 120).trim() || clip(prompt, 70),
            dot: 'idle',
            what: `new session in ${project.name}`,
            payload: prompt,
            reason: text(a.reason, 200) || `Starts in ${project.name}.`,
            projectId: project.id,
            ...(a.report_back === true ? { reportBack: true } : {})
          },
          a
        )
      }
    },
    {
      name: 'merge_prs',
      description:
        'Propose merging pull requests, in the order given (each lands before the next). Numbers must be PRs the app knows about (see pr_status).',
      inputSchema: obj(
        { user_asked: askedArg, numbers: { type: 'array', items: { type: 'number' } } },
        ['numbers']
      ),
      run: (a) => {
        const numbers = (Array.isArray(a.numbers) ? a.numbers : [])
          .map(Number)
          .filter(Number.isInteger)
        if (numbers.length === 0) throw new Error('Give the pull request numbers.')
        const prs: ProposalPr[] = []
        for (const n of numbers) {
          const row = [...inboxView().items]
            .filter((i) => i.kind === 'pr' && i.prNumber === n && i.url && i.sessionId)
            .sort((x, y) => y.at - x.at)[0]
          if (!row) throw new Error(`I do not know pull request #${n}. Check pr_status.`)
          prs.push({
            number: n,
            url: row.url as string,
            sessionId: row.sessionId as string,
            title: row.title,
            at: row.at
          })
        }
        const c = mergeCandidate(prs, [], true)
        return propose(
          { ...c, reason: 'Order set by the chief.' },
          a,
          'merging always waits for a tap'
        )
      }
    },
    {
      name: 'ship',
      description: "Propose committing a session's changes, pushing and opening a pull request.",
      inputSchema: obj({ user_asked: askedArg, session: sessionArg, reason: { type: 'string' } }, [
        'session'
      ]),
      run: async (a) => {
        const k = resolve(a.session)
        const { files, skipped } = await changedFiles(k.record)
        if (files.length === 0) throw new Error(`"${k.record.title}" has no changed files to ship.`)
        return propose(
          {
            action: 'ship',
            target: k.record.id,
            sessionId: k.record.id,
            title: k.record.title,
            dot: dotOf(k),
            what: `${files.length} changed ${files.length === 1 ? 'file' : 'files'}`,
            payload: `Commit as “${shipTitle(k.record.title)}”, push, open a PR.`,
            reason:
              text(a.reason, 200) ||
              (skipped.length
                ? `Skips the key file${skipped.length === 1 ? '' : 's'} ${skipped.join(', ')}.`
                : 'Nothing else is in the way.'),
            files,
            skippedFiles: skipped
          },
          a
        )
      }
    },
    {
      name: 'clean_up',
      description: "Propose removing a merged session's folder and branch.",
      inputSchema: obj({ user_asked: askedArg, session: sessionArg }, ['session']),
      run: async (a) => {
        const k = resolve(a.session)
        // Say what is true of its pull request, not what the chief assumed.
        const project = getState().projects.find((p) => p.id === k.record.projectId)
        const pr = project
          ? (await pullRequestsByBranch(project.repoPath)).get(k.record.branch)
          : undefined
        const what =
          pr?.state === 'MERGED'
            ? 'its work is merged'
            : pr?.state === 'CLOSED'
              ? 'its pull request was closed, not merged'
              : pr?.state === 'OPEN'
                ? 'its pull request is still open'
                : 'it has no pull request'
        return propose(
          {
            action: 'clean-up',
            target: k.record.id,
            sessionId: k.record.id,
            title: k.record.title,
            dot: 'done',
            what,
            payload: `Remove the folder and delete the branch ${k.record.branch}.`,
            reason:
              pr?.state === 'MERGED'
                ? 'Its work is in the default branch. Refuses if anything is not saved.'
                : 'Refuses if anything is not saved or not on GitHub.'
          },
          a,
          'removing a folder and branch always waits for a tap'
        )
      }
    },
    {
      name: 'edit_ticket',
      description:
        'Change a Jira ticket: assign it (me, nobody, or a name), move it to a status (its column, such as In Progress), move it to a sprint (current, next, backlog, or a sprint name), set its priority, estimate, summary or labels, or add a comment. Only when the user asked for it in their latest message: pass their words as user_asked. Each change runs at once, in order, and the answer says what changed and what did not.',
      inputSchema: obj(
        {
          user_asked: askedArg,
          ticket: { type: 'string', description: 'The ticket key, such as PROJ-101.' },
          assign: {
            type: 'string',
            description: '"me", "nobody", or part of a person\'s name.'
          },
          status: { type: 'string', description: 'The status to move it to, such as In Progress.' },
          sprint: {
            type: 'string',
            description:
              '"current", "next", "backlog" (out of any sprint), or part of a sprint name.'
          },
          priority: { type: 'string', description: 'Such as High or Medium.' },
          estimate: { type: 'string', description: 'Such as 30m, 4h, 2d; "none" clears it.' },
          summary: { type: 'string', description: 'A new title.' },
          add_labels: { type: 'array', items: { type: 'string' } },
          remove_labels: { type: 'array', items: { type: 'string' } },
          comment: { type: 'string', description: 'A comment to add, in plain words.' }
        },
        ['ticket', 'user_asked']
      ),
      run: async (a) => {
        const quote = typeof a.user_asked === 'string' ? a.user_asked.trim() : ''
        // Editing a ticket is never a guess: only what the person just asked for.
        if (!quote || !quoteMatches(quote, latestUserMessage()))
          throw new Error(
            'Only edit a ticket when the user asked for it in their latest message, and pass their words as user_asked. Otherwise suggest it to them.'
          )
        const key = text(a.ticket, 40).trim().toUpperCase()
        if (!/^[A-Z][A-Z0-9]+-\d+$/.test(key))
          throw new Error('Give the ticket key, such as PROJ-101.')
        const done: string[] = []
        const failed: string[] = []
        const step = async (
          label: string,
          run: () => Promise<{ ok: boolean; error?: string }>
        ): Promise<void> => {
          const r = await run()
          if (r.ok) done.push(label)
          else failed.push(`${label}: ${r.error ?? 'failed'}`)
        }
        const assign = text(a.assign, 80).trim()
        if (assign) {
          const who = assign.toLowerCase()
          if (who === 'me' || who === 'myself')
            await step('assigned to you', () => assignIssue(key, true))
          else if (who === 'nobody' || who === 'unassigned' || who === 'none')
            await step('unassigned', () => assignIssue(key, false))
          else {
            const people = await assignablePeople()
            const matches = people.ok
              ? people.value.filter((p) => p.name.toLowerCase().includes(who))
              : []
            if (matches.length === 1)
              await step(`assigned to ${matches[0].name}`, () =>
                assignIssue(key, matches[0].accountId)
              )
            else
              failed.push(
                matches.length === 0
                  ? `assign: nobody called "${assign}" can take it`
                  : `assign: "${assign}" could be ${matches.map((p) => p.name).join(', ')}`
              )
          }
        }
        const status = text(a.status, 60).trim()
        if (status) await step(`moved to ${status}`, () => moveToStatus(key, status))
        const sprint = text(a.sprint, 80).trim()
        if (sprint) {
          const want = sprint.toLowerCase()
          if (want === 'backlog' || want === 'none') {
            await step('moved to the backlog', () => moveToSprint(key, null))
          } else {
            const board = await loadBoard()
            const open = board.ok ? board.value.sprints.filter((s) => s.state !== 'closed') : []
            const found =
              want === 'current' || want === 'active' || want === 'this'
                ? open.filter((s) => s.state === 'active')
                : want === 'next'
                  ? open.filter((s) => s.state === 'future').slice(0, 1)
                  : open.filter((s) => s.name.toLowerCase().includes(want))
            if (found.length === 1)
              await step(`moved to ${found[0].name}`, () => moveToSprint(key, found[0].id))
            else
              failed.push(
                found.length === 0
                  ? `sprint: no open sprint matches "${sprint}"${open.length ? ` (open: ${open.map((s) => s.name).join(', ')})` : ''}`
                  : `sprint: "${sprint}" could be ${found.map((s) => s.name).join(', ')}`
              )
          }
        }
        const priority = text(a.priority, 40).trim()
        if (priority) await step(`priority ${priority}`, () => setPriority(key, priority))
        const estimate = text(a.estimate, 40).trim()
        if (estimate)
          await step(estimate === 'none' ? 'estimate cleared' : `estimate ${estimate}`, () =>
            setEstimate(key, estimate === 'none' ? null : estimate)
          )
        const summary = text(a.summary, 250).trim()
        if (summary) await step('renamed', () => updateIssueText(key, { summary }))
        const add = Array.isArray(a.add_labels) ? a.add_labels.map((l) => text(l, 60).trim()) : []
        const drop = Array.isArray(a.remove_labels)
          ? a.remove_labels.map((l) => text(l, 60).trim())
          : []
        if (add.length || drop.length) {
          const now = await loadOneIssue(key)
          if (!now.ok) failed.push(`labels: ${now.error}`)
          else {
            const next = [
              ...new Set([...now.value.labels.filter((l) => !drop.includes(l)), ...add])
            ]
            await step('labels updated', () => setLabels(key, next.filter(Boolean)))
          }
        }
        const comment = text(a.comment, 4000).trim()
        if (comment) await step('comment added', () => addComment(key, comment))
        if (done.length === 0 && failed.length === 0)
          throw new Error(
            'Say what to change: assign, status, sprint, priority, estimate, summary, labels or comment.'
          )
        // A line in the chat, so the change is on record like a card that ran.
        if (done.length)
          void append(makeMessage({ role: 'note', text: `✓ ${key}: ${done.join(', ')} (asked)` }))
        log.info('chief: edited ticket', { key, done: done.length, failed: failed.length })
        return [
          done.length ? `Done on ${key}: ${done.join(', ')}.` : '',
          failed.length ? `Not done: ${failed.join('; ')}.` : ''
        ]
          .filter(Boolean)
          .join(' ')
      }
    },
    {
      name: 'make_ticket',
      description:
        'Make a Jira ticket, optionally linked to a session. Call it once per ticket. Pass project (a Jira key from the tickets tool, such as PROJ) when the user named it or it is plain from context. When you are not sure of the project, leave it out: the user then checks a draft in the chat (project, sprint, assignee, titles) and makes them from there.',
      inputSchema: obj(
        {
          user_asked: askedArg,
          title: { type: 'string' },
          description: { type: 'string' },
          project: { type: 'string', description: 'The Jira project key, such as PROJ.' },
          session: sessionArg
        },
        ['title']
      ),
      run: (a) => {
        const title = text(a.title, 120).trim()
        if (!title) throw new Error('Give the ticket a title.')
        const k = a.session ? resolve(a.session) : null
        const projects = jiraStatus().projects
        const named = text(a.project, 20).trim().toUpperCase()
        // Sure of the project: it runs when asked. Not sure: it waits as a draft you check.
        const sure = named !== '' && projects.includes(named)
        return propose(
          {
            action: 'ticket',
            target: `ticket:${hash(title)}`,
            sessionId: k?.record.id ?? null,
            title,
            dot: 'idle',
            what: k ? `for ${k.record.title}` : sure ? `a new ${named} ticket` : 'a new ticket',
            payload: text(a.description, 2000).trim() || title,
            reason: 'Drafted by the chief.',
            ...(sure ? { jiraProject: named } : {})
          },
          a,
          sure
            ? undefined
            : named
              ? `${named} is not one of their Jira projects, so it is a draft they check in the chat`
              : 'no project was given, so it is a draft they check in the chat (project, sprint, assignee, titles)'
        )
      }
    },
    {
      name: 'nudge',
      description:
        'Propose a short nudge to a session that is stuck mid-work. Refused for a session that finished and waits for the user: that is their turn, not Claude’s.',
      inputSchema: obj({ user_asked: askedArg, session: sessionArg, text: { type: 'string' } }, [
        'session'
      ]),
      run: (a) => {
        const k = resolve(a.session)
        const status = k.live?.status ?? 'stopped'
        if (nudgeRefused(status))
          throw new Error(
            `"${k.record.title}" finished and waits for the user. Nudging Claude makes no sense. Tell the user, or propose close_session.`
          )
        return propose(
          {
            action: 'nudge',
            target: k.record.id,
            sessionId: k.record.id,
            title: k.record.title,
            dot: dotOf(k),
            what: 'looks stuck',
            payload: text(a.text, 500).trim() || 'Still on this? Tell me where you are.',
            reason: 'Suggested by the chief.'
          },
          a
        )
      }
    },
    {
      name: 'close_session',
      description: 'Propose closing a session (stops its Claude and files it as done).',
      inputSchema: obj({ user_asked: askedArg, session: sessionArg, reason: { type: 'string' } }, [
        'session'
      ]),
      run: async (a) => {
        const k = resolve(a.session)
        const dirty = (await changedFiles(k.record)).files.length > 0
        return propose(
          {
            action: 'close',
            target: k.record.id,
            sessionId: k.record.id,
            title: k.record.title,
            dot: dotOf(k),
            what: 'the chief suggests closing it',
            payload: `Close ${k.record.title}.`,
            reason: text(a.reason, 200) || 'Suggested by the chief.'
          },
          a,
          dirty ? 'the session has unsaved changes' : undefined
        )
      }
    }
  ]
}

/** Starts the server once, on the first need. */
export async function startChiefMcp(): Promise<number> {
  if (!server) server = await startMcpServer({ token, name: 'control-room', tools: chiefTools })
  return server.port
}

export function stopChiefMcp(): void {
  server?.close()
  server = null
}
