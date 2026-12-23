import type { EditorChoice } from './editors'
import type { BackdropScene, SessionBackdrop } from './scene'
import type { SavedMessage } from '../savedMessages'
import type { UnsentMessage } from '../unsent'
import type { DayDoc } from '../days'
import type { HomeWidget } from '../homeGrid'
import type { ChiefKinds, ChiefMessage } from '../engine/chiefLogic'
import type { Proposal } from '../engine/proposals'
export type SchemaVersion = 1

export interface Project {
  id: string // crypto.randomUUID()
  name: string // basename of repoPath, user-editable
  repoPath: string // absolute path of the MAIN checkout
  worktreeRoot: string // `${repoPath}.worktrees`
  workspacesDir: string // `${worktreeRoot}/.workspaces`
  baseRef: string // default "origin/main"
  tmuxSession: string // default "wt"
  agentCommand: string // default "claude"
  addedAt: number
  // Runs inside the tmux pane, chained ahead of agentCommand with `&&`, before
  // the agent starts — e.g. dbt's `mise trust && direnv allow && dbt deps`.
  // undefined or '' = no setup step.
  // This IS plan 4 §7.2's "worktreePostCheckoutCommand" — same idea, kept
  // under its existing name rather than duplicated.
  setupCommand?: string
  // Projects list (plan 2.1) row action — pinned rows sort first. Default
  // false/undefined.
  pinned?: boolean
  // Plan 4 §7.1 — how session creation carries gitignored top-level entries
  // (e.g. .venv, .env) from repoPath into a new worktree. 'none' carries
  // nothing. Default 'symlink' when unset.
  ignoredFilesMode?: 'symlink' | 'copy' | 'none'
  // Plan 4 §7.2 — per-project worktree settings, each optional so an unset
  // project keeps today's behaviour exactly.
  // What new branches (basedOn: 'new') are cut from, e.g. "origin/develop".
  // Falls back to the remote's actual default branch (via `origin/HEAD`)
  // when unset — never a hardcoded "main".
  worktreeBaseBranch?: string
  // Fetch `origin` before creating a worktree. Default true (today's
  // always-fetch behaviour); set false to allow offline worktree creation.
  worktreeFetchBeforeCreate?: boolean
  // Run before `deleteSession` removes the worktree (replaces/supplements
  // the hardcoded `git clean -xdff`) — e.g. a build tool's own clean step
  // that `git worktree remove` can't get past on its own.
  worktreePreDeleteCommand?: string
  // The command the lineage panel runs for a model in a dbt project, with
  // {select} (the selector, such as +orders) and {model} filled in. Unset:
  // DEFAULT_DBT_RUN_COMMAND in exec/dbtLineage.ts.
  dbtRunCommand?: string
  // Sparse-checkout directories applied right after worktree creation.
  // Unset/empty = full checkout, today's behaviour.
  worktreeSparseDirectories?: string[]
  // The project's Markdown note, shown on its Overview. migrate() fills ''.
  notes?: string
  // Links worth keeping at hand, in the order the person arranged them.
  pinnedLinks?: PinnedLink[]
  // Opt-in: the poller removes worktrees whose pull request merged, with
  // nothing uncommitted, after a week untouched (engine/tidy.ts). Default off.
  autoTidyMerged?: boolean
  // The last tidy's removals, kept 24 hours so Undo can put each worktree
  // back on its branch. Tidy never deletes branches, so they are all still there.
  tidyUndo?: { at: number; items: { path: string; branch: string }[] }
}

export interface PinnedLink {
  id: string
  title: string
  url: string
}

// How the process currently behind this session came to exist — plan 4 Part 3,
// borrowed from Xirp's SESSION_START_KINDS. Set at creation and again on every
// resume/fork, so "this has been resumed three times" is visible from the record.
export type SessionStartKind = 'create' | 'resume' | 'fork' | 'dependency'

