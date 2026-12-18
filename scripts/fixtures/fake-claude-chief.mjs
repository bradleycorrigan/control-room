#!/usr/bin/env node
import { execFileSync } from 'node:child_process'
/* eslint-disable */
// Stand-in for an interactive `claude` in the gate (CR_CHIEF_BIN), so the
// chief tab and message delivery run their real paths without a model. It
// reads lines from the pane like Claude's input box, writes a real-shaped
// transcript (so the chat view and delivery checks have something to read),
// keeps a ~/.claude/sessions-shaped status file, and answers. A message
// "call <tool> {json}" calls that tool on the app's MCP server (from the
// --mcp-config file), proving the whole chain. Anything else is echoed.
//
// Flags it reads: --session-id <id> | --resume <id>, --mcp-config <file>,
// --no-session-file (for a stand-in inside a fixture session's own pane).
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  unlinkSync,
  writeFileSync
} from 'node:fs'
import { dirname, join } from 'node:path'
import { randomUUID } from 'node:crypto'

// A fake left running after its test ended held a terminal for hours. Quit
// once the shell that started it has lost its own parent (the test's tmux
// server is gone), or the terminal itself goes.
process.on('SIGHUP', () => process.exit(0))
setInterval(() => {
  try {
    const up = execFileSync('ps', ['-o', 'ppid=', '-p', String(process.ppid)], {
      encoding: 'utf8'
    }).trim()
    if (up === '1' || up === '') process.exit(0)
  } catch {
    process.exit(0)
  }
}, 15_000).unref()

const argv = process.argv.slice(2)
const arg = (name) => {
  const i = argv.indexOf(name)
  return i >= 0 ? argv[i + 1] : null
}
const id = arg('--session-id') ?? arg('--resume') ?? randomUUID()
const mcpFile = arg('--mcp-config')
const keepFile = !argv.includes('--no-session-file')
const projects = process.env.CR_CLAUDE_PROJECTS_DIR
const sessions = process.env.CR_SESSIONS_DIR
if (!projects) {
  console.error('CR_CLAUDE_PROJECTS_DIR is not set')
  process.exit(1)
}
const dir = join(projects, 'fake-chief')
mkdirSync(dir, { recursive: true })
const existing = readdirSync(projects, { withFileTypes: true })
  .filter((e) => e.isDirectory())
  .map((e) => join(projects, e.name, `${id}.jsonl`))
  .find((p) => existsSync(p))
const transcript = existing ?? join(dir, `${id}.jsonl`)
// A fixture session's own transcript already lives under another folder: add to that one.
const line = (o) =>
  appendFileSync(
    transcript,
    `${JSON.stringify({ ...o, uuid: randomUUID(), timestamp: new Date().toISOString() })}\n`
  )

const sessionFile = sessions ? join(sessions, `fake-${process.pid}.json`) : null
const status = (s) => {
  if (!keepFile || !sessionFile) return
  writeFileSync(
    sessionFile,
    JSON.stringify({
      pid: process.pid,
      sessionId: id,
      cwd: process.cwd(),
      startedAt: Date.now(),
      status: s,
      statusUpdatedAt: Date.now()
    })
  )
}
const bye = () => {
  try {
    if (keepFile && sessionFile) unlinkSync(sessionFile)
  } catch {}
  process.exit(0)
}
process.on('SIGINT', bye)
process.on('SIGTERM', bye)
process.on('SIGHUP', bye)

async function callTool(name, args) {
  const cfg = JSON.parse(readFileSync(mcpFile, 'utf8')).mcpServers['control-room']
  const res = await fetch(cfg.url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json', ...cfg.headers },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name, arguments: args }
    })
  })
  const body = await res.json()
  return body.result?.content?.map((c) => c.text).join('\n') ?? JSON.stringify(body)
}

async function answer(text) {
  // The app asks for a handover at the end of the day: write one through the tool, as the real chief would.
  if (/^\[Control Room\] A new day starts/.test(text) && mcpFile) {
    try {
      await callTool('handover', {
        text: 'Fixture handover: watching Working session, one thread open.'
      })
      return 'Fixture chief wrote its handover.'
    } catch (e) {
      return `Fixture chief could not hand over: ${e.message}`
    }
  }
  const m = /^call (\w+)\s*(\{.*\})?\s*$/s.exec(text)
  if (m && mcpFile) {
    try {
      return `Fixture chief called ${m[1]}:\n${await callTool(m[1], m[2] ? JSON.parse(m[2]) : {})}`
    } catch (e) {
      return `Fixture chief could not call ${m[1]}: ${e.message}`
    }
  }
  if (!mcpFile) return `Fixture heard: ${text}`
  // The chief: counts the sessions it can see through its own tool, as the real one would look first.
  let count = 0
  try {
    count = JSON.parse(await callTool('list_sessions', {})).length
  } catch {}
  // "rich reply" asks for one reply holding every pattern the chat draws as parts.
  if (/rich reply/i.test(text)) {
    const repo = sessions ? join(dirname(sessions), 'project') : '/nonexistent'
    return [
      `Fixture chief: **${count} sessions**. Waiting session needs an answer, and Ready session has #42 open.`,
      'Ticket PROJ-101 is in review; NOPE-999 and #9999 are not yours. Details are in ' +
        `${repo}/README.md.`,
      '',
      '- Waiting session needs an answer',
      '- Working session is running tests',
      '',
      'Should I merge it now or wait for checks?'
    ].join('\n')
  }
  return `Fixture chief: **${count} sessions**. You asked: ${text}\n- Waiting session needs an answer\n- Run \`npm test\` next`
}

let buffer = []
let timer = null
let busy = Promise.resolve()
const prompt = () => process.stdout.write('\n❯ ')
console.log(`Fake Claude (${id})`)
status('idle')
prompt()

async function handle(text) {
  line({ type: 'user', message: { role: 'user', content: text } })
  status('busy')
  await new Promise((r) => setTimeout(r, 300))
  const reply = await answer(text)
  line({
    type: 'assistant',
    message: { role: 'assistant', content: [{ type: 'text', text: reply }] }
  })
  status('idle')
  console.log(`\n${reply.split('\n')[0]}`)
  prompt()
}

process.stdin.setEncoding('utf8')
let partial = ''
process.stdin.on('data', (chunk) => {
  partial += chunk
  const lines = partial.split(/\r?\n/)
  partial = lines.pop() ?? ''
  for (const l of lines) buffer.push(l.replace(/\x1b\[20[01]~/g, ''))
  // A pasted message arrives as several lines at once: one message.
  clearTimeout(timer)
  timer = setTimeout(() => {
    const text = buffer.join('\n').trim()
    buffer = []
    if (text) busy = busy.then(() => handle(text))
  }, 300)
})
