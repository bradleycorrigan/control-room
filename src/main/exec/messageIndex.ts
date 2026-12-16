import { closeSync, fstatSync, openSync, readSync, statSync } from 'node:fs'
import { ChatParser } from './chatTranscript'
import { toIndexed, type IndexedMessage } from './messageSearch'

// What was said in each transcript, kept in memory for message search. One
// entry per file, valid while its size and mtime are the ones last read. A
// transcript only grows, so a changed file is read from where the last read
// stopped. Parsing is Chat's own (ChatParser), so ids match what the chat
// shows. Tool output never gets in: only your messages and Claude's replies.

interface FileIndex {
  size: number
  mtimeMs: number
  /** Bytes already parsed: always just after a newline. */
  offset: number
  messages: IndexedMessage[]
}

const SLICE_BYTES = 4_000_000
const files = new Map<string, FileIndex>()
// Files being brought up to date. A search that runs out of time leaves the
// work going, so the next keystroke finds it finished.
const working = new Map<string, Promise<void>>()
// One file is parsed at a time, so a first search over a large history can't
// start every read at once.
let queue: Promise<void> = Promise.resolve()

const yieldToMain = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))

/** Reads the new bytes of one file, a slice at a time, yielding between slices. */
async function bringUpToDate(path: string): Promise<void> {
  let st
  try {
    st = statSync(path)
  } catch {
    files.delete(path)
    return
  }
  let idx = files.get(path)
  if (idx && idx.size === st.size && idx.mtimeMs === st.mtimeMs) return
  // Replaced by a shorter file: start over.
  if (!idx || st.size < idx.offset) {
    idx = { size: 0, mtimeMs: 0, offset: 0, messages: [] }
    files.set(path, idx)
  }
  const fd = openSync(path, 'r')
  try {
    const end = fstatSync(fd).size
    let want = SLICE_BYTES
    while (idx.offset < end) {
      const len = Math.min(want, end - idx.offset)
      const buf = Buffer.alloc(len)
      readSync(fd, buf, 0, len, idx.offset)
      // Stop at the last whole line; a half-written last line waits for the next read.
      const cut = buf.lastIndexOf(10)
      if (cut < 0) {
        if (idx.offset + len >= end) break
        want *= 2 // one line longer than the slice (a pasted image)
        continue
      }
      want = SLICE_BYTES
      const parser = new ChatParser()
      parser.push(buf.toString('utf8', 0, cut + 1))
      for (const e of parser.entries(true)) {
        if (e.kind !== 'user' && e.kind !== 'assistant') continue
        const m = toIndexed(e.id, e.kind, e.text, e.at)
        if (m) idx.messages.push(m)
      }
      idx.offset += cut + 1
      await yieldToMain()
    }
  } finally {
    closeSync(fd)
  }
  idx.size = st.size
  idx.mtimeMs = st.mtimeMs
}

/** Starts bringing a file's index up to date; the promise settles when it is. */
export function refresh(path: string): Promise<void> {
  const running = working.get(path)
  if (running) return running
  const job = queue
    .then(() => bringUpToDate(path))
    .catch(() => {
      files.delete(path)
    })
    .finally(() => {
      working.delete(path)
    })
  queue = job
  working.set(path, job)
  return job
}

/** What is indexed for a file so far; whole once its refresh has settled. */
export function messagesOf(path: string): IndexedMessage[] {
  return files.get(path)?.messages ?? []
}

/** The file's modified time, for putting the newest transcripts first. */
export function mtimeOf(path: string): number {
  try {
    return statSync(path).mtimeMs
  } catch {
    return 0
  }
}
