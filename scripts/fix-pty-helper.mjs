// npm installs node-pty's ready-made spawn-helper without permission to run,
// and a build packs it as it is. On a Mac where node-pty isn't compiled
// locally, every terminal then fails with "posix_spawnp failed". Runs after
// npm install, so the app is built with a helper that runs. The app also
// checks at startup (tmux-pty.ts), for builds made before this.
import { chmodSync, existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

const root = join(process.cwd(), 'node_modules', 'node-pty')
const dirs = ['build/Release', 'build/Debug']
const prebuilds = join(root, 'prebuilds')
if (existsSync(prebuilds)) for (const d of readdirSync(prebuilds)) dirs.push(join('prebuilds', d))
for (const dir of dirs) {
  const helper = join(root, dir, 'spawn-helper')
  if (existsSync(helper)) chmodSync(helper, 0o755)
}
