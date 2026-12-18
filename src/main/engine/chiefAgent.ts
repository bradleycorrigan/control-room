// The chief as a real agent: one long-running Claude Code session, in its own
// tmux session ("cr-chief") and its own folder under the app's data directory,
// on a strong model. It is not a SessionRecord, so it never shows in Sessions,
// Orbit, Review or the counts; discovery skips it by id and folder
// (isChiefSession). The app's local MCP server (chiefMcp.ts) gives it tools;
// this file starts it, resumes it across launches and talks to it.

import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { writeFileSync, chmodSync } from 'node:fs'
import { join } from 'node:path'
import { getState, mutate } from '../store/store'
import { log } from '../log'
import { runTmux } from '../exec/run'
import {
  capturePane,
  deliverPrompt,
  killWindow,
  listPanes,
  newWindowOrSession,
  sendKeysResult,
  type TmuxPane
} from '../exec/tmux'
import { readSessionFiles } from '../exec/claude'
import { findSessionTranscriptPath } from '../exec/transcripts'
import { parseActivity } from '../exec/chatTranscript'
import { chiefMcpPort, chiefMcpToken, chiefTools, startChiefMcp } from './chiefMcp'
import { chiefDir, readNotes, takeHandover } from './chiefNotes'
import { chiefDayKey, chiefNow, firstPromptFor, handoverFromState } from './chiefDay'
import { isLive } from './proposals'

const SHELL_COMMANDS = new Set(['zsh', 'bash', 'fish', 'sh', '-zsh', '-bash', 'login'])

// A gate run starts one app per shard on one tmux server: each needs its own.
export const CHIEF_TMUX_SESSION = process.env.CR_FIXTURE_TMUX
  ? `${process.env.CR_FIXTURE_TMUX}-chief`
  : 'cr-chief'

/** The fixture's chief window goes when the app quits, so test runs leave nothing behind. */
export function closeFixtureChief(): void {
  if (process.env.CR_CHIEF_BIN) void runTmux(['kill-session', '-t', `=${CHIEF_TMUX_SESSION}`])
}
const WINDOW = 'chief'

export interface ChiefStatus {
  state: 'off' | 'starting' | 'running' | 'stopped'
  claudeSessionId: string | null
  paneId: string | null
  working: boolean
  model: string
  error: string | null
}

export { chiefDir }

/** The chief's own Claude session, by its id or the folder it runs in. Discovery leaves it out. */
export function isChiefSession(claudeSessionId: string | null, cwd: string | null): boolean {
  const agent = getState().chiefAgent
  if (claudeSessionId && agent) {
    if (claudeSessionId === agent.claudeSessionId) return true
    if (agent.previous?.some((p) => p.claudeSessionId === claudeSessionId)) return true
  }
  if (!cwd) return false
  const dir = chiefDir()
  return cwd === dir || cwd.startsWith(`${dir}/`)
}

const SYSTEM_PROMPT = `You are the chief: the person's chief of staff for the coding-agent sessions they run in Control Room. You run all day in one conversation. You can see every session and coordinate them, but you never act on your own.

Your tools (server "control-room"):
- Read, free to use whenever it helps: list_sessions, read_session, session_changes, pr_status, today, tickets, recent_events. Always look before you answer; never say "I don't know" about a session without reading it first.
- Write, always a proposal: send_to_session, answer_question, start_session, merge_prs, ship, clean_up, make_ticket, nudge, close_session. Each one only drafts a card the person approves. After calling one, say what you proposed, in a line, and that it waits for them. Never say it is done. When you propose the same action for many sessions (closing or cleaning up a list), call the tool for all of them in one go, one right after another: the app shows them as one card the person ticks through. Then reply in one or two lines ("Proposed closing 12 sessions"), not a list.
- edit_ticket(ticket, …): when the person asks you to change a Jira ticket (assign it, move it to a column or a sprint, priority, estimate, summary, labels, a comment), do it yourself with edit_ticket and their words as user_asked. Never ask a session to edit a ticket for you.
- remember(text): when the person says "remember ..." (a preference, a rule, a name), call remember. It is added to your standing notes, which every new day's you reads first.
- handover(text): only when a [Control Room] note asks for it at the end of a day.
- watch(session, event): when the person says "tell me when X finishes" (or asks, errors, its PR changes), call watch. The app then sends you a short note starting "[Control Room]" when it happens; pass it on plainly. When you start a session and the person wants to hear back ("tell me what it says"), pass report_back: true to start_session: the app then watches the new session for you, because you cannot call watch before it exists.
- Notes also tell you how a card you made ended (started with its session id, skipped, failed). Follow up if it matters.

How to work:
- Notes starting "[Control Room]" come from the app, not the person. Read them, look at the session if needed, and tell the person only what matters.
- Do not nudge a session that has finished and waits for the person: it is their turn, not Claude's.
- Name a session by its exact title.
- Plain words, short. Lead with the answer. No filler.`

