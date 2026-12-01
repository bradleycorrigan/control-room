// Every test tmux session lives on a tmux server of its own, never the one
// your real sessions use. On 27 Nov 2026 parallel gate runs shared the
// default server with the user's `wt` session: ~80 fixture sessions and ~200
// orphaned shells ran the Mac out of terminals (kern.tty.ptmx_max), and the
// server ended up with a deleted test folder as its working directory, so
// every new real session opened in a folder that no longer existed.
//
// Pointing TMUX_TMPDIR at a private directory gives tests their own socket
// and so their own server. Children (fixture scripts, the shard apps, the
// app's own runTmux) inherit it through the environment.
import { createHash } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

// One server per checkout, so parallel gates in different worktrees can't
// kill each other's sessions on exit.
export const TEST_TMUX_DIR = join(
  homedir(),
  '.cache',
  'control-room',
  'tmux-test',
  createHash('sha1').update(process.cwd()).digest('hex').slice(0, 8)
)

export function isolateTestTmux(): void {
  // A parent (the gate) already chose this checkout's server: keep it.
  if (process.env.TMUX_TMPDIR?.includes(join('control-room', 'tmux-test'))) return
  mkdirSync(TEST_TMUX_DIR, { recursive: true })
  process.env.TMUX_TMPDIR = TEST_TMUX_DIR
  // Inside a tmux pane, $TMUX points tmux commands at that pane's server.
  delete process.env.TMUX
  delete process.env.TMUX_PANE
}
