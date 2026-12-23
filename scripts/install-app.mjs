#!/usr/bin/env node
// One command to update the installed app: build it, quit the running copy,
// swap it into /Applications and open it again.
//
// On Linux it goes in ~/.local/share instead (scripts/linux/install.mjs).
//
// Usage: npm run install-app
import { spawnSync } from 'node:child_process'
import { existsSync, rmSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { installOnLinux } from './linux/install.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const built = join(root, 'release', 'mac-arm64', 'Control Room.app')
const installed = '/Applications/Control Room.app'

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type
function step(label, cmd, args) {
  console.log(`install-app: ${label}...`)
  const res = spawnSync(cmd, args, { cwd: root, stdio: 'inherit' })
  if (res.status !== 0) {
    console.error(`install-app: ${label} failed (exit ${res.status})`)
    process.exit(1)
  }
}

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type
const running = () =>
  spawnSync('pgrep', ['-f', `${installed}/Contents/MacOS/Control Room`]).status === 0
// The helpers (page, GPU, network) live under Contents/Frameworks and can outlast the
// main process by a moment. Opening the new copy while they still hold the profile
// could leave its first window never loading, so wait for every one of them.
// eslint-disable-next-line @typescript-eslint/explicit-function-return-type
const anyLeft = () => spawnSync('pgrep', ['-f', `${installed}/Contents/`]).status === 0

step('build', 'npm', ['run', 'build:unpack'])
if (process.platform === 'linux') {
  try {
    installOnLinux(root, { open: !process.argv.includes('--no-open') })
  } catch (err) {
    console.error(`install-app: ${err.message}`)
    process.exit(1)
  }
  process.exit(0)
}
if (!existsSync(built)) {
  console.error(`install-app: no build at ${built}`)
  process.exit(1)
}

if (running()) {
  console.log('install-app: quitting Control Room...')
  spawnSync('osascript', ['-e', 'quit app "Control Room"'])
  // Up to 10s to close cleanly — never swap the app out from under a live copy.
  for (let i = 0; i < 40 && running(); i++) {
    spawnSync('sleep', ['0.25'])
  }
  if (running()) {
    console.error('install-app: Control Room is still running — quit it and run this again')
    process.exit(1)
  }
  for (let i = 0; i < 40 && anyLeft(); i++) {
    spawnSync('sleep', ['0.25'])
  }
  if (anyLeft()) console.warn('install-app: some Control Room helpers are still running')
}

// Signed with the local certificate when there is one (npm run signing-cert), so
// every build is the same app to macOS and "Always Allow" for the Keychain
// sticks. Without it, the build keeps its ad hoc signature, as before.
const SIGNING_NAME = 'Control Room Local Signing'
const identities = spawnSync('security', ['find-identity', '-v', '-p', 'codesigning'], {
  encoding: 'utf8'
}).stdout
if (identities?.includes(SIGNING_NAME)) {
  step('sign', 'codesign', ['--force', '--deep', '--sign', SIGNING_NAME, built])
} else {
  console.log('install-app: no local signing certificate (npm run signing-cert), keeping ad hoc')
}

console.log('install-app: replacing /Applications/Control Room.app...')
rmSync(installed, { recursive: true, force: true })
// ditto, not a plain copy: it keeps the bundle's symlinks, permissions and
// extended attributes exactly, which a .app needs to launch.
step('copy', 'ditto', [built, installed])

// Give macOS a moment to see the new bundle before the first launch.
spawnSync('sleep', ['1'])
step('open', 'open', [installed])
console.log('install-app: done')
