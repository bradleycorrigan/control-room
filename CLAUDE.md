# Control Room — build conventions

A local Electron app that manages Claude Code agent sessions: projects are git repos, a session is
a worktree + branch + an agent running in a tmux window. It shows which sessions need attention,
notifies, shows diffs, and opens a worktree in your editor (Settings › Editor).

**The plan is the spec.** The maintainer keeps the plans outside this repo, in their own
`~/.claude/plans/` (maintainer-only, optional): `ok-now-i-want-rippling-starlight.md` (plan 7,
current), with `control-room-design-revision.md` (plan 3) and `control-room-ui-and-themes.md`
(plan 2) as prior art for the token contract and theme list, which plan 7 keeps. If you have them,
read the relevant section before working on a milestone rather than relying on context you were
handed. If you don't, this file, the README and the code are the spec. Comments that say "plan 4
§7.2" point into those files.

## Checks — all must pass before a milestone is done

```bash
npm run gate            # ONE command: typecheck, lint, build, contrast-check, hex-literal grep,
                         # native-module grep, and two interaction checks with real input against
                         # the fixture: tabs (strip, shortcuts, closing, J/K) and pages (Backlog,
                         # Home, Sessions rows, Settings, session header, terminal find). ~1m50s
                         # (pages ~60s, down from ~140s, because they run in parallel shards: see
                         # below). Builds the fixtures it needs. A new page or behaviour gets its
                         # checks added to src/renderer/src/dev/pagesCheck.ts. Prints a
                         # single PASS/FAIL summary. Builders run this themselves before calling a
                         # milestone done; verifiers do not re-run it.
                         # The gate also runs every scripts/verify-*.ts (node-only logic checks).
                         # New node-only logic checks go there, not in the pages run.
npm run gate -- --only=pages   # while iterating on one area: static checks + the pages run.
                         # The full gate still runs before every commit — check its exit
                         # code, never pipe it through tail/grep in a && chain.
npm run gate -- --only=pages "--grep=Home"   # only the pages sections whose name contains
                         # the text (case-insensitive; commas for several), in their usual
                         # order, plus the static checks. Prints "sections ran" and each
                         # section's time. Sections are listed in pagesCheck.ts's `sections`
                         # array. Quote a name with spaces. Each section sets up its own
                         # starting screen, so one can run alone; "Completing a cycle" must
                         # stay last in the full run because it closes the fixture's cycle.
                         # --grep runs its sections in one app on .dev/fixture, not in shards.
                         # Without --grep (the full gate, or --only=pages) the page sections
                         # run as parallel shards, next.
                         # Shards: gate.mjs PAGE_SHARDS. Four shard apps run at once, each with
                         # its own fixture (.dev/fixture-1 to -4) and tmux session, built fresh
                         # each run, and its own hook port. Balanced by the "section times" the
                         # gate prints. "Completing a cycle" and the two cycle sections before
                         # it sit last in their shard, in order. A new section goes in a shard,
                         # or PAGE_SERIAL if it needs focus, the clock or the hook ports to
                         # itself; never after "Completing".
npm run gate:focus       # the PAGE_SERIAL sections only ("Title bar tooltips", "Terminal focus
                         # ring", "Project overview", "Shortcut hints", "Session notes"), alone,
                         # on .dev/fixture-serial. They read window focus, so anyone typing on
                         # the Mac fails them. The full gate leaves them out and ends with
                         # "focus checks not run: npm run gate:focus". Run it before merging any
                         # change that touches title bar tooltips, terminal focus, project
                         # overview notes, shortcut hints or session notes, or those sections
                         # themselves. Leave the Mac alone while it runs. A --grep that names
                         # one of these sections still runs it, so targeted runs keep working.
npm run install-app      # build, quit the installed app, swap it into /Applications, reopen
npm run fixture          # (re)builds the seeded project/worktrees/sessions fixture AND spins up
                         # real tmux panes in a dedicated "cr-fixture-<hash>" session for terminal testing
npm run shot -- <screen> <theme-id> [width]   # writes a PNG; LOOK at it, in 2+ themes, one light
```

