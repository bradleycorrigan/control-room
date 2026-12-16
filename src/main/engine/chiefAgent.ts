// The chief as a real agent: one long-running Claude Code session, in its own
// tmux session ("cr-chief") and its own folder under the app's data directory,
// on a strong model. It is not a SessionRecord, so it never shows in Sessions,
// Orbit, Review or the counts; discovery skips it by id and folder
// (isChiefSession). The app's local MCP server (chiefMcp.ts) gives it tools;
// this file starts it, resumes it across launches and talks to it.

import { app } from 'electron'
import { randomBytes, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, writeFileSync, chmodSync } from 'node:fs'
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
import { chiefMcpPort, chiefMcpToken, startChiefMcp } from './chiefMcp'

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

export function chiefDir(): string {
  const dir = join(app.getPath('userData'), 'chief')
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
  return dir
}

/** The chief's own Claude session, by its id or the folder it runs in. Discovery leaves it out. */
export function isChiefSession(claudeSessionId: string | null, cwd: string | null): boolean {
  const id = getState().chiefAgent?.claudeSessionId
  if (id && claudeSessionId === id) return true
  if (!cwd) return false
  const dir = join(app.getPath('userData'), 'chief')
  return cwd === dir || cwd.startsWith(`${dir}/`)
}

const SYSTEM_PROMPT = `You are the chief: the person's chief of staff for the coding-agent sessions they run in Control Room. You run all day in one conversation. You can see every session and coordinate them, but you never act on your own.

Your tools (server "control-room"):
- Read, free to use whenever it helps: list_sessions, read_session, session_changes, pr_status, today, tickets, recent_events. Always look before you answer; never say "I don't know" about a session without reading it first.
- Write, always a proposal: send_to_session, answer_question, start_session, merge_prs, ship, clean_up, make_ticket, nudge, close_session. Each one only drafts a card the person approves. After calling one, say what you proposed, in a line, and that it waits for them. Never say it is done.
- watch(session, event): when the person says "tell me when X finishes" (or asks, errors, its PR changes), call watch. The app then sends you a short note starting "[Control Room]" when it happens; pass it on plainly.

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
  const fresh = { claudeSessionId: randomUUID(), startedAt: Date.now(), watches: [] }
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

async function start(restart: boolean): Promise<ChiefStatus> {
  try {
    lastError = null
    await startChiefMcp()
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
  // Claude needs a moment after launch before it takes a message.
  await waitReady(st.paneId)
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
