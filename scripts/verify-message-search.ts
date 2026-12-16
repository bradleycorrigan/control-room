// Checks for message search: matching, ranking, snippets (src/main/exec/messageSearch.ts)
// and the per-file index (src/main/exec/messageIndex.ts) on a large transcript.
// Run: npx tsx scripts/verify-message-search.ts

import { appendFileSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  matchKind,
  queryPhrase,
  queryWords,
  rankHits,
  snippetFor,
  toIndexed,
  type IndexedMessage
} from '../src/main/exec/messageSearch'
import { messagesOf, refresh } from '../src/main/exec/messageIndex'

let failures = 0
function check(name: string, ok: boolean, detail = ''): void {
  if (!ok) failures++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : ` - ${detail}`}`)
}

const msg = (text: string, at: string | null = null, id = 'm'): IndexedMessage =>
  toIndexed(id, 'user', text, at) as IndexedMessage

// Words
check(
  'under 3 characters has no words',
  queryWords('ab').length === 0 && queryWords('  a ').length === 0
)
check(
  'words are lower case and once each',
  queryWords('Merged  merged BRANCH').join() === 'merged,branch'
)
check('the phrase squashes spaces', queryPhrase('  Two   Words ') === 'two words')

// Matching
const m1 = msg('The merged branches can go.\n\nTwo of them.')
check('every word must appear', matchKind(m1, ['merged', 'two'], 'merged two') > 0)
check('a missing word is no match', matchKind(m1, ['merged', 'zebra'], 'merged zebra') === 0)
check('case does not matter', matchKind(m1, queryWords('MERGED'), 'merged') > 0)
check(
  'the whole phrase in order is the best kind',
  matchKind(m1, ['merged', 'branches'], 'merged branches') === 2
)
check('the words apart are the lesser kind', matchKind(m1, ['two', 'merged'], 'two merged') === 1)
check('a single word counts as a phrase match', matchKind(m1, ['merged'], 'merged') === 2)
check('whitespace is squashed in the index', m1.flat === 'The merged branches can go. Two of them.')
check('an empty message is not indexed', toIndexed('x', 'user', ' \n ', null) === null)

// Ranking
const hits = [
  { kind: 1, at: 300 },
  { kind: 2, at: 100 },
  { kind: 2, at: 200 },
  { kind: 1, at: 400 }
]
hits.sort(rankHits)
check(
  'whole-phrase first, then newer first',
  hits.map((h) => `${h.kind}:${h.at}`).join() === '2:200,2:100,1:400,1:300',
  hits.map((h) => `${h.kind}:${h.at}`).join()
)

// Snippets
const long = msg(`${'lorem ipsum '.repeat(30)}the needle is here ${'dolor sit '.repeat(30)}`)
const s = snippetFor(long, ['needle'], 'needle')
check(
  'a snippet is one short line',
  s.text.length <= 130 && !s.text.includes('\n'),
  `${s.text.length}`
)
check(
  'it is cut with ellipses on both sides',
  s.text.startsWith('…') && s.text.endsWith('…'),
  s.text
)
check(
  'the marked range is the matched word',
  s.ranges.length === 1 && s.text.slice(s.ranges[0][0], s.ranges[0][1]) === 'needle',
  JSON.stringify(s.ranges)
)
const two = snippetFor(msg('Needle and another NEEDLE with hay'), ['needle', 'hay'], 'needle hay')
check(
  'every occurrence of every word is marked, whatever its case',
  two.ranges.map(([a, b]) => two.text.slice(a, b)).join() === 'Needle,NEEDLE,hay',
  JSON.stringify(two.ranges.map(([a, b]) => two.text.slice(a, b)))
)
const near = snippetFor(msg('needle at the very start of a short message'), ['needle'], 'needle')
check(
  'a match at the start has no leading ellipsis',
  !near.text.startsWith('…') && near.ranges[0][0] === 0
)
const overlap = snippetFor(msg('merge merged'), ['merge', 'merged'], 'merge merged')
check(
  'overlapping words merge into one mark',
  overlap.ranges.length === 2,
  JSON.stringify(overlap.ranges)
)
const multi = snippetFor(
  msg(`${'x '.repeat(100)}alpha beta ${'y '.repeat(100)}`),
  ['alpha', 'beta'],
  'alpha beta'
)
check(
  'a phrase hit centres the snippet on the phrase',
  multi.ranges.map(([a, b]) => multi.text.slice(a, b)).join() === 'alpha,beta' &&
    multi.text.startsWith('…'),
  JSON.stringify(multi.ranges)
)

// The index, on a big transcript: 400 messages of prose among pasted images and
// tool output, about 40 MB in all.
async function indexChecks(): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'cr-search-'))
  const path = join(dir, 'big.jsonl')
  const image = 'A'.repeat(900_000)
  const out: string[] = []
  for (let i = 0; i < 400; i++) {
    const at = new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString()
    out.push(
      JSON.stringify({
        type: 'user',
        uuid: `u${i}`,
        timestamp: at,
        message: {
          role: 'user',
          content:
            i % 4 === 0
              ? [
                  { type: 'text', text: `message ${i} about the deploy pipeline` },
                  {
                    type: 'image',
                    source: { type: 'base64', media_type: 'image/png', data: image }
                  }
                ]
              : `message ${i} about the deploy pipeline`
        }
      }),
      JSON.stringify({
        type: 'assistant',
        uuid: `a${i}`,
        timestamp: at,
        message: {
          role: 'assistant',
          content: [
            { type: 'text', text: `Reply ${i}: ${'the pipeline needs a retry. '.repeat(40)}` },
            { type: 'tool_use', id: `t${i}`, name: 'Bash', input: { command: 'echo toolonlyword' } }
          ]
        }
      }),
      JSON.stringify({
        type: 'user',
        uuid: `r${i}`,
        timestamp: at,
        message: {
          role: 'user',
          content: [
            {
              type: 'tool_result',
              tool_use_id: `t${i}`,
              content: `toolonlyword ${'output '.repeat(2000)}`
            }
          ]
        }
      })
    )
  }
  writeFileSync(path, out.join('\n') + '\n')
  const mb = Math.round(out.join('\n').length / 1e6)

  const t0 = performance.now()
  await refresh(path)
  const first = performance.now() - t0
  const msgs = messagesOf(path)
  console.log(`INFO  indexed ${mb} MB, ${msgs.length} messages in ${first.toFixed(0)} ms`)
  check(
    'only your messages and Claude’s replies are indexed',
    msgs.length === 800,
    `${msgs.length}`
  )
  check(
    'entry ids are the transcript ids',
    msgs[0].id === 'u0' && msgs[1].id.startsWith('a0'),
    `${msgs[0].id} ${msgs[1].id}`
  )
  check(
    'tool output and tool input never match',
    !msgs.some((m) => matchKind(m, ['toolonlyword'], 'toolonlyword') > 0)
  )

  const words = queryWords('deploy pipeline')
  const phrase = queryPhrase('deploy pipeline')
  const t1 = performance.now()
  let n = 0
  for (const m of messagesOf(path)) if (matchKind(m, words, phrase)) n++
  const scan = performance.now() - t1
  console.log(`INFO  scan of ${msgs.length} messages: ${scan.toFixed(1)} ms, ${n} matched`)
  check('a warm scan is far inside 300 ms', scan < 100, `${scan.toFixed(1)} ms`)

  const t2 = performance.now()
  await refresh(path)
  const again = performance.now() - t2
  check('an unchanged file is not read again', again < 20, `${again.toFixed(1)} ms`)

  // The file grows by one message and a half-written line: only the new bytes are read.
  appendFileSync(
    path,
    JSON.stringify({
      type: 'user',
      uuid: 'late',
      timestamp: new Date().toISOString(),
      message: { role: 'user', content: 'a late zebra message' }
    }) + '\n{"type":"user","uuid":"half'
  )
  const t3 = performance.now()
  await refresh(path)
  const grown = performance.now() - t3
  check(
    'an appended message is found',
    messagesOf(path).some((m) => m.id === 'late')
  )
  check('the half-written line waits', messagesOf(path).length === 801)
  console.log(`INFO  incremental refresh after an append: ${grown.toFixed(1)} ms`)
  check(
    'an append is read without re-reading the file',
    grown < first / 4 + 20,
    `${grown.toFixed(1)} ms vs ${first.toFixed(0)} ms`
  )
  appendFileSync(
    path,
    '","timestamp":"2026-01-01T00:00:00Z","message":{"role":"user","content":"finished line"}}\n'
  )
  await refresh(path)
  check(
    'the half line is read once it is whole',
    messagesOf(path).some((m) => m.id === 'half')
  )
}

void indexChecks().then(() => {
  if (failures > 0) {
    console.log(`\n${failures} check(s) failed`)
    process.exit(1)
  }
  console.log('\nAll message-search checks passed')
})
