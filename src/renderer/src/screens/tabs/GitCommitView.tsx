import { useEffect, useState } from 'react'
import { getCommitDetail, getCommitFileDiff, type CommitDetail, type GitLogCommit } from '../../api'
import { Button, Icon } from '../../components/primitives'
import CopyButton from '../../components/CopyButton'
import PrChip from '../../components/PrChip'
import { relativeTime } from '../../lib/format-time'
import { splitPatchByFile } from '../../lib/patch'
import { parseCommitSubject } from '../../lib/commit-log'
import GitDiffView from './GitDiffView'

const STATUS_WORDS: Record<string, string> = {
  A: 'added',
  M: 'modified',
  D: 'deleted',
  R: 'renamed',
  C: 'copied'
}

const baseName = (p: string): string => p.slice(p.lastIndexOf('/') + 1)
const dirName = (p: string): string => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '')

/**
 * One commit, read-only: its message and who made it, its files on the left and
 * the picked file's diff on the right. Esc goes back; ↑/↓ or J/K step to the
 * next or previous commit in the list it was opened from.
 */
export default function GitCommitView({
  projectId,
  sessionId,
  commit,
  repoUrl,
  onBack,
  onStep
}: {
  projectId: string
  sessionId?: string
  commit: GitLogCommit
  repoUrl: string | null
  onBack: () => void
  /** +1 for the next (older) commit, -1 for the previous. */
  onStep: (delta: number) => void
}): React.JSX.Element {
  const [detail, setDetail] = useState<{ sha: string; value: CommitDetail | null } | null>(null)
  const [picked, setPicked] = useState<{ sha: string; path: string } | null>(null)
  const [diff, setDiff] = useState<{
    key: string
    patch: string
    truncated: boolean
  } | null>(null)
  const parsed = parseCommitSubject(commit.subject)

  useEffect(() => {
    let cancelled = false
    getCommitDetail(projectId, commit.sha, sessionId)
      .then((value) => {
        if (!cancelled) setDetail({ sha: commit.sha, value })
      })
      .catch(() => {
        if (!cancelled) setDetail({ sha: commit.sha, value: null })
      })
    return () => {
      cancelled = true
    }
  }, [projectId, sessionId, commit.sha])

  const loaded = detail?.sha === commit.sha ? detail.value : undefined
  const files = loaded?.files ?? []
  const path =
    (picked?.sha === commit.sha && files.some((f) => f.path === picked.path)
      ? picked.path
      : files[0]?.path) ?? null
  const diffKey = `${commit.sha}|${path ?? ''}`

  useEffect(() => {
    if (!path) return
    let cancelled = false
    getCommitFileDiff(projectId, commit.sha, path, sessionId)
      .then((r) => {
        if (!cancelled) setDiff({ key: diffKey, ...r })
      })
      .catch(() => {
        if (!cancelled) setDiff({ key: diffKey, patch: '', truncated: false })
      })
    return () => {
      cancelled = true
    }
  }, [projectId, sessionId, commit.sha, path, diffKey])

  // Captured before the branch list's own J/K stepping sees the key.
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return
      const t = e.target as HTMLElement | null
      if (t && t.closest('input, textarea, select, [contenteditable="true"], .cm-editor')) return
      const step =
        e.key === 'j' || e.key === 'ArrowDown' ? 1 : e.key === 'k' || e.key === 'ArrowUp' ? -1 : 0
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        onBack()
      } else if (step) {
        e.preventDefault()
        e.stopPropagation()
        onStep(step)
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [onBack, onStep])

  const diffLines =
    diff?.key === diffKey ? ([...splitPatchByFile(diff.patch).values()][0] ?? []) : null

  return (
    <div className="git-commit-open" data-git-commit-open>
      <header className="git-commit-head">
        <Button variant="ghost" size="compact" onClick={onBack} data-git-commit-back>
          <Icon name="ArrowLeft" size={14} /> Commits
        </Button>
        <div className="git-commit-title">
          <span className="git-commit-subject">{loaded?.subject ?? commit.subject}</span>
          <span className="git-commit-meta">
            {loaded?.authorName || commit.authorName || 'Unknown'}
            {' · '}
            {relativeTime(commit.authoredAt)}
            {' · '}
            <span className="git-tab-commit-sha">{commit.sha.slice(0, 7)}</span>
            <CopyButton text={commit.sha} label="Copy commit hash" />
            {parsed.pr !== null &&
              (repoUrl ? (
                <PrChip
                  pr={{ number: parsed.pr, url: `${repoUrl}/pull/${parsed.pr}`, state: null }}
                  size={20}
                />
              ) : (
                <span className="git-tab-pill">#{parsed.pr}</span>
              ))}
          </span>
          {loaded?.body && <pre className="git-commit-body">{loaded.body}</pre>}
        </div>
      </header>
      <div className="git-changes">
        <div className="git-changes-side">
          <ul className="git-changes-files">
            {files.map((f) => (
              <li
                key={f.path}
                className="git-changes-file"
                data-selected={f.path === path || undefined}
                data-git-commit-file={f.path}
              >
                <button
                  type="button"
                  className="git-changes-file-name"
                  title={f.path}
                  onClick={() => setPicked({ sha: commit.sha, path: f.path })}
                >
                  <span
                    className="git-changes-code"
                    data-status={STATUS_WORDS[f.status] ?? 'modified'}
                    title={STATUS_WORDS[f.status] ?? 'changed'}
                  >
                    {f.status}
                  </span>
                  <span className="git-changes-path">
                    <span className="git-changes-base">{baseName(f.path)}</span>
                    <span className="git-changes-dir">{dirName(f.path)}</span>
                  </span>
                </button>
              </li>
            ))}
            {loaded === undefined && <li className="git-tab-muted">Loading…</li>}
            {loaded !== undefined && files.length === 0 && (
              <li className="git-tab-muted">No files changed in this commit.</li>
            )}
          </ul>
        </div>
        <div className="git-changes-diff" data-git-diff>
          {path ? <GitDiffView lines={diffLines} truncated={diff?.truncated} /> : null}
        </div>
      </div>
    </div>
  )
}
