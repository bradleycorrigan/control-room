#!/usr/bin/env node
// Optional, once per Mac: a local code-signing certificate for Control Room.
//
// Builds are otherwise signed ad hoc, with a new signature each time, so macOS
// treats every install as a new app and asks again for "Control Room Safe
// Storage" (where the Jira token's key lives). Signed with this certificate,
// every build is the same app to macOS, and "Always Allow" sticks.
//
// Makes a self-signed certificate named "Control Room Local Signing", imports
// it into your login keychain for codesign, and trusts it for code signing
// (macOS asks for your password for that). install-app signs with it when it
// is there, and carries on ad hoc when it isn't.
//
// Usage: npm run signing-cert
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'

export const SIGNING_NAME = 'Control Room Local Signing'

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type
function run(cmd, args, label) {
  const res = spawnSync(cmd, args, { stdio: ['inherit', 'pipe', 'pipe'], encoding: 'utf8' })
  if (res.status !== 0) {
    console.error(`signing-cert: ${label} failed\n${res.stderr || res.stdout}`)
    process.exit(1)
  }
  return res.stdout
}

const have = spawnSync('security', ['find-identity', '-v', '-p', 'codesigning'], {
  encoding: 'utf8'
}).stdout
if (have.includes(SIGNING_NAME)) {
  console.log(`signing-cert: "${SIGNING_NAME}" is already set up. Nothing to do.`)
  process.exit(0)
}

const dir = mkdtempSync(join(tmpdir(), 'cr-signing-'))
try {
  const conf = join(dir, 'cert.conf')
  writeFileSync(
    conf,
    [
      '[req]',
      'distinguished_name = dn',
      'x509_extensions = ext',
      'prompt = no',
      '[dn]',
      `CN = ${SIGNING_NAME}`,
      '[ext]',
      'basicConstraints = critical, CA:false',
      'keyUsage = critical, digitalSignature',
      'extendedKeyUsage = critical, codeSigning'
    ].join('\n')
  )
  const key = join(dir, 'key.pem')
  const cert = join(dir, 'cert.pem')
  const p12 = join(dir, 'cert.p12')
  // A throwaway password: the .p12 only exists for the import, then goes.
  const pass = randomBytes(12).toString('hex')
  run(
    'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-days',
      '3650',
      '-keyout',
      key,
      '-out',
      cert,
      '-config',
      conf
    ],
    'making the certificate'
  )
  run(
    'openssl',
    [
      'pkcs12',
      '-export',
      '-inkey',
      key,
      '-in',
      cert,
      '-out',
      p12,
      '-passout',
      `pass:${pass}`,
      '-name',
      SIGNING_NAME
    ],
    'packing it for the keychain'
  )
  const keychain = join(homedir(), 'Library', 'Keychains', 'login.keychain-db')
  run(
    'security',
    ['import', p12, '-k', keychain, '-P', pass, '-T', '/usr/bin/codesign'],
    'importing it into your login keychain'
  )
  console.log('signing-cert: macOS will ask for your password to trust it for code signing.')
  run(
    'security',
    ['add-trusted-cert', '-r', 'trustRoot', '-p', 'codeSign', '-k', keychain, cert],
    'trusting it for code signing'
  )
} finally {
  rmSync(dir, { recursive: true, force: true })
}

const now = spawnSync('security', ['find-identity', '-v', '-p', 'codesigning'], {
  encoding: 'utf8'
}).stdout
if (!now.includes(SIGNING_NAME)) {
  console.error(
    'signing-cert: the certificate was made but macOS does not list it for signing yet.'
  )
  process.exit(1)
}
console.log(
  `signing-cert: done. The next "npm run install-app" signs with "${SIGNING_NAME}". macOS asks once more for Safe Storage after that install; choose Always Allow and it stays.`
)
