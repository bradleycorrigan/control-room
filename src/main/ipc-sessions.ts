import { pullRequestDetailsFull, failedCheckLog } from './exec/prDetails'
import { ipcMain, BrowserWindow } from 'electron'
import { log } from './log'
import { getState, mutate } from './store/store'
import type { SessionRecord } from './store/types'
import {
  pullRequestFor,
  linkedPullRequests,
  isPullRequestUrl,
  forgetPullRequestDetails,
  pullRequestDiff
} from './exec/pullRequests'
import {
  forgetTranscriptMiss,
  listTranscriptPrLinks,
  listTranscriptArtifacts,
  listUserPrompts
} from './exec/transcripts'
import { resolveClaudeBinary } from './exec/claude'
import { readSessionActivity } from './exec/sessionActivity'
import {
  addArtifact,
  colourArtifactFolder,
  createArtifactFolder,
  deleteArtifactFolder,
  fileArtifacts,
  hideArtifact,
  pinArtifact,
  listArtifactFolders,
  listArtifacts,
  moveArtifactFolder,
  removeArtifact,
  renameArtifact,
  renameArtifactFolder,
  setArtifactTags
} from './exec/artifacts'
import { artifactPreview } from './exec/artifactPreview'
import { run } from './exec/run'
import { listRules } from './exec/rules'
import {
  buildRuleSuggestPrompt,
  parseRuleSuggestions,
  ruleSuggestArgs,
  type RuleSuggestResult
} from './exec/ruleSuggest'
import {
  buildDescribeScenePrompt,
  buildDescribeThemePrompt,
  describeSceneArgs,
  describeThemeArgs,
  parseDescribedScene,
  parseDescribedTheme,
  type DescribeSceneResult,
  type DescribeThemeResult
} from './exec/themeDescribe'
import { sanitizeSessionBackdrop, type ScenePalette } from './store/scene'
import { readFileSync } from 'node:fs'
import {
  buildTicketDraftPrompt,
  parseTicketDraft,
  sanitiseChoices,
  ticketDraftArgs,
  buildSessionTitlePrompt,
  sessionTitleArgs,
  parseSessionTitle,
  type TicketDraftResult,
  type SessionTitleResult
} from './exec/ticketDraft'
import { tmpdir } from 'node:os'
import { handoffGitSummary } from './exec/sessionGit'
import { buildHandoffNote, lastAssistantMessage } from './exec/handoffNote'
import {
  commitPathsAndPush,
  pushAndCreatePr,
  pushBranch,
  markReadyForReview,
  unpushedCount
} from './exec/ship'
import { resolveProjectPath } from './exec/files'
import {
  closePullRequest,
  convertToDraft,
  mergePullRequest,
  pullRequestStatus,
  type MergeMethod
} from './exec/prActions'
import { currentBranch } from './engine/sessionBranch'
import { isSecretPath } from './exec/reviewFilter'
import { discardChanges, moveChangesToNewBranch, reviewBranchState } from './exec/reviewBranch'
import { capturePane, chooseOption, deliverPrompt, interruptPane } from './exec/tmux'
import {
  parseActivity,
  parseBackground,
  parseTerminalChoice,
  readChat,
  readChatImage
} from './exec/chatTranscript'
import { validateAttachmentPath, readAttachmentImage } from './exec/attachments'
import { withAttachments } from './engine/sessions'
import {
  answerPrompt,
  listPrompts,
  setPromptsListener,
  sweepAnsweredPrompts,
  type PromptAnswer
} from './engine/prompts'

/**
 * The things Control Room can ask Claude to do in a running session, in its
 * own words. The renderer names one; it never sends text of its own.
 */
const ASKS: Record<string, string> = {
  'open-pr':
    'Open a pull request for this branch: push it if it needs pushing, write a clear title and description from the changes, and give me the link.'
}

/**
 * IPC handlers added in the sessions round. Registered from registerIpcHandlers
 * (ipc.ts) so that file only needs the one call.
 */
