import { attentionRank, wantsYou, type Project, type LiveSession } from '../../../main/store/types'
import { needsYou } from '../lib/needsYou'
import { acknowledgeSession, addProject } from '../api'
import Icon from '../components/primitives/Icon'
import { Button, IconButton } from '../components/primitives'
import StatusDot from '../components/primitives/StatusDot'
import Count from '../components/primitives/Count'
import SessionPeek from '../components/SessionPeek'
import { STATUS_WORDS } from '../components/primitives/Badge'
import { resolveSessionProjectId } from '../state/useSessions'
import { useStoredState } from '../state/useStoredState'
import { sessionTitle } from '../lib/session-title'
import SegmentedControl from '../components/primitives/SegmentedControl'
import OpenTabsList, { type OpenTabsProps } from '../components/OpenTabsList'
import type { TabsPlace } from '../state/useTabsPlace'
import { useEffect } from 'react'
import { useNeedCount } from '../state/useQueue'
import { useChiefUi } from '../state/useChief'

interface Props {
  projects: Project[]
  sessions: LiveSession[]
  selectedProjectId: string | null
  onSelectProject: (id: string | null) => void
  onProjectsChanged: () => void
  onNewSession?: () => void
  /** Opens a session from under its project; `background` for ⌘-click. */
  onOpenSession?: (liveKey: string, background?: boolean) => void
  /** The session on screen now, highlighted under its project. */
  openSessionKey?: string | null
  /** Sessions filtered to the ones waiting on you. */
  onShowNeedsYou?: () => void
  /** The open tabs, for the Open page. Without them there's no Open page. */
  openTabs?: OpenTabsProps
  /** Settings › Views: 'sidebar' means the Open page is the only tab list. */
  tabsPlace?: TabsPlace
}

type RailPage = 'open' | 'projects'

/** Not running: the sidebar keeps these out of the way until you ask. */
const isStopped = (s: LiveSession): boolean => s.status === 'stopped' || s.status === 'missing'

/** How many of the sessions waiting on you the sidebar names. */
const NEEDS_YOU_SHOWN = 3

