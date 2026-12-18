import type { LiveSession, SessionStatus } from '../../../main/store/types'
import type { DayLine, HandledRecord } from '../../../main/days'
import type { FeedItem } from '../../../main/engine/chiefLogic'
import { oneLine } from '../../../main/engine/inboxEvents'
import type { Proposal } from '../../../main/engine/proposals'
import type { ReviewGroup } from '../state/useReviewQueue'
import type { MergedSession } from './sessionCards'
import type { Batch } from './batchProposals'

/**
 * What a row says it needs, most useful to you first: a session that asked is
 * stuck until you answer; work to review is waiting to ship; a failure blocks
 * its branch; a drafted card with nothing else behind it is a suggestion;
 * your own plan comes last.
 */
export type QueueKind = 'asks' | 'review' | 'failed' | 'draft' | 'plan' | 'running' | 'done'

const RANK: Record<QueueKind, number> = {
  asks: 0,
  review: 1,
  failed: 2,
  draft: 3,
  plan: 4,
  running: 5,
  done: 6
}

/** Which dot a row wears: the shared status dot, or a plain one where nothing is running. */
export const QUEUE_DOT: Partial<Record<QueueKind, SessionStatus>> = {
  asks: 'needs_attention',
  review: 'ready',
  failed: 'errored',
  draft: 'shell',
  done: 'done'
}

/** The short word in the row's first column. */
export const KIND_WORD: Record<
  'asks' | 'review' | 'failed' | 'draft' | 'plan' | 'running',
  string
> = {
  asks: 'asks',
  review: 'to review',
  failed: 'failed',
  draft: 'draft',
  plan: 'your plan',
  running: 'working'
}

export interface QueueRow {
  /** Stable id: a session id, a card id (no session), a plan line id, or a done record id. Snoozes and dismissals key on it. */
  key: string
  kind: QueueKind
  word: string
  sessionId: string | null
  /** The live session's key, for opening it. */
  liveKey: string | null
  projectId: string | null
  title: string
  /** What it wants, in one line. */
  what: string
  /** Evidence: the diff, the pull request, a draft. */
  tags: string[]
  /** When it became true, epoch ms. */
  at: number
  proposals: Proposal[]
  group: ReviewGroup | null
  /** The chief's feed rows behind it, so clearing it clears them. */
  feedIds: string[]
  lineId: string | null
  /** Done rows: how the card ended. */
  state?: HandledRecord['state']
  snoozedUntil?: number
  /** A batch row: the cards it stands for are in `proposals`. */
  batch?: Batch
}

export interface Queue {
  needs: QueueRow[]
  running: QueueRow[]
  snoozed: QueueRow[]
  done: QueueRow[]
}

export interface QueueInputs {
  now: number
  sessions: LiveSession[]
  /** Open cards waiting on you (not the ones inside a brief). */
  proposals: Proposal[]
  merged: Map<string, MergedSession>
  groups: ReviewGroup[]
  isMarked: (g: ReviewGroup) => boolean
  feed: FeedItem[]
  /** Today's plan lines. */
  lines: DayLine[]
  /** What today's cards came to, newest first. */
  handled: HandledRecord[]
  /** Row key to the time it is put aside until. */
  snoozed: Record<string, number>
  /** Row key to the `at` it was cleared at: it stays hidden until something newer happens. */
  dismissed: Record<string, number>
  /** Many like cards the chief made in one go: each batch is one row. */
  batches?: Batch[]
}

const ACTION_KIND: Partial<Record<Proposal['action'], QueueKind>> = {
  reply: 'asks',
  ship: 'review',
  fix: 'failed'
}

const quote = (s: string): string => (s ? `“${s}”` : s)

/** What a card's row says: why it failed, once it has, else what it would do. */
const cardLine = (p: Proposal): string => (p.state === 'failed' && p.result ? p.result : p.what)