The gate runs each interaction suite once, with no retry: a flaky check fails the gate and gets
fixed. While iterating, run only the area you touched (`--only=pages` or `--only=tabs`); run the full
gate once before merging. A failing check's FAIL line ends with `[screen: …]`, a snapshot of what
was on screen (the view, open dialogs, toasts, tooltip, focus, scrolled panels, pointer target); read
it before re-running.

Each git worktree gets its own fixture tmux session, named `cr-fixture-` plus 8 hex characters of its
path's hash (see `scripts/fixtures/fixture-name.ts`), so worktrees do not share panes. Gate runs on the
same machine queue on a lock at `~/.cache/control-room/gate.lock`, so agents in separate worktrees may
run the gate; a second run waits and prints whose run it is waiting for.

**Spend gate runs carefully.** Each full run costs ~2 minutes (--only=pages ~1 minute), and one day once went on ~30 of them.
- Before any re-run, ask what it will tell you that you don't already know. If the answer is
  "whether my guess was right", add detail to the failing check (or read its `[screen: …]`) first.
- Iterate with `--only=pages` or `--only=tabs`; the full gate runs once, before merging.
- A flaky check: fix it, then two clean full runs. Not three, not one.
- Stop a gate run by its own PID. Never `pkill -f gate.mjs` or any pattern: it kills other
  worktrees' runs on the same machine.
- A change that cannot reach the app (`README.md`, `.github/`, docs) needs typecheck and lint, not
  the interaction runs.
- Never swap a fixed `wait()` for `until()` unless the condition is the exact state the next line
  depends on. A sleep that let a save land, a screen mount or a toast clear looks redundant and
  isn't: swapping 42 at once made every run fail a different check.

The fixture is small on purpose, so other checks keep exact counts. To see a screen at real volume
(layout, scrolling, overflow), a check calls `api.invoke('dev:jira-filler', 60)` to add 60
realistic tickets, refreshes the Tickets screen, checks, then calls it with `0` to remove them.
Layout bugs that only appear with real numbers of tickets have shipped twice because nothing did this.

`npm run gate` already treats the electron-builder → `@electron/rebuild` → `node-gyp` devDependency
hit as known-and-non-blocking — do not re-investigate that finding, it is not a real regression.

Commit at the end of every milestone attempt, passing or not — see Verification rule below.

## Branches: every change, however small

The repo is public on GitHub, so `main` only ever holds work that passed the gate.

1. Start every piece of work on a new branch cut from an up-to-date `main`:
   `git switch -c <short-descriptive-name>`. Never commit straight onto `main`.
2. Commit on the branch. Leave out `release/` and `*.tsbuildinfo`: both are build output and
   gitignored.
3. Merge into `main` only once `npm run gate` prints PASS on the branch. Fast-forward
   (`git merge --ff-only`), then delete the branch.
4. Before anything goes to GitHub, check the diff for secrets and real company details (Jira
   site and project keys, Slack links, internal hostnames, people's names, paths under your own
   home folder). Use example values instead: `example.atlassian.net`, `PROJ-101`, `Team Alpha`.

Pushing: local history and GitHub's don't match (six old local commits hold a 166 MB build that
GitHub rejects), so a plain `git push` is refused. Push a snapshot of `main` on top of GitHub's
current tip, which is an ordinary fast-forward:

```bash
git ls-remote origin main                                     # GitHub's tip
git commit-tree "main^{tree}" -p <tip> -m "<what changed>"    # prints the new commit
git push origin "<new commit>:refs/heads/main"
```

Write the commit out in full. In zsh, `"$c:refs/..."` reads `:r` as a filename modifier and
mangles the target.

## Verification rule — the one that has cost us most

**A check runs against the real app, or it is reported unrunnable.** Do not build a private
harness, and do not render a component standalone to "verify" it — those verdicts are worthless in
both directions: they fail working code and pass broken code.

