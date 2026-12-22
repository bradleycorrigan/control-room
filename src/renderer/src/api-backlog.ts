import type { FinishedTicket, JiraIssue, JiraResult } from '../../main/exec/jira'
import type { StatusMove } from '../../main/exec/jiraActivity'

// New renderer wrappers for the backlog round. Existing Jira calls live in
// api.ts; only what's added here goes in this file (see CLAUDE.md).

/** Creates a sub-task under `parentKey`, in the given project. */
export function createJiraSubtask(
  project: string,
  parentKey: string,
  summary: string
): Promise<JiraResult<JiraIssue>> {
  return window.api.invoke<JiraResult<JiraIssue>>(
    'backlog:createSubtask',
    project,
    parentKey,
    summary
  )
}

/** When each of these tickets changed status, oldest first. */
export function loadStatusHistory(
  items: { key: string; updated: string }[]
): Promise<JiraResult<Record<string, StatusMove[]>>> {
  return window.api.invoke<JiraResult<Record<string, StatusMove[]>>>('backlog:statusHistory', items)
}

/** The team's latest finished tickets, with when each changed status. */
export function loadRecentlyFinished(): Promise<JiraResult<FinishedTicket[]>> {
  return window.api.invoke<JiraResult<FinishedTicket[]>>('backlog:recentlyFinished')
}
