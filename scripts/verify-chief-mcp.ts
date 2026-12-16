/* eslint-disable @typescript-eslint/no-explicit-any */
// The chief's MCP server with no app: it answers the handshake, lists tools,
// runs one, reports a tool's error as a result the model can read, and refuses
// a wrong token. (The tools that read the app run in the pages check, against
// the real app.)
import { startMcpServer, type McpTool } from '../src/main/engine/mcpHttp'
import { nudgeRefused } from '../src/main/engine/nudgeRule'

let failed = 0
const check = (name: string, ok: boolean, detail = ''): void => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  (${detail})`}`)
  if (!ok) failed++
}

const tools: McpTool[] = [
  {
    name: 'echo',
    description: 'echo',
    inputSchema: { type: 'object' },
    run: (a) => `echo:${String(a.x)}`
  },
  {
    name: 'boom',
    description: 'fails',
    inputSchema: { type: 'object' },
    run: () => {
      throw new Error('No session matches "x".')
    }
  }
]

async function main(): Promise<void> {
  const server = await startMcpServer({ token: 'tok', name: 'control-room', tools: () => tools })
  const url = `http://127.0.0.1:${server.port}/mcp`
  const post = async (body: unknown, token = 'tok'): Promise<{ status: number; json: any }> => {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify(body)
    })
    const text = await res.text()
    return { status: res.status, json: text ? JSON.parse(text) : null }
  }
  const init = await post({
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: { protocolVersion: '2025-06-18' }
  })
  check(
    'initialize answers with the tools capability',
    init.json?.result?.capabilities?.tools !== undefined &&
      init.json.result.serverInfo.name === 'control-room',
    JSON.stringify(init)
  )
  const note = await post({ jsonrpc: '2.0', method: 'notifications/initialized' })
  check('a notification gets 202 and no body', note.status === 202)
  const list = await post({ jsonrpc: '2.0', id: 2, method: 'tools/list' })
  check(
    'tools/list names every tool',
    list.json?.result?.tools?.map((t: any) => t.name).join() === 'echo,boom'
  )
  const call = await post({
    jsonrpc: '2.0',
    id: 3,
    method: 'tools/call',
    params: { name: 'echo', arguments: { x: 7 } }
  })
  check(
    'tools/call runs a tool',
    call.json?.result?.content?.[0]?.text === 'echo:7',
    JSON.stringify(call)
  )
  const bad = await post({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'boom' } })
  check(
    'a tool error is a readable result, flagged',
    bad.json?.result?.isError === true && /No session matches/.test(bad.json.result.content[0].text)
  )
  const wrong = await post({ jsonrpc: '2.0', id: 5, method: 'tools/list' }, 'nope')
  check('a wrong token is refused', wrong.status === 401)
  const get = await fetch(url, { headers: { authorization: 'Bearer tok' } })
  check('GET is not a stream (405)', get.status === 405)
  server.close()

  check(
    'nudging a session whose turn it is gets refused',
    nudgeRefused('ready') && nudgeRefused('done') && nudgeRefused('idle')
  )
  check('nudging a working session is allowed', !nudgeRefused('working'))
}

main().then(
  () => {
    if (failed > 0) process.exit(1)
  },
  (e) => {
    console.error(e)
    process.exit(1)
  }
)
