import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  bringBack,
  commitFiles,
  discardFiles,
  getBranchLog,
  getDefaultBranch,
  getGitFileDiff,
  continueWithSession,
  getSessionPullRequest,
  getStashes,
  getSwitchableBranches,
  getSwitchPlan,
  openBranchHolder,
  switchProjectBranch,
  putAside,
  readFile,
  throwAway,
  writeFile,
  type StashEntry,
  openSessionInIde,
  getGitStatus,
  pullGit,
  stageFiles,
  type GitLogCommit,
  type GitStatusFile,
  type GitStatusResult,
  type PullRequestInfo,
  type SessionBranch,
  type WorktreePullRequest
} from '../../api'
import PrCard from '../../components/PrCard'
import type { ReviewGroup } from '../../state/useReviewQueue'
import { pushSessionBranch } from '../../api-sessions'
import { openProjectInIde } from '../../api-projects'
import { splitPatchByFile } from '../../lib/patch'
import { Button, Icon, IconButton, useConfirm } from '../../components/primitives'
import { Picker, type PickerOption } from '../backlog/Picker'
import { heldLabel, orderBranches } from '../../lib/branchPicker'
import CodeEditor from '../../components/CodeEditor'
import { isSecretPath, reviewKind } from '../../../../main/exec/reviewFilter'
import GitDiffView from './GitDiffView'
import GitCommitView from './GitCommitView'
import GitStashes from './GitStashes'
import { isMerged, mergedWords, toPush } from '../../lib/gitBranches'
import CopyButton from '../../components/CopyButton'
import PrChip from '../../components/PrChip'
import type { PushToast } from '../../state/useToasts'
import './GitTab.css'
import { age } from '../../lib/format-time'
import { avatarColour, groupByDay, initials, parseCommitSubject } from '../../lib/commit-log'

interface Props {
  projectId: string
  /** The session whose checkout to show; none means the project's own. */
  sessionId?: string
  /** Every session branch of the project, as the sidebar lists them. */
  branches: SessionBranch[] | null
  prs: Record<string, WorktreePullRequest>
  cleaning: boolean
  /** Closes out the session's worktree and branch (asks first). */
  onCleanUp: (sessionId: string) => void
  /** Reports a failed pull or push. */
  pushToast?: PushToast
  /** Opens a session by its record id. */
  onOpenSession?: (sessionId: string) => void
  /** Set when this session is in the project's "To review" group: finished, changes, no PR. */
  review?: { group: ReviewGroup; setMarked: (marked: boolean) => void }
  /** Called after the branch's PR changed, so the branch list reads its PRs again. */
  onPrChanged?: () => void
  /**
   * Drawn inside the review sheet: only the changed files and their diff. The
   * sheet has its own header and Ship, Put aside and Clean up buttons, and
   * nothing here commits, stashes or opens a pull request.
   */
  embedded?: boolean
}

const LOG_PAGE_SIZE = 30

// Single-letter git status codes -> a short human word. Status is always a
// word, never colour alone (CLAUDE.md non-negotiable).
function describeStatus(file: GitStatusFile): string {
  const code = file.staged ? file.index : file.worktree
  switch (code) {
    case 'A':
      return 'added'
    case 'M':
      return 'modified'
    case 'D':
      return 'deleted'
    case 'R':
      return 'renamed'
    case 'C':
      return 'copied'
    case 'U':
      return 'conflict'
    case '?':
      return 'untracked'
    default:
      return code ? code.toLowerCase() : 'changed'
  }
}

