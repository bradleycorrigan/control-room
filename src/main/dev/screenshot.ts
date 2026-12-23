import { app, BrowserWindow, ipcMain } from 'electron'
import { createHash } from 'crypto'
import { mkdir, writeFile, unlink } from 'fs/promises'
import { join } from 'path'
import { log } from '../log'
import { setEffectHook } from '../engine/effectLog'

// Dev-only capture flow, gated behind CR_SHOT. Verifier agents use this to
// LOOK at the UI (npm run shot -- <screen> <theme>) instead of only grepping
// source. Never runs in a packaged build.
export const isScreenshotMode = !app.isPackaged && process.env.CR_SHOT === '1'

// CR_BACKGROUND=1 (set by gate.mjs for every run that doesn't read window
// focus): the window is never shown or focused and the app stays out of the
// Dock, so a gate run doesn't pop up over whatever the person is doing. The
// window is still created at its usual size and still paints, so layout
// checks, input events and failure screenshots work. `npm run gate:focus`
// leaves it off and keeps a visible, focused window.
export const isBackgroundRun = isScreenshotMode && process.env.CR_BACKGROUND === '1'

// The fixture's tmux session. Each checkout has its own name (scripts/fixtures/
// fixture-name.ts); the gate passes it in. Falls back to the old shared name
// for anyone who runs the app by hand without it.
// This checkout's fixture tmux session: the gate passes it in, and a hand-run
// `npm run shot:fixture` (cwd = repo root) works it out the same way as
// scripts/fixtures/fixture-name.ts, so it never lands on another checkout's panes.
const FIXTURE_TMUX =
  process.env.CR_FIXTURE_TMUX ??
  `cr-fixture-${createHash('sha1').update(process.cwd()).digest('hex').slice(0, 8)}`

// `app.exit(code)` tears the process down immediately and skips `before-quit`
// — the handler in index.ts that stops tmux control clients and ptys and
// flushes the last debounced fixture save. A failed shot run (including the
// gate's interactions run) left all of that running. `app.quit()` runs that
// cleanup first; `will-quit` is where the exit code is still ours to set.
function exitWithCode(code: number): void {
  app.once('will-quit', (e) => {
    e.preventDefault()
    app.exit(code)
  })
  app.quit()
}

// Which actions a check watches: every IPC that sends, merges, ships, cleans up
// or starts something. Recorded with the time main began running it, so a check
// can say "nothing fired before the tap" and "the second merge waited".
const WATCHED = new Set([
  'sessions:prMerge',
  'sessions:continueWith',
  'sessions:ship',
  'sessions:commitPush',
  'sessions:create',
  'sessions:archive',
  'git:cleanup',
  'prompts:answer',
  'chat:send',
  'delivery:send'
])
const invokeLog: { channel: string; at: number; args: unknown[] }[] = []
const invokeDelay = new Map<string, number>()

/** Wraps ipcMain.handle so watched channels are logged. Call before any handler is registered. */
export function installInvokeLog(): void {
  // The card runner does its work in main without an IPC call: it reports each step here
  // under the old channel name, so checks still see it and can slow it down.
  setEffectHook(async (channel, args) => {
    if (!WATCHED.has(channel)) return
    invokeLog.push({ channel, at: Date.now(), args })
    const wait = invokeDelay.get(channel) ?? 0
    if (wait > 0) await new Promise((r) => setTimeout(r, wait))
  })
  const original = ipcMain.handle.bind(ipcMain)
  ipcMain.handle = ((channel: string, listener: Parameters<typeof ipcMain.handle>[1]) =>
    original(channel, async (evt, ...args) => {
      if (WATCHED.has(channel)) {
        invokeLog.push({ channel, at: Date.now(), args })
        const wait = invokeDelay.get(channel) ?? 0
        if (wait > 0) await new Promise((r) => setTimeout(r, wait))
      }
      return listener(evt, ...args)
    })) as typeof ipcMain.handle
}

/** Fixture transcripts moved aside by dev:hide-transcript, by session id. */
const hiddenTranscripts = new Map<string, string>()

