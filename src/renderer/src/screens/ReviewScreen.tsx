import { useCallback, useEffect, useMemo, useState } from 'react'
import { continueWithSession } from '../api'
import {
  commitAndPushSessionFiles,
  discardSessionChanges,
  moveChangesToNewBranch,
  openSessionPullRequest
} from '../api-sessions'
import { lineClass, splitPatchByFile } from '../lib/patch'
import { Button, Disclosure, EmptyState, Icon } from '../components/primitives'
import { useConfirm } from '../components/primitives/useConfirm'
import { relativeTime } from '../lib/format-time'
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

const mergedNote = (pr: number | null): string =>
  pr
    ? `This branch was merged in #${pr}. These changes were made after.`
    : 'This branch was already merged. These changes were made after.'
const fileCount = (n: number): string => `${n} file${n === 1 ? '' : 's'}`
// An untracked folder comes from git as "dir/": show its name with the slash.
const baseName = (path: string): string => {
  const bare = path.replace(/\/+$/, '')
  return bare.slice(bare.lastIndexOf('/') + 1) + (bare === path ? '' : '/')
}
const dirName = (path: string): string => {
  const bare = path.replace(/\/+$/, '')
  const i = bare.lastIndexOf('/')
  return i > 0 ? bare.slice(0, i) : ''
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

/** Finished sessions with changes waiting on you: one entry each, one file's diff at a time. */
export default function ReviewScreen({ queue, pushToast }: Props): React.JSX.Element {
  const { groups, loaded, isMarked, setMarked, refresh } = queue
  // Sessions whose folded "New files" list is open.
  const [newOpen, setNewOpen] = useState<Record<string, boolean>>({})
  const [picked, setPicked] = useState<Pick | null>(null)
  // Comments wait here per session until you send them.
  const [comments, setComments] = useState<Record<string, Comment[]>>({})
  const [composing, setComposing] = useState(false)
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [confirmDialog, confirm] = useConfirm()

  const flat = useMemo(
    () =>
      groups.flatMap((g) =>
        [...g.files, ...(newOpen[g.sessionId] ? g.newFiles : [])].map((f) => ({
          sessionId: g.sessionId,
          path: f.path
        }))
      ),
    [groups, newOpen]
  )
  const current =
    (picked && flat.find((f) => f.sessionId === picked.sessionId && f.path === picked.path)) ??
    flat[0] ??
    null
  const currentGroup = current ? groups.find((g) => g.sessionId === current.sessionId) : undefined
  const currentFile = [...(currentGroup?.files ?? []), ...(currentGroup?.newFiles ?? [])].find(
    (f) => f.path === current?.path
  )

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

  // Marks the whole session reviewed, sends what you said about it, and
  // moves on to the next session's first file.
  const markGood = (group: ReviewGroup): void => {
    const was = isMarked(group)
    setMarked(group, !was)
    if (was) return
    void sendComments(group)
    const i = groups.findIndex((g) => g.sessionId === group.sessionId)
    const next = groups[i + 1]
    const first = next && (next.files[0] ?? next.newFiles[0])
    if (next && first) setPicked({ sessionId: next.sessionId, path: first.path })
    setComposing(false)
    setDraft('')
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
      const r = await commitAndPushSessionFiles(group.sessionId, changedPaths(group), group.title)
      if (!r.ok) pushToast(r.error ?? 'Could not commit and push.', { tone: 'error' })
      else pushToast('Committed and pushed.')
      refresh()
    } finally {
      setBusy(null)
    }
  }

  const changedPaths = (group: ReviewGroup): string[] =>
    [...group.files, ...group.newFiles].map((f) => f.path.replace(/\/+$/, ''))

  const moveToNewBranch = async (group: ReviewGroup): Promise<void> => {
    setBusy(`move:${group.sessionId}`)
    try {
      const r = await moveChangesToNewBranch(group.sessionId, changedPaths(group))
      if (!r.ok) pushToast(r.error ?? 'Could not move the changes.', { tone: 'error' })
      else pushToast('Moved to a new branch and opened a pull request.')
      refresh()
    } finally {
      setBusy(null)
    }
  }

  const discard = async (group: ReviewGroup): Promise<void> => {
    const ok = await confirm({
      title: 'Discard these changes?',
      body: `This deletes ${group.files.length + group.newFiles.length} changed file${
        group.files.length + group.newFiles.length === 1 ? '' : 's'
      } in "${group.title}". It cannot be undone.${
        group.keyFiles.length > 0
          ? ` The key file${group.keyFiles.length === 1 ? '' : 's'} ${group.keyFiles.join(', ')} ${
              group.keyFiles.length === 1 ? 'is' : 'are'
            } left alone.`
          : ''
      }`,
      confirmLabel: 'Discard changes',
      danger: true
    })
    if (!ok) return
    setBusy(`discard:${group.sessionId}`)
    try {
      const r = await discardSessionChanges(group.sessionId, changedPaths(group))
      if (!r.ok) pushToast(r.error ?? 'Could not discard the changes.', { tone: 'error' })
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
          title="Nothing finished is waiting on you."
          body="A session shows up here when it stops with changes and no pull request."
        />
      </div>
    )
  }

  const diffLines = currentFile
    ? ([...splitPatchByFile(currentFile.patch).values()][0] ?? [])
    : null
  const fileComments = (currentGroup && comments[currentGroup.sessionId]) || []
  const marked = currentGroup ? isMarked(currentGroup) : false

  const fileRow = (g: ReviewGroup, f: ReviewFile): React.JSX.Element => {
    const isCurrent = current?.sessionId === g.sessionId && current.path === f.path
    const n = (comments[g.sessionId] ?? []).filter((c) => c.path === f.path).length
    return (
      <li
        key={f.path}
        className="git-changes-file"
        data-selected={isCurrent || undefined}
        data-review-file={f.path}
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
              f.code === 'A' || f.code === 'U' ? 'added' : f.code === 'D' ? 'deleted' : 'modified'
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
          <span className="review-file-comments" title={`${n} comment${n === 1 ? '' : 's'} queued`}>
            <Icon name="MessageSquare" size={12} />
            {n}
          </span>
        )}
      </li>
    )
  }

  return (
    <div className="review-screen" data-review-screen>
      {confirmDialog}
      <div className="git-tab-checkout review-panel">
        <header className="git-checkout-head review-head">
          <div className="git-checkout-name">
            <span className="git-tab-checkout-title" data-review-head-title>
              {currentGroup
                ? `${currentGroup.title} · ${fileCount(currentGroup.files.length)}`
                : 'Review'}
            </span>
            {currentGroup?.merged && (
              <span className="review-head-merged" data-review-merged>
                {mergedNote(currentGroup.mergedPr)}
              </span>
            )}
            {currentGroup && (
              <span className="review-head-summary" data-review-summary>
                {currentGroup.summary}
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
                onClick={() => markGood(currentGroup)}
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
              const queued = comments[g.sessionId] ?? []
              const reviewed = isMarked(g)
              const hasKey = g.keyFiles.length > 0
              return (
                <section
                  key={g.sessionId}
                  className="review-group"
                  data-review-group={g.sessionId}
                  data-selected={current?.sessionId === g.sessionId || undefined}
                  data-marked={reviewed || undefined}
                >
                  <div className="review-group-head cr-panel-header">
                    <div className="cr-panel-header__heading">
                      <span className="review-group-title cr-panel-header__title">{g.title}</span>
                      <span className="review-group-sub cr-panel-header__sub">
                        {g.projectName} · finished {relativeTime(g.finishedAt)}
                        {g.files.length > 0 && (
                          <>
                            {' '}
                            · <span className="review-added">+{g.added}</span>{' '}
                            <span className="review-removed">−{g.removed}</span>
                          </>
                        )}
                        {reviewed && (
                          <span className="review-reviewed">
                            <Icon name="Check" size={12} aria-label="Looks good" /> looks good
                          </span>
                        )}
                      </span>
                    </div>
                  </div>
                  {g.files.length > 0 && (
                    <ul className="git-changes-files">{g.files.map((f) => fileRow(g, f))}</ul>
                  )}
                  {g.newFiles.length > 0 && (
                    <Disclosure
                      className="review-new-files"
                      label="New files"
                      hint={g.newFiles.length}
                      open={newOpen[g.sessionId] === true}
                      onToggle={(open) => setNewOpen((prev) => ({ ...prev, [g.sessionId]: open }))}
                    >
                      <ul className="git-changes-files">{g.newFiles.map((f) => fileRow(g, f))}</ul>
                    </Disclosure>
                  )}
                  {hasKey && (
                    <div className="review-key-warning" data-review-key-warning role="note">
                      <Icon name="TriangleAlert" size={14} className="review-key-warning-icon" />
                      <span>
                        This folder holds a key file ({g.keyFiles.join(', ')}). Commit it yourself
                        after removing it.
                      </span>
                    </div>
                  )}
                  {(queued.length > 0 || g.merged || (reviewed && !hasKey)) && (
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
                      {g.merged ? (
                        <>
                          {!hasKey && (
                            <Button
                              variant="outlined"
                              size="compact"
                              data-review-move
                              disabled={busy === `move:${g.sessionId}`}
                              onClick={() => void moveToNewBranch(g)}
                            >
                              Move to a new branch
                            </Button>
                          )}
                          <Button
                            variant="outlined"
                            size="compact"
                            data-review-discard
                            disabled={busy === `discard:${g.sessionId}`}
                            onClick={() => void discard(g)}
                          >
                            Discard changes
                          </Button>
                        </>
                      ) : (
                        reviewed &&
                        !hasKey && (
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
                            {g.ahead > 0 && (
                              <Button
                                variant="outlined"
                                size="compact"
                                data-review-pr
                                disabled={busy === `pr:${g.sessionId}`}
                                onClick={() => void openPr(g)}
                              >
                                Open pull request
                              </Button>
                            )}
                          </>
                        )
                      )}
                    </div>
                  )}
                </section>
              )
            })}
          </div>
          <div className="git-changes-diff review-diff" data-git-diff>
            {currentFile && (
              <div className="review-diff-path" data-review-diff-path>
                {currentFile.path}
              </div>
            )}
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
              <div className="git-tab-muted git-checkout-pad">No changes to show</div>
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
