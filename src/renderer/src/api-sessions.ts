// Renderer wrappers for the sessions round's IPC — same shape as api.ts,
// kept in its own file per the round's file split (only api.ts and ipc.ts
// stay untouched). The renderer sends the session id only; main resolves
// the worktree and transcript itself.

import type { SessionBackdrop } from '../../main/store/scene'
import type { HandoffGitSummary } from '../../main/exec/sessionGit'
import type { PullRequestInfo, LinkedPullRequest } from '../../main/exec/pullRequests'
import type { MergeMethod, PrStatusResult } from '../../main/exec/prActions'
import type { TranscriptArtifact } from '../../main/exec/transcripts'
import type {
  TicketDraftChoices,
  TicketDraftResult,
  SessionTitleResult
} from '../../main/exec/ticketDraft'

/** Haiku's suggestion for a better session title, from what it asked and did. */
export function suggestSessionTitle(id: string): Promise<SessionTitleResult> {
  return window.api.invoke<SessionTitleResult>('sessions:suggestTitle', id)
}

export type { TicketDraftResult }

/** Haiku's draft of a ticket for this session, limited to the board's own epics, labels and priorities. */
export function draftTicketFromSession(
  id: string,
  choices: TicketDraftChoices
): Promise<TicketDraftResult> {
  return window.api.invoke<TicketDraftResult>('sessions:draftTicket', id, choices)
}

/** A session's own background behind the chat; null goes back to the theme's. */
export function setSessionBackdrop(
  id: string,
  backdrop: SessionBackdrop | null
): Promise<{ ok: boolean; error?: string }> {
  return window.api.invoke<{ ok: boolean; error?: string }>('sessions:setBackdrop', id, backdrop)
}

/** Saves a session's notes. An empty text clears them. */
export function setSessionNotes(
  id: string,
  notes: string
): Promise<{ ok: boolean; error?: string }> {
  return window.api.invoke<{ ok: boolean; error?: string }>('sessions:setNotes', id, notes)
}

export interface HandoffNoteResult {
  note: string
  branch: string
}

/** Builds a session's hand-off note fresh from disk — no LLM call. */
export function getSessionHandoffNote(id: string): Promise<HandoffNoteResult | null> {
  return window.api.invoke<HandoffNoteResult | null>('sessions:handoffNote', id)
}

export interface ShipInfo {
  /** Null: no worktree to diff against (investigate mode). */
  git: HandoffGitSummary | null
  /** The branch the session is on now; null before a detached one makes one. */
  branch?: string | null
  /** Commits origin doesn't have yet; null when that can't be told. */
  unpushed?: number | null
}

/** Commits + diffstat since the base branch — whether Ship has anything to show. */
export function getShipInfo(id: string): Promise<ShipInfo | null> {
  return window.api.invoke<ShipInfo | null>('sessions:shipInfo', id)
}

export interface ShipResult {
  ok: boolean
  pr?: PullRequestInfo
  error?: string
}

/** Pushes the session's branch: new commits for its open pull request. */
export function pushSessionBranch(id: string): Promise<ShipResult> {
  return window.api.invoke<ShipResult>('sessions:push', id)
}

/** Commits the files edited in the diff view, then pushes the session's branch. */
export function commitAndPushSessionFiles(
  id: string,
  paths: string[],
  message: string
): Promise<ShipResult> {
  return window.api.invoke<ShipResult>('sessions:commitPush', id, paths, message)
}

/** Pushes the session's branch and opens a pull request for it. */
export function openSessionPullRequest(
  id: string,
  title: string,
  body: string,
  draft: boolean
): Promise<ShipResult> {
  return window.api.invoke<ShipResult>('sessions:ship', id, title, body, draft)
}

/** Takes a draft pull request out of draft: the branch's own by number, any other by URL. */
export function markPullRequestReady(id: string, pr: number | string): Promise<ShipResult> {
  return window.api.invoke<ShipResult>('sessions:prReady', id, pr)
}

export type { MergeMethod, PrStatusResult } from '../../main/exec/prActions'
type PrDoneResult = ShipResult & { branchError?: string }

/** Whether it can be merged now, how, and if not, why. */
/** Something Control Room can ask Claude, in its own words (ipc-sessions ASKS). */
export type ClaudeAsk = 'open-pr'

