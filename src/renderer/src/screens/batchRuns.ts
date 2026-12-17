// What a batch card is doing, kept outside the card so a run goes on while the
// cards under it leave the list one by one. Each run is a thin loop over main's
// proposals:run; main does the work and writes the events.

import { useSyncExternalStore } from 'react'
import type { Proposal } from '../../../main/engine/proposals'

export type RowMark =
  { kind: 'ok' } | { kind: 'failed'; text: string } | { kind: 'needs'; text: string }

export interface BatchRun {
  key: string
  action: Proposal['action']
  /** The cards ticked when it started, oldest first. */
  members: Proposal[]
  marks: Record<string, RowMark>
  state: 'running' | 'done'
}

/** How many cards run at once. */
const CONCURRENCY = 3

interface Outcome {
  ok: boolean
  result?: string
  error?: string
  refused?: boolean
  needsUi?: 'cleanup'
}

let runCount = 0
let runs: BatchRun[] = []
let split: ReadonlySet<string> = new Set()
const listeners = new Set<() => void>()
const emit = (): void => listeners.forEach((l) => l())

function patchRun(key: string, fn: (r: BatchRun) => BatchRun): void {
  runs = runs.map((r) => (r.key === key ? fn(r) : r))
  emit()
}

/** A failure in a few words, with the word "Failed". */
function failedText(o: Outcome): string {
  const raw = (o.error ?? o.result ?? '').replace(/^(Failed|Not cleaned up):?\s*/i, '').trim()
  const short = raw.replace(/\.$/, '').slice(0, 60)
  return `Failed: ${short || 'not done'}`
}

async function runOne(key: string, p: Proposal): Promise<void> {
  let mark: RowMark
  try {
    const o = await window.api.invoke<Outcome>('proposals:run', p.id, {})
    if (o.needsUi) mark = { kind: 'needs', text: 'Needs you: unsaved work' }
    else if (o.refused) mark = { kind: 'failed', text: 'Failed: already handled' }
    else if (o.ok) mark = { kind: 'ok' }
    else mark = { kind: 'failed', text: failedText(o) }
  } catch {
    mark = { kind: 'failed', text: 'Failed: not done' }
  }
  patchRun(key, (r) => ({ ...r, marks: { ...r.marks, [p.id]: mark } }))
}

/** Runs the cards, a few at a time. Resolves when the last one ends. */
export async function startBatchRun(
  batchKey: string,
  action: Proposal['action'],
  members: Proposal[]
): Promise<void> {
  // A new key each time, so a batch made later from what was left never picks up this one's marks.
  const key = `${batchKey}#${++runCount}`
  runs = [
    ...runs.filter((r) => r.key !== key),
    { key, action, members, marks: {}, state: 'running' }
  ]
  emit()
  const queue = [...members]
  const worker = async (): Promise<void> => {
    for (let p = queue.shift(); p; p = queue.shift()) await runOne(key, p)
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, members.length) }, worker))
  patchRun(key, (r) => ({ ...r, state: 'done' }))
}

export async function skipBatch(members: Proposal[]): Promise<void> {
  for (const p of members) await window.api.invoke('proposals:set', p.id, { state: 'skipped' })
}

export function dismissRun(key: string): void {
  runs = runs.filter((r) => r.key !== key)
  emit()
}

/** "Show as single cards": these cards leave every batch. */
export function splitBatch(ids: string[]): void {
  split = new Set([...split, ...ids])
  emit()
}

const subscribe = (l: () => void): (() => void) => {
  listeners.add(l)
  return () => listeners.delete(l)
}

export const useBatchRuns = (): BatchRun[] => useSyncExternalStore(subscribe, () => runs)
export const useSplitIds = (): ReadonlySet<string> => useSyncExternalStore(subscribe, () => split)

/** Cards a run has not finished: they stay out of the list so the batch card keeps them in view. */
export function pendingIds(all: BatchRun[]): Set<string> {
  const out = new Set<string>()
  for (const r of all)
    if (r.state === 'running') for (const p of r.members) if (!r.marks[p.id]) out.add(p.id)
  return out
}