Use the one seeded fixture (`npm run fixture`): a fake project with worktrees, plus synthetic
`~/.claude/sessions/*.json` covering `working`, `waiting` + `waitingFor`, `done`, `errored` and
`stopped`, pointed at by an env var, plus real tmux panes for terminal work. If a fixture for some
check does not exist yet, build it there, once, for everyone.

If a check still cannot run — it needs nine live agents, or asks you to read Activity Monitor —
mark it **"unrunnable, deferred to the user"** with the reason and move on. Never fail a milestone
on an assertion the fixture cannot produce. Never revert passing code to satisfy one.

**One verify round, then fix forward (plan 3 protocol — supersedes any older 3-round rule).** The
builder owns correctness and must not report done until `npm run gate` prints PASS, pasted into its
result. The verifier does not re-run the gate — it reads the diff, looks at the screenshots the
milestone calls for, and checks the plan's acceptance points; target under 3 minutes. If it fails,
the same builder fixes exactly the named failures and re-verifies once. If that still fails, commit
the work as-is, log what's outstanding, and move on — never a third round, never rewrite working
code to satisfy a check.

## Parallel work

File ownership only applies while agents genuinely run concurrently. Declare disjoint file sets up
front; shared files (`src/main/ipc.ts`, `src/main/store/types.ts`, `src/renderer/src/App.tsx`
routing, `src/renderer/src/theme/*`) change only in sequential stages. **Once a milestone is
committed, its files are no longer locked** — a later sequential milestone may edit them.

For the Git/Files/Skills/Rules milestone: land every new IPC handler in one agent working alone,
then fan out the four tabs.

Delegating: do the discovery yourself, then hand a subagent a written plan (files, line numbers,
steps, what not to touch, how to verify) and run it on a lower model (Haiku, or Sonnet when Haiku
keeps missing), each in its own worktree. Each agent runs the gate in its own worktree before
reporting, so its failures surface there and not at merge time. Spot-check what it reports.

## Traps that have already cost us a day each

**tmux sanitizes control characters unless the client looks UTF-8 capable.** It
decides from `LC_ALL` / `LC_CTYPE` / `LANG`, and replaces every byte `<= 0x1f`
with `_`. A Finder- or Dock-launched app inherits no locale, so `-F` format
output came back as `@172_%172` instead of `@172\x1f%172`, the split produced no
pane id, and every session the app created failed to launch. Every tmux call
goes through `runTmux()` in `exec/run.ts` (which passes `-u`), and `ENV` supplies
a UTF-8 locale when the environment has none. Keep both. Never call
`run('tmux', ...)` directly.

**Anything gated on `CR_SESSIONS_DIR` is invisible to every check we have.** The
fixture, `npm run shot:fixture` and every verifier run with that variable set, so
a code path that early-returns on it is never executed by any green tick. That is
how the pid-reuse check shipped broken and stayed broken. If you gate on it, add
an opt-in override (see `CR_PID_CROSSCHECK`) and a test that uses it.

**`ps -o lstart=` is not `procStart`.** Claude Code writes `procStart` in ctime
order in UTC; `ps` prints day-first in local time. They are the same instant in
two renderings and never compare equal as strings. Use `startedAt`, which is
epoch milliseconds.

## Non-negotiables

- **A control exists only if it works.** Do not ship a disabled menu item, a greyed button or a
  tooltip explaining that something is out of scope. If an action is not implemented in this
  milestone, it does not appear in the UI. A user must never be able to see a thing they cannot do.
  Disabled state is legitimate only when the action exists and is unavailable right now for a
  reason the user can act on — "Focus terminal" on a session whose terminal is gone. If an action
  is cut for time, delete its menu entry in the same commit.
- If you notice other, concurrent edits to shared files while you work (a dirty git status you did
  not create, a commit from another agent), do NOT call `ListAgents`/`SendMessage` or otherwise try
  to reach or coordinate with whatever is making them. Just note it factually in your own result and
  let the orchestrator sort it out — a subagent pinging unrelated Claude sessions to ask "is this
  you?" is noise in someone else's conversation and has already happened once on this project.
- A hex colour literal in a component is a bug. Every colour comes from a token in
  `src/renderer/src/theme/`.