export default function GitTab({
  projectId,
  sessionId,
  branches,
  prs,
  cleaning,
  onCleanUp,
  pushToast,
  onOpenSession,
  review,
  onPrChanged,
  embedded = false
}: Props): React.JSX.Element {
  // Changes or Commits, and which changed file's diff shows, per checkout:
  // picking another branch starts it on its own defaults.
  const checkoutKey = sessionId ?? 'project'
  const [tabChoice, setTabChoice] = useState<{ key: string; tab: 'changes' | 'commits' } | null>(
    null
  )
  const [junkOpen, setJunkOpen] = useState(false)
  const [pickedPath, setPickedPath] = useState<{ key: string; path: string } | null>(null)
  const [diff, setDiff] = useState<{ key: string; patch: string; truncated: boolean } | null>(null)

  const [status, setStatus] = useState<GitStatusResult | null>(null)
  const [statusError, setStatusError] = useState<string | null>(null)
  const [statusLoading, setStatusLoading] = useState(true)
  const [busyPaths, setBusyPaths] = useState<Set<string>>(new Set())
  const [bulkBusy, setBulkBusy] = useState(false)

  const [message, setMessage] = useState('')
  const [committing, setCommitting] = useState(false)
  const [commitError, setCommitError] = useState<string | null>(null)

  const [commits, setCommits] = useState<GitLogCommit[]>([])
  const [ownCount, setOwnCount] = useState(0)
  const [onDefault, setOnDefault] = useState(false)
  const [defaultName, setDefaultName] = useState('main')
  // The history already on the default branch, folded under the branch's own commits.
  const [earlierOpen, setEarlierOpen] = useState(false)
  const [earlier, setEarlier] = useState<GitLogCommit[]>([])
  const [earlierMore, setEarlierMore] = useState(false)
  const [earlierLoading, setEarlierLoading] = useState(false)
  const [openCommit, setOpenCommit] = useState<{ key: string; sha: string } | null>(null)
  const [stashes, setStashes] = useState<StashEntry[]>([])
  const [stashBusy, setStashBusy] = useState(false)
  const [confirmNode, confirm] = useConfirm()
  const [edit, setEdit] = useState<{
    key: string
    path: string
    text: string
    saved: string
    error: string | null
  } | null>(null)
  // The file just saved from the editor: it is on disk, not in a commit yet.
  const [savedNote, setSavedNote] = useState<{ key: string; path: string } | null>(null)
  const commitBox = useRef<HTMLTextAreaElement>(null)
  // Switch branch (the project's own folder only).
  const switchRef = useRef<HTMLSpanElement>(null)
  const [switchPicker, setSwitchPicker] = useState<{
    anchor: HTMLElement
    options: PickerOption[]
  } | null>(null)
  const [refreshTick, setRefreshTick] = useState(0)
  const [logHasMore, setLogHasMore] = useState(false)
  const [logLoading, setLogLoading] = useState(true)
  const [logError, setLogError] = useState<string | null>(null)

  const [stageError, setStageError] = useState<string | null>(null)
  const [repoUrl, setRepoUrl] = useState<string | null>(null)
  const [syncing, setSyncing] = useState<'pull' | 'push' | null>(null)

  // Note: these don't flip the loading/error flags to true/null before the
  // first await — doing that synchronously from the mount effect below trips
  // react-hooks/set-state-in-effect. Initial state already covers "loading".
  const loadStatus = useCallback(async (): Promise<void> => {
    try {
      const result = await getGitStatus(projectId, sessionId)
      if (result === null) {
        setStatusError('Couldn’t read git status for this project.')
        setStatus(null)
      } else {
        setStatus(result)
        setStatusError(null)
      }
    } catch {
      setStatusError('Couldn’t read git status for this project.')
      setStatus(null)
    } finally {
      setStatusLoading(false)
    }
  }, [projectId, sessionId])

  const loadLog = useCallback(
    async (skip: number, append: boolean): Promise<void> => {
      try {
        const result = await getBranchLog(projectId, { skip, limit: LOG_PAGE_SIZE }, sessionId)
        setCommits((prev) => (append ? [...prev, ...result.commits] : result.commits))
        setOwnCount(result.ownCount)
        setOnDefault(result.onDefault)
        setRepoUrl(result.repoUrl ?? null)
        setLogHasMore(result.hasMore)
        setLogError(null)
      } catch {
        setLogError('Couldn’t load the commit log.')
      } finally {
        setLogLoading(false)
      }
    },
    [projectId, sessionId]
  )

  // Mounts the two initial fetches directly (rather than via loadStatus /
  // loadLog above) so setState only ever happens inside a promise callback,
  // never synchronously reachable from the effect body itself
  // (react-hooks/set-state-in-effect). loadStatus/loadLog are still reused
  // by the stage/commit/load-more handlers below, which are event handlers,
  // not effects.
  useEffect(() => {
    let cancelled = false

    getGitStatus(projectId, sessionId)
      .then((result) => {
        if (cancelled) return
        if (result === null) {
          setStatusError('Couldn’t read git status for this project.')
          setStatus(null)
        } else {
          setStatus(result)
          setStatusError(null)
        }
      })
      .catch(() => {
        if (cancelled) return
        setStatusError('Couldn’t read git status for this project.')
        setStatus(null)
      })
      .finally(() => {
        if (!cancelled) setStatusLoading(false)
      })

    getBranchLog(projectId, { limit: LOG_PAGE_SIZE }, sessionId)
      .then((result) => {
        if (cancelled) return
        setCommits(result.commits)
        setOwnCount(result.ownCount)
        setOnDefault(result.onDefault)
        setEarlier([])
        setEarlierOpen(false)
        setRepoUrl(result.repoUrl ?? null)
        setLogHasMore(result.hasMore)
        setLogError(null)
      })
      .catch(() => {
        if (cancelled) return
        setLogError('Couldn’t load the commit log.')
      })
      .finally(() => {
        if (!cancelled) setLogLoading(false)
      })

    getStashes(projectId, sessionId)
      .then((r) => {
        if (!cancelled) setStashes(r)
      })
      .catch(() => undefined)
    getDefaultBranch(projectId)
      .then((r) => {
        if (!cancelled) setDefaultName(r)
      })
      .catch(() => undefined)

    return () => {
      cancelled = true
    }
  }, [projectId, sessionId])

  const row = branches?.find((b) => b.sessionId === sessionId) ?? null
  const gone = row?.worktreeGone ? row : null
  const rowPr = row ? prs[row.branch] : undefined
  // The PR's title and draft flag, for the card; the list of PRs has only number and state.
  const [prInfo, setPrInfo] = useState<{ number: number; info: PullRequestInfo | null } | null>(
    null
  )
  const cardPrNumber = rowPr && sessionId ? rowPr.number : null
  useEffect(() => {
    if (!sessionId || cardPrNumber === null) return undefined
    let cancelled = false
    void getSessionPullRequest(sessionId)
      .then((info) => {
        if (!cancelled) setPrInfo({ number: cardPrNumber, info })
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [sessionId, cardPrNumber])
  const cardInfo = prInfo?.number === cardPrNumber ? prInfo.info : null
  // To-review comment box.
  const [commenting, setCommenting] = useState(false)
  const [commentText, setCommentText] = useState('')
  const [commentBusy, setCommentBusy] = useState(false)
  const sendComment = async (): Promise<void> => {
    if (!sessionId || !commentText.trim()) return
    setCommentBusy(true)
    const r = await continueWithSession(sessionId, commentText.trim(), [])
    setCommentBusy(false)
    if (!r.ok) return pushToast?.(r.error ?? 'Couldn’t send the comment.', { tone: 'error' })
    setCommentText('')
    setCommenting(false)
    pushToast?.('Sent to Claude.')
  }

  const files = status?.files ?? []
  const stagedFiles = files.filter((f) => f.staged)
  const unstagedFiles = files.filter((f) => !f.staged)

  const setPathBusy = (path: string, busy: boolean): void => {
    setBusyPaths((prev) => {
      const next = new Set(prev)
      if (busy) next.add(path)
      else next.delete(path)
      return next
    })
  }

  const toggleFile = async (path: string, stage: boolean): Promise<void> => {
    setPathBusy(path, true)
    setStageError(null)
    try {
      const ok = await stageFiles(projectId, [path], stage, sessionId)
      if (!ok) {
        setStageError(`Failed to ${stage ? 'stage' : 'unstage'} file.`)
        return
      }
      await loadStatus()
    } finally {
      setPathBusy(path, false)
    }
  }

  const bulkStage = async (stage: boolean): Promise<void> => {
    const targets = (stage ? unstagedFiles : stagedFiles).map((f) => f.path)
    if (targets.length === 0) return
    setBulkBusy(true)
    setStageError(null)
    try {
      const ok = await stageFiles(projectId, targets, stage, sessionId)
      if (!ok) {
        setStageError(`Failed to ${stage ? 'stage' : 'unstage'} files.`)
        return
      }
      await loadStatus()
    } finally {
      setBulkBusy(false)
    }
  }

  const handleCommit = async (): Promise<void> => {
    if (stagedFiles.length === 0 || message.trim().length === 0) return
    setCommitting(true)
    setCommitError(null)
    try {
      const result = await commitFiles(projectId, message.trim(), sessionId)
      if (result.ok) {
        setMessage('')
        await loadStatus()
        setLogLoading(true)
        await loadLog(0, false)
      } else {
        setCommitError(result.error ?? 'Commit failed.')
      }
    } catch {
      setCommitError('Commit failed.')
    } finally {
      setCommitting(false)
    }
  }

  const sync = async (kind: 'pull' | 'push'): Promise<void> => {
    setSyncing(kind)
    try {
      const result =
        kind === 'pull'
          ? await pullGit(projectId, sessionId)
          : sessionId
            ? await pushSessionBranch(sessionId)
            : { ok: false, error: 'Nothing to push.' }
      if (!result.ok) {
        pushToast?.(result.error ?? `Couldn’t ${kind}.`, { tone: 'error' })
        return
      }
      await loadStatus()
      if (kind === 'pull') await loadLog(0, false)
    } finally {
      setSyncing(null)
    }
  }

  const handleLoadMore = (): void => {
    setLogLoading(true)
    loadLog(commits.length, true)
  }

  const loadEarlier = async (skip: number): Promise<void> => {
    setEarlierLoading(true)
    try {
      const r = await getBranchLog(
        projectId,
        { skip, limit: LOG_PAGE_SIZE, earlier: true },
        sessionId
      )
      setEarlier((prev) => (skip === 0 ? r.commits : [...prev, ...r.commits]))
      setEarlierMore(r.hasMore)
    } finally {
      setEarlierLoading(false)
    }
  }
  const showEarlier = (): void => {
    const next = !earlierOpen
    setEarlierOpen(next)
    if (next && earlier.length === 0) void loadEarlier(0)
  }

  const loadStashes = useCallback(async (): Promise<void> => {
    setStashes(await getStashes(projectId, sessionId).catch(() => []))
  }, [projectId, sessionId])

  // After anything that changes the folder: the file list, the diff and the put-aside list.
  const afterChange = async (): Promise<void> => {
    // Stay on this tab: a folder that has just gone clean would otherwise jump to Commits.
    setTabChoice({ key: checkoutKey, tab })
    await loadStatus()
    await loadStashes()
    setRefreshTick((n) => n + 1)
  }

  const fileLabel = (path: string): string => baseName(path)

  /** Asks, saying exactly what happens, then throws the changes away. */
  const discard = async (targets: GitStatusFile[]): Promise<void> => {
    const real = targets.filter((f) => !isSecretPath(f.path))
    if (real.length === 0) return
    const isNew = (f: GitStatusFile): boolean => f.index === '?' || f.index === 'A'
    const kept = real.filter((f) => !isNew(f))
    const gone = real.filter(isNew)
    const one = real.length === 1 ? real[0] : null
    const body = (
      <div className="git-discard-words" data-git-discard-confirm>
        {kept.map((f) => (
          <p key={f.path}>
            Discard your changes to <strong>{fileLabel(f.path)}</strong>? This puts it back as it
            was at the last commit.
          </p>
        ))}
        {gone.map((f) => (
          <p key={f.path}>
            Delete <strong>{fileLabel(f.path)}</strong>? It isn&apos;t in git, so it can&apos;t be
            got back.
          </p>
        ))}
        {real.length < targets.length && (
          <p className="git-tab-muted">Control Room won&apos;t change key files.</p>
        )}
      </div>
    )
    const ok = await confirm({
      title: one
        ? isNew(one)
          ? 'Delete this?'
          : 'Discard these changes?'
        : `Discard ${real.length} files?`,
      danger: true,
      confirmLabel: one ? (isNew(one) ? 'Delete' : 'Discard changes') : `Discard ${real.length}`,
      body
    })
    if (!ok) return
    const r = await discardFiles(
      projectId,
      real.map((f) => f.path),
      sessionId
    )
    if (!r.ok) pushToast?.(r.error ?? 'Couldn’t discard.', { tone: 'error' })
    setEdit(null)
    await afterChange()
  }

  const handlePutAside = async (): Promise<void> => {
    const when = new Date().toLocaleString('en-GB', {
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit'
    })
    setStashBusy(true)
    try {
      const r = await putAside(projectId, `${status?.branch ?? 'detached'} · ${when}`, sessionId)
      if (!r.ok) pushToast?.(r.error ?? 'Couldn’t put the changes aside.', { tone: 'error' })
      await afterChange()
    } finally {
      setStashBusy(false)
    }
  }
  const switchTo = async (name: string, free = false): Promise<void> => {
    if (changed.length > 0) {
      const ok = await confirm({
        title: `Switch to ${name}?`,
        confirmLabel: 'Put aside and switch',
        body: (
          <p>
            The folder has {changed.length} unsaved change{changed.length === 1 ? '' : 's'}. They
            are put aside first, and you can bring them back from the Put aside list.
          </p>
        )
      })
      if (!ok) return
      const a = await putAside(projectId, `${status?.branch ?? 'detached'} · before switching`)
      if (!a.ok) {
        pushToast?.(a.error ?? 'Failed: put aside', { tone: 'error' })
        return
      }
    }
    const r = await switchProjectBranch(projectId, name, free)
    if (!r.ok) pushToast?.(r.error ?? 'Failed: switch', { tone: 'error' })
    await afterChange()
    if (r.ok && name === defaultName) {
      // Offer a pull when the default branch is behind origin.
      const st = await getGitStatus(projectId).catch(() => null)
      if (st?.upstream && st.behind > 0)
        pushToast?.(`${name} is ${st.behind} behind`, {
          action: { label: 'Pull', onClick: () => void sync('pull') }
        })
    }
  }
  /** A picked branch: switch, or free the clean worktree holding it, or say why not. */
  const pickBranch = async (name: string): Promise<void> => {
    const plan = await getSwitchPlan(projectId, name).catch(() => null)
    if (!plan || plan.kind === 'unknown') {
      pushToast?.('Failed: unknown branch', { tone: 'error' })
      return
    }
    if (plan.kind === 'free') return switchTo(name)
    if (plan.kind === 'clean') {
      const ok = await confirm({
        title: `Switch to ${name}?`,
        confirmLabel: 'Free it and switch',
        body: (
          <p>
            {name} is checked out in {plan.folder}. Free it and switch? Nothing in {plan.folder} is
            lost: it is left on no branch.
          </p>
        )
      })
      if (ok) await switchTo(name, true)
      return
    }
    if (plan.reason === 'session') {
      pushToast?.(`Busy: used by ${plan.sessionTitle ?? plan.folder}`, {
        tone: 'error',
        action:
          onOpenSession && plan.sessionId
            ? { label: 'Open session', onClick: () => onOpenSession(plan.sessionId as string) }
            : undefined
      })
    } else {
      pushToast?.(`Busy: changes in ${plan.folder}`, {
        tone: 'error',
        action: { label: 'Open in editor', onClick: () => void openBranchHolder(projectId, name) }
      })
    }
  }
  const openSwitch = async (): Promise<void> => {
    const list = await getSwitchableBranches(projectId).catch(() => [])
    const ordered = orderBranches(list, defaultName)
    if (ordered.length === 0) {
      pushToast?.('No other branch')
      return
    }
    if (!switchRef.current) return
    setSwitchPicker({
      anchor: switchRef.current,
      options: ordered.map((b) => ({
        value: b.name,
        label: b.name,
        note: heldLabel(b) ?? undefined
      }))
    })
  }
  const handleBringBack = async (s: StashEntry): Promise<void> => {
    setStashBusy(true)
    try {
      const r = await bringBack(projectId, s.ref, sessionId)
      if (!r.ok) pushToast?.(r.error ?? 'Couldn’t bring the changes back.', { tone: 'error' })
      await afterChange()
    } finally {
      setStashBusy(false)
    }
  }
  const handleThrowAway = async (s: StashEntry): Promise<void> => {
    const ok = await confirm({
      title: 'Throw away these changes?',
      danger: true,
      confirmLabel: 'Throw away',
      body: (
        <p>
          <strong>{s.message}</strong> ({s.files} file{s.files === 1 ? '' : 's'}) will be deleted.
          They can&apos;t be got back.
        </p>
      )
    })
    if (!ok) return
    setStashBusy(true)
    try {
      const r = await throwAway(projectId, s.ref, sessionId)
      if (!r.ok) pushToast?.(r.error ?? 'Couldn’t throw them away.', { tone: 'error' })
      await loadStashes()
    } finally {
      setStashBusy(false)
    }
  }

  // Edit in place: the file as it is on disk, in the same editor the Files tab uses.
  const startEdit = async (path: string): Promise<void> => {
    const r = await readFile(projectId, path, sessionId)
    if (!r.ok) {
      pushToast?.(r.error || 'Couldn’t open the file to edit.', { tone: 'error' })
      return
    }
    setEdit({ key: checkoutKey, path, text: r.content, saved: r.content, error: null })
  }
  const saveEdit = async (): Promise<void> => {
    if (!edit) return
    const r = await writeFile(projectId, edit.path, edit.text, sessionId)
    if (!r.ok) {
      setEdit({ ...edit, error: r.error ?? 'Couldn’t save.' })
      return
    }
    setSavedNote({ key: checkoutKey, path: edit.path })
    setEdit(null)
    await afterChange()
  }
  const cancelEdit = async (): Promise<void> => {
    if (edit && edit.text !== edit.saved) {
      const ok = await confirm({
        title: 'Throw away your edits?',
        confirmLabel: 'Throw away edits',
        danger: true,
        body: <p>The changes you typed here have not been saved.</p>
      })
      if (!ok) return
    }
    setEdit(null)
  }

  const clean = status !== null && files.length === 0
  // One row per path: a file can be partly staged, so it shows up in both lists.
  const changed = [...new Map(files.map((f) => [f.path, f])).values()]
  const stagedPaths = new Set(stagedFiles.map((f) => f.path))
  const unstagedPaths = new Set(unstagedFiles.map((f) => f.path))
  const fullyStaged = (path: string): boolean => stagedPaths.has(path) && !unstagedPaths.has(path)
  const commitDisabled = committing || stagedPaths.size === 0 || message.trim().length === 0
  const tab = embedded
    ? 'changes'
    : tabChoice?.key === checkoutKey
      ? tabChoice.tab
      : changed.length
        ? 'changes'
        : 'commits'
  // The review sheet folds away what tools leave behind (.venv, __pycache__).
  const junk = embedded
    ? changed.filter((f) => reviewKind(f.path, f.worktree === '?') === 'junk')
    : []
  const listed = junk.length > 0 ? changed.filter((f) => !junk.includes(f)) : changed
  const selectedPath =
    (pickedPath?.key === checkoutKey && changed.some((f) => f.path === pickedPath.path)
      ? pickedPath.path
      : (listed[0] ?? changed[0])?.path) ?? null
  const diffKey = `${checkoutKey}|${selectedPath ?? ''}|${files.length}|${stagedPaths.size}|${refreshTick}`
  const diffLines =
    diff?.key === diffKey ? ([...splitPatchByFile(diff.patch).values()][0] ?? []) : null
  const selectedFile = changed.find((f) => f.path === selectedPath) ?? null
  const selectedSecret = selectedPath ? isSecretPath(selectedPath) : false
  const selectedDeleted = selectedFile
    ? selectedFile.index === 'D' || selectedFile.worktree === 'D'
    : false
  const editing = edit?.key === checkoutKey && edit.path === selectedPath ? edit : null
  // Not for a folder, a deleted file, a key file or one with no lines to edit (binary).
  const canEdit =
    Boolean(selectedPath) &&
    !selectedPath?.endsWith('/') &&
    !selectedSecret &&
    !selectedDeleted &&
    diffLines !== null &&
    diffLines.length > 0
  const tickedReal = changed.filter((f) => fullyStaged(f.path) && !isSecretPath(f.path))
  const ownLabel = !onDefault && ownCount > 0 ? ownCount : null
  const openSha = openCommit?.key === checkoutKey ? openCommit.sha : null
  const allCommits = [...commits, ...(earlierOpen ? earlier : [])]
  const openIndex = openSha ? allCommits.findIndex((c) => c.sha === openSha) : -1
  const openedCommit = openIndex >= 0 ? allCommits[openIndex] : null
  const logRef = useRef<HTMLElement | null>(null)
  const savedScroll = useRef(0)
  const openIt = (sha: string): void => {
    savedScroll.current = scrollParent(logRef.current)?.scrollTop ?? 0
    setOpenCommit({ key: checkoutKey, sha })
  }
  // Coming back from an open commit puts the list where it was.
  const hadOpen = useRef(false)
  useLayoutEffect(() => {
    if (openedCommit) hadOpen.current = true
    else if (hadOpen.current) {
      hadOpen.current = false
      const sp = scrollParent(logRef.current)
      if (sp) sp.scrollTop = savedScroll.current
    }
  })
  const stepCommit = (delta: number): void => {
    const next = allCommits[openIndex + delta]
    if (next) setOpenCommit({ key: checkoutKey, sha: next.sha })
  }
  const syncWords = !status
    ? ''
    : !status.upstream
      ? // A branch with a pull request is on GitHub even when this folder
        // doesn't track it (sessions are cut with --no-track).
        rowPr
        ? `PR #${rowPr.number} on GitHub`
        : 'not on GitHub yet'
      : status.ahead === 0 && status.behind === 0
        ? 'up to date with GitHub'
        : [
            status.ahead ? `${status.ahead} to push` : '',
            status.behind ? `${status.behind} to pull` : ''
          ]
            .filter(Boolean)
            .join(', ')

  const toggleStaged = (path: string): void => {
    void toggleFile(path, !fullyStaged(path))
  }
  const openInEditor = async (): Promise<void> => {
    const r = sessionId ? await openSessionInIde(sessionId) : await openProjectInIde(projectId)
    if (!r.ok) pushToast?.(r.error ?? 'Couldn’t open the editor.', { tone: 'error' })
  }

  // The selected file's diff. Read again when the file list or what's staged
  // changes, since either can change what the diff holds.
  useEffect(() => {
    if (!selectedPath) return
    let cancelled = false
    getGitFileDiff(projectId, selectedPath, sessionId)
      .then((r) => {
        if (!cancelled) setDiff({ key: diffKey, ...r })
      })
      .catch(() => {
        if (!cancelled) setDiff({ key: diffKey, patch: '', truncated: false })
      })
    return () => {
      cancelled = true
    }
  }, [projectId, sessionId, selectedPath, diffKey])

  return (
    <div className="git-tab" data-embedded={embedded || undefined}>
      <div className="git-tab-checkout">
        <header className="git-checkout-head" hidden={embedded}>
          <div className="git-checkout-name">
            <span className="git-tab-checkout-title">{row?.title ?? 'Project checkout'}</span>
            {gone && (
              <span className="git-checkout-sub">
                <span className="git-tab-branch">{gone.branch}</span>
                {' · folder removed'}
              </span>
            )}
            {!gone && statusLoading && <span className="git-tab-muted">Loading status…</span>}
            {!gone && !statusLoading && status && (
              <span className="git-checkout-sub">
                <span className="git-tab-branch">{status.branch ?? 'detached HEAD'}</span>
                {row?.startedOn && ` · started on ${row.startedOn}`}
                {' · '}
                {syncWords}
                {row && isMerged(row, rowPr) && ` · ${mergedWords(rowPr)}`}
              </span>
            )}
            {!gone && !statusLoading && !status && (
              <span className="git-tab-error">{statusError ?? 'Status unavailable.'}</span>
            )}
          </div>
          <div className="git-checkout-actions">
            {!gone && status?.upstream && status.behind > 0 && (
              <Button
                variant="outlined"
                size="compact"
                disabled={syncing !== null}
                onClick={() => void sync('pull')}
              >
                {syncing === 'pull' ? 'Pulling…' : 'Pull'}
              </Button>
            )}
            {!gone && sessionId && status?.upstream && status.ahead > 0 && (
              <Button
                variant="outlined"
                size="compact"
                disabled={syncing !== null}
                onClick={() => void sync('push')}
              >
                {syncing === 'push' ? 'Pushing…' : 'Push'}
              </Button>
            )}
            {!gone && changed.length > 0 && (
              <Button
                variant="outlined"
                size="compact"
                disabled={stashBusy}
                title="Saves your changes away and makes the folder clean. Bring them back any time. (git stash)"
                data-git-put-aside
                onClick={() => void handlePutAside()}
              >
                Put aside
              </Button>
            )}
            {!gone && !sessionId && status && (
              <span ref={switchRef}>
                <Button
                  variant="outlined"
                  size="compact"
                  data-git-switch-branch
                  onClick={() => void openSwitch()}
                >
                  Switch branch…
                </Button>
              </span>
            )}
            {!gone && (
              <Button variant="outlined" size="compact" onClick={() => void openInEditor()}>
                Open in editor
              </Button>
            )}
            {sessionId && onOpenSession && (
              <Button
                variant="ghost"
                size="compact"
                className="git-tab-open-session"
                onClick={() => onOpenSession(sessionId)}
              >
                Open session
              </Button>
            )}
            {sessionId && row && (
              <Button
                variant="outlined"
                size="compact"
                className="git-tab-cleanup"
                data-git-cleanup-button
                disabled={cleaning}
                onClick={() => onCleanUp(sessionId)}
              >
                {gone ? 'Delete branch' : 'Clean up'}
              </Button>
            )}
          </div>
        </header>
        {switchPicker && (
          <Picker
            anchor={switchPicker.anchor}
            title="Switch branch"
            placeholder="Find a branch…"
            options={switchPicker.options}
            placement="bottom-start"
            onClose={() => setSwitchPicker(null)}
            onPick={(name) => void pickBranch(name)}
          />
        )}
        {!sessionId && !gone && status && status.branch !== defaultName && (
          <p className="git-tab-muted git-checkout-pad" data-git-main-note>
            To look at {defaultName} without switching, use Main › Open clean main.
          </p>
        )}

        {!embedded &&
          sessionId &&
          rowPr &&
          (rowPr.state === 'OPEN' || rowPr.state === 'MERGED') && (
            <div className="git-checkout-pad git-checkout-pr" data-git-pr-card>
              <PrCard
                sessionId={sessionId}
                pr={{
                  number: rowPr.number,
                  url: rowPr.url,
                  title: cardInfo?.title ?? null,
                  state: rowPr.state,
                  isDraft: cardInfo?.isDraft ?? false
                }}
                prRef={rowPr.number}
                onCleanUp={onCleanUp}
                onChanged={onPrChanged}
                pushToast={pushToast}
              />
            </div>
          )}

        {gone && (
          <div className="git-tab-gone git-checkout-pad" data-git-gone>
            <p>
              This session&apos;s folder was removed. The branch{' '}
              <span className="git-tab-branch">{gone.branch}</span> is still here.
            </p>
            {isMerged(gone, rowPr) && <p className="git-tab-muted">{mergedWords(rowPr)}.</p>}
            {toPush(gone) > 0 && !isMerged(gone, rowPr) && (
              <p className="git-tab-muted">
                {toPush(gone)} commit{toPush(gone) === 1 ? '' : 's'} not pushed.
              </p>
            )}
          </div>
        )}

        {!gone && !embedded && (
          <div
            className="git-checkout-tabs cr-page-tabs"
            role="tablist"
            aria-label="Changes or commits"
          >
            {(
              [
                ['changes', 'Changes', changed.length],
                ['commits', 'Commits', ownLabel]
              ] as const
            ).map(([id, label, count]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={tab === id}
                className="git-checkout-tab cr-page-tab"
                data-git-tab={id}
                onClick={() => setTabChoice({ key: checkoutKey, tab: id })}
              >
                {label}
                {count ? (
                  <span className="git-checkout-tab-count cr-page-tab-count">{count}</span>
                ) : null}
              </button>
            ))}
          </div>
        )}

        {stageError && <div className="git-tab-error git-checkout-pad">{stageError}</div>}

        {!gone && !embedded && stashes.length > 0 && (
          <div className="git-checkout-pad">
            <GitStashes
              stashes={stashes}
              branch={status?.branch ?? null}
              busy={stashBusy}
              onBringBack={(st) => void handleBringBack(st)}
              onThrowAway={(st) => void handleThrowAway(st)}
            />
          </div>
        )}

        {!gone && tab === 'changes' && (
          <section className="git-tab-status">
            {clean && status && (
              <div className="git-tab-clean git-checkout-pad">
                <Icon name="Check" size={16} className="git-tab-clean-check" />
                <span className="git-tab-clean-word">Working tree clean</span>
                <span className="git-tab-muted">Nothing to commit on this checkout.</span>
              </div>
            )}
            {status && !clean && row && isMerged(row, rowPr) && (
              <div className="git-tab-merged-note git-checkout-pad" data-git-merged-note>
                {mergedWords(rowPr)}. These changes were made after it merged.
              </div>
            )}
            {!embedded && review && sessionId && (
              <div className="git-review-bar git-checkout-pad" data-git-review-bar>
                <span className="git-review-summary" data-review-summary>
                  {review.group.summary}
                </span>
                <span className="git-review-buttons">
                  <Button
                    variant="outlined"
                    size="compact"
                    data-review-comment
                    onClick={() => setCommenting((v) => !v)}
                  >
                    Comment to Claude
                  </Button>
                  <Button
                    variant="filled"
                    size="compact"
                    data-review-good
                    onClick={() => {
                      review.setMarked(true)
                      pushToast?.('Marked as looks good.', {
                        action: { label: 'Undo', onClick: () => review.setMarked(false) }
                      })
                    }}
                  >
                    <Icon name="Check" size={13} />
                    Looks good
                  </Button>
                </span>
                {commenting && (
                  <div className="git-review-compose">
                    <textarea
                      className="git-tab-commit-message"
                      aria-label="Comment to Claude"
                      placeholder="What should Claude change?"
                      rows={3}
                      autoFocus
                      value={commentText}
                      onChange={(e) => setCommentText(e.target.value)}
                    />
                    <span className="git-review-buttons">
                      <Button variant="ghost" size="compact" onClick={() => setCommenting(false)}>
                        Cancel
                      </Button>
                      <Button
                        variant="filled"
                        size="compact"
                        data-review-send
                        disabled={commentBusy || !commentText.trim()}
                        onClick={() => void sendComment()}
                      >
                        {commentBusy ? 'Sending…' : 'Send'}
                      </Button>
                    </span>
                  </div>
                )}
              </div>
            )}
            {status && !clean && (
              <div className="git-changes">
                <div className="git-changes-side">
                  <label className="git-changes-all" hidden={embedded}>
                    <input
                      type="checkbox"
                      checked={changed.every((f) => fullyStaged(f.path))}
                      ref={(el) => {
                        if (el)
                          el.indeterminate =
                            stagedPaths.size > 0 && !changed.every((f) => fullyStaged(f.path))
                      }}
                      disabled={bulkBusy}
                      onChange={() => void bulkStage(!changed.every((f) => fullyStaged(f.path)))}
                    />
                    <span>
                      {stagedPaths.size} of {changed.length} ticked to commit
                    </span>
                  </label>
                  <ul className="git-changes-files">
                    {[...listed, ...(junkOpen ? junk : [])].map((f) => (
                      <li
                        key={f.path}
                        className="git-changes-file"
                        data-selected={f.path === selectedPath || undefined}
                        data-git-file={f.path}
                      >
                        {isSecretPath(f.path) ? (
                          <span
                            className="git-changes-lock"
                            title="Control Room won't change key files"
                            aria-label="Control Room won't change key files"
                            data-git-locked
                          >
                            <Icon name="Lock" size={14} />
                          </span>
                        ) : (
                          <input
                            type="checkbox"
                            aria-label={`Commit ${f.path}`}
                            checked={fullyStaged(f.path)}
                            ref={(el) => {
                              if (el)
                                el.indeterminate =
                                  stagedPaths.has(f.path) && unstagedPaths.has(f.path)
                            }}
                            disabled={busyPaths.has(f.path)}
                            onChange={() => toggleStaged(f.path)}
                          />
                        )}
                        <button
                          type="button"
                          className="git-changes-file-name"
                          title={f.renamedFrom ? `${f.renamedFrom} → ${f.path}` : f.path}
                          onClick={() => setPickedPath({ key: checkoutKey, path: f.path })}
                        >
                          <span
                            className="git-changes-code"
                            data-status={describeStatus(f)}
                            title={describeStatus(f)}
                          >
                            {statusLetter(f)}
                          </span>
                          <span className="git-changes-path">
                            <span className="git-changes-base">{baseName(f.path)}</span>
                            <span className="git-changes-dir">{dirName(f.path)}</span>
                          </span>
                        </button>
                        {!isSecretPath(f.path) && (
                          <span className="git-changes-row-action">
                            <IconButton
                              icon="Undo"
                              label={`Discard changes to ${baseName(f.path)}`}
                              tooltip="Discard"
                              size={28}
                              variant="ghost"
                              data-git-discard-file={f.path}
                              onClick={() => void discard([f])}
                            />
                          </span>
                        )}
                      </li>
                    ))}
                    {junk.length > 0 && (
                      <li>
                        <button
                          type="button"
                          className="git-changes-junk"
                          aria-expanded={junkOpen}
                          data-git-junk
                          onClick={() => setJunkOpen((v) => !v)}
                        >
                          <Icon name={junkOpen ? 'ChevronDown' : 'ChevronRight'} size={14} />
                          {junk.length} tool {junk.length === 1 ? 'file' : 'files'}
                        </button>
                      </li>
                    )}
                  </ul>
                  <div className="git-tab-commit" hidden={embedded}>
                    <textarea
                      ref={commitBox}
                      className="git-tab-commit-message"
                      placeholder="Commit message"
                      aria-label="Commit message"
                      value={message}
                      onChange={(e) => setMessage(e.target.value)}
                      rows={3}
                    />
                    <div className="git-tab-commit-actions">
                      <Button
                        variant="filled"
                        className="git-tab-commit-button"
                        disabled={commitDisabled}
                        onClick={() => void handleCommit()}
                      >
                        {committing
                          ? 'Committing…'
                          : stagedPaths.size === 0
                            ? 'Tick files to commit'
                            : `Commit ${stagedPaths.size} file${stagedPaths.size === 1 ? '' : 's'}`}
                      </Button>
                      {tickedReal.length > 0 && (
                        <Button
                          variant="ghost"
                          data-git-discard-ticked
                          onClick={() => void discard(tickedReal)}
                        >
                          Discard {tickedReal.length}
                        </Button>
                      )}
                    </div>
                    {commitError && <span className="git-tab-error">{commitError}</span>}
                  </div>
                </div>
                <div className="git-changes-diff" data-git-diff>
                  {selectedPath && (
                    <div className="git-diff-head" data-git-diff-head>
                      <span className="git-diff-head-path" title={selectedPath}>
                        {selectedPath}
                      </span>
                      <span className="git-diff-head-actions">
                        {editing ? (
                          <>
                            <Button
                              variant="filled"
                              size="compact"
                              disabled={editing.text === editing.saved}
                              data-git-edit-save
                              onClick={() => void saveEdit()}
                            >
                              Save
                            </Button>
                            <Button
                              variant="ghost"
                              size="compact"
                              data-git-edit-cancel
                              onClick={() => void cancelEdit()}
                            >
                              Cancel
                            </Button>
                          </>
                        ) : (
                          <>
                            {savedNote?.key === checkoutKey && savedNote.path === selectedPath && (
                              <>
                                <span className="git-saved-note" data-git-saved-note>
                                  Saved to the folder · not committed
                                </span>
                                <Button
                                  variant="ghost"
                                  size="compact"
                                  data-git-saved-commit
                                  onClick={() => commitBox.current?.focus()}
                                >
                                  Commit
                                </Button>
                              </>
                            )}
                            {canEdit && (
                              <Button
                                variant="ghost"
                                size="compact"
                                data-git-edit-toggle
                                onClick={() => void startEdit(selectedPath)}
                              >
                                Edit
                              </Button>
                            )}
                            {!selectedSecret && (
                              <Button
                                variant="ghost"
                                size="compact"
                                data-git-discard-selected
                                onClick={() => selectedFile && void discard([selectedFile])}
                              >
                                Discard
                              </Button>
                            )}
                          </>
                        )}
                      </span>
                    </div>
                  )}
                  {editing?.error && (
                    <div className="git-tab-error git-checkout-pad">{editing.error}</div>
                  )}
                  {!selectedPath ? null : selectedSecret ? (
                    <div className="git-tab-muted git-checkout-pad" data-git-locked-note>
                      <Icon name="Lock" size={14} /> Control Room won&apos;t change key files.
                    </div>
                  ) : selectedPath.endsWith('/') ? (
                    <div className="git-tab-muted git-checkout-pad">
                      A folder git does not track yet. Tick it to commit everything inside.
                    </div>
                  ) : editing ? (
                    <div className="git-diff-editor" data-git-editor>
                      <CodeEditor
                        key={`${checkoutKey}|${editing.path}`}
                        path={editing.path}
                        value={editing.text}
                        original={null}
                        onChange={(text) => setEdit((cur) => (cur ? { ...cur, text } : cur))}
                        onSave={() => void saveEdit()}
                        onCancel={() => void cancelEdit()}
                        dirty={editing.text !== editing.saved}
                        fill
                      />
                    </div>
                  ) : (
                    <GitDiffView lines={diffLines} truncated={diff?.truncated} />
                  )}
                </div>
              </div>
            )}
          </section>
        )}

        {!gone && tab === 'commits' && openedCommit && (
          <GitCommitView
            projectId={projectId}
            sessionId={sessionId}
            commit={openedCommit}
            repoUrl={repoUrl}
            onBack={() => setOpenCommit(null)}
            onStep={stepCommit}
          />
        )}
        {!gone && tab === 'commits' && (
          <section
            className="git-tab-log git-checkout-pad"
            hidden={Boolean(openedCommit)}
            ref={logRef}
          >
            <h3 className="git-tab-log-heading">
              Commits on <span className="git-tab-branch">{status?.branch ?? 'this checkout'}</span>
            </h3>
            {logError && <div className="git-tab-error">{logError}</div>}
            {commits.length === 0 && !logLoading && !logError && (
              <div className="git-tab-empty" data-git-no-commits>
                {onDefault
                  ? 'No commits yet.'
                  : row && isMerged(row, rowPr)
                    ? mergedWords(rowPr)
                    : 'No commits on this branch yet'}
              </div>
            )}
            <CommitGroups commits={commits} repoUrl={repoUrl} onOpen={openIt} />
            {logHasMore && (
              <Button
                variant="outlined"
                size="compact"
                className="git-tab-load-more"
                disabled={logLoading}
                onClick={handleLoadMore}
              >
                {logLoading ? 'Loading…' : 'Load more'}
              </Button>
            )}
            {!onDefault && !logLoading && (
              <div className="git-tab-earlier" data-git-earlier>
                <button
                  type="button"
                  className="git-tab-earlier-toggle"
                  aria-expanded={earlierOpen}
                  onClick={showEarlier}
                >
                  Earlier commits already on {defaultName}
                  <span className="git-tab-earlier-action">
                    {' · '}
                    {earlierOpen ? 'Hide' : 'Show'}
                  </span>
                </button>
                {earlierOpen && (
                  <>
                    <CommitGroups commits={earlier} repoUrl={repoUrl} onOpen={openIt} />
                    {earlierMore && (
                      <Button
                        variant="outlined"
                        size="compact"
                        className="git-tab-load-more"
                        disabled={earlierLoading}
                        onClick={() => void loadEarlier(earlier.length)}
                      >
                        {earlierLoading ? 'Loading…' : 'Load more'}
                      </Button>
                    )}
                  </>
                )}
              </div>
            )}
          </section>
        )}
      </div>
      {confirmNode}
    </div>
  )
}

/** The element that scrolls the commit list: the list itself, or the nearest scrolling parent. */
function scrollParent(el: HTMLElement | null): HTMLElement | null {
  for (let n: HTMLElement | null = el; n; n = n.parentElement) {
    const oy = getComputedStyle(n).overflowY
    if ((oy === 'auto' || oy === 'scroll') && n.scrollHeight > n.clientHeight) return n
  }
  return el
}

function CommitGroups({
  commits,
  repoUrl,
  onOpen
}: {
  commits: GitLogCommit[]
  repoUrl: string | null
  onOpen: (sha: string) => void
}): React.JSX.Element {
  return (
    <>
      {groupByDay(commits).map((group) => (
        <div key={group.heading} className="git-tab-day">
          <h4 className="git-tab-day-heading cr-caption">{group.heading}</h4>
          <ul className="git-tab-commit-list">
            {group.items.map((commit) => (
              <CommitRow key={commit.sha} commit={commit} repoUrl={repoUrl} onOpen={onOpen} />
            ))}
          </ul>
        </div>
      ))}
    </>
  )
}

function CommitRow({
  commit,
  repoUrl,
  onOpen
}: {
  commit: GitLogCommit
  repoUrl: string | null
  onOpen: (sha: string) => void
}): React.JSX.Element {
  const parsed = parseCommitSubject(commit.subject)
  const name = commit.authorName || 'Unknown'
  return (
    <li
      className="git-tab-commit-row-item git-tab-commit-row-open"
      data-commit-prefix={parsed.type ?? undefined}
      data-git-commit={commit.sha}
      tabIndex={0}
      onClick={(e) => {
        if (!(e.target as HTMLElement).closest('button, a')) onOpen(commit.sha)
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && e.target === e.currentTarget) onOpen(commit.sha)
      }}
    >
      <span
        className="git-tab-avatar"
        style={{ '--avatar-colour': avatarColour(name) } as React.CSSProperties}
        title={name}
        aria-label={name}
      >
        {initials(name)}
      </span>
      {parsed.type && (
        <span className="git-tab-tag cr-tag">
          {parsed.type}
          {parsed.scope ? `(${parsed.scope})` : ''}
        </span>
      )}
      <span className="git-tab-commit-subject" title={commit.subject}>
        {parsed.message}
      </span>
      {parsed.pr !== null &&
        (repoUrl ? (
          <PrChip
            pr={{ number: parsed.pr, url: `${repoUrl}/pull/${parsed.pr}`, state: null }}
            size={20}
          />
        ) : (
          <span className="git-tab-pill cr-tag">#{parsed.pr}</span>
        ))}
      <span className="git-tab-commit-hash">
        <span className="git-tab-commit-sha">{commit.sha.slice(0, 7)}</span>
        <CopyButton text={commit.sha} label="Copy commit hash" />
      </span>
      <span className="git-tab-commit-date">{age(commit.authoredAt)}</span>
    </li>
  )
}

/** git's one-letter code for a changed file: M, A, D, R, U, or ? for untracked. */
function statusLetter(file: GitStatusFile): string {
  const code = (file.staged ? file.index : file.worktree) || 'M'
  return code === '?' ? 'U' : code
}

/** A folder (git lists an untracked one with a trailing slash) keeps its slash. */
function baseName(path: string): string {
  const folder = path.endsWith('/')
  const bare = folder ? path.slice(0, -1) : path
  return bare.slice(bare.lastIndexOf('/') + 1) + (folder ? '/' : '')
}

function dirName(path: string): string {
  const bare = path.endsWith('/') ? path.slice(0, -1) : path
  const i = bare.lastIndexOf('/')
  return i > 0 ? bare.slice(0, i) : ''
}
