import { BrowserWindow, ipcMain } from 'electron'
import { basename } from 'node:path'
import { tmpdir } from 'node:os'
import { randomUUID } from 'node:crypto'
import { getState, mutate } from './store/store'
import { log } from './log'
import { run } from './exec/run'
import { resolveClaudeBinary } from './exec/claude'
import { headlessHaikuArgs } from './exec/ticketDraft'
import { lastAssistantMessage } from './exec/handoffNote'
import { sessionBranchSummary } from './exec/sessionGit'
import { liveSessionsSnapshot } from './engine/inbox'
import {
  addMessage,
  parseChiefAnswer,
  pruneDays,
  sessionSummaryText,
  type ChiefMessage,
  type ChiefTarget,
  type SessionDigest
} from './engine/chiefLogic'

const MAX_TEXT = 8000

const CHIEF_SYSTEM_PROMPT = `You are the chief of staff for someone running several coding-agent sessions. You are given a short summary of every session and one question. Answer from the summary only, in plain words, in a few short lines. If a detail is not in the summary, say you do not know.
Name a session by its title only, exactly as written. Never write a number, id or position for a session, and never put the title in brackets or quotes of your own. You may use Markdown: **bold**, short "- " lists and \`code\`.
You only answer. You never act. If the person should tell a session something, add one line per session at the very end, exactly: SEND: <session title> | <what to tell it>. Use the session's title exactly as written.`

function broadcast(): void {
  const chief = getState().chief ?? {}
  for (const win of BrowserWindow.getAllWindows()) win.webContents.send('chief:changed', chief)
}

function append(message: ChiefMessage): ChiefMessage {
  mutate((d) => {
    d.chief = addMessage(d.chief ?? {}, message)
  })
  broadcast()
  return message
}

const makeMessage = (over: Omit<ChiefMessage, 'id' | 'at'>): ChiefMessage => ({
  id: randomUUID(),
  at: Date.now(),
  ...over
})

function targetsOf(v: unknown): ChiefTarget[] {
  if (!Array.isArray(v)) return []
  const known = new Map(getState().sessions.map((s) => [s.id, s.title]))
  return v
    .map((t) => (t as { sessionId?: unknown })?.sessionId)
    .filter((id): id is string => typeof id === 'string' && known.has(id))
    .map((sessionId) => ({ sessionId, title: known.get(sessionId) as string }))
}

/** Every session that is not deleted, as the chief reads it. */
async function digests(): Promise<{ digests: SessionDigest[]; named: ChiefTarget[] }> {
  const state = getState()
  const live = liveSessionsSnapshot()
  const records = state.sessions.filter((s) => !s.deletedAt && !s.archivedAt)
  const out = await Promise.all(
    records.slice(0, 40).map(async (r) => {
      const project = state.projects.find((p) => p.id === r.projectId)
      const l = live.find((s) => s.record?.id === r.id)
      let changed: number | null = null
      if (!r.investigation && !r.worktreeRemovedAt) {
        try {
          changed = (await sessionBranchSummary(r.worktreePath, project?.baseRef ?? 'main')).changed
        } catch {
          changed = null
        }
      }
      const digest: SessionDigest = {
        title: r.title,
        project: project?.name ?? basename(r.worktreePath),
        status: l?.status ?? 'stopped',
        lastReply: lastAssistantMessage(r.claudeSessionId),
        branch: r.investigation ? null : r.branch,
        changedFiles: changed
      }
      return { digest, named: { sessionId: r.id, title: r.title } }
    })
  )
  return { digests: out.map((o) => o.digest), named: out.map((o) => o.named) }
}

const haikuBin = async (): Promise<string | null> =>
  process.env.CR_HAIKU_BIN ?? (process.env.CR_SESSIONS_DIR ? null : await resolveClaudeBinary())

/** One answer, read-only: the chief reads the summary and talks, nothing else. */
async function answer(question: string): Promise<ChiefMessage> {
  const bin = await haikuBin()
  if (!bin)
    return append(makeMessage({ role: 'chief', text: 'Claude Code was not found.', failed: true }))
  const { digests: ds, named } = await digests()
  const prompt = `Sessions:\n${sessionSummaryText(ds)}\n\nChief question: ${question}`
  const started = Date.now()
  const res = await run(bin, headlessHaikuArgs(prompt, CHIEF_SYSTEM_PROMPT), {
    cwd: tmpdir(),
    timeoutMs: 60_000
  })
  let outer: { is_error?: boolean; result?: string } | null = null
  try {
    outer = JSON.parse(res.stdout.trim())
  } catch {
    outer = null
  }
  const raw = outer && !outer.is_error ? String(outer.result ?? '').trim() : ''
  log[raw ? 'info' : 'warn']('chief answer', {
    ms: Date.now() - started,
    promptChars: prompt.length
  })
  if (!raw) {
    const why =
      outer?.is_error && outer.result
        ? String(outer.result).slice(0, 200)
        : res.stderr.trim().split('\n').pop() || 'Claude stopped without an answer.'
    return append(makeMessage({ role: 'chief', text: why, failed: true }))
  }
  const parsed = parseChiefAnswer(raw, named)
  return append(
    makeMessage({ role: 'chief', text: parsed.text || raw, suggestion: parsed.suggestion })
  )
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

  // A free question. Records the question, then the answer.
  ipcMain.handle('chief:ask', async (_evt, question: unknown): Promise<ChiefMessage | null> => {
    if (typeof question !== 'string' || !question.trim()) return null
    append(makeMessage({ role: 'you', text: question.slice(0, MAX_TEXT) }))
    return answer(question.trim().slice(0, MAX_TEXT))
  })
}
