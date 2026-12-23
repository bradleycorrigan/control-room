#!/usr/bin/env node
// Runs the gate inside Fedora, from any computer with Docker or Podman. The
// same image and command run on GitHub for every push (.github/workflows).
//
// Usage: npm run gate:linux                     the full gate
//        npm run gate:linux -- --only=pages ...  any of the gate's own options
import { spawnSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const IMAGE = 'control-room-linux'
// eslint-disable-next-line @typescript-eslint/explicit-function-return-type
const works = (cmd) => spawnSync(cmd, ['info'], { stdio: 'ignore' }).status === 0
const tool = ['docker', 'podman'].find(works)
if (!tool) {
  console.error('gate:linux: start Docker or Podman first')
  process.exit(2)
}

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type
function step(args) {
  const res = spawnSync(tool, args, { cwd: root, stdio: 'inherit' })
  if (res.status !== 0) process.exit(res.status ?? 1)
}

step(['build', '-f', 'scripts/linux/Dockerfile', '-t', IMAGE, '.'])
// The browser needs more shared memory than a container gets by default.
const run = ['run', '--rm', '--init', '--shm-size=2g', IMAGE]
const screen = ['xvfb-run', '-a', '-s', '-screen 0 1600x1100x24']
step([...run, ...screen, 'npm', 'run', 'gate', '--', ...process.argv.slice(2)])
