import { commitAndPushSessionFiles, openSessionPullRequest } from '../api-sessions'
import type { PullRequestInfo } from '../api'

/**
 * Ships a session's changed files: commit them, push the branch, open a pull
 * request. The chief's Ship proposal and the review sheet's Ship button both
 * come through here, so the two do the same thing and fail with the same words.
 */
export async function shipSessionFiles(
  sessionId: string,
  files: string[],
  subject: string
): Promise<{ ok: true; pr?: PullRequestInfo } | { ok: false; error: string }> {
  if (files.length === 0) return { ok: false, error: 'Failed: no files' }
  const committed = await commitAndPushSessionFiles(sessionId, files, subject)
  if (!committed.ok)
    return { ok: false, error: committed.error ?? 'Failed: commit' }
  const opened = await openSessionPullRequest(
    sessionId,
    subject,
    `Changed files:\n${files.map((f) => `- ${f}`).join('\n')}`,
    false
  )
  if (!opened.ok) return { ok: false, error: opened.error ?? 'Failed: no PR opened' }
  return { ok: true, pr: opened.pr }
}
