import { useCallback, useEffect, useMemo, useState } from 'react'
import { continueWithSession } from '../api'
import { commitAndPushSessionFiles, openSessionPullRequest } from '../api-sessions'
import { lineClass, splitPatchByFile } from '../lib/patch'
import { Button, EmptyState, Icon } from '../components/primitives'
import type { ReviewFile, ReviewGroup, ReviewQueue } from '../state/useReviewQueue'
import type { PushToast } from '../state/useToasts'
import './tabs/GitTab.css'
import './review.css'

interface Props {
  queue: ReviewQueue
  pushToast: PushToast
}

interface Comment {
  path: string
  text: string
}

interface Pick {
  sessionId: string
  path: string
}

const baseName = (path: string): string => path.slice(path.lastIndexOf('/') + 1)
const dirName = (path: string): string => {
  const i = path.lastIndexOf('/')
  return i > 0 ? path.slice(0, i) : ''
}

/** One line per comment: "path: comment". A comment's own line breaks become spaces. */
function commentsMessage(comments: Comment[]): string {
  return comments.map((c) => `${c.path}: ${c.text.replace(/\s*\n\s*/g, ' ').trim()}`).join('\n')
}

function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  const tag = target.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable
}

/** Every session with work waiting on you, one file's diff at a time. */
export default function ReviewScreen({ queue, pushToast }: Props): React.JSX.Element {
  const { groups, loaded, isMarked, setMarked, refresh } = queue
  const [picked, setPicked] = useState<Pick | null>(null)
  // Comments wait here per session until you send them.
  const [comments, setComments] = useState<Record<string, Comment[]>>({})
  const [composing, setComposing] = useState(false)
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState<string | null>(null)

  const flat = useMemo(
    () => groups.flatMap((g) => g.files.map((f) => ({ sessionId: g.sessionId, path: f.path }))),
    [groups]
  )
  const current =
    (picked && flat.find((f) => f.sessionId === picked.sessionId && f.path === picked.path)) ??
    flat[0] ??
    null
  const currentGroup = current ? groups.find((g) => g.sessionId === current.sessionId) : undefined
  const currentFile = currentGroup?.files.find((f) => f.path === current?.path)

  const step = useCallback(
    (delta: number): void => {
      if (!current) return
      const i = flat.findIndex((f) => f.sessionId === current.sessionId && f.path === current.path)
      const next = flat[i + delta]
      if (next) {
        setPicked(next)
        setComposing(false)
        setDraft('')
      }
    },
    [flat, current]
  )

  // J and K, but never while you are typing a comment.
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.metaKey || e.ctrlKey || e.altKey || isTyping(e.target)) return
      const key = e.key.toLowerCase()
      if (key === 'j') {
        e.preventDefault()
        step(1)
      } else if (key === 'k') {
        e.preventDefault()
        step(-1)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [step])

  const sendComments = async (group: ReviewGroup): Promise<void> => {
    const queued = comments[group.sessionId] ?? []
    if (queued.length === 0) return
    setBusy(`send:${group.sessionId}`)
    try {
      const r = await continueWithSession(group.sessionId, commentsMessage(queued), [])
      if (!r.ok) {
        pushToast(r.error ?? 'Could not send the comments.', { tone: 'error' })
        return
      }
      setComments((prev) => ({ ...prev, [group.sessionId]: [] }))
    } finally {
      setBusy(null)
    }
  }

  const markGood = (group: ReviewGroup, file: ReviewFile): void => {
    const was = isMarked(group.sessionId, file)
    setMarked(group.sessionId, file, !was)
    if (was) return
    const allDone = group.files.every((f) => f.path === file.path || isMarked(group.sessionId, f))
    // The last file marked sends what you said about the others.
    if (allDone) void sendComments(group)
    step(1)
  }

  const addComment = (group: ReviewGroup, file: ReviewFile): void => {
    const text = draft.trim()
    if (!text) return
    setComments((prev) => ({
      ...prev,
      [group.sessionId]: [...(prev[group.sessionId] ?? []), { path: file.path, text }]
    }))
    setDraft('')
    setComposing(false)
  }

  const commitAndPush = async (group: ReviewGroup): Promise<void> => {
    setBusy(`commit:${group.sessionId}`)
    try {
      const r = await commitAndPushSessionFiles(
        group.sessionId,
        group.files.map((f) => f.path),
        group.title
      )
      if (!r.ok) pushToast(r.error ?? 'Could not commit and push.', { tone: 'error' })
      else pushToast('Committed and pushed.')
      refresh()
    } finally {
      setBusy(null)
    }
  }

  const openPr = async (group: ReviewGroup): Promise<void> => {
    setBusy(`pr:${group.sessionId}`)
    try {
      const r = await openSessionPullRequest(group.sessionId, group.title, '', false)
      if (!r.ok) pushToast(r.error ?? 'Could not open the pull request.', { tone: 'error' })
      else pushToast('Pull request opened.')
      refresh()
    } finally {
      setBusy(null)
    }
  }

  if (loaded && groups.length === 0) {
    return (
      <div className="review-screen">
        <EmptyState
          icon="CircleCheck"
          title="Nothing waiting for review."
          body="Sessions with uncommitted changes show up here."
        />
      </div>
    )
  }

  const diffLines = currentFile
    ? ([...splitPatchByFile(currentFile.patch).values()][0] ?? [])
    : null
  const fileComments = (currentGroup && comments[currentGroup.sessionId]) || []
  const marked = currentGroup && currentFile ? isMarked(currentGroup.sessionId, currentFile) : false

  return (
    <div className="review-screen" data-review-screen>
      <div className="git-tab-checkout review-panel">
        <header className="git-checkout-head review-head">
          <div className="git-checkout-name">
            <span className="git-tab-checkout-title">
              {currentFile ? baseName(currentFile.path) : 'Review'}
            </span>
            {currentFile && currentGroup && (
              <span className="git-checkout-sub">
                {currentFile.path} · {currentGroup.title}
              </span>
            )}
          </div>
          <span className="review-keys" aria-hidden="true">
            <kbd className="review-key">J</kbd> next <kbd className="review-key">K</kbd> previous
          </span>
          {currentGroup && currentFile && (
            <div className="git-checkout-actions">
              <Button
                variant="filled"
                data-review-good
                aria-pressed={marked}
                onClick={() => markGood(currentGroup, currentFile)}
              >
                <Icon name="Check" size={14} /> Looks good
              </Button>
              <Button
                variant="outlined"
                data-review-comment
                onClick={() => setComposing((c) => !c)}
              >
                <Icon name="MessageSquare" size={14} /> Comment to Claude
              </Button>
            </div>
          )}
        </header>
        <div className="review-body">
          <div className="git-changes-side review-side">
            {groups.map((g) => {
              const done = g.files.filter((f) => isMarked(g.sessionId, f)).length
              const all = done === g.files.length
              const queued = comments[g.sessionId] ?? []
              return (
                <section key={g.sessionId} className="review-group" data-review-group={g.sessionId}>
                  <div className="review-group-head">
                    <span className="review-group-title">{g.title}</span>
                    <span className="review-group-sub">
                      {g.projectName} · {done} of {g.files.length} looked at
                    </span>
                  </div>
                  <ul className="git-changes-files">
                    {g.files.map((f) => {
                      const isCurrent =
                        current?.sessionId === g.sessionId && current.path === f.path
                      const fileMarked = isMarked(g.sessionId, f)
                      const n = queued.filter((c) => c.path === f.path).length
                      return (
                        <li
                          key={f.path}
                          className="git-changes-file"
                          data-selected={isCurrent || undefined}
                          data-review-file={f.path}
                          data-marked={fileMarked || undefined}
                        >
                          <button
                            type="button"
                            className="git-changes-file-name"
                            title={f.path}
                            onClick={() => {
                              setPicked({ sessionId: g.sessionId, path: f.path })
                              setComposing(false)
                              setDraft('')
                            }}
                          >
                            <span
                              className="git-changes-code"
                              data-status={
                                f.code === 'A' || f.code === 'U'
                                  ? 'added'
                                  : f.code === 'D'
                                    ? 'deleted'
                                    : 'modified'
                              }
                            >
                              {f.code}
                            </span>
                            <span className="git-changes-path">
                              <span className="git-changes-base">{baseName(f.path)}</span>
                              <span className="git-changes-dir">{dirName(f.path)}</span>
                            </span>
                          </button>
                          {n > 0 && (
                            <span
                              className="review-file-comments"
                              title={`${n} comment${n === 1 ? '' : 's'} queued`}
                            >
                              <Icon name="MessageSquare" size={12} />
                              {n}
                            </span>
                          )}
                          {fileMarked && (
                            <Icon
                              name="Check"
                              size={14}
                              className="review-file-mark"
                              aria-label="Looks good"
                            />
                          )}
                        </li>
                      )
                    })}
                  </ul>
                  {(queued.length > 0 || all) && (
                    <div className="review-group-actions">
                      {queued.length > 0 && (
                        <Button
                          variant="outlined"
                          size="compact"
                          data-review-send
                          disabled={busy === `send:${g.sessionId}`}
                          onClick={() => void sendComments(g)}
                        >
                          Send {queued.length} comment{queued.length === 1 ? '' : 's'}
                        </Button>
                      )}
                      {all && (
                        <>
                          <Button
                            variant="outlined"
                            size="compact"
                            data-review-commit
                            disabled={busy === `commit:${g.sessionId}`}
                            onClick={() => void commitAndPush(g)}
                          >
                            Commit and push
                          </Button>
                          <Button
                            variant="outlined"
                            size="compact"
                            data-review-pr
                            disabled={busy === `pr:${g.sessionId}`}
                            onClick={() => void openPr(g)}
                          >
                            Open pull request
                          </Button>
                        </>
                      )}
                    </div>
                  )}
                </section>
              )
            })}
          </div>
          <div className="git-changes-diff review-diff" data-git-diff>
            {composing && currentGroup && currentFile && (
              <div className="review-compose">
                <textarea
                  className="cr-textarea review-compose-text"
                  aria-label="Comment to Claude"
                  placeholder="What should Claude change here?"
                  rows={3}
                  autoFocus
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      setComposing(false)
                      setDraft('')
                    } else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                      e.preventDefault()
                      addComment(currentGroup, currentFile)
                    }
                  }}
                />
                <div className="review-compose-actions">
                  <Button
                    variant="outlined"
                    size="compact"
                    data-review-queue-comment
                    disabled={draft.trim().length === 0}
                    onClick={() => addComment(currentGroup, currentFile)}
                  >
                    Add comment
                  </Button>
                  <Button
                    variant="ghost"
                    size="compact"
                    onClick={() => {
                      setComposing(false)
                      setDraft('')
                    }}
                  >
                    Cancel
                  </Button>
                </div>
              </div>
            )}
            {currentFile &&
              fileComments
                .filter((c) => c.path === currentFile.path)
                .map((c, i) => (
                  <div key={i} className="review-comment">
                    <Icon name="MessageSquare" size={12} />
                    <span>{c.text}</span>
                  </div>
                ))}
            {!currentFile ? (
              <div className="git-tab-muted git-checkout-pad">Loading…</div>
            ) : diffLines && diffLines.length === 0 ? (
              <div className="git-tab-muted git-checkout-pad">
                No line changes to show (a binary file, or only its mode changed).
              </div>
            ) : (
              <pre className="git-diff">
                {(diffLines ?? []).map((line, i) => (
                  <div key={i} className={lineClass(line.text)}>
                    <span className="git-diff-num" aria-hidden="true">
                      {line.after ?? line.before ?? ''}
                    </span>
                    <span className="git-diff-text">{line.text || ' '}</span>
                  </div>
                ))}
                {currentFile.truncated && (
                  <div className="git-tab-muted">
                    The diff is too long to show in full. Open it in your editor.
                  </div>
                )}
              </pre>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