export interface SessionRecord {
  // what we persist
  id: string
  projectId: string
  title: string
  branch: string // "fix/dora-1140"
  dirName: string // branch with "/" -> "-"
  worktreePath: string
  // True only for a session created in "Investigate" mode: no worktree, no
  // branch of its own — worktreePath is the project's own repoPath. Never
  // offer to remove "the worktree" for one of these (deleteSession already
  // refuses when removeWorktree && worktreePath === project.repoPath, but
  // this is what the UI checks to hide that option rather than let it fail).
  investigation?: boolean
  // Set when an investigate session started editing files and Control Room
  // moved it into a worktree of its own (moveInvestigationToWorktree): the
  // shared checkout it came from. An edit that still lands there is turned
  // back with the worktree's path again.
  movedFromCheckout?: string
  // True when `branch` was already checked out somewhere (git allows a branch
  // in one place only), so this session got a worktree at that branch's
  // commit on no branch. `branch` says where it started. Ship pushes the
  // branch the worktree is on now, so it never pushes that one.
  detached?: boolean
  workspaceFile: string | null
  tmuxSessionName: string // "wt"
  tmuxWindowName: string // dirName with ":" and "." -> "-"
  tmuxWindowId: string | null // "@5", captured at creation
  tmuxPaneId: string | null // "%5"
  claudeSessionId: string | null
  origin: 'app' | 'discovered'
  createdAt: number
  archivedAt: number | null
  /**
   * Set when the user deleted the session: the worktree is gone and the tmux
   * window is closed, so there is nothing to resume even though the Claude
   * session id survives. The record stays for the history; History files it
   * under Ended, never Done, so it never offers a Resume that cannot work.
   */
  deletedAt?: number | null
  /**
   * Set when the worktree was removed to clean up, with the session kept as
   * done. Its branch stays, so Resume rebuilds the worktree at the same path
   * and carries on the same conversation. Cleared when it's rebuilt.
   */
  worktreeRemovedAt?: number | null
  lastPrompt: string | null
  /** The person's own Markdown notes on this session (⌘J). Saved with the record. */
  notes?: string
  /** Its own background behind the chat, instead of the theme's (Background… in its menu). */
  backdrop?: SessionBackdrop
  // Resuming can mint Claude Code a new session id while the old transcript
  // stays filed under the first one — this keeps that first id so the
  // session's whole history is traceable across however many resumes
  // follow. Set the first time a session is resumed; never overwritten after.
  originalClaudeSessionId: string | null
  startKind: SessionStartKind
  // Plain-language reason + remedy (plan 4 Part 2/7.7), set when Terminal
  // probes `no` for this record and cleared once it relinks (a fresh
  // create, or a successful resume). Never inferred UI copy — this is the
  // one string the detail view shows verbatim.
  waitingReason: string | null
  // Plan 4 §7.3 — once true, any auto-naming path (from the transcript's
  // aiTitle or similar) must skip this record entirely rather than
  // overwrite a name the user chose. Optional so every existing/other
  // SessionRecord-constructing call site keeps compiling — undefined reads
  // exactly like false. Set explicitly false at creation where convenient;
  // the rename IPC handler is responsible for flipping it true.
  isCustomName?: boolean
  // Plan 4 §7.5 — session relationships. Back-filling these later is
  // impossible, so the fields exist now even though no creation path sets
  // parentSessionId yet (no fork UI/logic exists) and no UI reads any of
  // them yet.
  // This session was created as a fork of another (`claude --resume … --fork-session`).
  parentSessionId?: string | null
  // This session was spawned to continue/stack on top of another session's work.
  stackParentSessionId?: string | null
  // Other sessions this one depends on finishing first.
  dependsOnSessionIds?: string[]
  // Plan 4 §7.6 — the running `claude --version` string captured at session
  // creation, so a later drift against the currently-running binary can be
  // explained rather than silently absorbed. null/undefined when it
  // couldn't be captured (binary not found, `--version` failed).
  harnessVersion?: string
  // Plan 7 step 3 — keeps this session at the top of Home's recent list and
  // the Sessions page, independent of the project-level Project.pinned
  // above. Default false/undefined.
  pinned?: boolean
  // Started inside a dev container (exec/devcontainer.ts). Starting Claude
  // again, or resuming, goes back into the same container.
  devContainer?: boolean
}