- Contrast: body text ≥ 4.5:1, muted ≥ 3:1, status dots ≥ 3:1, in every theme. Fix the theme,
  never waive the rule.
- No native modules, except `node-pty` — the terminal needs a real PTY for correct client geometry
  (cols/rows tmux actually honours); there is no pure-JS equivalent. It ships asar-unpacked and is
  rebuilt against Electron's ABI via `@electron/rebuild` (plan 4 Part 10).
- `src/main/exec/run.ts` is the only place anything is spawned, always with argv arrays, never a
  shell string.
- The renderer has no OS access. It sends ids over IPC; it never handles paths it can act on.
- tmux pane output, commit messages, branch names and file contents are untrusted. Escape on
  render; the only `dangerouslySetInnerHTML` is the ANSI converter's output with `escapeXML: true`.
- `files:write` resolves the real path and refuses anything outside a registered project.
- Never write to `~/.claude/settings.json` except the `hooks` key, after a timestamped backup, and
  only when the user presses the button.
- Status is always shown as a colour **and** a word. Colour alone is not accessible.
- Creating a session never opens the editor. Per-worktree setup runs in the tmux pane
  (`<setupCommand> && <agentCommand>`); the editor opens only from "Open in …"
  (`src/main/exec/editor.ts`, the list in `src/main/store/editors.ts`).
- Dev containers go through the standard Dev Containers CLI, typed into the tmux pane like any
  agent command (`src/main/exec/devcontainer.ts`). The commands are settings; nothing in the code
  knows about one machine's setup. "Start in dev container" shows only where it can work.
- Nothing in the code depends on one person's machine: no paths under a real home folder, no real
  Jira site, project key or person. A personal convention that stays (like `~/.zsh/wt-setup.sh`)
  is optional, harmless when missing, and written up in the README.
- Do not restructure the existing `main/{engine,exec,store}` code. Add to it.

## Mac and Linux

Control Room runs on both, and most work happens on a Mac, so Linux is the one that breaks quietly.

- What only one system has goes in `src/main/platform.ts`, `src/renderer/src/lib/platform.ts` or
  `src/renderer/src/keyboard.ts`. Nowhere else asks which system it's on, runs `open` or `osascript`,
  tests `metaKey` alone, or says "Mac", "Finder" or "Keychain". The gate's `one-platform-file` check
  fails if it does.
- Write shortcuts the Mac way (`⌘K`). `keys=` props and `KEYBOARD_MAP` are translated for you; wrap
  any other text in `keyText()`.
- `.github/workflows/linux.yml` runs the whole gate in Fedora on every push and every Monday.
  `npm run gate:linux` runs the same thing here, with Docker or Podman running. Run it before merging
  a change to shortcuts, the window, anything spawned, or the build.
- A job isn't finished when it's pushed. Watch the Linux run it starts (`gh run watch`), and if it's
  red, fix that before starting anything else. GitHub's machine is slow, so a check that only passes
  on a fast one fails there: fix the check, don't re-run it and hope.
- A new package has to install on Fedora too. If it compiles anything, or only ships for the Mac,
  don't add it.
- Checks press the Mac's keys; `input()` in `dev/pages/helpers.ts` turns them into Linux's.

## Recovered work (maintainer-only, optional)

The grid view was once reverted during a failed verification round and recovered from file history
to the maintainer's own notes folder (`~/Documents/claude scratch/control-room-u6-recovered/`). The
grid has since been rebuilt (`src/renderer/src/screens/GridView.tsx`), so nobody needs that copy.

## Environment

macOS arm64, no Xcode (Command Line Tools only). Claude Code v2.1.274 — session discovery reads
undocumented internals (`~/.claude/sessions/*.json`, the `tmux` field format, `claude agents
--json`), so all parsing lives in `src/main/exec/claude.ts`, optional-chains every field, and
degrades one session to `status: 'unknown'` rather than breaking the list.

`pane_pid` is the pane's **shell**, not Claude — Claude is its child. Join tmux to sessions via the
`tmux` field inside the session file (`"wt:@5.%5"`), never `pane_pid`.
