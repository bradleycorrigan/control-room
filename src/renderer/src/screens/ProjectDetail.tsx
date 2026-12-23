import { useEffect, useState } from 'react'
import type { LiveSession, Project, SessionRecord } from '../../../main/store/types'
import {
  Button,
  Disclosure,
  Input,
  Row,
  SegmentedControl,
  Switch,
  useConfirm
} from '../components/primitives'
import GitTab from './tabs/GitTab'
import MainTab from './tabs/MainTab'
import { BranchGraph, type CheckoutPick } from './tabs/GitBranches'
import ProjectSidebar, { type ProjectPane } from './ProjectSidebar'
import { useProjectBranches } from '../state/useProjectBranches'
import { useStoredState } from '../state/useStoredState'
import FilesTab from './tabs/FilesTab'
import SkillsTab from './tabs/SkillsTab'
import RulesTab from './tabs/RulesTab'
import HistoryPanel from './HistoryPanel'
import { buildWorktreeSteps, type WorktreeStep } from '../lib/worktreeSteps'
import HomeScreen from './HomeScreen'
import { useDevContainer } from '../state/useDevContainer'
import { SessionCard } from './SessionsScreen'
import WorktreeCleanupDialog from '../components/WorktreeCleanupDialog'
import WorktreeOverlay from '../components/WorktreeOverlay'
import WorktreeCard from '../components/WorktreeCard'
import { groupOf, type WorktreeGroup } from '../lib/worktreeGroup'
import '../components/session-card.css'
import { useWorktreeChoice } from '../state/useWorktreeChoice'
import { useHomeDir } from '../state/useHomeDir'
import { useTicketKeys } from '../state/useTicketKeys'
import { formatHomePath } from '../lib/format-path'
import { relativeTime } from '../lib/format-time'
import {
  getMainStatus,
  openProjectInIde,
  getProjectDefaultBranch,
  revealProjectInFinder,
  undoWorktreeTidy,
  wrapUpWorktree,
  getWorktreeDetail
} from '../api-projects'
import ProjectOverviewHeader from '../components/ProjectOverviewHeader'
import ProjectNotes from '../components/ProjectNotes'
import { useWorktreeSizes } from '../state/useWorktreeSizes'
import {
  createSession,
  getGitStatus,
  listRules,
  listSkills,
  listAllWorktrees,
  adoptWorktree,
  removeWorktree,
  resumeSession,
  listSessionRecordsForProject,
  updateWorktreeDefaults,
  listWorktreePullRequests,
  type ProjectWorktree,
  type WorktreePullRequest,
  type WorktreeDefaultsPatch
} from '../api'
import type { PushToast } from '../state/useToasts'
import type { ReviewQueue } from '../state/useReviewQueue'

function isLive(status: LiveSession['status']): boolean {
  return status !== 'stopped' && status !== 'missing'
}

interface Props {
  project: Project
  sessions: LiveSession[]
  onBack: () => void
  onSessionsChanged: () => void
  onProjectsChanged: () => void
  onOpenSession: (liveKey: string, background?: boolean) => void
  pushToast: PushToast
  // Dev shot harness only: lets `npm run shot` land directly on a tab other
  // than the default (e.g. `project-detail-git`, `project-detail-files`).
  initialTab?: string
  // Dev shot harness only: lands the Overview tab's History section on CLI.
  initialHistoryTab?: 'recent' | 'cli'
  /** Opens a Jira ticket in the side panel, as a session header's ticket pill does. */
  onOpenTicket?: (key: string, list?: string[]) => void
  /** Opens the New session sheet with this project chosen. */
  onNewSession?: (projectId: string) => void
  /** The finished-with-changes sessions across projects: this project's become "To review". */
  reviewQueue?: ReviewQueue
  /** Asks the page to show one branch; a new `n` asks again. */
  branchRequest?: { projectId: string; sessionId: string; n: number } | null
}

// What the shot harness and the Overview's links call a pane.
function toPane(id: string | undefined): ProjectPane {
  if (id === 'git') return 'branch'
  return ['main', 'overview', 'files', 'skills', 'rules', 'branch', 'graph'].includes(id ?? '')
    ? (id as ProjectPane)
    : 'overview'
}

/** A worktree by its folder, not its whole path. */
const folderName = (path: string): string => path.replace(/\/+$/, '').split('/').pop() ?? path