/**
 * Text you reuse, saved by you. A snippet is a piece of text you drop into a
 * message (type ; and its name). A template is a starting point for a new
 * session: the prompt plus the model, thinking level and plan mode to start
 * it with. A template's options are each optional; unset leaves the
 * composer's own choice alone.
 */
export interface PromptEntry {
  id: string
  kind: 'snippet' | 'template'
  name: string
  text: string
  model?: 'opus' | 'sonnet' | 'haiku'
  effort?: 'low' | 'medium' | 'high' | 'xhigh' | 'max'
  planMode?: boolean
}

export type ChatFont = 'system' | 'inter' | 'serif' | 'mono'
export type ChatSpacing = 'compact' | 'comfortable' | 'roomy'
export type ChatWidth = 'narrow' | 'medium' | 'wide' | 'full'
export type ChatYouStyle = 'bubble' | 'line'
export type TerminalFont = 'system' | 'jetbrains' | 'plex' | 'fira'
export type TerminalPadding = 'none' | 'some' | 'roomy'
export type TerminalCursor = 'block' | 'bar' | 'underline'

export interface CustomThemeSpec {
  id: string // "custom-…", never a built-in theme's id
  name: string
  isDark: boolean
  bg: string // #rrggbb
  surface: string
  text: string
  accent: string
  // The built-in theme it started from: terminal colours come from here.
  basedOn: string
  // A picture behind the chat, as a data: URL (downscaled JPEG), and how
  // much of the theme's background lies over it, 0–1.
  backdrop?: string
  backdropDim?: number
  // A moving scene behind the chat (store/scene.ts), drawn by the app from
  // data. Shown instead of the picture when both are set. Faded by
  // backdropDim like the picture; backdropMotion false holds it still.
  scene?: BackdropScene
  backdropMotion?: boolean
}

