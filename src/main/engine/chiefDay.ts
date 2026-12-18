// The chief's day. It starts fresh each morning: the first use after 4am
// local time on a new day opens a new Claude session instead of resuming
// yesterday's, with a handover and the standing notes in its first prompt.
// Pure functions only (no Electron), so scripts/verify-chief-day.ts can run them.

import { dayKey } from '../days'

/** The day turns over at this hour, local time: late work still belongs to "today". */
export const DAY_START_HOUR = 4

// A fixture or gate run moves the clock with this, in hours (negative goes back).
let offsetMs = Number(process.env.CR_CHIEF_DAY_OFFSET_HOURS ?? 0) * 3_600_000
if (!Number.isFinite(offsetMs)) offsetMs = 0

/** The chief's clock: the real time, plus whatever a test has added. */
export const chiefNow = (): number => Date.now() + offsetMs

/** Moves the chief's clock forward (dev only: the gate calls it through dev:chief-advance-day). */
export function advanceChiefClock(hours: number): void {
  offsetMs += hours * 3_600_000
}

/** The chief's day for a moment: its local date, with the day starting at 4am. */
export function chiefDayKey(ms: number): string {
  return dayKey(new Date(ms - DAY_START_HOUR * 3_600_000))
}

export interface HandoverInput {
  /** Messages you sent to sessions that have not been answered yet. */
  threads: { title: string; text: string; state: string }[]
  watches: { title: string; event: string }[]
  proposals: { title: string; what: string }[]
}

const clip = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1)}…` : s)

/**
 * A handover built from what the app knows, for when the old chief cannot
 * write one: open threads, active watches, open proposals.
 */
export function handoverFromState(input: HandoverInput): string {
  const lines: string[] = []
  if (input.threads.length)
    lines.push(
      'Open threads:',
      ...input.threads.map((t) => `- "${t.title}" (${t.state}): ${clip(t.text, 120)}`)
    )
  if (input.watches.length)
    lines.push('Watching:', ...input.watches.map((w) => `- "${w.title}" for: ${w.event}`))
  if (input.proposals.length)
    lines.push(
      'Proposals waiting on the person:',
      ...input.proposals.map((p) => `- "${p.title}": ${clip(p.what, 120)}`)
    )
  return lines.length ? lines.join('\n') : 'Nothing was open: no threads, watches or proposals.'
}

/** The first message of a new day's chief: what carried over, then the standing notes. */
export function firstPromptFor(args: {
  day: string
  handover: string
  notes: string
  watches: { title: string; event: string }[]
  /** Control Room was updated mid-day: same day, a new conversation with new tools. */
  updated?: boolean
}): string {
  const notes = args.notes.trim()
  return [
    args.updated
      ? `[Control Room] Control Room was updated (${args.day}), so you are starting a fresh conversation as the chief, with any new tools. Earlier today's conversation is closed; this is what carried over.`
      : `[Control Room] New day (${args.day}). You are starting a fresh conversation as the chief. Yesterday's is closed; this is what carried over.`,
    '',
    args.updated ? "Handover from earlier today's chief:" : "Handover from yesterday's chief:",
    args.handover.trim() || '(none)',
    '',
    'Standing notes (what the person asked you to remember; add to them with the remember tool):',
    notes ? clip(notes.slice(-4000), 4000) : '(none yet)',
    '',
    args.watches.length
      ? `Watches that carried over: ${args.watches.map((w) => `"${w.title}" (${w.event})`).join(', ')}.`
      : 'No watches carried over.',
    '',
    'Read this, then reply with one short line. Do not list it back.'
  ].join('\n')
}