export default function ProjectDetail({
  project,
  sessions,
  onBack,
  onSessionsChanged,
  onProjectsChanged,
  onOpenSession,
  pushToast,
  onOpenTicket,
  onNewSession,
  initialTab,
  initialHistoryTab,
  reviewQueue,
  branchRequest
}: Props): React.JSX.Element {
  // What the page shows, and which branch when it shows one: both remembered
  // per project.
  const [storedPane, setStoredPane] = useStoredState<ProjectPane>(
    `cr:project-pane:${project.id}`,
    'overview'
  )
  const [storedPick, setStoredPick] = useStoredState<string>(
    `cr:project-branch:${project.id}`,
    'project'
  )
  const [pane, setPaneState] = useState<ProjectPane>(initialTab ? toPane(initialTab) : storedPane)
  const setPane = (next: ProjectPane): void => {
    setPaneState(next)
    setStoredPane(next)
  }
  // Only used by the dev shot harness: when a caller re-renders this screen
  // with a different `initialTab` for the same project, follow it. Adjusted
  // during render (React's own pattern for state derived from a changed
  // prop) so it never causes an extra commit.
  const [prevInitialTab, setPrevInitialTab] = useState(initialTab)
  if (initialTab !== prevInitialTab) {
    setPrevInitialTab(initialTab)
    setPaneState(toPane(initialTab))
  }
  // "See changes" from elsewhere: show that branch. Adjusted during render, like initialTab.
  const [seenRequest, setSeenRequest] = useState<number | null>(null)
  if (branchRequest && branchRequest.projectId === project.id && branchRequest.n !== seenRequest) {
    setSeenRequest(branchRequest.n)
    setPaneState('branch')
    setStoredPane('branch')
    setStoredPick(branchRequest.sessionId)
  }
  const pick: CheckoutPick =
    storedPick === 'project' ? { kind: 'project' } : { kind: 'session', id: storedPick }
  const setPick = (next: CheckoutPick): void =>
    setStoredPick(next.kind === 'project' ? 'project' : next.id)

  const { branches, prs, cleaning, cleanUp, refreshPrs, confirmNode } = useProjectBranches(
    project.id,
    {
      pushToast,
      onSessionsChanged,
      onSeeChanges: (id) => {
        setPaneState('branch')
        setStoredPane('branch')
        setStoredPick(id)
      },
      // A branch you just cleaned up is no longer a page to show.
      onCleaned: (id) => {
        if (pick.kind === 'session' && pick.id === id) setPick({ kind: 'project' })
      }
    }
  )
  // A remembered branch that is gone falls back to the project's own checkout.
  const pickGone =
    pick.kind === 'session' && branches !== null && !branches.some((b) => b.sessionId === pick.id)
  const shownPick: CheckoutPick = pickGone ? { kind: 'project' } : pick

  // Counts for the sidebar rows and the default branch's words, read again
  // whenever the page changes, since adding a rule or moving main changes them.
  const [counts, setCounts] = useState<{ skills: number | null; rules: number | null }>({
    skills: null,
    rules: null
  })
  const [mainRead, setMainRead] = useState<{
    words: string
    state: 'ok' | 'behind' | 'changed'
  } | null>(null)
  const [projectChanged, setProjectChanged] = useState<number | null>(null)
  const readMain = (): void => {
    void getMainStatus(project.id)
      .then((m) => setMainRead(m ? { words: m.words, state: m.state } : null))
      .catch(() => undefined)
  }
  useEffect(() => {
    let cancelled = false
    void Promise.all([
      listSkills(project.id).catch(() => null),
      listRules(project.id).catch(() => null)
    ]).then(([skills, rules]) => {
      if (!cancelled) setCounts({ skills: skills?.length ?? null, rules: rules?.length ?? null })
    })
    void getGitStatus(project.id)
      .then((r) => {
        if (!cancelled) setProjectChanged(r ? r.files.length : null)
      })
      .catch(() => undefined)
    readMain()
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project.id, pane])

  // Finished sessions with changes and no pull request, not marked "Looks good".
  const toReview = (reviewQueue?.groups ?? []).filter(
    (g) => g.projectId === project.id && !reviewQueue!.isMarked(g)
  )
  const reviewHere = shownPick.kind === 'session' ? shownPick.id : null
  const reviewGroup = toReview.find((g) => g.sessionId === reviewHere)
  const [now] = useState(() => Date.now())
  const openBranchSession = (id: string): void => onOpenSession(`record:${id}`)

  return (
    <div className="project-detail" data-pane={pane}>
      {confirmNode}
      <ProjectSidebar
        projectName={project.name}
        pane={pane}
        onPane={setPane}
        onBack={onBack}
        counts={counts}
        mainWords={mainRead?.words ?? null}
        mainState={mainRead?.state ?? null}
        branches={branches}
        prs={prs}
        pick={shownPick}
        onPick={setPick}
        projectChanged={projectChanged}
        onOpenSession={openBranchSession}
        onCleanUp={(id) => void cleanUp(id)}
        toReview={toReview}
      />

      <div className="project-detail-pane">
        {pane === 'overview' && (
          <div className="project-detail-body project-detail-scroll">
            <OverviewTab
              project={project}
              sessions={sessions}
              onSessionsChanged={onSessionsChanged}
              onProjectsChanged={onProjectsChanged}
              onOpenSession={onOpenSession}
              pushToast={pushToast}
              onOpenTicket={onOpenTicket}
              initialHistoryTab={initialHistoryTab}
            />
          </div>
        )}
        {pane === 'main' && (
          <MainTab
            projectId={project.id}
            pushToast={pushToast}
            onOpenSession={openBranchSession}
            onChanged={readMain}
            onStartSession={onNewSession ? () => onNewSession(project.id) : undefined}
          />
        )}
        {pane === 'branch' && (
          <GitTab
            key={shownPick.kind === 'project' ? 'project' : shownPick.id}
            projectId={project.id}
            sessionId={shownPick.kind === 'session' ? shownPick.id : undefined}
            branches={branches}
            prs={prs}
            cleaning={cleaning}
            onCleanUp={(id) => void cleanUp(id)}
            pushToast={pushToast}
            onOpenSession={openBranchSession}
            onPrChanged={refreshPrs}
            review={
              reviewGroup
                ? {
                    group: reviewGroup,
                    setMarked: (m) => reviewQueue?.setMarked(reviewGroup, m)
                  }
                : undefined
            }
          />
        )}
        {pane === 'graph' && (
          <div className="project-detail-scroll project-detail-graph">
            <BranchGraph
              branches={branches}
              prs={prs}
              now={now}
              onPick={(id) => {
                setPick({ kind: 'session', id })
                setPane('branch')
              }}
            />
          </div>
        )}
        {pane === 'files' && (
          <FilesTab
            projectId={project.id}
            onCommit={() => {
              setPaneState('branch')
              setStoredPane('branch')
              setStoredPick('project')
            }}
          />
        )}
        {pane === 'skills' && <SkillsTab projectId={project.id} pushToast={pushToast} />}
        {pane === 'rules' && <RulesTab projectId={project.id} pushToast={pushToast} />}
      </div>
    </div>
  )
}

