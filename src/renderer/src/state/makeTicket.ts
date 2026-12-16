import { createJiraIssue, getJiraStatus, loadJiraBoard, loadJiraIssueTypes } from '../api'
import type { JiraIssue } from '../api'

/** What a stored choice from the New ticket form holds, read without the form. */
function storedChoice<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key)
    return raw === null ? fallback : (JSON.parse(raw) as T)
  } catch {
    return fallback
  }
}

/**
 * Makes a ticket with the same defaults the New ticket form opens with: its
 * last project, that project's last type (else Task), Medium priority,
 * assigned to you.
 */
export async function createTicketWithDefaults(
  title: string,
  description: string
): Promise<{ ok: true; issue: JiraIssue; skipped: string[] } | { ok: false; error: string }> {
  const status = await getJiraStatus()
  if (!status.configured) return { ok: false, error: 'Jira is not set up.' }
  const project = storedChoice<string>('backlog-create-project', status.projects[0] ?? '')
  if (!status.projects.includes(project) && !status.projects[0])
    return { ok: false, error: 'No Jira project to make it in.' }
  const inProject = status.projects.includes(project) ? project : status.projects[0]
  const [types, board] = await Promise.all([loadJiraIssueTypes(inProject), loadJiraBoard()])
  if (!types.ok) return { ok: false, error: types.error }
  const remembered = storedChoice<Record<string, string>>('backlog-create-types', {})
  const type =
    types.value.find((t) => t.id === remembered[inProject]) ??
    types.value.find((t) => /^task$/i.test(t.name)) ??
    types.value.find((t) => t.name !== 'Epic') ??
    types.value[0]
  if (!type) return { ok: false, error: 'No ticket type to use.' }
  const priorities = board.ok ? board.value.priorities : []
  const made = await createJiraIssue({
    project: inProject,
    issueTypeId: type.id,
    summary: title,
    descriptionWiki: description,
    priority: priorities.includes('Medium') ? 'Medium' : (priorities[0] ?? null),
    parentKey: null,
    labels: [],
    sprintId: null,
    assignToMe: true,
    estimate: null
  })
  if (!made.ok) return { ok: false, error: made.error }
  return { ok: true, issue: made.value.issue, skipped: made.value.skipped }
}