function tagForCard(ps: Proposal[]): string[] {
  const p = ps[0]
  if (!p) return []
  if (p.state === 'failed') return ['failed']
  return [p.action === 'fix' ? 'fix drafted' : 'draft ready']
}

/** "3m", "2h", "Tue", "12 Dec": short, and the same width for the same age. */
export function queueAge(at: number, now: number): string {
  const s = Math.max(0, Math.round((now - at) / 1000))
  if (s < 60) return 'now'
  const m = Math.round(s / 60)
  if (m < 60) return `${m}m`
  const h = Math.round(m / 60)
  if (h < 24) return `${h}h`
  const d = new Date(at)
  if (h < 24 * 7) return d.toLocaleDateString([], { weekday: 'short' })
  return d.toLocaleDateString([], { day: 'numeric', month: 'short' })
}

const DONE_WORD: Record<string, string> = {
  ship: '✓ shipped',
  merge: '✓ merged',
  reply: '✓ sent',
  send: '✓ sent',
  nudge: '✓ nudged',
  'clean-up': '✓ cleaned up',
  start: '✓ started',
  close: '✓ closed',
  ticket: '✓ ticket',
  fix: '✓ sent'
}

/** The word on a done row: what ran, or that it was skipped or failed. */
export function doneWord(r: HandledRecord): string {
  if (r.state === 'skipped') return 'skipped'
  if (r.state === 'failed') return 'failed'
  return DONE_WORD[r.action] ?? '✓ done'
}

/**
 * The queue: one row per session, never per event. A session that asked, then
 * finished with changes, then has a card drafted for it is one row whose word is
 * the most pressing of them. A card with no session is a row of its own.
 * Pure, so the view only draws it.
 */