/** Quotes one argument for the shell typed into the pane. */
const sq = (s: string): string => `'${s.replace(/'/g, `'\\''`)}'`

let launchedWith: { port: number; token: string } | null = null
// Starts run one at a time: two at once used to close each other's window.
let queue: Promise<unknown> = Promise.resolve()
let pendingStarts = 0
let launchedAt = 0
const STARTUP_GRACE_MS = 6_000
const starting = (): boolean => pendingStarts > 0
let lastError: string | null = null

function writeConfig(): { config: string; prompt: string } {
  const dir = chiefDir()
  const config = join(dir, 'mcp.json')
  const prompt = join(dir, 'prompt.md')
  const port = chiefMcpPort()
  writeFileSync(
    config,
    JSON.stringify({
      mcpServers: {
        'control-room': {
          type: 'http',
          url: `http://127.0.0.1:${port}/mcp`,
          headers: { Authorization: `Bearer ${chiefMcpToken()}` }
        }
      }
    })
  )
  // The token is in it: readable by this user only.
  chmodSync(config, 0o600)
  writeFileSync(prompt, SYSTEM_PROMPT)
  return { config, prompt }
}

function agentState(): { claudeSessionId: string; startedAt: number } {
  const have = getState().chiefAgent
  if (have) return have
  const fresh = {
    claudeSessionId: randomUUID(),
    startedAt: Date.now(),
    build: chiefBuildNow(),
    watches: [],
    day: chiefDayKey(chiefNow())
  }
  mutate((d) => {
    d.chiefAgent = fresh
  })
  return fresh
}

function launchCommand(): string {
  const st = agentState()
  const { config, prompt } = writeConfig()
  const { chiefModel, defaultEffort } = getState().settings
  const resume = findSessionTranscriptPath(st.claudeSessionId) !== null
  const bin = process.env.CR_CHIEF_BIN
  // A fixture or gate run must never start a real Claude (it would call a real model).
  if (process.env.CR_SESSIONS_DIR && !bin)
    throw new Error('Fixture mode: set CR_CHIEF_BIN to a stand-in for claude.')
  const parts = [
    bin ? `node ${sq(bin)}` : 'claude',
    '--model',
    chiefModel ?? 'opus',
    '--effort',
    defaultEffort ?? 'medium',
    resume ? '--resume' : '--session-id',
    st.claudeSessionId,
    '--mcp-config',
    sq(config),
    '--strict-mcp-config',
    '--tools',
    'Read,Grep,Glob',
    '--allowedTools',
    'mcp__control-room,Read,Grep,Glob',
    '--name',
    'Chief',
    '--append-system-prompt',
    `"$(cat ${sq(prompt)})"`
  ]
  // The fixture's stand-in reads these; a tmux window does not inherit the app's environment.
  const env = process.env.CR_CHIEF_BIN
    ? ['CR_SESSIONS_DIR', 'CR_CLAUDE_PROJECTS_DIR']
        .filter((k) => process.env[k])
        .map((k) => `${k}=${sq(process.env[k] as string)}`)
    : []
  return `cd ${sq(chiefDir())} && ${env.length ? `env ${env.join(' ')} ` : ''}${parts.join(' ')}`
}

async function chiefPane(): Promise<TmuxPane | null> {
  const panes = await listPanes()
  return panes.find((p) => p.sessionName === CHIEF_TMUX_SESSION) ?? null
}

