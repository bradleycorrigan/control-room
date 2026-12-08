// The artifacts a session made, for its header: a page it published, and one
// made from a type (a sheet, a deck), whose create call names the type and
// whose result gives the new artifact's link before the type's.
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

let failed = 0
const check = (name: string, ok: boolean, detail = ''): void => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  (${detail})`}`)
  if (!ok) failed++
}

const root = mkdtempSync(join(tmpdir(), 'cr-artifacts-'))
mkdirSync(join(root, '-proj'))
const call = (id: string, input: object, name = 'Artifact'): object => ({
  type: 'assistant',
  message: { content: [{ type: 'tool_use', id, name, input }] }
})
const result = (id: string, text: string): object => ({
  type: 'user',
  message: { content: [{ type: 'tool_result', tool_use_id: id, content: text }] }
})
const TYPE = 'https://claude.ai/artifact/TypeSheetsAAAA'
const SHEET = 'https://claude.ai/artifact/SheetOneBBBBBB'
const PAGE = 'https://claude.ai/code/artifact/0f1e2d3c-page'

async function main(): Promise<void> {
  process.env.CR_CLAUDE_PROJECTS_DIR = root
  writeFileSync(
    join(root, '-proj', 's.jsonl'),
    [
      call('t1', { action: 'publish', type_url: TYPE, title: 'Customer Groups' }),
      result(
        't1',
        `Created a new Artifact at ${SHEET} (version 1) from the Artifact type ${TYPE}.`
      ),
      call('t2', { url: SHEET, file_path: '/nowhere/project/rows.json' }),
      result('t2', `Updated the Artifact at ${SHEET} (Version 2).`),
      call('t3', { file_path: '/nowhere/report.html', title: 'Funnel report' }),
      result('t3', `Published: ${PAGE}`),
      call('t4', { action: 'publish', url: SHEET, asset: true, file_path: '/nowhere/logo.png' }),
      result('t4', `Uploaded to ${SHEET}`)
    ]
      .map((l) => JSON.stringify(l))
      .join('\n') + '\n'
  )
  const { listTranscriptArtifacts } = await import('../src/main/exec/transcripts')
  const found = listTranscriptArtifacts('s')
  const got = JSON.stringify(found)
  check(
    'a sheet made from a type is listed, by its own link, not the type’s',
    found.some((a) => a.url === SHEET) && !found.some((a) => a.url === TYPE),
    got
  )
  check(
    'it keeps the name it was made with when its data is published into it',
    found.find((a) => a.url === SHEET)?.title === 'Customer Groups',
    got
  )
  check(
    'a page is listed as before, and an asset upload adds nothing',
    found.length === 2 && found.some((a) => a.url === PAGE && a.title === 'Funnel report'),
    got
  )

  // Made through connectors, shaped like real results: a Claude Doc, a
  // whiteboard from a type (JSON, then a document after it), a page from the
  // artifacts connector, and an edit to a doc this session didn't make.
  const DOC = 'https://claude.ai/artifact/DocPlanCCCCCC'
  const BOARD = 'https://claude.ai/artifact/BoardDDDDDDDD'
  const CPAGE = 'https://claude.ai/artifact/ConnPageEEEEEE'
  const OTHER = 'https://claude.ai/artifact/OtherDocFFFFFF'
  writeFileSync(
    join(root, '-proj', 'c.jsonl'),
    [
      call(
        'd1',
        { container: { kind: 'project', create: { name: 'Eng plan: status' } }, batch: [] },
        'mcp__claude_ai_Claude_Docs__batch'
      ),
      result(
        'd1',
        JSON.stringify({ verdict: 'allow', frame: { slug: 'x', url: DOC, artifactUrl: DOC } }) +
          `\n\nThe doc's viewer is at ${DOC}`
      ),
      call(
        'w1',
        { slug: 'type-uuid', title: 'Planning board' },
        'mcp__claude-artifacts__create_from_type'
      ),
      result(
        'w1',
        JSON.stringify({
          slug: 'new-uuid',
          type: { slug: 'type-uuid' },
          url: BOARD,
          note: 'a "quoted" {brace} inside'
        }) + ' <untrusted-document-1>{"title":"Not this"}</untrusted-document-1>'
      ),
      call(
        'p1',
        { files: [{ as: 'index.html', path: '/nowhere/conn/index.html' }] },
        'mcp__claude-artifacts__publish_files'
      ),
      result('p1', JSON.stringify({ title: 'Gap report', url: CPAGE, seq: 3, read: 'org' })),
      call(
        'e1',
        { container: { kind: 'project', id: 'other-uuid' }, batch: [] },
        'mcp__claude_ai_Claude_Docs__batch'
      ),
      result('e1', JSON.stringify({ verdict: 'allow', frame: { url: OTHER } }))
    ]
      .map((l) => JSON.stringify(l))
      .join('\n') + '\n'
  )
  const made = listTranscriptArtifacts('c')
  const madeJson = JSON.stringify(made)
  check(
    'a Claude Doc is listed with the name it was made with',
    made.some((a) => a.url === DOC && a.title === 'Eng plan: status'),
    madeJson
  )
  check(
    'a whiteboard made from a type through the connector is listed by its own link',
    made.some((a) => a.url === BOARD && a.title === 'Planning board'),
    madeJson
  )
  check(
    'a page published through the artifacts connector is listed with its title',
    made.some((a) => a.url === CPAGE && a.title === 'Gap report'),
    madeJson
  )
  check(
    'editing a doc made elsewhere does not count as making it',
    !made.some((a) => a.url === OTHER) && made.length === 3,
    madeJson
  )
  rmSync(root, { recursive: true, force: true })
  if (failed) {
    console.log(`${failed} failed`)
    process.exit(1)
  }
}

void main()