export function registerSessionsIpc(): void {
  // Hand-off note (plan 7 step 2): everything on this channel comes straight
  // off disk — no LLM call. The renderer sends only the session id; every
  // path (worktree, transcript) is resolved here, never handed across IPC.
  ipcMain.handle('sessions:handoffNote', async (_evt, id: string) => {
    const record = getState().sessions.find((s) => s.id === id)
    if (!record) return null

    const project = getState().projects.find((p) => p.id === record.projectId)
    const baseRef = project?.baseRef ?? 'origin/main'

    const branch = await currentBranch(record)
    const [git, pr] = await Promise.all([
      record.investigation
        ? Promise.resolve(null)
        : handoffGitSummary(record.worktreePath, baseRef),
      branch ? pullRequestFor(record.id, record.worktreePath, branch) : Promise.resolve(null)
    ])

    const note = buildHandoffNote({
      title: record.title,
      branch: branch ?? `no branch yet (started from ${record.branch})`,
      git,
      prUrl: pr?.url ?? null,
      lastMessage: lastAssistantMessage(record.claudeSessionId),
      notes: record.notes,
      investigation: record.investigation
    })

    return { note, branch: branch ?? record.branch }
  })

  // A session's own Markdown notes. The renderer sends the id and the text;
  // main finds the record, so nothing here acts on a path the renderer chose.
  ipcMain.handle('sessions:setNotes', (_evt, id: string, notes: string) => {
    if (typeof notes !== 'string') return { ok: false, error: 'notes must be text' }
    if (!getState().sessions.some((s) => s.id === id))
      return { ok: false, error: 'session not found' }
    mutate((draft) => {
      const target = draft.sessions.find((s) => s.id === id)
      if (target) {
        if (notes.trim() === '') delete target.notes
        else target.notes = notes.slice(0, 200_000)
      }
    })
    return { ok: true }
  })

  // Describe a background alone: a scene in the colours of the theme it sits
  // on, for a session's own background or a theme's.
  ipcMain.handle(
    'themes:describeScene',
    async (_evt, description: string, palette: ScenePalette): Promise<DescribeSceneResult> => {
      if (typeof description !== 'string' || !description.trim())
        return { ok: false, error: 'Say what you would like first.' }
      const hex = /^#[0-9a-f]{6}$/i
      const p = palette as Partial<Record<keyof ScenePalette, unknown>> | null
      const keys = ['accent', 'second', 'third', 'fourth', 'text', 'bg'] as const
      if (!p || !keys.every((k) => typeof p[k] === 'string' && hex.test(p[k] as string)))
        return { ok: false, error: 'The theme colours could not be read.' }
      const bin = await haikuBin()
      if (!bin) return { ok: false, error: 'Claude Code was not found.' }
      const started = Date.now()
      const res = await run(
        bin,
        describeSceneArgs(buildDescribeScenePrompt(description, palette)),
        {
          cwd: tmpdir(),
          timeoutMs: 90_000
        }
      )
      const result: DescribeSceneResult =
        res.code !== 0 && !res.stdout.trim()
          ? {
              ok: false,
              error: res.stderr.trim().split('\n').pop() || 'Claude stopped without an answer.'
            }
          : parseDescribedScene(res.stdout)
      log[result.ok ? 'info' : 'warn']('background from description', {
        ms: Date.now() - started,
        ...(result.ok ? {} : { error: result.error })
      })
      return result
    }
  )

  // A session's own background behind the chat. Null goes back to the
  // theme's. Checked here, so a stored scene is always one the app can draw.
  ipcMain.handle('sessions:setBackdrop', (_evt, id: string, raw: unknown) => {
    if (!getState().sessions.some((s) => s.id === id))
      return { ok: false, error: 'session not found' }
    const backdrop = raw === null ? null : sanitizeSessionBackdrop(raw)
    if (raw !== null && !backdrop) return { ok: false, error: 'not a background the app can draw' }
    mutate((draft) => {
      const target = draft.sessions.find((s) => s.id === id)
      if (!target) return
      if (backdrop) target.backdrop = backdrop
      else delete target.backdrop
    })
    return { ok: true }
  })

  // Ship flow (plan 7 step 3), step 1 — commits + diffstat since the base
  // branch, the same summary the hand-off note builds from. The renderer
  // uses `git === null || git.commits.length === 0` to decide the Ship
  // control shouldn't be shown at all rather than shown and disabled
  // (CLAUDE.md: a control exists only if it works).
  ipcMain.handle('sessions:shipInfo', async (_evt, id: string) => {
    const record = getState().sessions.find((s) => s.id === id)
    if (!record) return null

    const project = getState().projects.find((p) => p.id === record.projectId)
    const baseRef = project?.baseRef ?? 'origin/main'
    const git = record.investigation ? null : await handoffGitSummary(record.worktreePath, baseRef)
    const branch = record.investigation ? null : await currentBranch(record)
    // Commits a pull request doesn't have yet: what "Push" would send.
    const unpushed = branch ? await unpushedCount(record.worktreePath, branch) : null

    return { git, branch, unpushed }
  })

  // Pull requests the agent opened, in any repo: read from the transcript's
  // pr-link lines, so one opened outside this session's worktree still shows.
  const prLinksOf = (record: SessionRecord): ReturnType<typeof listTranscriptPrLinks> => {
    const ids = [record.originalClaudeSessionId, record.claudeSessionId].filter(
      (x): x is string => typeof x === 'string' && x.length > 0
    )
    const byUrl = new Map<string, ReturnType<typeof listTranscriptPrLinks>[number]>()
    for (const sid of ids) for (const l of listTranscriptPrLinks(sid)) byUrl.set(l.url, l)
    return [...byUrl.values()]
  }
  // Pages the session published with the Artifact tool, across every
  // Claude session it has had.
  ipcMain.handle('sessions:artifacts', async (_evt, id: string) => {
    const record = getState().sessions.find((s) => s.id === id)
    if (!record) return []
    const ids = [record.originalClaudeSessionId, record.claudeSessionId].filter(
      (x): x is string => typeof x === 'string' && x.length > 0
    )
    const byUrl = new Map<string, ReturnType<typeof listTranscriptArtifacts>[number]>()
    for (const sid of ids) for (const a of listTranscriptArtifacts(sid)) byUrl.set(a.url, a)
    return [...byUrl.values()]
  })
  // ---- Artifacts: every one sessions made or read, plus links you added ----
  ipcMain.handle('artifacts:list', () => listArtifacts())
  ipcMain.handle('artifacts:folders', () => listArtifactFolders())
  const str = (v: unknown): v is string => typeof v === 'string'
  ipcMain.handle('artifacts:hide', (_evt, url: unknown, hide: unknown) => {
    if (str(url)) hideArtifact(url, hide !== false)
  })
  ipcMain.handle('artifacts:pin', (_evt, url: unknown, pin: unknown) => {
    if (str(url)) pinArtifact(url, pin !== false)
  })
  ipcMain.handle(
    'artifacts:folder:create',
    (_evt, name: unknown, parent: unknown, colour: unknown) =>
      str(name)
        ? createArtifactFolder(name, str(parent) ? parent : null, str(colour) ? colour : undefined)
        : null
  )
  ipcMain.handle('artifacts:folder:colour', (_evt, id: unknown, colour: unknown) => {
    if (str(id) && str(colour)) colourArtifactFolder(id, colour)
  })
  ipcMain.handle('artifacts:folder:rename', (_evt, id: unknown, name: unknown) => {
    if (str(id) && str(name)) renameArtifactFolder(id, name)
  })
  ipcMain.handle('artifacts:folder:move', (_evt, id: unknown, parent: unknown) => {
    if (str(id)) moveArtifactFolder(id, str(parent) ? parent : null)
  })
  ipcMain.handle('artifacts:folder:delete', (_evt, id: unknown) => {
    if (str(id)) deleteArtifactFolder(id)
  })
  ipcMain.handle('artifacts:file', (_evt, urls: unknown, folder: unknown) => {
    if (Array.isArray(urls)) fileArtifacts(urls.filter(str), str(folder) ? folder : null)
  })
  ipcMain.handle('artifacts:tags', (_evt, url: unknown, tags: unknown) => {
    if (str(url) && Array.isArray(tags)) setArtifactTags(url, tags.filter(str))
  })
  // A picture of the page, as a data: URL, or null when there's no local copy.
  ipcMain.handle('artifacts:preview', (_evt, url: unknown) =>
    typeof url === 'string' ? artifactPreview(url) : null
  )
  ipcMain.handle('artifacts:add', (_evt, link: unknown, title: unknown) =>
    typeof link === 'string'
      ? addArtifact(link, typeof title === 'string' ? title : '')
      : { ok: false, error: 'bad request' }
  )
  ipcMain.handle('artifacts:remove', (_evt, url: unknown) => {
    if (typeof url === 'string') removeArtifact(url)
    return listArtifacts()
  })
  ipcMain.handle('artifacts:rename', (_evt, url: unknown, title: unknown) => {
    if (typeof url === 'string' && typeof title === 'string') renameArtifact(url, title)
    return listArtifacts()
  })
  ipcMain.handle('sessions:linkedPrs', async (_evt, id: string) => {
    const record = getState().sessions.find((s) => s.id === id)
    if (!record) return []
    return linkedPullRequests(prLinksOf(record))
  })
  // A pull request's diff for the Diff window. Only a PR this session knows
  // about (one the agent opened, or its branch's own) is fetched: the renderer
  // names a PR by address, and an address from anywhere else is refused.
  ipcMain.handle('sessions:prDiff', async (_evt, id: unknown, url: unknown) => {
    if (typeof id !== 'string' || !isPullRequestUrl(url)) {
      return { ok: false, error: 'bad request' }
    }
    const record = getState().sessions.find((s) => s.id === id)
    if (!record) return { ok: false, error: 'Session not found.' }
    let known = prLinksOf(record).some((l) => l.url === url)
    if (!known && !record.investigation) {
      const branch = await currentBranch(record)
      const own = branch ? await pullRequestFor(record.id, record.worktreePath, branch) : null
      known = own?.url === url
    }
    if (!known) return { ok: false, error: 'That pull request is not linked to this session.' }
    return pullRequestDiff(url)
  })
  // The same for every session at once, for the Sessions list's cards and
  // rows. Transcripts are scanned incrementally and gh answers are cached, so
  // a refresh only reads what's new.
  // PR numbers each session's transcript says it opened, by record id. Reads
  // only the cached transcript scan, never gh, so the search box can ask on
  // every open.
  ipcMain.handle('sessions:prNumbersAll', async () => {
    const out: Record<string, number[]> = {}
    for (const record of getState().sessions) {
      const numbers = prLinksOf(record).map((l) => l.number)
      if (numbers.length > 0) out[record.id] = numbers
    }
    return out
  })

  // Which of these sessions already have an open pull request, on their own
  // branch or in another repo. Those wait on other people, not on you.
  ipcMain.handle('sessions:withOpenPr', async (_evt, ids: string[]): Promise<string[]> => {
    const wanted = Array.isArray(ids) ? ids : []
    const records = getState().sessions.filter((s) => wanted.includes(s.id))
    const open = await Promise.all(
      records.map(async (record) => {
        const branch = record.investigation ? null : await currentBranch(record)
        const [own, linked] = await Promise.all([
          branch ? pullRequestFor(record.id, record.worktreePath, branch) : Promise.resolve(null),
          linkedPullRequests(prLinksOf(record))
        ])
        const ownOpen = own !== null && own.state === 'OPEN'
        // A linked PR gh couldn't read (state null) still counts as open.
        const linkedOpen = linked.some((l) => l.state !== 'MERGED' && l.state !== 'CLOSED')
        return ownOpen || linkedOpen ? record.id : null
      })
    )
    return open.filter((id): id is string => id !== null)
  })

  // Review: where each branch stands against the default branch.
  ipcMain.handle('review:branchStates', async (_evt, ids: string[]) => {
    const out: Record<string, Awaited<ReturnType<typeof reviewBranchState>>> = {}
    const wanted = Array.isArray(ids) ? ids : []
    await Promise.all(
      getState()
        .sessions.filter((s) => wanted.includes(s.id))
        .map(async (record) => {
          const project = getState().projects.find((p) => p.id === record.projectId)
          const branch = record.investigation ? null : await currentBranch(record)
          const pr = branch ? await pullRequestFor(record.id, record.worktreePath, branch) : null
          out[record.id] = await reviewBranchState(
            record.worktreePath,
            project?.baseRef ?? 'origin/main',
            branch,
            pr ? { state: pr.state, number: pr.number } : null
          )
        })
    )
    return out
  })

  // The two ways out for edits left on a merged branch. Same path rules as commitPush.
  const reviewPaths = (
    id: string,
    paths: unknown
  ): { record: SessionRecord; paths: string[] } | string => {
    const record = getState().sessions.find((s) => s.id === id)
    if (!record) return 'Session not found.'
    if (!Array.isArray(paths) || paths.length === 0) return 'Nothing to change.'
    if (paths.some((p) => typeof p !== 'string' || !resolveProjectPath([record.worktreePath], p))) {
      return "A file is outside this session's worktree."
    }
    return { record, paths: paths as string[] }
  }
  ipcMain.handle('review:moveToNewBranch', async (_evt, id: string, paths: string[]) => {
    const r = reviewPaths(id, paths)
    if (typeof r === 'string') return { ok: false, error: r }
    const project = getState().projects.find((p) => p.id === r.record.projectId)
    return moveChangesToNewBranch(
      r.record.worktreePath,
      project?.baseRef ?? 'origin/main',
      r.record.title,
      r.paths
    )
  })
  ipcMain.handle('review:discard', async (_evt, id: string, paths: string[]) => {
    const r = reviewPaths(id, paths)
    if (typeof r === 'string') return { ok: false, error: r }
    return discardChanges(r.record.worktreePath, r.paths)
  })

  ipcMain.handle('sessions:linkedPrsAll', async () => {
    const out: Record<string, Awaited<ReturnType<typeof linkedPullRequests>>> = {}
    for (const record of getState().sessions) {
      const links = prLinksOf(record)
      if (links.length > 0) out[record.id] = await linkedPullRequests(links)
    }
    return out
  })

  // The claude binary for headless Haiku runs. The fixture never calls the
  // real one; CR_HAIKU_BIN points the gate at a stand-in so these paths still
  // run there.
  const haikuBin = async (): Promise<string | null> =>
    process.env.CR_HAIKU_BIN ?? (process.env.CR_SESSIONS_DIR ? null : await resolveClaudeBinary())
  const sessionIds = (record: SessionRecord): string[] =>
    [record.originalClaudeSessionId, record.claudeSessionId].filter(
      (x, i, all): x is string => typeof x === 'string' && x.length > 0 && all.indexOf(x) === i
    )

  // The sidebar's hover peek: the session's latest reply, read from the tail
  // of its transcript. null when there's no transcript yet.
  ipcMain.handle('sessions:lastReply', (_evt, id: string): string | null => {
    const record = getState().sessions.find((s) => s.id === id)
    return record ? lastAssistantMessage(record.claudeSessionId) : null
  })

  // The grid's Activity lanes: events inside the chosen window for each
  // session, read from the tail of its transcript. One call for every visible session.
  ipcMain.handle('sessions:activity', (_evt, claudeSessionIds: string[], windowMs?: number) =>
    readSessionActivity(
      Array.isArray(claudeSessionIds) ? claudeSessionIds : [],
      typeof windowMs === 'number' ? windowMs : undefined
    )
  )

  // Suggest a title: what the session asked and its latest reply, no git or
  // gh, so it answers in a few seconds.
  ipcMain.handle('sessions:suggestTitle', async (_evt, id: string): Promise<SessionTitleResult> => {
    const record = getState().sessions.find((s) => s.id === id)
    if (!record) return { ok: false, error: 'Session not found.' }
    const bin = await haikuBin()
    if (!bin) return { ok: false, error: 'Claude Code was not found.' }
    const project = getState().projects.find((p) => p.id === record.projectId)
    const prompt = buildSessionTitlePrompt({
      title: record.title,
      projectName: project?.name ?? null,
      prompts: sessionIds(record).flatMap((sid) => listUserPrompts(sid)),
      lastReply: lastAssistantMessage(record.claudeSessionId)
    })
    const started = Date.now()
    const res = await run(bin, sessionTitleArgs(prompt), { cwd: tmpdir(), timeoutMs: 60_000 })
    const result: SessionTitleResult =
      res.code !== 0 && !res.stdout.trim()
        ? {
            ok: false,
            error: res.stderr.trim().split('\n').pop() || 'Claude stopped without an answer.'
          }
        : parseSessionTitle(res.stdout)
    log[result.ok ? 'info' : 'warn']('title suggestion', {
      ms: Date.now() - started,
      promptChars: prompt.length,
      ...(result.ok ? {} : { error: result.error })
    })
    return result
  })

  // Suggest rules: Haiku reads the user prompts from this project's sessions
  // of the last 14 days (newest 40) and proposes lasting rules the user kept
  // repeating, minus what the project's own rule files already say.
  ipcMain.handle('rules:suggest', async (_evt, projectId: string): Promise<RuleSuggestResult> => {
    const project = getState().projects.find((p) => p.id === projectId)
    if (!project) return { ok: false, error: 'Project not found.' }
    const bin = await haikuBin()
    if (!bin) return { ok: false, error: 'Claude Code was not found.' }
    const since = Date.now() - 14 * 24 * 60 * 60 * 1000
    const recent = getState()
      .sessions.filter((s) => s.projectId === projectId && s.createdAt >= since)
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, 40)
    const sessions = recent
      .map((r) => sessionIds(r).flatMap((sid) => listUserPrompts(sid)))
      .filter((prompts) => prompts.length > 0)
    if (sessions.length === 0) return { ok: true, suggestions: [], sessionsRead: 0 }
    const existingRules = (await listRules(project.repoPath))
      .filter((r) => r.scope === 'project' && r.exists)
      .map((r) => {
        try {
          return readFileSync(r.path, 'utf8')
        } catch {
          return ''
        }
      })
      .join('\n\n')
    const prompt = buildRuleSuggestPrompt({
      projectName: project.name,
      sessions,
      existingRules
    })
    const started = Date.now()
    const res = await run(bin, ruleSuggestArgs(prompt), { cwd: tmpdir(), timeoutMs: 90_000 })
    const result: RuleSuggestResult =
      res.code !== 0 && !res.stdout.trim()
        ? {
            ok: false,
            error: res.stderr.trim().split('\n').pop() || 'Claude stopped without an answer.'
          }
        : parseRuleSuggestions(res.stdout, sessions.length, existingRules)
    log[result.ok ? 'info' : 'warn']('rule suggestions', {
      ms: Date.now() - started,
      sessions: sessions.length,
      promptChars: prompt.length,
      ...(result.ok ? {} : { error: result.error })
    })
    return result
  })

  // Describe a theme (Settings › Appearance): Haiku turns a few words into
  // four colours and a moving scene, as data the renderer checks and draws.
  ipcMain.handle(
    'themes:describe',
    async (_evt, description: string): Promise<DescribeThemeResult> => {
      if (typeof description !== 'string' || !description.trim())
        return { ok: false, error: 'Say what you would like first.' }
      const bin = await haikuBin()
      if (!bin) return { ok: false, error: 'Claude Code was not found.' }
      const started = Date.now()
      const res = await run(bin, describeThemeArgs(buildDescribeThemePrompt(description)), {
        cwd: tmpdir(),
        timeoutMs: 90_000
      })
      const result: DescribeThemeResult =
        res.code !== 0 && !res.stdout.trim()
          ? {
              ok: false,
              error: res.stderr.trim().split('\n').pop() || 'Claude stopped without an answer.'
            }
          : parseDescribedTheme(res.stdout)
      log[result.ok ? 'info' : 'warn']('theme from description', {
        ms: Date.now() - started,
        ...(result.ok ? {} : { error: result.error })
      })
      return result
    }
  )

  // Create ticket from a session: Haiku drafts the fields from what the
  // session asked, did and opened. Headless and quiet: no tools, no hooks
  // (so it never shows up as a session here), nothing saved.
  ipcMain.handle(
    'sessions:draftTicket',
    async (_evt, id: string, rawChoices: unknown): Promise<TicketDraftResult> => {
      const record = getState().sessions.find((s) => s.id === id)
      if (!record) return { ok: false, error: 'Session not found.' }
      const bin = await haikuBin()
      if (!bin) return { ok: false, error: 'Claude Code was not found.' }

      const choices = sanitiseChoices(rawChoices)
      const project = getState().projects.find((p) => p.id === record.projectId)
      const ids = sessionIds(record)
      const branch = record.investigation ? null : await currentBranch(record)
      const [git, branchPr, linked] = await Promise.all([
        record.investigation
          ? Promise.resolve(null)
          : handoffGitSummary(record.worktreePath, project?.baseRef ?? 'origin/main'),
        branch ? pullRequestFor(record.id, record.worktreePath, branch) : Promise.resolve(null),
        linkedPullRequests(prLinksOf(record))
      ])
      const pullRequests = [
        ...(branchPr ? [{ url: branchPr.url, title: branchPr.title ?? null }] : []),
        ...linked
          .filter((p) => p.url !== branchPr?.url)
          .map((p) => ({ url: p.url, title: p.title }))
      ]
      const prompt = buildTicketDraftPrompt(
        {
          title: record.title,
          projectName: project?.name ?? null,
          branch: branch ?? null,
          prompts: ids.flatMap((sid) => listUserPrompts(sid)),
          lastReply: lastAssistantMessage(record.claudeSessionId),
          pullRequests,
          commits: git?.commits.map((c) => c.subject) ?? []
        },
        choices
      )
      const started = Date.now()
      const res = await run(bin, ticketDraftArgs(prompt, choices), {
        cwd: tmpdir(),
        timeoutMs: 90_000
      })
      const result: TicketDraftResult =
        res.code !== 0 && !res.stdout.trim()
          ? {
              ok: false,
              error: res.stderr.trim().split('\n').pop() || 'Claude stopped without an answer.'
            }
          : parseTicketDraft(res.stdout, choices)
      log[result.ok ? 'info' : 'warn']('ticket draft', {
        ms: Date.now() - started,
        promptChars: prompt.length,
        ...(result.ok ? {} : { error: result.error })
      })
      return result
    }
  )

  // With a pull request already open: push the new commits to it.
  ipcMain.handle('sessions:push', async (_evt, id: string) => {
    const record = getState().sessions.find((s) => s.id === id)
    if (!record) return { ok: false, error: 'Session not found.' }
    const branch = await currentBranch(record)
    if (!branch) return { ok: false, error: "This session isn't on a branch of its own yet." }
    return pushBranch(record.worktreePath, branch)
  })

  // A small fix made in the diff view: commit the files edited there, push.
  // Every path must resolve inside the session's own worktree.
  ipcMain.handle(
    'sessions:commitPush',
    async (_evt, id: string, paths: string[], message: string) => {
      const record = getState().sessions.find((s) => s.id === id)
      if (!record) return { ok: false, error: 'Session not found.' }
      if (!Array.isArray(paths) || paths.length === 0) {
        return { ok: false, error: 'Nothing to commit.' }
      }
      if (
        paths.some((p) => typeof p !== 'string' || !resolveProjectPath([record.worktreePath], p))
      ) {
        return { ok: false, error: "A file is outside this session's worktree." }
      }
      const key = paths.find(isSecretPath)
      if (key) return { ok: false, error: `${key} looks like a key file. Not committed.` }
      const text = typeof message === 'string' ? message.trim() : ''
      if (!text) return { ok: false, error: 'Write a commit message first.' }
      const branch = await currentBranch(record)
      if (!branch) return { ok: false, error: "This session isn't on a branch of its own yet." }
      return commitPathsAndPush(record.worktreePath, branch, paths, text)
    }
  )

  // A draft pull request, out of draft: the branch's own by number, or one
  // in another repo by its GitHub address.
  ipcMain.handle('sessions:prReady', async (_evt, id: string, pr: number | string) => {
    const record = getState().sessions.find((s) => s.id === id)
    if (!record) return { ok: false, error: 'Session not found.' }
    const byNumber = typeof pr === 'number' && Number.isInteger(pr) && pr > 0
    if (!byNumber && !isPullRequestUrl(pr)) return { ok: false, error: 'No pull request.' }
    const result = await markReadyForReview(record.worktreePath, pr)
    if (result.ok && typeof pr === 'string') forgetPullRequestDetails(pr)
    return result
  })

  // The rest of what the PR panel does to an open pull request. Same target
  // rules as prReady: this branch's own by number, any other by its address.
  const prTarget = (
    id: string,
    pr: unknown
  ): { cwd: string; pr: number | string } | { error: string } => {
    const record = getState().sessions.find((s) => s.id === id)
    if (!record) return { error: 'Session not found.' }
    const byNumber = typeof pr === 'number' && Number.isInteger(pr) && pr > 0
    if (!byNumber && !isPullRequestUrl(pr)) return { error: 'No pull request.' }
    return { cwd: record.worktreePath, pr: pr as number | string }
  }
  // ---- Chat view -----------------------------------------------------------
  // The conversation from the transcript, Claude's open prompts (held by the
  // hook server, engine/prompts.ts), and a message box that types into the
  // session's pane like the terminal would.
  const PANE_ID = /^%\d{1,6}$/
  const CLAUDE_ID = /^[A-Za-z0-9-]{8,64}$/
  ipcMain.handle('chat:transcript', (_evt, claudeSessionId: unknown, known: unknown) => {
    if (typeof claudeSessionId !== 'string' || !CLAUDE_ID.test(claudeSessionId)) return null
    // The chief's file appears with its first message: do not wait out a cached miss.
    if (claudeSessionId === getState().chiefAgent?.claudeSessionId)
      forgetTranscriptMiss(claudeSessionId)
    return readChat(claudeSessionId, typeof known === 'string' ? known : undefined)
  })
  ipcMain.handle('chat:image', (_evt, claudeSessionId: unknown, key: unknown) =>
    typeof claudeSessionId === 'string' &&
    CLAUDE_ID.test(claudeSessionId) &&
    typeof key === 'string' &&
    key.length < 200
      ? readChatImage(claudeSessionId, key)
      : null
  )
  // A listed attachment that is an image, so the message can show the picture.
  ipcMain.handle('chat:file-image', (_evt, path: unknown) =>
    typeof path === 'string' && path.length < 1000 ? readAttachmentImage(path) : null
  )
  // Files go the way Home's composer sends them: each path checked by main,
  // then listed after the message for Claude to read.
  ipcMain.handle('chat:send', async (_evt, paneId: unknown, text: unknown, paths: unknown) => {
    if (typeof paneId !== 'string' || !PANE_ID.test(paneId))
      return { ok: false, error: 'No terminal.' }
    const files: string[] = []
    for (const p of Array.isArray(paths) ? paths.slice(0, 10) : []) {
      if (typeof p !== 'string') continue
      const checked = validateAttachmentPath(p)
      if (!checked.ok) return { ok: false, error: `${checked.name}: ${checked.error}` }
      files.push(checked.path)
    }
    const words = typeof text === 'string' ? text.slice(0, 100_000) : ''
    if (!words.trim() && files.length === 0) return { ok: false, error: 'Nothing to send.' }
    return deliverPrompt(paneId, withAttachments(words.trim(), files))
  })
  ipcMain.handle('chat:interrupt', async (_evt, paneId: unknown) =>
    typeof paneId === 'string' && PANE_ID.test(paneId)
      ? interruptPane(paneId)
      : { ok: false, error: 'No terminal.' }
  )
  // What Claude Code's own status line says it's doing, read off the pane.
  ipcMain.handle('chat:activity', async (_evt, paneId: unknown) =>
    typeof paneId === 'string' && PANE_ID.test(paneId)
      ? parseActivity(await capturePane(paneId, 0))
      : null
  )
  // Shells and agents still running after Claude's turn, from its status bar.
  ipcMain.handle('chat:background', async (_evt, paneId: unknown) =>
    typeof paneId === 'string' && PANE_ID.test(paneId)
      ? parseBackground(await capturePane(paneId, 0))
      : null
  )
  // A choice Claude Code draws itself (no hook fires for it), read off the pane.
  ipcMain.handle('chat:choice', async (_evt, paneId: unknown) =>
    typeof paneId === 'string' && PANE_ID.test(paneId)
      ? parseTerminalChoice(await capturePane(paneId, 0))
      : null
  )
  ipcMain.handle('chat:choose', async (_evt, paneId: unknown, from: unknown, to: unknown) => {
    const small = (n: unknown): n is number =>
      Number.isInteger(n) && (n as number) >= 0 && (n as number) <= 20
    return typeof paneId === 'string' && PANE_ID.test(paneId) && small(from) && small(to)
      ? chooseOption(paneId, from, to)
      : { ok: false, error: 'No terminal.' }
  })
  ipcMain.handle('prompts:list', () => listPrompts())
  ipcMain.handle('prompts:answer', (_evt, id: unknown, answer: unknown) => {
    const a = (answer ?? {}) as Record<string, unknown>
    if (typeof id !== 'string') return { ok: false, error: 'No prompt.' }
    let parsed: PromptAnswer | null = null
    if (a.kind === 'allow' || a.kind === 'allowAlways') parsed = { kind: a.kind }
    else if (a.kind === 'deny')
      parsed = {
        kind: 'deny',
        message: typeof a.message === 'string' ? a.message.slice(0, 2000) : undefined
      }
    else if (a.kind === 'approvePlan')
      parsed = { kind: 'approvePlan', mode: a.mode === 'acceptEdits' ? 'acceptEdits' : 'default' }
    else if (a.kind === 'answers' && a.answers && typeof a.answers === 'object')
      parsed = { kind: 'answers', answers: a.answers as Record<string, string> }
    if (!parsed) return { ok: false, error: 'Unknown answer.' }
    return answerPrompt(id, parsed)
  })
  setPromptsListener(() => {
    const prompts = listPrompts()
    for (const win of BrowserWindow.getAllWindows())
      win.webContents.send('prompts:changed', prompts)
  })
  setInterval(() => {
    if (listPrompts().length) sweepAnsweredPrompts()
  }, 1000).unref()

  // Types one of ASKS into the session's terminal, as if you had.
  ipcMain.handle('sessions:askClaude', async (_evt, id: string, ask: unknown) => {
    const prompt = typeof ask === 'string' ? ASKS[ask] : undefined
    if (!prompt) return { ok: false, error: 'nothing to ask' }
    const record = getState().sessions.find((s) => s.id === id)
    if (!record?.tmuxPaneId) return { ok: false, error: 'Claude isn’t running in this session' }
    return deliverPrompt(record.tmuxPaneId, prompt)
  })

  ipcMain.handle('sessions:prStatus', async (_evt, id: string, pr: unknown) => {
    const t = prTarget(id, pr)
    return 'error' in t ? { ok: false, error: t.error } : pullRequestStatus(t.cwd, t.pr)
  })
  ipcMain.handle('sessions:prDetails', async (_evt, id: string, pr: unknown) => {
    const t = prTarget(id, pr)
    return 'error' in t ? { ok: false, error: t.error } : pullRequestDetailsFull(t.cwd, t.pr)
  })
  ipcMain.handle(
    'sessions:prCheckLog',
    async (_evt, id: string, pr: unknown, checkUrl: unknown) => {
      const t = prTarget(id, pr)
      if ('error' in t) return { ok: false, error: t.error }
      return failedCheckLog(t.cwd, typeof checkUrl === 'string' ? checkUrl : null, t.pr)
    }
  )
  ipcMain.handle('sessions:prDraft', async (_evt, id: string, pr: unknown) => {
    const t = prTarget(id, pr)
    if ('error' in t) return { ok: false, error: t.error }
    const result = await convertToDraft(t.cwd, t.pr)
    if (result.ok && typeof t.pr === 'string') forgetPullRequestDetails(t.pr)
    return result
  })
  ipcMain.handle(
    'sessions:prClose',
    async (_evt, id: string, pr: unknown, deleteBranch: boolean) => {
      const t = prTarget(id, pr)
      if ('error' in t) return { ok: false, error: t.error }
      const result = await closePullRequest(t.cwd, t.pr, deleteBranch === true)
      if (result.ok && typeof t.pr === 'string') forgetPullRequestDetails(t.pr)
      return result
    }
  )
  ipcMain.handle(
    'sessions:prMerge',
    async (_evt, id: string, pr: unknown, method: unknown, deleteBranch: boolean) => {
      const t = prTarget(id, pr)
      if ('error' in t) return { ok: false, error: t.error }
      if (method !== 'squash' && method !== 'merge' && method !== 'rebase')
        return { ok: false, error: 'No merge method.' }
      const result = await mergePullRequest(
        t.cwd,
        t.pr,
        method as MergeMethod,
        deleteBranch === true
      )
      if (result.ok && typeof t.pr === 'string') forgetPullRequestDetails(t.pr)
      return result
    }
  )

  // Ship flow, step 2 — push the branch and open the pull request. Title and
  // body are built in the renderer (it already has the hand-off note and the
  // linked ticket) and sent as plain strings; this only resolves the
  // worktree and branch, same as every other session action here.
  ipcMain.handle(
    'sessions:ship',
    async (_evt, id: string, title: string, body: string, draft: boolean) => {
      const record = getState().sessions.find((s) => s.id === id)
      if (!record) return { ok: false, error: 'Session not found.' }
      const branch = await currentBranch(record)
      if (!branch) {
        return {
          ok: false,
          error: `This session isn't on a branch of its own yet. Ask the agent to make one (git switch -c <name>), then ship.`
        }
      }
      return pushAndCreatePr(record.worktreePath, branch, title, body, draft)
    }
  )
}
