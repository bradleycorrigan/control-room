// The Linux half of `npm run install-app`: puts the built app in your own
// ~/.local/share and in the desktop's launcher. Nothing needs an admin password.
import { spawn, spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type
export function installOnLinux(root, { open = true } = {}) {
  const share = process.env.XDG_DATA_HOME || join(homedir(), '.local', 'share')
  const installed = join(share, 'control-room')
  const program = join(installed, 'control-room')

  // linux-unpacked on Intel and AMD, linux-arm64-unpacked on ARM.
  const release = join(root, 'release')
  const name = process.arch === 'x64' ? 'linux-unpacked' : `linux-${process.arch}-unpacked`
  const built = join(release, name)
  if (!existsSync(join(built, 'control-room'))) {
    const found = existsSync(release) ? readdirSync(release).join(', ') : 'nothing'
    throw new Error(`no build at ${built} (release/ has: ${found})`)
  }

  // eslint-disable-next-line @typescript-eslint/explicit-function-return-type
  const running = () =>
    (spawnSync('pgrep', ['-af', `^${program}`], { encoding: 'utf8' }).stdout ?? '')
      .split('\n')
      .filter(Boolean)
  if (running().length > 0) {
    console.log('install-app: quitting Control Room...')
    // Only the app itself: its helpers (--type=…) go with it.
    for (const line of running())
      if (!line.includes('--type=')) process.kill(Number(line.split(' ')[0]), 'SIGTERM')
    for (let i = 0; i < 40 && running().length > 0; i++) sleep(250)
    if (running().length > 0)
      throw new Error('Control Room is still running. Quit it and run this again')
  }

  console.log(`install-app: copying to ${installed}...`)
  rmSync(installed, { recursive: true, force: true })
  cpSync(built, installed, { recursive: true, verbatimSymlinks: true })

  const icons = join(share, 'icons', 'hicolor', '512x512', 'apps')
  mkdirSync(icons, { recursive: true })
  cpSync(join(root, 'resources', 'icon.png'), join(icons, 'control-room.png'))

  // The file's name matches desktopName in package.json, which is how the
  // desktop ties the window and its notifications to this entry.
  const apps = join(share, 'applications')
  mkdirSync(apps, { recursive: true })
  writeFileSync(
    join(apps, 'control-room.desktop'),
    [
      '[Desktop Entry]',
      'Type=Application',
      'Name=Control Room',
      'Comment=Run and keep track of Claude Code sessions',
      `Exec="${program}"`,
      'Icon=control-room',
      'Categories=Development;',
      'StartupWMClass=control-room',
      ''
    ].join('\n')
  )
  spawnSync('update-desktop-database', [apps], { stdio: 'ignore' })

  if (open) spawn(program, [], { detached: true, stdio: 'ignore' }).unref()
  console.log('install-app: done')
}