/** Claude asks once whether to trust a new folder. This one is the app's own, so say yes. */
async function acceptTrustDialog(paneId: string): Promise<void> {
  for (let i = 0; i < 30; i++) {
    await new Promise((r) => setTimeout(r, 1000))
    const screen = await capturePane(paneId, 40)
    if (/trust the files in this folder|Yes, proceed/i.test(screen)) {
      await runTmux(['send-keys', '-t', paneId, 'Enter'])
      return
    }
    if (/❯\s*$|Try "|esc to interrupt/.test(screen.trimEnd())) return
  }
}

const HANDOVER_WAIT_MS = Number(process.env.CR_CHIEF_HANDOVER_WAIT_MS ?? 30_000)

/** What the app knows is open, for when the old chief cannot write a handover. */
function stateHandover(): string {
  const agent = getState().chiefAgent
  const messages = Object.values(getState().chief ?? {}).flat()
  return handoverFromState({
    threads: messages
      .filter(
        (m) => m.delivery && (m.delivery.state === 'delivered' || m.delivery.state === 'sending')
      )
      .map((m) => ({
        title: m.delivery!.title,
        text: m.delivery!.text,
        state: m.delivery!.state === 'sending' ? 'sending' : 'waiting for a reply'
      })),
    watches: (agent?.watches ?? []).map((w) => ({ title: w.title, event: w.event })),
    proposals: (getState().proposals ?? [])
      .filter(isLive)
      .map((p) => ({ title: p.title, what: p.what }))
  })
}

/**
 * The chief's instructions and tools, as a short fingerprint. Changes when an
 * update gives the chief something new (a tool, a rule), and only then.
 */
let chiefBuild: string | null = null
function chiefBuildNow(): string {
  // Worked out on first use: chiefMcp and this file import each other.
  chiefBuild ??= createHash('sha1')
    .update(SYSTEM_PROMPT)
    .update(
      chiefTools()
        .map((t) => t.name)
        .join(',')
    )
    .digest('hex')
    .slice(0, 12)
  return chiefBuild
}

/** Asks the running chief for a handover through its tool; null if it does not answer in time. */
async function askForHandover(updated = false): Promise<string | null> {
  const st = await chiefStatus()
  if (st.state !== 'running' || !st.paneId) return null
  takeHandover()
  const sent = await deliverPrompt(
    st.paneId,
    updated
      ? '[Control Room] Control Room was updated and you will start fresh with its new tools. Call the handover tool now with a short handover for the next you: open threads, what you are watching, open proposals, anything you were told to remember. Plain words, under 150 words.'
      : "[Control Room] A new day starts and you will start fresh. Call the handover tool now with a short handover for tomorrow's you: open threads, what you are watching, open proposals, anything you were told to remember. Plain words, under 150 words."
  )
  if (!sent.ok) return null
  const until = Date.now() + HANDOVER_WAIT_MS
  while (Date.now() < until) {
    const h = takeHandover()
    if (h) return h
    await new Promise((r) => setTimeout(r, 400))
  }
  return null
}

/**
 * The first use on a new day (4am local) closes yesterday's chief and
 * starts a new Claude session. Watches stay. The new one's first message
 * carries a handover (from the old chief, else built from the app's state)
 * and the standing notes.
 */
async function rolloverIfNewDay(): Promise<void> {
  const agent = getState().chiefAgent
  if (!agent) return
  const today = chiefDayKey(chiefNow())
  const had = agent.day ?? chiefDayKey(agent.startedAt)
  // Same day, but an update changed the chief's instructions or tools: start
  // fresh now, so the chief can use them today. A session with no fingerprint
  // (made before this check existed) counts as out of date.
  const updated = had === today && agent.build !== chiefBuildNow()
  if (had === today && !updated) {
    if (!agent.day)
      mutate((d) => {
        if (d.chiefAgent) d.chiefAgent.day = today
      })
    return
  }
  const handover = (await askForHandover(updated)) ?? stateHandover()
  const current = getState().chiefAgent
  if (!current) return
  const prompt = firstPromptFor({
    day: today,
    handover,
    notes: readNotes(),
    watches: current.watches.map((w) => ({ title: w.title, event: w.event })),
    updated
  })
  const old = await chiefPane()
  mutate((d) => {
    const a = d.chiefAgent
    if (!a) return
    a.previous = [
      ...(a.previous ?? []),
      { day: had, claudeSessionId: a.claudeSessionId, endedAt: Date.now() }
    ].slice(-60)
    a.claudeSessionId = randomUUID()
    a.startedAt = Date.now()
    a.day = today
    a.firstPrompt = prompt
    a.build = chiefBuildNow()
  })
  if (old) await killWindow(old.windowId)
  log.info(updated ? 'chief: updated, fresh session' : 'chief: new day, fresh session', {
    day: today
  })
}

// Delivers a new day's first message once the new Claude is ready.
let firstPromptJob: Promise<void> = Promise.resolve()
function deliverFirstPrompt(paneId: string): void {
  firstPromptJob = firstPromptJob.then(async () => {
    const text = getState().chiefAgent?.firstPrompt
    if (!text) return
    await waitReady(paneId)
    const r = await deliverPrompt(paneId, text)
    if (r.ok)
      mutate((d) => {
        if (d.chiefAgent) delete d.chiefAgent.firstPrompt
      })
  })
}

async function start(restart: boolean): Promise<ChiefStatus> {
  try {
    lastError = null
    await startChiefMcp()
    if (!restart) await rolloverIfNewDay()
    const existing = await chiefPane()
    const current = { port: chiefMcpPort(), token: chiefMcpToken() }
    const sameLaunch =
      launchedWith && launchedWith.port === current.port && launchedWith.token === current.token
    const justLaunched = Date.now() - launchedAt < STARTUP_GRACE_MS
    if (
      existing &&
      !restart &&
      sameLaunch &&
      (justLaunched || !SHELL_COMMANDS.has(existing.paneCommand))
    ) {
      if (getState().chiefAgent?.firstPrompt) deliverFirstPrompt(existing.paneId)
      return chiefStatus()
    }
    // A window from an earlier launch holds an old token: close it and resume the same conversation.
    let pane: { paneId: string } | null = null
    if (existing && (restart || !sameLaunch)) {
      await killWindow(existing.windowId)
    } else if (existing) pane = existing
    if (!pane) {
      const made = await newWindowOrSession(CHIEF_TMUX_SESSION, WINDOW, chiefDir())
      if (!made) throw new Error('Could not open a terminal window for the chief.')
      pane = made
    }
    const command = launchCommand()
    const sent = await sendKeysResult(pane.paneId, command)
    if (!sent.ok) throw new Error(sent.error ?? 'Could not start Claude.')
    launchedWith = current
    launchedAt = Date.now()
    void acceptTrustDialog(pane.paneId)
    if (getState().chiefAgent?.firstPrompt) deliverFirstPrompt(pane.paneId)
    log.info('chief: started', {
      model: getState().settings.chiefModel ?? 'opus',
      restart,
      command: command.slice(0, 600)
    })
  } catch (err) {
    lastError = err instanceof Error ? err.message : String(err)
    log.warn('chief: could not start', { error: lastError })
  }
  return chiefStatus()
}

function enqueue(restart: boolean): Promise<ChiefStatus> {
  pendingStarts++
  const run = queue.then(() => start(restart)).finally(() => pendingStarts--)
  queue = run.catch(() => null)
  return run
}

/** Starts the chief if it is not running (first open, or after a launch). */
export function ensureChief(): Promise<ChiefStatus> {
  return enqueue(false)
}

/** Closes the chief's window and starts it again on the same conversation. */
export function restartChief(): Promise<ChiefStatus> {
  return enqueue(true)
}

export async function chiefStatus(): Promise<ChiefStatus> {
  const id = getState().chiefAgent?.claudeSessionId ?? null
  const model = getState().settings.chiefModel ?? 'opus'
  const pane = await chiefPane()
  const base = { claudeSessionId: id, model, error: lastError }
  if (!pane)
    return {
      ...base,
      state: starting() ? 'starting' : id ? 'stopped' : 'off',
      paneId: null,
      working: false
    }
  if (SHELL_COMMANDS.has(pane.paneCommand))
    return {
      ...base,
      state: starting() || Date.now() - launchedAt < STARTUP_GRACE_MS ? 'starting' : 'stopped',
      paneId: pane.paneId,
      working: false
    }
  let working = false
  const file = id ? (await readSessionFiles()).find((f) => f.sessionId === id && f.alive) : null
  if (file) working = file.status === 'busy'
  else working = parseActivity(await capturePane(pane.paneId, 0)) !== null
  return { ...base, state: 'running', paneId: pane.paneId, working }
}

/** Types a message into the chief, starting it first if need be. */
export async function sendToChief(text: string): Promise<{ ok: boolean; error: string | null }> {
  let st = await ensureChief()
  for (let i = 0; i < 20 && st.state !== 'running'; i++) {
    await new Promise((r) => setTimeout(r, 500))
    st = await chiefStatus()
  }
  if (st.state !== 'running' || !st.paneId)
    return { ok: false, error: st.error ?? 'The chief is not running.' }
  // Claude needs a moment after launch before it takes a message. A new day's
  // handover goes in first.
  await waitReady(st.paneId)
  await firstPromptJob
  return deliverPrompt(st.paneId, text)
}

async function waitReady(paneId: string): Promise<void> {
  for (let i = 0; i < 40; i++) {
    const screen = (await capturePane(paneId, 40)).trimEnd()
    if (/❯|Try "|^>\s|\? for shortcuts|esc to interrupt/m.test(screen)) return
    await new Promise((r) => setTimeout(r, 500))
  }
}

export const newToken = (): string => randomBytes(24).toString('hex')
