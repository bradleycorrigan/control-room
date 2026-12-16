// The chief's folder and its standing notes file (<app data>/chief/notes.md).

import { app } from 'electron'
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

export function chiefDir(): string {
  const dir = join(app.getPath('userData'), 'chief')
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
  return dir
}

export const notesPath = (): string => join(chiefDir(), 'notes.md')

export function readNotes(): string {
  try {
    return readFileSync(notesPath(), 'utf8')
  } catch {
    return ''
  }
}

/** Adds one line to the notes. Returns the line as written. */
export function appendNote(text: string): string {
  const line = `- ${text.replace(/\s+/g, ' ').trim()}`
  appendFileSync(notesPath(), `${line}\n`)
  return line
}

// What the old chief said when asked for a handover (the handover tool).
let handover: string | null = null
export const setHandover = (text: string): void => {
  handover = text
}
export const takeHandover = (): string | null => {
  const h = handover
  handover = null
  return h
}