export interface AppSettings {
  hookPort: number // default 47821
  pollIntervalMs: number // default 2000
  terminalApp: string // unused since Focus terminal went; kept so old state files still load
  notifyOn: Array<'needs_attention' | 'ready' | 'done' | 'errored'>
  hooksInstalled: boolean
  hooksInstalledUrl: string | null
  // What a new session starts with, until the composer's own picker says
  // otherwise for that one session. Opus at medium: the composer used to
  // hardcode sonnet with nowhere to change it.
  defaultModel: 'opus' | 'sonnet' | 'haiku'
  defaultEffort: 'low' | 'medium' | 'high' | 'xhigh' | 'max'
  // The terminal's own text size. It was hardcoded at 13px in Terminal.tsx,
  // which is a reasonable default and a bad answer to "I can't read this".
  terminalFontSize: number // default 13
  // The whole window's size, as a zoom factor: one of UI_SIZES. Absent until
  // the first launch with it, which adopts the zoom the window already had
  // (uiZoom.ts), so nobody's size changes under them.
  uiZoom?: number
  // Draw the terminal with WebGL. Crisper block characters, but on some Macs
  // Chromium's GPU process crashes (a CHECK on its main thread), and every
  // crash showed a sad face where the terminal was. Off by default.
  terminalGpu: boolean // default false
  theme: string // theme id, e.g. "tokyo-night", or a custom theme's id; default "tokyo-night"
  // Themes you made in Settings › Appearance. Each one is four colours and a
  // built-in theme it borrows the rest from (terminal and status colours).
  customThemes?: CustomThemeSpec[]
  // The chat view's type and spacing (Settings › Chat). Absent
  // means the look it had before these settings: system font, 14px,
  // comfortable spacing, the medium column, your messages in bubbles.
  chatFont?: ChatFont
  chatTextSize?: number
  chatSpacing?: ChatSpacing
  chatWidth?: ChatWidth
  chatYouStyle?: ChatYouStyle
  // The terminal's look and extras (Settings › Terminal). Absent
  // means today's: the app's mono font, tight lines, almost no padding, a
  // block cursor, and none of the extras.
  terminalFont?: TerminalFont
  terminalLineHeight?: number
  terminalPadding?: TerminalPadding
  terminalCursor?: TerminalCursor
  /** Marks your messages in the scrollback, with ⌥↑ ⌥↓ to jump between them. */
  terminalMarks?: boolean
  /** A row of buttons under the terminal for Esc, mode, last message and commands. */
  terminalQuickKeys?: boolean
  /** The commands on that row, each typed into the terminal for you to run. */
  terminalQuickCommands?: string[]
  /** A second terminal opens beside the agent rather than as a tab. */
  terminalSideBySide?: boolean
  /** The session's (or theme's) background shows behind the terminal too. */
  terminalBackdrop?: boolean
  themeFollowsSystem: boolean // default false; when on, swap dark/light theme with the OS
  // How Sessions and Tickets open. The switch on each screen still changes
  // it for the moment; this is where each one starts.
  sessionsView: 'list' | 'grid' // default 'list'
  ticketsView: 'list' | 'board' | 'cycle' // default 'list'
  // Where the open sessions' tabs go: a strip along the top of the session,
  // or down the sidebar's Open page with no strip (fully vertical).
  sessionTabsPlace: 'top' | 'sidebar' // default 'top'
  // Dev containers (exec/devcontainer.ts). The option to start a session in
  // one only shows when it can work: the commands' programs are found, and,
  // unless devContainerNeedsConfig is off, the project has a devcontainer.json.
  // When devContainerByDefault is on, the main Start button uses the container
  // and the second one starts without it.
  devContainerByDefault: boolean // default false
  // `{folder}` is the session's folder (quoted for you), `{agent}` the agent
  // command. Empty up command = skip that step.
  devContainerUpCommand: string // default "devcontainer up --workspace-folder {folder}"
  devContainerRunCommand: string // default "devcontainer exec --workspace-folder {folder} {agent}"
  devContainerNeedsConfig: boolean // default true
  // How a dev container reaches this Mac, for hooks. Docker Desktop and
  // OrbStack both answer to host.docker.internal.
  devContainerHookHost: string // default "host.docker.internal"
  // A dev container's hooks must carry this, so nothing else that can reach
  // the port can post events. Made once, on first start; never shown.
  hookToken: string
  /**
   * Where "Open in …" opens a worktree. Null until someone picks one (a new
   * install); state files from before this setting get 'cursor', which was
   * the only choice then.
   */
  editor: EditorChoice | null
  /** For editor 'custom': a command line, `{folder}` replaced with the folder. */
  editorCommand: string
  /** When the setup dialog was finished or closed. Null shows it on launch. */
  setupCompletedAt: number | null
  /** Saved snippets and templates (Settings › Prompts). */
  promptLibrary: PromptEntry[]
  /** Home offers a wrap-up card after `homeWrapUpTime`. Absent means on. */
  homeWrapUp?: boolean
  /** Local time, HH:MM. Absent means 17:30. */
  homeWrapUpTime?: string
  /** M on Home flips to Orbit, the map of every session. Absent means on. */
  orbitView?: boolean
  /** Which kinds of message the chief's feed shows. Absent means questions, errors and ready to ship. */
  chiefKinds?: Partial<ChiefKinds>
  /** Home as the day document, or a grid of widgets you arrange. Absent means the document. */
  homeLayout?: 'document' | 'grid'
  /** Home drawn as usual, or as monospace text. Absent means standard. */
  homeLook?: 'standard' | 'terminal'
  /** How big Home's date is, in either look. Absent means large. */
  homeDateSize?: 'small' | 'medium' | 'large'
  /** The model the chief session runs on (Settings › Chief). Absent means Opus. */
  chiefModel?: 'opus' | 'sonnet' | 'haiku'
  /** The chief drafts actions for you to approve. Absent means on. */
  chiefProposals?: boolean
  /** Hours a session sits idle before the chief offers a nudge. 0 is never. Absent means 3. */
  chiefNudgeHours?: number
  /** The chief docked beside the day. Absent means on. */
  homeChief?: boolean
  /** The docked chief's width in pixels, as dragged. Absent means a third of the window. */
  chiefDockWidth?: number
  /** The docked chief is folded to a strip. */
  chiefDockCollapsed?: boolean
  /** The widgets on Home's grid. */
  homeGrid?: HomeWidget[]
}