function OverviewTab({
  project,
  sessions,
  onSessionsChanged,
  onProjectsChanged,
  onOpenSession,
  pushToast,
  onOpenTicket,
  initialHistoryTab
}: {
  project: Project
  sessions: LiveSession[]
  onSessionsChanged: () => void
  onProjectsChanged: () => void
  onOpenSession: (liveKey: string, background?: boolean) => void
  pushToast: PushToast
  onOpenTicket?: (key: string, list?: string[]) => void
  initialHistoryTab?: 'recent' | 'cli'
}): React.JSX.Element {
  const worktreeHomeDir = useHomeDir()
  const [confirmNode, confirm] = useConfirm()
  const [worktreeMode] = useWorktreeChoice()
  const [busy, setBusy] = useState(false)
  // Every worktree on disk but the main checkout: the ones with a session
  // and the ones without. Listing only the unattached ones said "None yet"
  // to someone with two dozen.
  const [worktrees, setWorktrees] = useState<ProjectWorktree[]>([])
  const [records, setRecords] = useState<SessionRecord[]>([])
  const [worktreesOpen, setWorktreesOpen] = useState(false)
  const [cleanupOpen, setCleanupOpen] = useState(false)
  // The worktree whose overlay is open, by path.
  const [openWorktree, setOpenWorktree] = useState<string | null>(null)

  // What each worktree is attached to beyond its session: the branch's pull
  // request, and the Jira ticket it's for. Both load after the cards.
  const [worktreePrs, setWorktreePrs] = useState<Record<string, WorktreePullRequest>>({})
  const [prsLoaded, setPrsLoaded] = useState(false)
  const ticketKey = useTicketKeys()

  const refreshWorktrees = (): void => {
    listAllWorktrees(project.id).then((all) => setWorktrees(all.filter((w) => !w.isMainCheckout)))
    void listWorktreePullRequests(project.id).then((prs) => {
      setWorktreePrs(prs)
      setPrsLoaded(true)
    })
  }

  // The Claude running in a worktree: its own session's, else any alive one
  // whose folder is inside it. "Mark as done" leaves Claude at its prompt, so
  // matching only by the open record called those "no session" and offered
  // Start agent beside a Claude that was still there.
  const claudeIn = (w: ProjectWorktree): LiveSession | undefined => {
    const own = w.sessionId ? sessions.find((s) => s.record?.id === w.sessionId) : undefined
    if (own && isLive(own.status)) return own
    const root = w.path.replace(/\/+$/, '')
    return sessions.find((s) => {
      if (!s.alive || s.status === 'shell' || !isLive(s.status)) return false
      const at = (s.record?.worktreePath ?? s.cwd).replace(/\/+$/, '')
      return at === root || at.startsWith(root + '/')
    })
  }

  // The ticket a worktree is for: the one its session is linked to, else a
  // key from one of your Jira projects in its branch or session title.
  const ticketFor = (w: ProjectWorktree, branch: string | null): string | null => {
    const recordId = w.sessionId ?? w.doneSession?.id
    const record = recordId ? records.find((r) => r.id === recordId) : undefined
    return ticketKey(record) ?? ticketKey({ id: '', branch })
  } // Every worktree's ticket, in card order, so J/K steps through them.
  const worktreeTickets = [
    ...new Set(
      worktrees
        .map((w) => ticketFor(w, w.branch?.replace(/^refs\/heads\//, '') ?? null))
        .filter((k): k is string => k !== null)
    )
  ]

  // History reads this list, so anything that changes a record has to call it.
  // It used to be loaded once per project and never again: `onRecordsChanged`
  // was wired to the app's live-session refresh, which reloads running
  // sessions and knows nothing about `archivedAt`. Marking a session done
  // therefore left its row sitting under Active until you navigated away from
  // the project and back — including when you marked it from History itself.
  const refreshRecords = (): void => {
    void listSessionRecordsForProject(project.id).then(setRecords)
  }

  useEffect(() => {
    refreshWorktrees()
    refreshRecords()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project.id])

  const [defaultBranch, setDefaultBranch] = useState<string | null | undefined>(undefined)
  useEffect(() => {
    let cancelled = false
    void getProjectDefaultBranch(project.id)
      .then((b) => {
        if (!cancelled) setDefaultBranch(b)
      })
      .catch(() => {
        if (!cancelled) setDefaultBranch(null)
      })
    return () => {
      cancelled = true
    }
  }, [project.id])

  // Disk size per worktree, measured once the list is open and its cards exist.
  const worktreeSizes = useWorktreeSizes(
    project.id,
    worktrees.map((w) => w.path),
    worktreesOpen
  )

  // Only the empty path remains here — the composer above owns the rest.
  // "Quick empty session" is the one creation that has no prompt to type.
  // It follows the Settings default for dev containers; the composer above
  // has the button for the other choice.
  const devContainer = useDevContainer(project.id)
  const startEmpty = async (): Promise<void> => {
    setBusy(true)
    try {
      const result = await createSession({
        creationId: crypto.randomUUID(),
        projectId: project.id,
        basedOn: worktreeMode ? 'new' : undefined,
        investigate: !worktreeMode,
        devContainer: devContainer.available && devContainer.byDefault
      })
      if (result.ok) {
        onSessionsChanged()
        listSessionRecordsForProject(project.id).then(setRecords)
      } else {
        pushToast(result.error ?? 'Couldn’t start the session.')
      }
    } catch {
      pushToast('Couldn’t start the session.')
    } finally {
      setBusy(false)
    }
  }

  const handleStartEmpty = (): void => {
    if (busy) return
    void startEmpty()
  }

  const handleAdopt = async (path: string): Promise<void> => {
    try {
      const record = await adoptWorktree(project.id, path)
      if (!record) {
        pushToast(`Couldn’t adopt ${folderName(path)}`)
        return
      }
      refreshWorktrees()
      onSessionsChanged()
    } catch {
      pushToast(`Couldn’t adopt ${folderName(path)}`)
    }
  }

  // What removing a worktree throws away, for the confirm dialog: nothing,
  // or "3 uncommitted changes". Read fresh, since the card's flag can be old.
  const changesLost = async (w: ProjectWorktree): Promise<number> => {
    if (!w.dirty) return 0
    const detail = await getWorktreeDetail(project.id, w.path).catch(() => null)
    return detail?.changeCount ?? 1
  }
  const lossLine = (n: number): string =>
    n === 0 ? '' : ` ${n === 1 ? '1 uncommitted change' : `${n} uncommitted changes`} will be lost.`

  // A session that ran here and can start again: its own open record, or the
  // one marked done. Needs Claude's id to resume from.
  const resumableRecord = (w: ProjectWorktree): SessionRecord | undefined => {
    const id = w.sessionId ?? w.doneSession?.id
    const record = id ? records.find((r) => r.id === id) : undefined
    return record?.claudeSessionId && !record.deletedAt ? record : undefined
  }

  const handleResume = async (record: SessionRecord): Promise<void> => {
    const result = await resumeSession(record.id).catch(() => null)
    if (!result?.ok) {
      pushToast(result?.error ?? `Couldn’t resume ${record.title}.`)
      return
    }
    pushToast(`Resumed: ${record.title}`)
    refreshWorktrees()
    refreshRecords()
    onSessionsChanged()
  }

  const handleRemoveWorktree = async (w: ProjectWorktree, sessionTitle?: string): Promise<void> => {
    const path = w.path
    const lost = await changesLost(w)
    const confirmed = await confirm({
      title: 'Remove this worktree?',
      body: `${path} will be deleted from disk.${lossLine(lost)}${
        sessionTitle
          ? ` Its session, ${sessionTitle}, can't be resumed after this and moves to Ended in History.`
          : ''
      } The branch stays.`,
      confirmLabel: 'Remove worktree',
      danger: true
    })
    if (!confirmed) return
    try {
      const res = await removeWorktree(project.id, path)
      if (!res.ok) pushToast(res.error ?? `Couldn’t remove ${folderName(path)}`)
      refreshWorktrees()
      refreshRecords()
      onSessionsChanged()
    } catch {
      pushToast(`Couldn’t remove ${folderName(path)}`)
    }
  }

  const handleWrapUp = async (
    w: ProjectWorktree,
    prNumber: number,
    sessionTitle?: string
  ): Promise<void> => {
    const path = w.path
    const lost = await changesLost(w)
    const confirmed = await confirm({
      title: 'Wrap up this worktree?',
      body: `Pull request #${prNumber} is merged. ${
        sessionTitle
          ? `The agent in ${sessionTitle} stops and the session moves to Ended in History. `
          : ''
      }${path} is deleted from disk and its branch is deleted locally.${lossLine(lost)} GitHub keeps everything that was pushed.`,
      confirmLabel: 'Wrap up',
      danger: true
    })
    if (!confirmed) return
    try {
      const res = await wrapUpWorktree(project.id, path, lost > 0)
      if (!res.ok) {
        pushToast(res.error ?? `Couldn’t wrap up ${folderName(path)}`)
        return
      }
      pushToast(
        res.branchDeleted
          ? `Wrapped up #${prNumber}. Worktree and branch deleted.`
          : `Wrapped up #${prNumber}. Worktree deleted. ${res.note ?? 'The branch was kept.'}`
      )
      refreshWorktrees()
      refreshRecords()
      onSessionsChanged()
    } catch {
      pushToast(`Couldn’t wrap up ${folderName(path)}`)
    }
  }

  const projectSessions = sessions.filter((s) => s.record?.projectId === project.id)
  // Archived records drop off the board without anything being stopped — that
  // is what the tile menu's "Remove from Active" does, and what History's
  // "Add to Active" undoes. Liveness alone decided this before, so the board
  // was a readout rather than something you could arrange.
  const activeSessions = projectSessions.filter((s) => isLive(s.status) && !s.record?.archivedAt)

  // The latest thing that happened here: an agent finishing a turn, or a
  // session starting.
  const lastActivityAt = [
    ...projectSessions.map((s) => s.activityAt),
    ...records.map((r) => r.createdAt)
  ].reduce<number | null>(
    (latest, t) => (t !== null && (latest === null || t > latest) ? t : latest),
    null
  )

  const findLiveKey = (recordId: string): string | null =>
    sessions.find((s) => s.record?.id === recordId)?.key ?? null

  return (
    <div className="overview-tab">
      <ProjectOverviewHeader
        defaultBranch={defaultBranch}
        openPrs={
          prsLoaded
            ? Object.values(worktreePrs).filter((p) => p.state === 'OPEN').length
            : undefined
        }
        running={
          projectSessions.filter((s) => s.alive && s.status !== 'shell' && isLive(s.status)).length
        }
        lastActivityAt={lastActivityAt}
        path={formatHomePath(project.repoPath, worktreeHomeDir)}
        onCopyPath={() => {
          void navigator.clipboard
            .writeText(project.repoPath)
            .then(() => pushToast('Copied'))
            .catch(() => pushToast('Couldn’t copy the path'))
        }}
        onReveal={() => {
          void revealProjectInFinder(project.id).then((error) => {
            if (error) pushToast(error)
          })
        }}
        onOpenInEditor={() => {
          void openProjectInIde(project.id).then((r) => {
            if (!r.ok) pushToast(r.error ?? 'Couldn’t open the editor.')
          })
        }}
      />

      {/* The same composer as Home and the New session sheet, locked to this
          project. This screen had its own, which meant starting a session from
          a project page silently gave you the default model, no plan mode, no
          thinking level and no attachments — four controls that simply did not
          exist here. "Start empty" went with it: the Quick empty session tile
          below already does exactly that. */}
      <HomeScreen
        variant="sheet"
        initialProjectId={project.id}
        lockProject
        onSessionCreated={(record) => {
          onSessionsChanged()
          onOpenSession(`record:${record.id}`)
        }}
      />

      <section className="overview-section">
        <h3 className="overview-section-header">Active</h3>
        {activeSessions.length === 0 ? (
          <div className="cr-active-grid">
            <QuickEmptyTile onClick={handleStartEmpty} disabled={busy} />
          </div>
        ) : (
          <div className="cr-active-grid">
            {activeSessions.map((session) => (
              <SessionCard
                key={session.key}
                session={session}
                onOpen={(background) => onOpenSession(session.key, background)}
                onChanged={() => {
                  onSessionsChanged()
                  refreshRecords()
                }}
                pushToast={pushToast}
              />
            ))}
            <QuickEmptyTile onClick={handleStartEmpty} disabled={busy} />
          </div>
        )}
      </section>

      {confirmNode}

      <ProjectNotes
        projectId={project.id}
        notes={project.notes ?? ''}
        pinnedLinks={project.pinnedLinks ?? []}
        onChanged={onProjectsChanged}
        pushToast={pushToast}
      />

      <section className="overview-section">
        {(() => {
          // Every worktree with what it needs to judge it, worked out once.
          const cards = worktrees.map((w) => {
            const branch = w.branch?.replace(/^refs\/heads\//, '') ?? null
            const pr = branch ? worktreePrs[branch] : undefined
            const claude = claudeIn(w)
            const sessionRecord = w.sessionId
              ? records.find((r) => r.id === w.sessionId)
              : undefined
            const sessionTitle =
              claude?.record?.title ?? sessionRecord?.title ?? w.doneSession?.title ?? null
            return { w, branch, pr, claude, sessionTitle, group: groupOf(w, pr, claude) }
          })
          const counts = {
            ready: cards.filter((c) => c.group === 'ready').length,
            inUse: cards.filter((c) => c.group === 'inUse').length,
            idle: cards.filter((c) => c.group === 'idle').length
          }
          const GROUPS: { id: WorktreeGroup; label: string }[] = [
            { id: 'ready', label: 'Ready to remove' },
            { id: 'inUse', label: 'Claude running' },
            { id: 'idle', label: 'Idle' }
          ]
          const plural = (n: number): string => `${n} worktree${n === 1 ? '' : 's'}`
          return (
            <Disclosure
              label="Worktrees"
              hint={
                worktrees.length === 0
                  ? 'None yet: a session makes one when you start it on a new worktree'
                  : counts.ready > 0
                    ? `${plural(worktrees.length)}, ${counts.ready} ready to remove`
                    : plural(worktrees.length)
              }
              open={worktreesOpen}
              onToggle={setWorktreesOpen}
            >
              <Row justify="flex-start" className="overview-worktrees-actions">
                <Button variant="outlined" size="compact" onClick={() => setCleanupOpen(true)}>
                  Clean up worktrees
                </Button>
              </Row>
              {GROUPS.filter((g) => counts[g.id] > 0).map((g) => (
                <div key={g.id} className="cr-worktree-group">
                  <div className="cr-worktree-group-head">
                    <span className="cr-worktree-group-label cr-caption">{g.label}</span>
                    <span className="cr-worktree-group-count">{counts[g.id]}</span>
                    {g.id === 'ready' && counts.ready > 1 && (
                      <Button
                        variant="ghost"
                        size="compact"
                        className="cr-worktree-group-action"
                        onClick={() => setCleanupOpen(true)}
                      >
                        Review and remove {counts.ready}
                      </Button>
                    )}
                  </div>
                  <div className="cr-worktree-grid">
                    {cards
                      .filter((c) => c.group === g.id)
                      .map(({ w, branch, pr, claude, sessionTitle }) => (
                        <WorktreeCard
                          key={w.path}
                          worktree={w}
                          branch={branch}
                          sessionTitle={sessionTitle}
                          claude={claude}
                          pr={pr}
                          sizeKb={worktreeSizes[w.path]}
                          ticket={ticketFor(w, branch)}
                          onOpen={() => setOpenWorktree(w.path)}
                          onOpenTicket={
                            onOpenTicket ? (key) => onOpenTicket(key, worktreeTickets) : undefined
                          }
                          onOpenSession={(key) => onOpenSession(key)}
                          onStartAgent={() => handleAdopt(w.path)}
                          onResume={(() => {
                            const r = resumableRecord(w)
                            return r ? () => void handleResume(r) : undefined
                          })()}
                          onRemove={() => handleRemoveWorktree(w, sessionTitle ?? undefined)}
                          onWrapUp={(n) => handleWrapUp(w, n, sessionTitle ?? undefined)}
                        />
                      ))}
                  </div>
                </div>
              ))}
            </Disclosure>
          )
        })()}
      </section>

      {(() => {
        const w = worktrees.find((x) => x.path === openWorktree)
        if (!w) return null
        const branch = w.branch?.replace(/^refs\/heads\//, '') ?? null
        // The same Claude the card shows, so the overlay never offers Start
        // agent beside one that's still running.
        const liveSession =
          claudeIn(w) ??
          (w.sessionId ? sessions.find((s) => s.record?.id === w.sessionId) : undefined)
        const running = liveSession !== undefined && isLive(liveSession.status)
        const busyHere =
          liveSession?.status === 'working' || liveSession?.status === 'needs_attention'
        const resumable = resumableRecord(w)
        const pastTitle = w.sessionId
          ? records.find((r) => r.id === w.sessionId)?.title
          : w.doneSession?.title
        const wrapPr = branch ? worktreePrs[branch] : undefined
        const close = (): void => setOpenWorktree(null)
        return (
          <WorktreeOverlay
            projectId={project.id}
            worktree={w}
            displayPath={formatHomePath(w.path, worktreeHomeDir)}
            branch={branch}
            liveSession={liveSession}
            sessionTitle={liveSession ? undefined : pastTitle}
            pr={branch ? worktreePrs[branch] : undefined}
            ticket={ticketFor(w, branch)}
            onOpenSession={
              liveSession
                ? () => {
                    close()
                    onOpenSession(liveSession.key)
                  }
                : undefined
            }
            onResume={
              running || !resumable
                ? undefined
                : () => {
                    close()
                    void handleResume(resumable)
                  }
            }
            onStartAgent={
              w.sessionId || running || resumable
                ? undefined
                : () => {
                    close()
                    void handleAdopt(w.path)
                  }
            }
            // One way to remove it: Wrap up once the PR is merged (it also
            // deletes the local branch), Remove otherwise. Neither while
            // Claude is busy in it.
            onRemove={
              busyHere || wrapPr?.state === 'MERGED'
                ? undefined
                : () => {
                    close()
                    void handleRemoveWorktree(w, liveSession?.record?.title ?? pastTitle)
                  }
            }
            onWrapUp={
              !busyHere && wrapPr?.state === 'MERGED'
                ? () => {
                    close()
                    void handleWrapUp(w, wrapPr.number, liveSession?.record?.title ?? pastTitle)
                  }
                : undefined
            }
            onOpenTicket={
              onOpenTicket
                ? (key) => {
                    close()
                    onOpenTicket(key, worktreeTickets)
                  }
                : undefined
            }
            pushToast={pushToast}
            onClose={close}
          />
        )
      })()}

      {cleanupOpen && (
        <WorktreeCleanupDialog
          projectId={project.id}
          projectName={project.name}
          onClose={() => setCleanupOpen(false)}
          onCleaned={refreshWorktrees}
          pushToast={pushToast}
          onOpenSession={(key) => onOpenSession(key)}
        />
      )}

      <WorktreeSettingsSection
        project={project}
        onProjectsChanged={onProjectsChanged}
        pushToast={pushToast}
        onWorktreesRestored={() => {
          refreshWorktrees()
          refreshRecords()
          onSessionsChanged()
        }}
      />

      <HistoryPanel
        projectId={project.id}
        records={records}
        findLiveKey={findLiveKey}
        isRunning={(recordId) =>
          sessions.some((s) => s.record?.id === recordId && isLive(s.status))
        }
        liveOf={(recordId) => sessions.find((s) => s.record?.id === recordId)}
        onOpenTicket={onOpenTicket}
        onOpenSession={onOpenSession}
        pushToast={pushToast}
        onRecordsChanged={() => {
          onSessionsChanged()
          refreshRecords()
        }}
        initialTab={initialHistoryTab}
      />
    </div>
  )
}

// Plan 4 Part 7.2 — per-project worktree settings (base branch, fetch
// before create, post-checkout/pre-delete commands, sparse checkout,
// ignored-file carry mode). Same collapsible-section shape as WORKTREES
// above; the fields themselves follow SettingsScreen's label/input/action
// pattern rather than inventing a new one.
function WorktreeSettingsSection({
  project,
  onProjectsChanged,
  onWorktreesRestored,
  pushToast
}: {
  project: Project
  onProjectsChanged: () => void
  onWorktreesRestored: () => void
  pushToast: PushToast
}): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const [baseBranch, setBaseBranch] = useState(project.worktreeBaseBranch ?? '')
  const [fetchBeforeCreate, setFetchBeforeCreate] = useState(
    project.worktreeFetchBeforeCreate ?? true
  )
  const [postCheckoutCommand, setPostCheckoutCommand] = useState(project.setupCommand ?? '')
  const [preDeleteCommand, setPreDeleteCommand] = useState(project.worktreePreDeleteCommand ?? '')
  const [sparseDirectories, setSparseDirectories] = useState(
    (project.worktreeSparseDirectories ?? []).join('\n')
  )
  const [ignoredFilesMode, setIgnoredFilesMode] = useState<'symlink' | 'copy' | 'none'>(
    project.ignoredFilesMode ?? 'symlink'
  )
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [advancedOpen, setAdvancedOpen] = useState(false)

  // Follow the project prop when it changes underneath this section (e.g.
  // switching projects, or a save landing) rather than fighting a stale
  // local draft.
  const [syncedProjectId, setSyncedProjectId] = useState(project.id)
  if (project.id !== syncedProjectId) {
    setSyncedProjectId(project.id)
    setBaseBranch(project.worktreeBaseBranch ?? '')
    setFetchBeforeCreate(project.worktreeFetchBeforeCreate ?? true)
    setPostCheckoutCommand(project.setupCommand ?? '')
    setPreDeleteCommand(project.worktreePreDeleteCommand ?? '')
    setSparseDirectories((project.worktreeSparseDirectories ?? []).join('\n'))
    setIgnoredFilesMode(project.ignoredFilesMode ?? 'symlink')
  }

  const handleSave = async (): Promise<void> => {
    setBusy(true)
    setError(null)
    const patch: WorktreeDefaultsPatch = {
      baseBranch: baseBranch.trim(),
      fetchBeforeCreate,
      postCheckoutCommand,
      preDeleteCommand: preDeleteCommand.trim(),
      sparseDirectories: sparseDirectories
        .split(/[\n,]/)
        .map((d) => d.trim())
        .filter(Boolean),
      ignoredFilesMode
    }
    try {
      const result = await updateWorktreeDefaults(project.id, patch)
      if (!result.ok) {
        setError(result.error ?? 'failed to save worktree settings')
        return
      }
      pushToast('Worktree settings saved.')
      onProjectsChanged()
    } catch {
      setError('failed to save worktree settings')
    } finally {
      setBusy(false)
    }
  }

  const handleAutoTidy = async (on: boolean): Promise<void> => {
    const result = await updateWorktreeDefaults(project.id, { autoTidyMerged: on })
    if (!result.ok) {
      setError(result.error ?? 'failed to save worktree settings')
      return
    }
    setError(null)
    onProjectsChanged()
    pushToast(on ? 'Merged worktrees will be tidied after 7 days.' : 'Auto-tidy is off.')
  }

  // Tidy keeps the removals for 24 hours so they can be undone from here too,
  // once the toast that offered it is gone.
  const [tidyNow] = useState(() => Date.now())
  const undoable =
    project.tidyUndo && tidyNow - project.tidyUndo.at < 24 * 60 * 60 * 1000
      ? project.tidyUndo
      : null
  const handleUndo = async (): Promise<void> => {
    const r = await undoWorktreeTidy(project.id)
    pushToast(
      r.failed > 0
        ? `Restored ${r.restored}, ${r.failed} could not be restored`
        : `Restored ${r.restored} worktree${r.restored === 1 ? '' : 's'}`
    )
    onProjectsChanged()
    onWorktreesRestored()
  }

  return (
    <section className="overview-section">
      <Disclosure
        label="Worktree settings"
        hint="Used when a session starts on a new worktree"
        open={open}
        onToggle={setOpen}
      >
        <div className="cr-worktree-settings">
          <WorktreePreview
            steps={buildWorktreeSteps({
              fetchBeforeCreate,
              baseBranch,
              sparseDirectories,
              ignoredFilesMode,
              setupCommand: postCheckoutCommand
            })}
          />

          <label className="cr-worktree-settings-field">
            Start from branch
            <Input
              placeholder="The remote's default branch"
              value={baseBranch}
              onChange={(e) => setBaseBranch(e.target.value)}
              disabled={busy}
            />
          </label>

          <label className="cr-worktree-settings-field">
            Setup command
            <Input
              placeholder="npm install"
              value={postCheckoutCommand}
              onChange={(e) => setPostCheckoutCommand(e.target.value)}
              disabled={busy}
            />
          </label>

          <label className="cr-worktree-settings-toggle">
            <input
              type="checkbox"
              checked={fetchBeforeCreate}
              onChange={(e) => setFetchBeforeCreate(e.target.checked)}
              disabled={busy}
            />
            Fetch from origin first
          </label>

          {/* The three below are the ones most projects never touch, so they
              start folded rather than making every visit read six fields to
              find the two that matter. */}
          <Disclosure label="Advanced" open={advancedOpen} onToggle={setAdvancedOpen}>
            <div className="cr-worktree-settings">
              <label className="cr-worktree-settings-field">
                Cleanup command
                <Input
                  placeholder="Runs before a worktree is deleted"
                  value={preDeleteCommand}
                  onChange={(e) => setPreDeleteCommand(e.target.value)}
                  disabled={busy}
                />
              </label>

              <label className="cr-worktree-settings-field">
                Check out only these folders
                <textarea
                  placeholder="One per line. Empty checks out everything."
                  value={sparseDirectories}
                  onChange={(e) => setSparseDirectories(e.target.value)}
                  disabled={busy}
                  rows={3}
                />
              </label>

              <div className="cr-worktree-settings-field">
                Ignored files
                <SegmentedControl
                  value={ignoredFilesMode}
                  onChange={setIgnoredFilesMode}
                  aria-label="What to do with ignored files"
                  options={[
                    { value: 'symlink', label: 'Link' },
                    { value: 'copy', label: 'Copy' },
                    { value: 'none', label: 'Skip' }
                  ]}
                />
              </div>
            </div>
          </Disclosure>

          {/* Takes effect the moment it flips, like any switch, so it sits
              apart from the fields that wait for Save. */}
          <div className="cr-worktree-settings-tidy">
            <label className="cr-worktree-settings-switch">
              <Switch
                checked={project.autoTidyMerged === true}
                aria-label="Remove merged worktrees after 7 days"
                onChange={(e) => void handleAutoTidy(e.target.checked)}
              />
              <span>
                Remove merged worktrees after 7 days
                <span className="cr-worktree-settings-switch-hint">
                  Only when the pull request merged, nothing is uncommitted, no agent is open and
                  nothing has been committed for 7 days. Branches are kept. Runs the cleanup command
                  first.
                </span>
              </span>
            </label>
            {undoable && (
              <div className="cr-worktree-settings-undo">
                Last tidy removed {undoable.items.length} worktree
                {undoable.items.length === 1 ? '' : 's'}, {relativeTime(undoable.at)}.
                <Button variant="ghost" size="compact" onClick={() => void handleUndo()}>
                  Undo
                </Button>
              </div>
            )}
          </div>

          {error && <p className="settings-error">{error}</p>}

          <div className="settings-actions">
            {/* Outlined, not filled: "Start session" at the top of this screen
                is its one accent button (plan 3 section 1.6). */}
            <Button onClick={handleSave} disabled={busy}>
              {busy ? 'Saving…' : 'Save'}
            </Button>
          </div>
        </div>
      </Disclosure>
    </section>
  )
}

/** What a new worktree does with the values as typed, in the order it does them. */
function WorktreePreview({ steps }: { steps: WorktreeStep[] }): React.JSX.Element {
  return (
    <div className="cr-worktree-preview" aria-label="What a new worktree does">
      <span className="cr-worktree-preview-label">A new worktree will</span>
      <ol className="cr-worktree-preview-steps">
        {steps.map((step, i) => (
          <li key={step.kind} data-step={step.kind}>
            {i > 0 && (
              <span className="cr-worktree-preview-arrow" aria-hidden>
                →
              </span>
            )}
            <code className="cr-worktree-preview-chip" title={step.title}>
              {step.label}
            </code>
          </li>
        ))}
      </ol>
    </div>
  )
}

function QuickEmptyTile({
  onClick,
  disabled
}: {
  onClick: () => void
  disabled: boolean
}): React.JSX.Element {
  return (
    <button
      type="button"
      className="cr-session-card cr-session-card--new"
      onClick={onClick}
      disabled={disabled}
    >
      ＋ Quick empty session
    </button>
  )
}
