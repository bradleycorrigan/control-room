import { useEffect, useState } from 'react'
import { getAllLinkedPullRequests } from '../api-sessions'
import { listProjects, listWorktreePullRequests, loadJiraBoard } from '../api'
import type { LiveSession, Project } from '../../../main/store/types'

/** A pull request one of your sessions has, as the chief's words can name it. */
export interface KnownPr {
  number: number
  url: string
  /** `owner/name`, when GitHub's address said so. */
  repository: string | null
  state: 'OPEN' | 'MERGED' | 'CLOSED' | null
  isDraft: boolean
  checks: 'passing' | 'running' | 'failing' | null
  /** The record id of the session it belongs to. */
  sessionId: string
  linked: boolean
  title: string | null
}

export interface KnownTicket {
  key: string
  status: string
  category: string
  summary: string
  project: string
  assignee: string | null
  assignedToMe: boolean
  sprint: string | null
  priority: string | null
}

export interface ChiefKnown {
  prs: KnownPr[]
  tickets: Map<string, KnownTicket>
  projects: Project[]
  /** The board's running sprint, for "add to the sprint". */
  activeSprint: { id: number; name: string } | null
}

const EMPTY: ChiefKnown = { prs: [], tickets: new Map(), projects: [], activeSprint: null }
const MAX_AGE_MS = 60_000

let current: ChiefKnown = EMPTY
let loadedAt = 0
let inflight: Promise<void> | null = null
let signature = ''
let lastSessions: LiveSession[] = []

/** Reads the board again now: after a ticket changes here, so every chip and box shows it. */
export function refreshChiefKnown(): Promise<void> {
  if (inflight) return inflight
  inflight = load(lastSessions).finally(() => {
    inflight = null
  })
  return inflight
}
const listeners = new Set<(k: ChiefKnown) => void>()

async function load(sessions: LiveSession[]): Promise<void> {
  const projects = await listProjects().catch(() => [] as Project[])
  const byRecord = new Map(sessions.filter((s) => s.record).map((s) => [s.record!.id, s]))
  const prs: KnownPr[] = []
  const projectIds = [...new Set([...byRecord.values()].map((s) => s.record!.projectId))]
  await Promise.all([
    ...projectIds.map(async (id) => {
      const branches = await listWorktreePullRequests(id).catch(() => ({}))
      for (const s of byRecord.values()) {
        const r = s.record!
        const pr = r.projectId === id ? (branches as Record<string, never>)[r.branch] : null
        if (!pr) continue
        const p = pr as { number: number; state: KnownPr['state']; url: string }
        prs.push({
          number: p.number,
          url: p.url,
          repository: /github\.com\/([^/]+\/[^/]+)\/pull\//.exec(p.url)?.[1] ?? null,
          state: p.state,
          isDraft: false,
          checks: null,
          sessionId: r.id,
          linked: false,
          title: null
        })
      }
    }),
    getAllLinkedPullRequests()
      .catch(() => ({}))
      .then((all) => {
        for (const [sessionId, list] of Object.entries(all)) {
          for (const l of list) {
            prs.push({
              number: l.number,
              url: l.url,
              repository: l.repository,
              state: l.state,
              isDraft: l.isDraft,
              checks: l.checks ?? null,
              sessionId,
              linked: true,
              title: l.title
            })
          }
        }
      })
  ])
  const tickets = new Map<string, KnownTicket>()
  const board = await loadJiraBoard().catch(() => null)
  if (board && board.ok) {
    for (const i of board.value.issues)
      tickets.set(i.key.toUpperCase(), {
        key: i.key,
        status: i.status,
        category: i.statusCategory,
        summary: i.summary,
        project: i.project,
        assignee: i.assignee,
        assignedToMe: i.assignedToMe,
        sprint: i.sprint?.name ?? null,
        priority: i.priority
      })
  }
  const active = board && board.ok ? board.value.sprints.find((s) => s.state === 'active') : null
  current = {
    prs,
    tickets,
    projects,
    activeSprint: active ? { id: active.id, name: active.name } : null
  }
  loadedAt = Date.now()
  listeners.forEach((l) => l(current))
}

/**
 * What the chief's words can name besides sessions: your sessions' pull
 * requests, the tickets on the loaded board and your projects. Read once and
 * shared by every reply on screen, kept for a minute.
 */
export function useChiefKnown(sessions: LiveSession[]): ChiefKnown {
  const [known, setKnown] = useState(current)
  const sig = sessions.map((s) => s.record?.id ?? '').join(',')
  useEffect(() => {
    lastSessions = sessions
    listeners.add(setKnown)
    const stale = Date.now() - loadedAt > MAX_AGE_MS || sig !== signature
    if (stale && !inflight && sessions.length > 0) {
      signature = sig
      inflight = load(sessions).finally(() => {
        inflight = null
      })
    }
    return () => {
      listeners.delete(setKnown)
    }
    // Reads the sessions once per set of them.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig])
  return known
}
