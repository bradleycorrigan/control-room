import type { PullRequestInfo } from '../api'

/**
 * Ships a session's changed files: commit them, push the branch, open a pull
 * request. Main does the steps (engine/sessionOps.ts shipFiles); the chief's Ship
 * card and the review sheet's Ship button both come through here.
 */
export function shipSessionFiles(
  sessionId: string,
  files: string[],
  subject: string
): Promise<{ ok: true; pr?: PullRequestInfo } | { ok: false; error: string }> {
  return window.api.invoke('sessions:shipFiles', sessionId, files, subject)
}
