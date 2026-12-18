// Notes Control Room sends the chief ("[Control Room] Something happened: …")
// are stored as messages from you. The chat reads them into event lines: the
// session id comes out of the text and links the line, and "[asked by the
// user]" and "I am watching it for you" become tags.
import { appNote } from '../src/main/exec/chatTranscript'

let failed = 0
const check = (name: string, ok: boolean, detail = ''): void => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  (${detail})`}`)
  if (!ok) failed++
}

const one = appNote(
  "[Control Room] Something happened:\n- Started PROJ-101 Sam's question (session id 915b08d8-d067-4cd7-aedf-26c18ac65acd, and I am watching it for you) [asked by the user]"
)
check(
  'a started session reads as one line, linked, with you asked and watching',
  JSON.stringify(one) ===
    JSON.stringify({
      lines: [
        {
          text: "Started PROJ-101 Sam's question",
          sessionId: '915b08d8-d067-4cd7-aedf-26c18ac65acd',
          asked: true,
          watching: true
        }
      ],
      more: ''
    }),
  JSON.stringify(one)
)

const two = appNote(
  '[Control Room] 2 things happened:\n- "Fix the export" finished: done (session id abc12345)\n- "Docs" asked: Which colour?'
)
check(
  'several events read as several lines; one without an id is not linked',
  two?.lines.length === 2 &&
    two.lines[0].text === '"Fix the export" finished: done' &&
    two.lines[0].sessionId === 'abc12345' &&
    !two.lines[0].asked &&
    two.lines[1].sessionId === null,
  JSON.stringify(two)
)

const day = appNote(
  "[Control Room] New day (2026-12-18). You are starting a fresh conversation.\nYesterday's handover: keep an eye on PROJ-7."
)
check(
  'a note with no list shows its first line, and the rest folds away',
  day?.lines.length === 1 &&
    day.lines[0].text.startsWith('New day (2026-12-18)') &&
    day.more === "Yesterday's handover: keep an eye on PROJ-7.",
  JSON.stringify(day)
)

check('a message you wrote is not an app note', appNote('assign the ticket to me') === null)

if (failed > 0) {
  console.log(`\n${failed} failed`)
  process.exit(1)
}
console.log('\nall passed')