export interface StateFile {
  version: SchemaVersion
  projects: Project[]
  sessions: SessionRecord[]
  settings: AppSettings
  // Background agents `claude stop` genuinely can't always stop — its own
  // background service can be wedged, in which case the CLI itself fails
  // with "couldn't confirm ... was stopped". Rather than leave a ghost
  // entry cluttering the list forever, the user can hide it from Control
  // Room's own view. This never claims the underlying agent is actually
  // stopped — only that we've stopped showing it.
  dismissedBackgroundAgentIds: string[]
  // Claude sessions the user hid ("Hide" on a session Control Room didn't
  // start, or one whose record they deleted while its process ran on in
  // another terminal), by Claude session id. Without this they came back on
  // the next poll, because the list is rebuilt from the live session files.
  hiddenSessionIds: string[]
  /** Chat messages you starred, across sessions (src/main/savedMessages.ts). */
  savedMessages?: SavedMessage[]
  /** Messages on their way to a session that is starting, or that never got there (src/main/unsent.ts). */
  unsent?: UnsentMessage[]
  /** The Home day document, by local date YYYY-MM-DD (src/main/days.ts). Last 120 days. */
  days?: Record<string, DayDoc>
  /** The chief's conversation, by day ("2026-12-16"). Thirty days are kept. */
  chief?: Record<string, ChiefMessage[]>
  /** The chief's proposals, open and handled (src/main/ipc-proposals.ts). Handled ones are kept thirty days, as the log. */
  proposals?: Proposal[]
  /** The chief's own Claude session and what it was asked to watch (src/main/engine/chiefAgent.ts). */
  chiefAgent?: ChiefAgentState
  /** Queue rows put aside, by row key (a session id, a card id or a plan line id), until this time (epoch ms). */
  snoozed?: Record<string, number>
}

export interface ChiefWatch {
  id: string
  sessionId: string
  title: string
  /** What to tell the chief about: a turn finishing, a question, an error, or the session's pull request changing. */
  event: 'finished' | 'asked' | 'errored' | 'pr'
  createdAt: number
}

export interface ChiefAgentState {
  /** The Claude session id the chief runs as. Kept across launches so it resumes. */
  claudeSessionId: string
  startedAt: number
  watches: ChiefWatch[]
  /** The chief's day this session started on (YYYY-MM-DD, day turns at 4am). Unset on older state. */
  day?: string
  /** Earlier days' sessions, oldest first: kept so their conversations stay readable. */
  previous?: ChiefPreviousDay[]
  /** The handover and notes for a new day's first message, until it has been delivered. */
  firstPrompt?: string
  /**
   * A fingerprint of the chief's instructions and tools this session started
   * with. When an update changes them, the chief starts fresh (with a handover)
   * so it can use what is new the same day, not the next morning.
   */
  build?: string
}

export interface ChiefPreviousDay {
  day: string
  claudeSessionId: string
  endedAt: number
}