export default function ProjectRail({
  projects,
  sessions,
  selectedProjectId,
  onSelectProject,
  onProjectsChanged,
  onNewSession,
  onOpenSession,
  openSessionKey = null,
  onShowNeedsYou,
  openTabs,
  tabsPlace = 'top'
}: Props): React.JSX.Element {
  // Which page: the tabs you have open, or every project. Remembered; and
  // switching tabs into the sidebar (Settings › Views) turns to Open, since
  // that's now the only place they are.
  const [storedPage, setPage] = useStoredState<RailPage>('rail-page', 'projects')
  const page: RailPage = openTabs ? storedPage : 'projects'
  useEffect(() => {
    if (tabsPlace === 'sidebar') setPage('open')
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only on a change of place
  }, [tabsPlace])
  // Projects whose stopped sessions you've asked to see.
  const [showStopped, setShowStopped] = useStoredState<string[]>('rail-show-stopped', [])
  const toggleStopped = (id: string): void =>
    setShowStopped(
      showStopped.includes(id) ? showStopped.filter((x) => x !== id) : [...showStopped, id]
    )
  // Projects opened to show their sessions, remembered between launches.
  const [expanded, setExpanded] = useStoredState<string[]>('rail-expanded-projects', [])
  const toggleExpanded = (id: string): void =>
    setExpanded(expanded.includes(id) ? expanded.filter((x) => x !== id) : [...expanded, id])
  const handleAdd = async (): Promise<void> => {
    const project = await addProject()
    if (project) onProjectsChanged()
  }

  // Count sessions for each project and check for needs_attention. Each
  // session is attributed to exactly one project (resolveSessionProjectId) —
  // matching by project id OR cwd-prefix here let a session double-count
  // into two projects that share a worktreeRoot.
  const sessionCountByProjectId = new Map<string, number>()
  const hasAttentionByProjectId = new Map<string, boolean>()
  const sessionsByProjectId = new Map<string, LiveSession[]>()
  for (const project of projects) {
    const projectSessions = sessions.filter(
      (s) => resolveSessionProjectId(s, projects) === project.id
    )
    sessionsByProjectId.set(project.id, projectSessions)
    const count = projectSessions.length
    sessionCountByProjectId.set(project.id, count)
    hasAttentionByProjectId.set(
      project.id,
      projectSessions.some((s) => wantsYou(s.status))
    )
  }

  // Counts are every session, stopped ones included, so they match the
  // Projects page; only the rows under a project leave stopped ones folded.
  const allSessionsCount = sessions.length

  // Separate General project from others
  const generalProject = projects.find((p) => p.id === 'general')
  const otherProjects = projects.filter((p) => p.id !== 'general')

  // Combine with General first, then others
  const sortedProjects = [...(generalProject ? [generalProject] : []), ...otherProjects]

  return (
    <div className="projects-rail">
      <div className="projects-rail-header">
        {openTabs ? (
          <SegmentedControl
            value={page}
            onChange={setPage}
            aria-label="Sidebar shows"
            options={[
              { value: 'open' as const, label: `Open ${openTabs.tabs.length}` },
              { value: 'projects' as const, label: 'Projects' }
            ]}
          />
        ) : (
          <h2 className="projects-rail-title">Projects</h2>
        )}
        {page === 'projects' && (
          <button
            className="projects-rail-add-button"
            onClick={handleAdd}
            title="Add project"
            aria-label="Add project"
          >
            <Icon name="Plus" size={16} />
          </button>
        )}
      </div>
      {page === 'open' && openTabs ? (
        <div className="projects-rail-items" data-rail-page="open">
          <OpenTabsList {...openTabs} />
        </div>
      ) : (
        <div className="projects-rail-items" data-rail-page="projects">
          <div className="projects-rail-row">
            <span className="projects-rail-disclosure-slot" />
            <button
              className={
                selectedProjectId === null
                  ? 'projects-rail-item projects-rail-item-selected'
                  : 'projects-rail-item'
              }
              onClick={() => onSelectProject(null)}
            >
              <span className="projects-rail-label">All</span>
              {allSessionsCount > 0 && (
                <Count className="projects-rail-count" value={allSessionsCount} />
              )}
            </button>
          </div>
          {sortedProjects.map((project) => {
            const hasAttention = hasAttentionByProjectId.get(project.id) ?? false
            const iconName = project.id === 'general' ? 'Terminal' : 'Folder'
            const projectSessions = sessionsByProjectId.get(project.id) ?? []
            const live = projectSessions.filter((s) => !isStopped(s))
            const stopped = projectSessions.filter(isStopped)
            const stoppedShown = showStopped.includes(project.id)
            const canExpand = Boolean(onOpenSession) && projectSessions.length > 0
            const isOpen = canExpand && expanded.includes(project.id)

            return (
              <div
                key={project.id}
                className="projects-rail-project"
                data-rail-project={project.id}
              >
                <div className="projects-rail-row">
                  {/* A slot the same width either way, so names line up whether
                    or not a project has sessions to show. */}
                  <span className="projects-rail-disclosure-slot">
                    {canExpand && (
                      <button
                        type="button"
                        className="projects-rail-disclosure"
                        aria-expanded={isOpen}
                        aria-label={`${isOpen ? 'Hide' : 'Show'} ${project.name} sessions`}
                        onClick={() => toggleExpanded(project.id)}
                      >
                        <Icon name={isOpen ? 'ChevronDown' : 'ChevronRight'} size={12} />
                      </button>
                    )}
                  </span>
                  <button
                    className={
                      selectedProjectId === project.id
                        ? 'projects-rail-item projects-rail-item-selected'
                        : 'projects-rail-item'
                    }
                    onClick={() => onSelectProject(project.id)}
                  >
                    <span className="projects-rail-label-wrapper">
                      <Icon name={iconName} size={16} aria-label={project.name} />
                      <span className="projects-rail-label">{project.name}</span>
                    </span>
                    <span className="projects-rail-count-wrapper">
                      {hasAttention && (
                        <StatusDot
                          status="needs_attention"
                          size={8}
                          className="projects-rail-attention-dot"
                          aria-label="Has sessions needing attention"
                        />
                      )}
                      {projectSessions.length > 0 && (
                        <Count className="projects-rail-count" value={projectSessions.length} />
                      )}
                    </span>
                  </button>
                </div>
                {isOpen && (
                  <div className="projects-rail-sessions" role="list">
                    {[...live, ...(stoppedShown ? stopped : [])].map((session) => (
                      <SessionPeek key={session.key} session={session}>
                        <button
                          type="button"
                          role="listitem"
                          className={
                            session.key === openSessionKey
                              ? 'projects-rail-session projects-rail-session--open'
                              : 'projects-rail-session'
                          }
                          title={sessionTitle(session)}
                          data-rail-session={session.key}
                          onClick={(e) => onOpenSession?.(session.key, e.metaKey || e.ctrlKey)}
                          onAuxClick={(e) => {
                            if (e.button === 1) onOpenSession?.(session.key, true)
                          }}
                        >
                          <StatusDot
                            status={session.status}
                            size={8}
                            read={!session.unread}
                            aria-label={session.unread ? 'unread' : undefined}
                          />
                          <span
                            className={
                              session.status === 'working'
                                ? 'projects-rail-session-title cr-working-title'
                                : 'projects-rail-session-title'
                            }
                          >
                            {sessionTitle(session)}
                          </span>
                          <span className="projects-rail-session-status">
                            {STATUS_WORDS[session.status]}
                          </span>
                        </button>
                      </SessionPeek>
                    ))}
                    {/* Stopped sessions stay folded into one row until asked for. */}
                    {stopped.length > 0 && (
                      <button
                        type="button"
                        className="projects-rail-stopped"
                        aria-expanded={stoppedShown}
                        data-rail-stopped={project.id}
                        onClick={() => toggleStopped(project.id)}
                      >
                        <Icon name={stoppedShown ? 'ChevronDown' : 'ChevronRight'} size={12} />
                        {stoppedShown
                          ? `Hide ${stopped.length} stopped`
                          : `${stopped.length} stopped`}
                      </button>
                    )}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}
      <NeedsYou sessions={sessions} onOpenSession={onOpenSession} onShowAll={onShowNeedsYou} />
      {onNewSession && (
        <div className="projects-rail-footer">
          <Button
            className="projects-rail-new-session-button"
            onClick={onNewSession}
            disabled={projects.length === 0}
          >
            + New session
          </Button>
        </div>
      )}
    </div>
  )
}

/**
 * The bottom of the sidebar: what's waiting on you, wherever you are in the
 * list. A question first, then turns that just finished and you haven't read,
 * most recent first; the rest are one click away. A finished turn leaves once
 * you've read it, or dismissed it here (which marks it read), or marked the
 * session done. A question stays until it's answered.
 * Not shown when nothing is waiting.
 */
function NeedsYou({
  sessions,
  onOpenSession,
  onShowAll
}: {
  sessions: LiveSession[]
  onOpenSession?: (liveKey: string, background?: boolean) => void
  onShowAll?: () => void
}): React.JSX.Element | null {
  const waiting = sessions
    .filter(needsYou)
    .sort(
      (a, b) =>
        attentionRank(a.status) - attentionRank(b.status) ||
        (b.activityAt ?? 0) - (a.activityAt ?? 0)
    )
  const chiefWaiting = useNeedCount(useChiefUi().chief.waiting)
  if (waiting.length === 0) return null
  // The heading number is the chief's (the title bar's); finished-but-unread
  // sessions sit in the list but are not counted as waiting on you.
  const heading =
    chiefWaiting > 0 ? `${chiefWaiting} ${chiefWaiting === 1 ? 'needs' : 'need'} you` : `${waiting.length} finished, not opened`
  return (
    <section className="projects-rail-needs-you" aria-label="Waiting on you" data-needs-you>
      <h3 className="projects-rail-needs-you-title">{heading}</h3>
      <div className="projects-rail-needs-you-list">
        {waiting.slice(0, NEEDS_YOU_SHOWN).map((session) => (
          <div key={session.key} className="projects-rail-needs-you-row">
            <button
              type="button"
              className="projects-rail-needs-you-item"
              title={sessionTitle(session)}
              onClick={(e) => onOpenSession?.(session.key, e.metaKey || e.ctrlKey)}
            >
              <StatusDot
                status={session.status}
                size={8}
                read={!session.unread}
                aria-label={session.unread ? 'unread' : undefined}
              />
              <span className="projects-rail-needs-you-name">{sessionTitle(session)}</span>
              <span className="projects-rail-needs-you-status">{STATUS_WORDS[session.status]}</span>
            </button>
            {/* A question can't be waved away, only answered. */}
            {session.status !== 'needs_attention' && (
              <span className="projects-rail-needs-you-dismiss">
                <IconButton
                  icon="X"
                  label="Dismiss"
                  tooltip="Dismiss (marks it read)"
                  size={28}
                  variant="ghost"
                  onClick={() => void acknowledgeSession(session.key)}
                />
              </span>
            )}
          </div>
        ))}
      </div>
      {onShowAll && waiting.length > NEEDS_YOU_SHOWN && (
        <button type="button" className="projects-rail-needs-you-all" onClick={onShowAll}>
          Show all {waiting.length}
        </button>
      )}
    </section>
  )
}