export async function runScreenshotFlow(win: BrowserWindow): Promise<void> {
  const outDir = process.env.CR_SHOT_OUT_DIR ?? join(process.cwd(), '.dev', 'shots')
  const width = process.env.CR_SHOT_WIDTH ? parseInt(process.env.CR_SHOT_WIDTH, 10) : undefined
  // Verifier-only escape hatch for a screen taller than the default window
  // (e.g. Overview's History section, below the fold) — not part of the
  // documented `npm run shot -- <screen> <theme> [width]` interface.
  const heightOverride = process.env.CR_SHOT_HEIGHT
    ? parseInt(process.env.CR_SHOT_HEIGHT, 10)
    : undefined

  // Parse combinations from env var. For backward compatibility, also support
  // CR_SHOT_SCREEN/THEME single-shot mode.
  interface ShotCombo {
    screen: string
    theme: string
    name?: string
  }

  let combos: ShotCombo[] = []
  if (process.env.CR_SHOT_COMBOS) {
    try {
      combos = JSON.parse(process.env.CR_SHOT_COMBOS)
    } catch {
      log.error('dev-shot: failed to parse CR_SHOT_COMBOS')
      exitWithCode(1)
      return
    }
  } else {
    // Backward compatibility: single-shot mode
    const screen = process.env.CR_SHOT_SCREEN ?? ''
    const theme = process.env.CR_SHOT_THEME ?? ''
    const name = process.env.CR_SHOT_NAME ?? `${screen || 'app'}-${theme || 'default'}`
    combos = [{ screen, theme, name }]
  }

  if (combos.length === 0) {
    log.error('dev-shot: no combinations to capture')
    exitWithCode(1)
    return
  }

  if ((width && Number.isFinite(width)) || (heightOverride && Number.isFinite(heightOverride))) {
    const [defaultWidth, defaultHeight] = win.getSize()
    win.setSize(
      width && Number.isFinite(width) ? width : defaultWidth,
      heightOverride && Number.isFinite(heightOverride) ? heightOverride : defaultHeight
    )
  }

  await mkdir(outDir, { recursive: true })

  // Interaction checks drive the app with real input — a click, a key, a
  // modifier — through Chromium's own input pipeline, so a test exercises
  // the same path a hand on the trackpad does (⌘W's before-input-event
  // included), not a synthetic DOM event that skips half of it.
  // Hidden sessions persist; a check that hides one resets them first, so the
  // gate passes run after run on the same fixture.
  ipcMain.handle('dev:unhide-sessions', async () => {
    const { mutate } = await import('../store/store')
    mutate((draft) => {
      draft.hiddenSessionIds = []
    })
    return true
  })
  // Which branches have which pull request, in place of gh (null puts gh back).
  ipcMain.handle('dev:branch-prs', async (_evt, prs: unknown) => {
    const { setFixtureBranchPrs } = await import('../exec/git')
    setFixtureBranchPrs(prs && typeof prs === 'object' ? (prs as Record<string, never>) : null)
    const { forgetWorktreePrCache } = await import('../ipc')
    const { getState } = await import('../store/store')
    for (const project of getState().projects) forgetWorktreePrCache(project.id)
    return true
  })
  // The commit a project's local branch points at, so a check can name it as a pull request's last commit.
  ipcMain.handle('dev:branch-tip', async (_evt, projectId: string, branch: string) => {
    const { branchTip } = await import('../exec/git')
    const { getState } = await import('../store/store')
    const project = getState().projects.find((p) => p.id === projectId)
    return project ? branchTip(project.repoPath, branch) : null
  })
  // Forgets the chief's session, watches and earlier days, so the next use starts a
  // brand-new chief on an empty conversation (as on a first launch).
  ipcMain.handle('dev:chief-reset', async () => {
    const { mutate } = await import('../store/store')
    const { closeFixtureChief } = await import('../engine/chiefAgent')
    mutate((d) => {
      delete d.chiefAgent
    })
    closeFixtureChief()
    await new Promise((r) => setTimeout(r, 600))
    return true
  })
  // Moves the chief's clock on, so the next use is a new day (hours, default 24).
  ipcMain.handle('dev:chief-advance-day', async (_evt, hours: unknown) => {
    const { advanceChiefClock } = await import('../engine/chiefDay')
    advanceChiefClock(typeof hours === 'number' ? hours : 24)
    return true
  })
  // Makes the running chief look like it started on an older build, as after an update.
  ipcMain.handle('dev:chief-stale-build', async () => {
    const { mutate } = await import('../store/store')
    mutate((d) => {
      if (d.chiefAgent) d.chiefAgent.build = 'older-build'
    })
    return true
  })
  // Starts the chief's proposals over: none kept.
  ipcMain.handle('dev:proposals-reset', async () => {
    const { mutate } = await import('../store/store')
    mutate((d) => {
      d.proposals = []
    })
    for (const win of BrowserWindow.getAllWindows()) win.webContents.send('proposals:changed', [])
    return true
  })
  // n throwaway sessions, each with an open card from the chief for `action`, as if the chief
  // proposed them in one go. n = 0 removes the sessions it made. Returns the card ids.
  ipcMain.handle('dev:proposals-seed-batch', async (_evt, action: string, n: number) => {
    const { mutate, getState } = await import('../store/store')
    const { addManualProposal } = await import('../ipc-proposals')
    const PREFIX = 'batch-seed-'
    mutate((d) => {
      d.sessions = d.sessions.filter((s) => !s.id.startsWith(PREFIX))
    })
    const base = getState().sessions.find((s) => !s.archivedAt && !s.deletedAt)
    if (!base || n <= 0) return []
    const ids: string[] = []
    for (let i = 1; i <= n; i++) {
      const id = `${PREFIX}${i}`
      mutate((d) => {
        d.sessions.push({
          ...base,
          id,
          title: `Batch session ${i}`,
          branch: `batch/seed-${i}`,
          dirName: `batch-seed-${i}`,
          worktreePath: `${base.worktreePath}-batch-seed-${i}`,
          workspaceFile: null,
          tmuxWindowId: null,
          tmuxPaneId: null,
          claudeSessionId: null,
          archivedAt: null,
          deletedAt: null
        })
      })
      const made = addManualProposal(
        {
          action,
          target: id,
          sessionId: id,
          title: `Batch session ${i}`,
          dot: 'idle',
          what: action === 'clean-up' ? 'its work is merged' : 'the chief suggests closing it',
          payload:
            action === 'clean-up'
              ? `Remove the folder and delete the branch batch/seed-${i}.`
              : `Close Batch session ${i}.`,
          reason: 'Suggested by the chief.',
          covers: []
        },
        'model'
      )
      if (made) ids.push(made.id)
    }
    return ids
  })
  // The chief's watches, to see what a start with report_back set up.
  ipcMain.handle('dev:chief-watches', async () => {
    const { getState } = await import('../store/store')
    return getState().chiefAgent?.watches ?? []
  })
  // The chief's MCP server, called over real HTTP the way the chief's Claude would.
  // auth false sends the wrong token, to see it refused.
  ipcMain.handle(
    'dev:chief-mcp',
    async (_evt, method: string, params: unknown, auth: boolean = true) => {
      const { chiefMcpPort, chiefMcpToken, startChiefMcp } = await import('../engine/chiefMcp')
      await startChiefMcp()
      const res = await fetch(`http://127.0.0.1:${chiefMcpPort()}/mcp`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          authorization: `Bearer ${auth ? chiefMcpToken() : 'wrong'}`
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params })
      })
      const body = res.status === 202 ? null : await res.json().catch(() => null)
      return { status: res.status, body }
    }
  )
  // Runs the fake Claude inside a fixture session's own pane, so a message typed there
  // reaches a transcript. Null stops it (Ctrl-C).
  ipcMain.handle('dev:fake-claude', async (_evt, sessionId: string, on: boolean) => {
    const { liveSessionsSnapshot } = await import('../engine/inbox')
    const { runTmux } = await import('../exec/run')
    const live = liveSessionsSnapshot().find((l) => l.record?.id === sessionId)
    const pane = live?.tmux?.paneId
    const bin = process.env.CR_CHIEF_BIN
    if (!pane || !bin || !live?.claudeSessionId) return false
    await runTmux(['send-keys', '-t', pane, 'C-c'])
    if (!on) return true
    await new Promise((r) => setTimeout(r, 300))
    const env = `CR_CLAUDE_PROJECTS_DIR='${process.env.CR_CLAUDE_PROJECTS_DIR}'`
    await runTmux([
      'send-keys',
      '-t',
      pane,
      '-l',
      '--',
      `${env} node '${bin}' --session-id '${live.claudeSessionId}' --no-session-file`
    ])
    await runTmux(['send-keys', '-t', pane, 'C-m'])
    await new Promise((r) => setTimeout(r, 1200))
    return true
  })
  // A row as if the poller had made it: what the chief's events listen to.
  ipcMain.handle('dev:chief-event', async (_evt, row: object) => {
    const { addInboxItems } = await import('../engine/inbox')
    addInboxItems([
      {
        id: `dev-${Date.now()}`,
        at: Date.now(),
        read: false,
        cleared: false,
        sessionKey: null,
        url: null,
        ticketKey: null,
        prNumber: null,
        ...row
      } as never
    ])
    return true
  })
  // Turns the gate's stand-in pull requests off for a section that needs sessions without any.
  const prFixture = process.env.CR_PR_FIXTURE
  ipcMain.handle('dev:pr-fixture', (_evt, on: boolean) => {
    // Off: no session has a stand-in pull request, but merge and ship stay faked.
    if (on && prFixture) {
      process.env.CR_PR_FIXTURE = prFixture
      delete process.env.CR_SHIP_FIXTURE
    } else {
      delete process.env.CR_PR_FIXTURE
      process.env.CR_SHIP_FIXTURE = '1'
    }
    return true
  })
  // The Branch switcher check's setup: the project folder steps off main (detached,
  // changes kept) and a stray worktree named "main" holds it, as in a real repo.
  ipcMain.handle('dev:main-stray', async (_evt, action: string) => {
    const { getState } = await import('../store/store')
    const { run } = await import('../exec/run')
    const repo = getState().projects.find((p) => p.id === 'fixture-project')?.repoPath
    if (!repo) return 'no project'
    const stray = `${repo}.worktrees/main`
    const g = async (cwd: string, ...args: string[]): Promise<string> => {
      const r = await run('git', ['-C', cwd, ...args])
      return r.code === 0 ? '' : r.stderr.trim()
    }
    if (action === 'on') {
      // The app reads this repo in the background, so a git lock can make one try fail.
      let err = ''
      for (let i = 0; i < 4; i++) {
        err =
          (await g(repo, 'switch', '--detach')) || (await g(repo, 'worktree', 'add', stray, 'main'))
        if (!err) return ''
        await new Promise((r) => setTimeout(r, 500))
      }
      return err
    }
    if (action === 'dirty') {
      await writeFile(join(stray, 'STRAY.txt'), 'unsaved\n').catch(() => undefined)
      return ''
    }
    if (action === 'clean') {
      await unlink(join(stray, 'STRAY.txt')).catch(() => undefined)
      return ''
    }
    if (action === 'branch')
      return (await run('git', ['-C', stray, 'branch', '--show-current'])).stdout.trim()
    if (action === 'off') {
      const out = await g(repo, 'worktree', 'remove', '--force', stray)
      void out
      await g(repo, 'worktree', 'prune')
      return g(repo, 'switch', 'main')
    }
    return 'unknown action'
  })
  ipcMain.handle('dev:ipc-log', () => invokeLog)
  // Writes a day's event file as given (one event per line), under the app's own data folder,
  // so a check can seed a past day. Today's file goes through the log so its cache stays right.
  ipcMain.handle('dev:event-day', async (_evt, date: unknown, events: unknown) => {
    const { writeDayForCheck } = await import('../engine/eventLog')
    return typeof date === 'string' && Array.isArray(events)
      ? writeDayForCheck(date, events as never[])
      : false
  })
  // A message whose Claude never started, without waiting out the 20 seconds.
  ipcMain.handle('dev:unsent', async (_evt, sessionId: string, text: string) => {
    const { holdMessage, settleMessage } = await import('../unsent')
    settleMessage(holdMessage(sessionId, text), 'Claude didn’t start')
  })
  ipcMain.handle('dev:ipc-log-clear', () => {
    invokeLog.length = 0
    return true
  })
  ipcMain.handle('dev:ipc-delay', (_evt, channel: string, ms: number) => {
    invokeDelay.set(String(channel), Number(ms) || 0)
    return true
  })
  ipcMain.handle('dev:jira-sprint-patch', async (_evt, id: number, patch: object) => {
    const { fixtureSprintPatch } = await import('../exec/jira')
    return fixtureSprintPatch(id, patch)
  })
  // A row (or several) in the Inbox, and when you "left", for the digest.
  ipcMain.handle('dev:inbox-seed', async (_evt, items: unknown, awaySince: unknown) => {
    const { seedForCheck } = await import('../engine/inbox')
    seedForCheck(
      Array.isArray(items) ? (items as Parameters<typeof seedForCheck>[0]) : [],
      typeof awaySince === 'number' ? awaySince : null
    )
    return true
  })
  // Empties a day's old handled record, so a check can see Done today read from the event log alone.
  ipcMain.handle('dev:clear-handled', async (_evt, date: string) => {
    const { mutate } = await import('../store/store')
    mutate((d) => {
      const day = d.days?.[date]
      if (day) d.days = { ...(d.days ?? {}), [date]: { ...day, handled: [] } }
    })
    return true
  })
  ipcMain.handle('dev:jira-filler', async (_evt, count: number) => {
    const { fixtureFiller } = await import('../exec/jira')
    return fixtureFiller(Number(count) || 0)
  })
  // A page check saves the window as it stands, to .dev/shots/<name>.png.
  ipcMain.handle('dev:capture', async (_evt, name: string) => {
    const dir = join(process.cwd(), '.dev', 'shots')
    await mkdir(dir, { recursive: true })
    const image = await win.webContents.capturePage()
    await writeFile(join(dir, `${String(name).replace(/[^\w-]/g, '')}.png`), image.toPNG())
    return true
  })
  ipcMain.handle('dev:input', (_evt, input: Electron.InputEvent) => {
    win.webContents.sendInputEvent(input as Parameters<typeof win.webContents.sendInputEvent>[0])
  })
  // Which page-check sections to run (the gate's --grep), from CR_PAGES_SECTIONS.
  // Empty means all of them.
  // The chat view's prompt card, without a live Claude: a held prompt with no
  // hook behind it, and the reply it would have sent, for the check to read.
  ipcMain.handle('dev:seed-prompt', async (_evt, raw: unknown) => {
    const { seedPrompt } = await import('../engine/prompts')
    return seedPrompt(raw)
  })
  ipcMain.handle('dev:last-prompt-reply', async () => {
    const { lastSeededReply } = await import('../engine/prompts')
    return lastSeededReply()
  })
  // A session that has just started: Claude Code hasn't written its
  // transcript yet. Moves a fixture transcript aside, and back.
  ipcMain.handle('dev:hide-transcript', async (_evt, sessionId: string, hide: boolean) => {
    if (!process.env.CR_SESSIONS_DIR) return false
    const { findSessionTranscriptPath } = await import('../exec/transcripts')
    const { renameSync, existsSync } = await import('node:fs')
    const path = hide ? findSessionTranscriptPath(sessionId) : hiddenTranscripts.get(sessionId)
    if (!path) return false
    if (hide) {
      renameSync(path, `${path}.hidden`)
      hiddenTranscripts.set(sessionId, path)
    } else if (existsSync(`${path}.hidden`)) {
      renameSync(`${path}.hidden`, path)
      hiddenTranscripts.delete(sessionId)
    }
    return true
  })
  // A reply arriving while the chat is open, as Claude Code would write it:
  // one assistant line appended to the session's transcript.
  ipcMain.handle('dev:chat-reply', async (_evt, sessionId: string, text: string) => {
    const { findSessionTranscriptPath } = await import('../exec/transcripts')
    const { appendFileSync } = await import('node:fs')
    const path = findSessionTranscriptPath(sessionId)
    if (!path) return false
    const line = {
      type: 'assistant',
      uuid: `dev-reply-${Date.now()}`,
      timestamp: new Date().toISOString(),
      message: { role: 'assistant', content: [{ type: 'text', text }] }
    }
    // The fixture's transcripts may not end in a newline, as Claude Code's
    // do; joined onto the last line, the new one would not parse.
    const { readFileSync } = await import('node:fs')
    const lead = readFileSync(path, 'utf8').endsWith('\n') ? '' : '\n'
    appendFileSync(path, `${lead}${JSON.stringify(line)}\n`)
    return true
  })
  // Any transcript lines, as Claude Code would write them: for shapes a plain
  // reply doesn't cover (a ! command, a tool call).
  ipcMain.handle('dev:chat-lines', async (_evt, sessionId: string, lines: object[]) => {
    const { findSessionTranscriptPath } = await import('../exec/transcripts')
    const { appendFileSync, readFileSync } = await import('node:fs')
    const path = findSessionTranscriptPath(sessionId)
    if (!path || !Array.isArray(lines)) return false
    const lead = readFileSync(path, 'utf8').endsWith('\n') ? '' : '\n'
    const now = Date.now()
    const text = lines
      .map((l, i) =>
        JSON.stringify({
          uuid: `dev-line-${now}-${i}`,
          timestamp: new Date(now + i).toISOString(),
          ...l
        })
      )
      .join('\n')
    appendFileSync(path, `${lead}${text}\n`)
    return true
  })
  // Reveal in Finder / Open are recorded, not run, while the gate runs. Also
  // gives a file that exists, inside the fixture folder.
  ipcMain.handle('dev:path-actions', async () => {
    const { lastPathAction } = await import('../exec/pathActions')
    return {
      last: lastPathAction(),
      sample: join(process.env.CR_SESSIONS_DIR ?? '', 'waiting.json')
    }
  })
  ipcMain.handle('dev:pages-sections', () => process.env.CR_PAGES_SECTIONS ?? '')
  // Minimise/restore, for checks of what a window looks like coming back.
  ipcMain.handle('dev:window', async (_evt, action: 'minimize' | 'restore') => {
    // A background run never touches the window's state or focus.
    if (isBackgroundRun) return
    if (action === 'minimize') win.minimize()
    else {
      win.restore()
      // win.focus() alone can't take focus from another app on macOS (a
      // shard window still closing, or whatever the person is using), and the
      // tooltip check then saw "window focused: no". Dev-only.
      if (process.platform === 'darwin') app.focus({ steal: true })
      win.focus()
    }
  })
  // Resizes the window, for layouts that change with width. `null` puts it
  // back to the size it had before the first call. Dev-only.
  let sizeBefore: [number, number] | null = null
  ipcMain.handle('dev:window-size', (_evt, size: { width: number; height: number } | null) => {
    if (size) {
      sizeBefore ??= win.getSize() as [number, number]
      win.setSize(size.width, size.height)
    } else if (sizeBefore) {
      win.setSize(sizeBefore[0], sizeBefore[1])
      sizeBefore = null
    }
  })
  // Rewrites one fixture session's status file, the way Claude Code does when
  // a turn starts or ends — for timing how fast the app notices. Fixture
  // directory only; never a real session.
  ipcMain.handle('dev:set-fixture-status', async (_evt, file: string, status: string) => {
    const dir = process.env.CR_SESSIONS_DIR
    if (!dir || !/^[a-z-]+\.json$/.test(file)) return
    const { readFile, writeFile: write } = await import('fs/promises')
    const path = join(dir, file)
    const data = JSON.parse(await readFile(path, 'utf8'))
    data.status = status
    data.statusUpdatedAt = Date.now()
    await write(path, JSON.stringify(data, null, 2))
  })
  // What macOS does with a screenshot dragged from its preview thumbnail: a
  // real PNG in a TemporaryItems/NSIRD_screencaptureui_… folder, deleted
  // moments after the drop. The page checks make one, drop it, then delete it.
  ipcMain.handle('dev:fresh-screenshot', async () => {
    const { tmpdir } = await import('os')
    const dir = join(tmpdir(), 'TemporaryItems', `NSIRD_screencaptureui_${Date.now()}`)
    await mkdir(dir, { recursive: true })
    const path = join(dir, 'Screenshot 2026-09-25 at 09.00.00.png')
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64'
    )
    await writeFile(path, png)
    return path
  })
  ipcMain.handle('dev:delete-fresh-screenshot', async (_evt, path: string) => {
    if (!/NSIRD_screencaptureui_\d+/.test(path)) return
    const { rm } = await import('fs/promises')
    await rm(join(path, '..'), { recursive: true, force: true })
  })
  // Chromium's own warnings about GPU contexts, counted for the page checks:
  // "Too many active WebGL contexts" is what came before the terminal's sad face.
  let webglWarnings = 0
  win.webContents.on('console-message', (...args: unknown[]) => {
    const first = args[0] as { message?: string } | undefined
    const message = typeof args[2] === 'string' ? args[2] : (first?.message ?? '')
    if (/WebGL contexts|CONTEXT_LOST_WEBGL/i.test(message)) webglWarnings++
  })
  ipcMain.handle('dev:webgl-warnings', () => webglWarnings)
  // Hands a real fixture pane a "prompt" the way a new session's first prompt
  // goes in — with invisible characters and CRLFs in it — and reports whether
  // it actually ran (the shell echoes it back) without a second Enter.
  ipcMain.handle('dev:deliver-prompt', async () => {
    const { runTmux } = await import('../exec/run')
    const { deliverPrompt } = await import('../exec/tmux')
    const panes = await runTmux(['list-panes', '-s', '-t', `=${FIXTURE_TMUX}`, '-F', '#{pane_id}'])
    const pane = panes.stdout.split('\n').find(Boolean)
    if (!pane) return { ok: false, detail: 'no fixture pane' }
    // Start from an empty command line. A previous run's Ctrl-key check
    // leaves a literal ^F there, which turned this into `^Fecho …` and failed
    // every gate run after the first on the same fixture.
    await runTmux(['send-keys', '-t', pane, 'C-c'])
    await new Promise((r) => setTimeout(r, 300))
    const marker = `cr-prompt-${Date.now()}`
    const zw = String.fromCharCode(0x200b)
    const result = await deliverPrompt(pane, `echo ${zw}${marker}\r\n`)
    await new Promise((r) => setTimeout(r, 800))
    const out = await runTmux(['capture-pane', '-p', '-t', pane, '-S', '-20'])
    const ran = out.stdout.split('\n').some((l) => l.trim() === marker)
    return { ok: result.ok && ran, detail: result.error ?? (ran ? 'ran' : 'not run') }
  })
  // What's on the clipboard, for checks that copy through the terminal.
  ipcMain.handle('dev:clipboard-text', async () => {
    const { clipboard } = await import('electron')
    return clipboard.readText()
  })
  // Types a command into every fixture pane (e.g. printing block characters
  // for a look at how the terminal draws them).
  ipcMain.handle('dev:pane-command', async (_evt, command: string) => {
    const { runTmux } = await import('../exec/run')
    const panes = await runTmux(['list-panes', '-s', '-t', `=${FIXTURE_TMUX}`, '-F', '#{pane_id}'])
    for (const pane of panes.stdout.split('\n').filter(Boolean)) {
      // Start from an empty line: an earlier check can leave keys typed there.
      await runTmux(['send-keys', '-t', pane, 'C-c'])
      await runTmux(['send-keys', '-t', pane, '-l', '--', command])
      await runTmux(['send-keys', '-t', pane, 'C-m'])
    }
  })
  // The "+" terminal button splits a session's pane; the new shell must start
  // in that session's worktree. Picks a fixture pane that isn't the active
  // one, since tmux's own formats resolve against the active pane.
  ipcMain.handle('dev:split-check', async () => {
    const { runTmux } = await import('../exec/run')
    const { splitWindow } = await import('../exec/tmux')
    const panes = await runTmux([
      'list-panes',
      '-s',
      '-t',
      `=${FIXTURE_TMUX}`,
      '-F',
      '#{pane_active}#{window_active} #{pane_id} #{pane_current_path}'
    ])
    const target = panes.stdout
      .split('\n')
      .map((l) => l.split(' '))
      .find(([active, , path]) => active !== '11' && path?.includes('worktrees'))
    if (!target) return { target: null, got: null }
    const made = await splitWindow(target[1])
    if (!made.ok || !made.paneId) return { target: target[2], got: made.error ?? null }
    await new Promise((r) => setTimeout(r, 400))
    const got = await runTmux(['display-message', '-p', '-t', made.paneId, '#{pane_current_path}'])
    await runTmux(['kill-pane', '-t', made.paneId])
    // As terminal:splitPane and closePane do: panes changed, so look again now.
    const { triggerImmediateTick } = await import('../engine/poller')
    triggerImmediateTick()
    return { target: target[2], got: got.stdout.trim() }
  })
  ipcMain.handle('dev:log', (_evt, message: string) => {
    log.info(`dev-check: ${message}`)
    // A check's SUMMARY is its last word. The renderer's ready signal after
    // it sometimes never arrived, and the run then sat out the whole time
    // cap — the "485s" tab runs that were really 35s.
    if (message.startsWith('SUMMARY')) setTimeout(() => readyResolve?.(), 500)
  })

  // Set up a single persistent handler for shot-ready that resolves a per-combo promise
  let readyResolve: (() => void) | null = null
  // The renderer announces when its shot listener is attached. That, not the
  // page load event, is when a command can actually be received: did-finish-load
  // fires before React has mounted, and `dev:shot-command` is an event, not a
  // queue, so a command sent then is simply dropped and the shot falls through
  // to the safety net on whatever screen the app booted to.
  let rendererListening = false
  let pendingSend: (() => void) | null = null
  ipcMain.handle('dev:shot-listening', () => {
    rendererListening = true
    pendingSend?.()
  })
  interface ShotReport {
    hadActivator: boolean
    failure: string | null
  }
  let lastReport: ShotReport | null = null
  ipcMain.handle('dev:shot-ready', (_evt, report?: unknown) => {
    log.info('dev-shot: renderer ready', { report })
    lastReport = report as ShotReport
    if (readyResolve) {
      readyResolve()
      readyResolve = null
    }
  })

  // What each combo actually did, so the run can exit non-zero on a real
  // failure instead of always looking like success. Exit code used to be
  // meaningless either way — 0 on an unknown screen name (it silently
  // captured whatever was on screen), and a bogus 1 whenever the process
  // was still doing teardown (ptys, tmux control sessions) when the outer
  // script's own timeout fired, even though the PNG had already landed.
  const failures: string[] = []

  // Capture each combination
  for (const combo of combos) {
    const { screen, theme } = combo
    const name = combo.name ?? `${screen || 'app'}-${theme || 'default'}`
    lastReport = null
    // Local to this combo, not shared: a shared flag meant an earlier combo's
    // safety-net timer, firing late in a run past 120s, could mark a later,
    // perfectly healthy combo as timed out after it had already reported
    // ready — bringing back the untrustworthy exit codes this was meant to fix.
    let timedOut = false
    const ready = new Promise<void>((resolve) => {
      // Safety net: a screen name the renderer doesn't recognise must not hang
      // forever. Generous, because the renderer now waits for sessions and
      // projects to actually load before setting a screen up — at 5s this
      // fired first and captured whatever happened to be on screen, which is
      // the harness silently photographing the wrong thing again.
      // Long, because a flow sweep really does drive several session
      // creations in one screen. Too short and this net fires mid-run and
      // captures a half-finished page as though it were the result.
      const timer = setTimeout(
        () => {
          log.warn('dev-shot: renderer never reported ready — capturing anyway', { screen, theme })
          timedOut = true
          resolve()
          // The interaction checks drive the whole app and have outgrown two
          // minutes; a healthy run is ~3.5. Runs used to stall for minutes
          // when this window sat behind others, because Chromium throttles
          // a hidden window's timers (fixed in index.ts); 10 is headroom.
        },
        /-interactions$/.test(screen) ? 600_000 : 120_000
      )
      // Resolved by the ready handler below (not just the timeout) — clear
      // the timer so it can't fire later, against a different combo, once
      // this one has already reported in.
      const resolveAndClear = (): void => {
        clearTimeout(timer)
        resolve()
      }
      readyResolve = resolveAndClear
    })

    // Once per combination, whichever trigger gets there first: the load
    // event, or the renderer announcing its listener. The renderer announces
    // on every re-render of the effect that attaches it, so without this the
    // command and the re-render fed each other in a loop.
    let sent = false
    const sendCommand = (): void => {
      if (sent) return
      sent = true
      win.webContents.send('dev:shot-command', { screen, theme })
    }

    pendingSend = sendCommand
    // Already announced (every combination after the first in a batch) — go
    // now. Otherwise the announcement above triggers it.
    if (rendererListening) sendCommand()

    await ready
    // Extra settle time past the renderer's own "ready" signal — some screens
    // (grid view) ack ready before their async IPC data (session list) has
    // resolved, since the shot listener doesn't wait on that fetch.
    await new Promise((resolve) => setTimeout(resolve, 1000))

    const image = await win.webContents.capturePage()
    const png = image.toPNG()
    const outPath = join(outDir, `${name}.png`)
    await writeFile(outPath, png)
    log.info('dev-shot: captured', { screen, theme, outPath })

    // A screen the renderer doesn't know produced no failure of its own —
    // it just fell through to whatever was already on screen — so it has to
    // be caught here, from the report the renderer already sends, rather
    // than swallowed as a pass. Read through a function: the report arrives
    // from the `dev:shot-ready` handler above, on its own turn of the event
    // loop, so TS can't see it as a possible reassignment of `lastReport`
    // once narrowed to null earlier in this same scope.
    const report = ((): ShotReport | null => lastReport)()
    if (screen && report && !report.hadActivator) {
      failures.push(`"${screen}" is not a registered shot screen`)
    } else if (report?.failure) {
      failures.push(`"${screen}" setup threw: ${report.failure}`)
    } else if (timedOut) {
      failures.push(`"${screen}" never reported ready (renderer hung or crashed)`)
    } else if (png.length === 0) {
      failures.push(`"${screen}" captured an empty image`)
    }
  }

  if (failures.length > 0) {
    for (const message of failures) log.error(`dev-shot: ${message}`)
    exitWithCode(1)
    return
  }

  app.quit()
}