// Live status is never persisted — it is recomputed each poll into a view model.
export type SessionStatus =
  | 'working'
  // Genuinely stuck: a permission prompt, a question, a blocked tool. It
  // cannot go on until you answer.
  | 'needs_attention'
  // Finished its turn and sitting at the prompt. Your move, but nothing is
  // wrong — this used to be reported as needs_attention, so a session that
  // had done its job sat there in alarm orange until you closed it.
  | 'ready'
  | 'done'
  | 'idle'
  | 'shell'
  | 'errored'
  | 'stopped'
  | 'missing'
  | 'unknown'
  // Running in a terminal Control Room did not start — outside any project's
  // tmux session, or not in tmux at all. The app can see it but cannot show
  // its terminal or reliably say what it is doing, so it claims nothing.
  | 'external'

/**
 * Sessions that want something from you: one that cannot proceed until you
 * answer, and one that has finished its turn. Both belong at the top of a
 * list and in the count; only the first is urgent, and that difference is
 * carried by colour and wording rather than by hiding the second.
 */
export function wantsYou(status: SessionStatus): boolean {
  return status === 'needs_attention' || status === 'ready'
}

/** Sort rank: blocked first, then finished, then everything else. */
export function attentionRank(status: SessionStatus): number {
  if (status === 'needs_attention') return 0
  if (status === 'ready') return 1
  return 2
}

export interface LiveSession {
  record: SessionRecord | null // null = seen live but not registered
  key: string // sessionIdentityCandidates()[0] — `record:<id>` ?? `session:<claudeId>` ?? `pane:<%id>` ?? `path:<cwd>`
  status: SessionStatus
  statusReason: string // "waiting: input needed"
  claudePid: number | null
  claudeSessionId: string | null
  cwd: string
  agentName: string | null // claude's own name, e.g. "new-test-69"
  rawStatus: string | null // idle|busy|waiting|blocked|shell
  waitingFor: string | null
  tmux: {
    sessionName: string
    windowId: string
    windowIndex: number
    windowName: string
    paneId: string
  } | null
  alive: boolean
  lastEvent: { type: string; at: number; message: string | null } | null
  updatedAt: number
  // Read from the session's .code-workspace file's "workbench.colorTheme" by
  // the discovery pass (U5's per-session accent). null when there's no
  // workspace file, or it doesn't set a theme, or it fails to parse.
  cursorTheme: string | null
  // A background agent (claude agents --json, kind "background") has no
  // pid and no tmux pane at all — its own id is the only handle for ending
  // it (`claude stop <id>`). null for every other kind of session.
  backgroundAgentId: string | null
  // Sub-agents (the Agent/Task tool) this session has spawned recently —
  // read from exec/claude.ts's listSubagentsForSession. A spawned agent is
  // never its own top-level session: it has no pid, no tmux pane and no
  // `~/.claude/sessions/*.json` file of its own, so it can only ever appear
  // here, nested under the session that spawned it. Always an array, never
  // null: empty means "none spawned, or none recently" — the caller never
  // needs to distinguish those two.
  subagents: LiveSubagentSummary[]
  // Something happened in this session since you last opened it — it
  // finished a turn, or stopped to ask you something — or you marked it
  // unread yourself. Clears when you open it. See engine/seen.ts.
  unread: boolean
  // When it last did something: now while it is working, otherwise when it
  // last finished a turn, asked something or failed. null when we can't
  // tell. What "active 5m ago" and the last-active sort read.
  activityAt: number | null
}

export interface LiveSubagentSummary {
  agentId: string
  // The spawning call's own one-line description, e.g. "Research local xirp
  // CLI" — null when the metadata file is missing or didn't parse.
  description: string | null
  // e.g. "general-purpose", "Explore", "Plan" — the subagent_type it was
  // launched with. null when unknown.
  agentType: string | null
  // Best-effort: its own transcript was touched recently and ends on an
  // unresolved tool call, the same shape every in-progress subagent
  // transcript showed during testing. false covers both "finished" and
  // "can't tell" — there is no separate error state to show for this.
  active: boolean
}

/** The interface sizes on offer (Settings › Appearance, and ⌘+ / ⌘−). */
export const UI_SIZES = [0.9, 1, 1.1, 1.25, 1.5]