/** Types that ask into the session's terminal, as if you had. */
export function askClaude(
  id: string,
  ask: ClaudeAsk
): Promise<{ ok: boolean; error: string | null }> {
  return window.api.invoke('sessions:askClaude', id, ask)
}

export function getPullRequestStatus(id: string, pr: number | string): Promise<PrStatusResult> {
  return window.api.invoke<PrStatusResult>('sessions:prStatus', id, pr)
}

export type {
  PrCheck,
  PrReviewer,
  PrDetails,
  PrDetailsResult,
  PrLogResult
} from '../../main/exec/prDetails'

/** Each check by name and length, who reviews and what they said. */
export function getPullRequestDetails(
  id: string,
  pr: number | string
): Promise<import('../../main/exec/prDetails').PrDetailsResult> {
  return window.api.invoke('sessions:prDetails', id, pr)
}

/** The end of a failed check's log. `checkUrl` is the check's own address from the details. */
export function getFailedCheckLog(
  id: string,
  pr: number | string,
  checkUrl: string | null
): Promise<import('../../main/exec/prDetails').PrLogResult> {
  return window.api.invoke('sessions:prCheckLog', id, pr, checkUrl)
}

export function convertPullRequestToDraft(id: string, pr: number | string): Promise<ShipResult> {
  return window.api.invoke<ShipResult>('sessions:prDraft', id, pr)
}

export function closePullRequest(
  id: string,
  pr: number | string,
  deleteBranch: boolean
): Promise<PrDoneResult> {
  return window.api.invoke<PrDoneResult>('sessions:prClose', id, pr, deleteBranch)
}

export function mergePullRequest(
  id: string,
  pr: number | string,
  method: MergeMethod,
  deleteBranch: boolean
): Promise<PrDoneResult> {
  return window.api.invoke<PrDoneResult>('sessions:prMerge', id, pr, method, deleteBranch)
}

export type { TranscriptArtifact } from '../../main/exec/transcripts'

/** Pages the session published with the Artifact tool, oldest first. */
export function getSessionArtifacts(id: string): Promise<TranscriptArtifact[]> {
  return window.api.invoke<TranscriptArtifact[]>('sessions:artifacts', id)
}

/** PR numbers each session's transcript says it opened, by record id. No gh call. */
export function getAllSessionPrNumbers(): Promise<Record<string, number[]>> {
  return window.api.invoke<Record<string, number[]>>('sessions:prNumbersAll')
}

/** Every session's linked pull requests, keyed by record id; sessions with none are left out. */
export function getAllLinkedPullRequests(): Promise<Record<string, LinkedPullRequest[]>> {
  return window.api.invoke<Record<string, LinkedPullRequest[]>>('sessions:linkedPrsAll')
}

/** Pull requests the session's agent opened, in any repo, from its transcript. */
export function getLinkedPullRequests(id: string): Promise<LinkedPullRequest[]> {
  return window.api.invoke<LinkedPullRequest[]>('sessions:linkedPrs', id)
}

/** A pull request's diff as gh prints it, for a PR this session knows about. */
export function getPullRequestDiff(
  id: string,
  url: string
): Promise<{ ok: true; patch: string; truncated: boolean } | { ok: false; error: string }> {
  return window.api.invoke('sessions:prDiff', id, url)
}

/** Which of these sessions already have an open pull request, on their branch or in another repo. */
export function getSessionsWithOpenPr(ids: string[]): Promise<string[]> {
  return window.api.invoke<string[]>('sessions:withOpenPr', ids)
}

export interface ReviewBranchState {
  merged: boolean
  mergedPr: number | null
  ahead: number
}

/** Where each session's branch stands against the default branch, by session id. */
export function getReviewBranchStates(ids: string[]): Promise<Record<string, ReviewBranchState>> {
  return window.api.invoke<Record<string, ReviewBranchState>>('review:branchStates', ids)
}

/** Edits left on a merged branch: new branch from the default branch, commit, push, open a PR. */
export function moveChangesToNewBranch(id: string, paths: string[]): Promise<ShipResult> {
  return window.api.invoke<ShipResult>('review:moveToNewBranch', id, paths)
}

/** Throws away the session's uncommitted changes to these paths. */
export function discardSessionChanges(id: string, paths: string[]): Promise<ShipResult> {
  return window.api.invoke<ShipResult>('review:discard', id, paths)
}