export function buildQueue(input: QueueInputs): Queue {
  // A batch's cards are its row, not rows of their own.
  const batches = input.batches ?? []
  const inBatch = new Set(batches.flatMap((b) => b.members.map((p) => p.id)))
  const i = { ...input, proposals: input.proposals.filter((p) => !inBatch.has(p.id)) }
  const live = i.sessions.filter((s) => s.record && !s.record.deletedAt && !s.record.archivedAt)
  const liveById = new Map(live.map((s) => [s.record!.id, s]))
  const groupOf = new Map(i.groups.map((g) => [g.sessionId, g]))
  const rows = new Map<string, QueueRow>()

  const candidates: QueueRow[] = []
  const push = (r: QueueRow): void => {
    candidates.push(r)
  }
  const feedOf = (sid: string, f: (x: FeedItem) => boolean): FeedItem | undefined =>
    i.feed.filter((x) => x.sessionId === sid && !x.handled && f(x)).sort((a, b) => b.at - a.at)[0]

  // Per session, every reason it needs you.
  for (const s of live) {
    const rec = s.record!
    const sid = rec.id
    const ps = i.proposals.filter((p) => p.sessionId === sid)
    const group = groupOf.get(sid) ?? null
    const unmarked = group && !i.isMarked(group) ? group : null
    const merged = i.merged.get(sid)
    const base = {
      key: sid,
      sessionId: sid,
      liveKey: s.key,
      projectId: rec.projectId,
      title: rec.title,
      proposals: ps,
      group: unmarked,
      lineId: null
    }
    const question = feedOf(sid, (x) => x.kind === 'question')
    const error = feedOf(sid, (x) => x.kind === 'error')
    const prFailed = feedOf(sid, (x) => x.kind === 'pr' && x.pr === 'failed')
    const feedIds = [question, error, prFailed].flatMap((x) => (x ? x.ids : []))
    const stat = unmarked ? `+${unmarked.added} −${unmarked.removed}` : null
    const reason: QueueRow[] = []
    const asking = s.status === 'needs_attention'
    const replyCard = ps.find((p) => p.action === 'reply')
    if (asking || replyCard)
      reason.push({
        ...base,
        kind: 'asks',
        word: KIND_WORD.asks,
        what: quote(
          oneLine(question?.detail || s.waitingFor || s.statusReason || replyCard?.what || '', 160)
        ),
        tags: tagForCard(ps),
        at: question?.at ?? replyCard?.createdAt ?? s.updatedAt,
        feedIds
      })
    if (unmarked || ps.some((p) => p.action === 'ship'))
      reason.push({
        ...base,
        kind: 'review',
        word: KIND_WORD.review,
        what: oneLine(
          (merged?.thread.delivery?.state === 'replied' ? merged.thread.delivery.reply : '') ||
            unmarked?.summary ||
            ps.find((p) => p.action === 'ship')?.what ||
            '',
          160
        ),
        tags: [...(stat ? [stat] : []), ...tagForCard(ps)],
        at: unmarked?.finishedAt ?? ps[0]?.createdAt ?? s.updatedAt,
        feedIds
      })
    if (s.status === 'errored' || prFailed || ps.some((p) => p.action === 'fix'))
      reason.push({
        ...base,
        kind: 'failed',
        word: KIND_WORD.failed,
        what: prFailed
          ? `PR #${prFailed.prNumber ?? ''} checks failed`.replace('# ', '')
          : oneLine(
              error?.detail || s.statusReason || ps.find((p) => p.action === 'fix')?.what || '',
              160
            ),
        tags: tagForCard(ps),
        at: (prFailed ?? error)?.at ?? s.updatedAt,
        feedIds
      })
    const other = ps.filter((p) => !ACTION_KIND[p.action])
    if (other.length > 0 && reason.length === 0)
      reason.push({
        ...base,
        kind: 'draft',
        word: KIND_WORD.draft,
        what: oneLine(cardLine(other[0]), 160),
        tags: tagForCard(other),
        at: other[0].createdAt,
        feedIds
      })
    reason.sort((a, b) => RANK[a.kind] - RANK[b.kind])
    if (reason[0]) rows.set(sid, reason[0])
    else if (s.status === 'working' || s.status === 'shell')
      push({
        ...base,
        group: null,
        proposals: [],
        kind: 'running',
        word: KIND_WORD.running,
        what: oneLine(s.lastEvent?.message || s.statusReason || '', 160),
        tags: [],
        at: s.activityAt ?? s.updatedAt,
        feedIds: []
      })
  }

  // Cards with no session (a start, a merge, a ticket), or for one that is gone.
  for (const p of i.proposals) {
    if (p.sessionId && liveById.has(p.sessionId)) continue
    rows.set(p.id, {
      key: p.id,
      kind: ACTION_KIND[p.action] ?? 'draft',
      word: KIND_WORD[ACTION_KIND[p.action] ?? 'draft'],
      sessionId: p.sessionId,
      liveKey: null,
      projectId: p.projectId ?? null,
      title: p.title,
      what: oneLine(cardLine(p), 160),
      tags: tagForCard([p]),
      at: p.createdAt,
      proposals: [p],
      group: null,
      feedIds: [],
      lineId: null
    })
  }

  // Anything else still waiting that no row above stands for: a pull request to
  // merge or with comments, a question or error from a session out of view. One
  // row per piece of work, so nothing that needs you is left out of the queue.
  const coveredFeed = new Set(
    [...rows.values()].flatMap((r) => r.feedIds).concat(i.proposals.flatMap((p) => p.covers))
  )
  for (const f of i.feed) {
    if (f.handled || f.ids.some((id) => coveredFeed.has(id))) continue
    if (f.sessionId && rows.has(f.sessionId)) continue
    // A live session's own state is the truth: an old question or finish from a
    // session that is working again is not waiting on you. Its pull request is.
    if (f.sessionId && liveById.has(f.sessionId) && f.kind !== 'pr') continue
    const kind: QueueKind =
      f.kind === 'question' ? 'asks' : f.kind === 'error' || f.pr === 'failed' ? 'failed' : 'review'
    const word =
      f.pr === 'merge'
        ? 'to merge'
        : f.pr === 'comments'
          ? 'comments'
          : kind === 'review'
            ? 'finished'
            : KIND_WORD[kind as 'asks' | 'failed']
    const key = f.sessionId ?? `f-${f.id}`
    if (rows.has(key)) continue
    rows.set(key, {
      key,
      kind,
      word,
      sessionId: f.sessionId,
      liveKey: f.sessionId ? (liveById.get(f.sessionId)?.key ?? f.sessionKey) : f.sessionKey,
      projectId: f.sessionId ? (liveById.get(f.sessionId)?.record?.projectId ?? null) : null,
      title: f.prNumber !== null ? `${f.title} #${f.prNumber}` : f.title,
      what: oneLine(f.detail, 160),
      tags: [],
      at: f.at,
      proposals: [],
      group: null,
      feedIds: f.ids,
      lineId: null
    })
  }

  // Batches: "Close 74 sessions" is one row you open to tick and run.
  const VERB: Record<string, string> = { close: 'Close', 'clean-up': 'Clean up', nudge: 'Nudge' }
  for (const b of batches) {
    const n = b.members.length
    rows.set(b.key, {
      key: b.key,
      kind: 'draft',
      word: 'batch',
      sessionId: null,
      liveKey: null,
      projectId: null,
      title: `${VERB[b.action] ?? b.action} ${n} sessions`,
      what: oneLine(b.members.map((p) => p.title).join(', '), 160),
      tags: [`${n} cards`],
      at: b.members[b.members.length - 1].createdAt,
      proposals: b.members,
      group: null,
      feedIds: [],
      lineId: null,
      batch: b
    })
  }

  // Your plan: lines still open that no session is working on.
  for (const l of i.lines) {
    if (l.done) continue
    if (l.sessionIds.some((id) => rows.has(id) || liveById.has(id))) continue
    rows.set(l.id, {
      key: l.id,
      kind: 'plan',
      word: KIND_WORD.plan,
      sessionId: null,
      liveKey: null,
      projectId: null,
      title: oneLine(l.text, 80),
      what: 'from Today',
      tags: ['ask chief'],
      at: l.createdAt,
      proposals: [],
      group: null,
      feedIds: [],
      lineId: l.id
    })
  }

  const needsAll = [...rows.values()]
    .filter((r) => !(i.dismissed[r.key] !== undefined && r.at <= i.dismissed[r.key]))
    .sort((a, b) => RANK[a.kind] - RANK[b.kind] || b.at - a.at)
  const needs: QueueRow[] = []
  const snoozed: QueueRow[] = []
  for (const r of needsAll) {
    const until = i.snoozed[r.key]
    if (until !== undefined && until > i.now) snoozed.push({ ...r, snoozedUntil: until })
    else needs.push(r)
  }
  snoozed.sort((a, b) => (a.snoozedUntil ?? 0) - (b.snoozedUntil ?? 0))

  const needsIds = new Set(needsAll.map((r) => r.sessionId).filter(Boolean))
  const running = candidates
    .filter((r) => r.kind === 'running' && !needsIds.has(r.sessionId))
    .sort((a, b) => b.at - a.at)

  const done: QueueRow[] = i.handled.map((r) => ({
    key: `h-${r.id}`,
    kind: 'done',
    word: doneWord(r),
    sessionId: r.sessionId,
    liveKey: r.sessionId ? (liveById.get(r.sessionId)?.key ?? null) : null,
    projectId: r.sessionId ? (liveById.get(r.sessionId)?.record?.projectId ?? null) : null,
    title: r.title,
    what: `${oneLine(r.line, 160)}${r.asked ? ' · you asked' : ''}`,
    tags: [],
    at: r.at,
    proposals: [],
    group: null,
    feedIds: [],
    lineId: null,
    state: r.state
  }))
  return { needs, running, snoozed, done }
}
