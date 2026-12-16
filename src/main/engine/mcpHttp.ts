// A small MCP server over local HTTP (the "streamable HTTP" transport, JSON
// answers only). The app runs one for the chief session; nothing else. No
// Electron and no app state in here, so scripts/verify-chief-mcp.ts can start
// it as it is. Every request must carry the launch's token; the socket is
// bound to 127.0.0.1.

import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { timingSafeEqual } from 'node:crypto'

export interface McpTool {
  name: string
  description: string
  inputSchema: Record<string, unknown>
  /** What the tool says back: text for the model. Throw to report an error the model can read. */
  run: (args: Record<string, unknown>) => Promise<string> | string
}

export interface McpServer {
  port: number
  close: () => void
}

interface Rpc {
  jsonrpc?: string
  id?: string | number | null
  method?: string
  params?: Record<string, unknown>
}

const MAX_BODY = 1_000_000
const SUPPORTED = ['2025-06-18', '2025-03-26', '2024-11-05']

function tokenMatches(header: string | undefined, token: string): boolean {
  const given = /^Bearer (.+)$/.exec(header ?? '')?.[1] ?? ''
  const a = Buffer.from(given)
  const b = Buffer.from(token)
  return a.length === b.length && timingSafeEqual(a, b)
}

/** One JSON-RPC message in, the answer out (null for a notification). Exported for the verifier. */
export async function answerRpc(
  tools: McpTool[],
  msg: Rpc,
  serverName: string
): Promise<Record<string, unknown> | null> {
  const id = msg.id ?? null
  const ok = (result: unknown): Record<string, unknown> => ({ jsonrpc: '2.0', id, result })
  const fail = (code: number, message: string): Record<string, unknown> => ({
    jsonrpc: '2.0',
    id,
    error: { code, message }
  })
  if (msg.id === undefined || msg.id === null) return null // a notification: no answer
  switch (msg.method) {
    case 'initialize': {
      const asked = String(msg.params?.protocolVersion ?? '')
      return ok({
        protocolVersion: SUPPORTED.includes(asked) ? asked : SUPPORTED[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: serverName, version: '1.0.0' }
      })
    }
    case 'ping':
      return ok({})
    case 'tools/list':
      return ok({
        tools: tools.map((t) => ({
          name: t.name,
          description: t.description,
          inputSchema: t.inputSchema
        }))
      })
    case 'tools/call': {
      const tool = tools.find((t) => t.name === msg.params?.name)
      if (!tool) return fail(-32602, `No tool called ${String(msg.params?.name)}`)
      const args = (msg.params?.arguments ?? {}) as Record<string, unknown>
      try {
        const text = await tool.run(args && typeof args === 'object' ? args : {})
        return ok({ content: [{ type: 'text', text }] })
      } catch (err) {
        // A tool that cannot do what was asked tells the model why, as a result it can act on.
        return ok({
          content: [{ type: 'text', text: err instanceof Error ? err.message : String(err) }],
          isError: true
        })
      }
    }
    default:
      return fail(-32601, `Unknown method ${String(msg.method)}`)
  }
}

function send(res: ServerResponse, status: number, body?: unknown): void {
  if (body === undefined) {
    res.writeHead(status).end()
    return
  }
  res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body))
}

function handle(
  req: IncomingMessage,
  res: ServerResponse,
  tools: McpTool[],
  token: string,
  serverName: string
): void {
  if (!req.url?.startsWith('/mcp')) return send(res, 404)
  if (!tokenMatches(req.headers.authorization, token)) {
    req.resume()
    return send(res, 401, { error: 'wrong token' })
  }
  // No server-pushed stream: the model asks, we answer.
  if (req.method === 'GET') return send(res, 405)
  if (req.method === 'DELETE') return send(res, 200)
  if (req.method !== 'POST') return send(res, 405)
  let body = ''
  req.setEncoding('utf8')
  req.on('data', (chunk) => {
    body += chunk
    if (body.length > MAX_BODY) req.destroy()
  })
  req.on('end', () => {
    let parsed: unknown
    try {
      parsed = JSON.parse(body)
    } catch {
      return send(res, 400, {
        jsonrpc: '2.0',
        id: null,
        error: { code: -32700, message: 'Not JSON' }
      })
    }
    const batch = Array.isArray(parsed)
    void Promise.all(
      ((batch ? parsed : [parsed]) as unknown[]).map((m) => answerRpc(tools, m as Rpc, serverName))
    )
      .then((answers) => {
        const real = answers.filter((a): a is Record<string, unknown> => a !== null)
        if (real.length === 0) return send(res, 202)
        send(res, 200, batch ? real : real[0])
      })
      .catch(() => send(res, 500))
  })
}

/** Starts on a free loopback port. The tools are read on each request, so they can change. */
export function startMcpServer(opts: {
  token: string
  name: string
  tools: () => McpTool[]
}): Promise<McpServer> {
  return new Promise((resolve, reject) => {
    const server: Server = createServer((req, res) =>
      handle(req, res, opts.tools(), opts.token, opts.name)
    )
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address()
      if (!addr || typeof addr === 'string') return reject(new Error('no port'))
      resolve({ port: addr.port, close: () => server.close() })
    })
  })
}
