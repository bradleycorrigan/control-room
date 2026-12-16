import { lazy, Suspense, type Dispatch, type SetStateAction } from 'react'
import type { LiveSession, Project } from '../../main/store/types'
import type { PrPanelTarget } from './components/prPanelTarget'
import type { AppView } from './components/AppShell'
import type { GroupChoice } from './lib/tabLayout'
import type { PushToast } from './state/useToasts'
import type { ReviewQueue } from './state/useReviewQueue'
import type { TabLayoutActions } from './state/useTabLayout'
import type { ThemeController } from './theme/ThemeProvider'
import HomeScreen from './screens/HomeScreen'
import ChiefPanel from './screens/ChiefPanel'
import BacklogScreen, { type ComposerSeed } from './screens/BacklogScreen'
import ArtifactsScreen from './screens/ArtifactsScreen'
import ChiefScreen from './screens/ChiefScreen'
import SettingsScreen from './screens/SettingsScreen'
import ProjectDetail from './screens/ProjectDetail'
import ProjectsListScreen from './screens/ProjectsListScreen'
import SessionTabs from './components/SessionTabs'
import GridView from './screens/GridView'
import SessionsScreen, { type StatusFilterId } from './screens/SessionsScreen'
import SessionDetail from './screens/SessionDetail'

const PrimitivesGallery = lazy(() => import('./dev/PrimitivesGallery'))

type Setter<T> = Dispatch<SetStateAction<T>>

export interface ViewRouterProps {
  crashTest: boolean
  view: AppView
  setOpenSessionKey: Setter<string | null>
  setGridView: Setter<boolean>
  setView: Setter<AppView>
  refreshSessions: () => Promise<void>
  openSessionInGroup: (liveKey: string, choice?: GroupChoice) => void
  sessions: LiveSession[]
  openSessionFrom: (liveKey: string, background?: boolean) => void
  pushToast: PushToast
  setComposerSeed: Setter<ComposerSeed | null>
  setShowNewSessionForm: Setter<boolean>
  openPeek: (key: string, list?: string[]) => void
  jiraSetupPreview: boolean
  sidebarHidden: boolean
  sidebarWidth: number
  openSessionByKey: (liveKey: string) => void
  openTicket: string | null
  clearOpenTicket: () => void
  reviewQueue: ReviewQueue
  openBranch: (recordId: string) => boolean
  theme: ThemeController
  setSetupOpen: Setter<boolean>
  openProjectId: string | null
  projects: Project[]
  setOpenProjectId: Setter<string | null>
  refreshProjects: () => Promise<void>
  shotProjectTab: string | undefined
  shotHistoryTab: 'recent' | 'cli' | undefined
  branchRequest: { projectId: string; sessionId: string; n: number } | null
  setNewSessionProjectId: Setter<string | null>
  setNewSessionNewBranch: Setter<boolean>
  tabsPlace: 'top' | 'sidebar'
  tabSessions: LiveSession[]
  openSession: LiveSession | null
  goToSessionsList: () => void
  handleShowUnread: () => void
  closeTab: (key: string) => void
  closeOtherTabs: (key: string) => void
  closeTabsToRight: (key: string) => void
  reorderTabs: (from: number, to: number) => void
  tabLayout: TabLayoutActions
  closeTabGroup: (groupId: string) => void
  closeTabs: (keys: string[]) => void
  reopenableKey: string | undefined
  reopenClosedTab: () => void
  gridView: boolean
  selectedProjectId: string | null
  unreadOnly: boolean
  setUnreadOnly: (next: boolean) => void
  statusFilter: StatusFilterId[]
  setStatusFilter: (next: StatusFilterId[]) => void
  setPrPanelRequest: Setter<{ key: string; target: PrPanelTarget } | null>
  setSelectedProjectId: Setter<string | null>
  handleOpenInIde: (target?: LiveSession) => Promise<void>
  peekTicket: string | null
  setPeekTicket: Setter<string | null>
  prPanelRequest: { key: string; target: PrPanelTarget } | null
}

function CrashForTest(): React.JSX.Element {
  throw new Error('test crash from the pages check')
}

/** Which screen is on show: the view you are on, or a session's tab inside Sessions. */
export default function ViewRouter({
  crashTest,
  view,
  setOpenSessionKey,
  setGridView,
  setView,
  refreshSessions,
  openSessionInGroup,
  sessions,
  openSessionFrom,
  pushToast,
  setComposerSeed,
  setShowNewSessionForm,
  openPeek,
  jiraSetupPreview,
  sidebarHidden,
  sidebarWidth,
  openSessionByKey,
  openTicket,
  clearOpenTicket,
  reviewQueue,
  openBranch,
  theme,
  setSetupOpen,
  openProjectId,
  projects,
  setOpenProjectId,
  refreshProjects,
  shotProjectTab,
  shotHistoryTab,
  branchRequest,
  setNewSessionProjectId,
  setNewSessionNewBranch,
  tabsPlace,
  tabSessions,
  openSession,
  goToSessionsList,
  handleShowUnread,
  closeTab,
  closeOtherTabs,
  closeTabsToRight,
  reorderTabs,
  tabLayout,
  closeTabGroup,
  closeTabs,
  reopenableKey,
  reopenClosedTab,
  gridView,
  selectedProjectId,
  unreadOnly,
  setUnreadOnly,
  statusFilter,
  setStatusFilter,
  setPrPanelRequest,
  setSelectedProjectId,
  handleOpenInIde,
  peekTicket,
  setPeekTicket,
  prPanelRequest
}: ViewRouterProps): React.JSX.Element {
  return (
    <>
      {crashTest && <CrashForTest />}
      {view === 'home' ? (
        <HomeScreen
          dock={<ChiefPanel variant="docked" />}
          onViewTickets={() => {
            setOpenSessionKey(null)
            setGridView(false)
            setView('backlog')
          }}
          onSessionCreated={(record, group) => {
            refreshSessions()
            // `LiveSession.key` comes from sessionIdentityCandidates()
            // (engine/status.ts), which puts `record:<id>` first whenever a
            // record exists — and a session we just created always has one.
            // Building the key any other way here matched nothing, so Start
            // silently dropped you back on the Sessions list.
            openSessionInGroup(`record:${record.id}`, group)
          }}
          onViewAllProjects={() => setView('projects')}
          sessions={sessions}
          onOpenSession={openSessionFrom}
          onViewAllSessions={() => setView('sessions')}
          onSessionsChanged={refreshSessions}
          pushToast={pushToast}
          onStartTicketSession={(seed) => {
            setComposerSeed(seed)
            setShowNewSessionForm(true)
          }}
          onOpenTicket={openPeek}
        />
      ) : view === 'backlog' ? (
        <BacklogScreen
          previewSetup={jiraSetupPreview}
          sidebarHidden={sidebarHidden}
          sidebarWidth={sidebarWidth}
          sessions={sessions}
          pushToast={pushToast}
          onOpenSession={openSessionByKey}
          openTicket={openTicket}
          onTicketOpened={clearOpenTicket}
          onStartSession={(seed) => {
            setComposerSeed(seed)
            setShowNewSessionForm(true)
          }}
        />
      ) : view === 'artifacts' ? (
        <ArtifactsScreen
          onOpenTicket={(key) => openPeek(key)}
          onOpenSession={(key) => {
            setView('sessions')
            openSessionByKey(key)
          }}
          onStartSession={(seed) => {
            setComposerSeed(seed)
            setShowNewSessionForm(true)
          }}
          pushToast={pushToast}
        />
      ) : view === 'chief' ? (
        <ChiefScreen review={reviewQueue} onOpenBranch={openBranch} />
      ) : view === 'settings' ? (
        <SettingsScreen theme={theme} onOpenSetup={() => setSetupOpen(true)} />
      ) : view === 'gallery' ? (
        <Suspense fallback={null}>
          <PrimitivesGallery />
        </Suspense>
      ) : view === 'projects' ? (
        openProjectId && projects.find((p) => p.id === openProjectId) ? (
          <ProjectDetail
            key={openProjectId}
            project={projects.find((p) => p.id === openProjectId)!}
            sessions={sessions}
            onBack={() => setOpenProjectId(null)}
            onSessionsChanged={refreshSessions}
            onProjectsChanged={refreshProjects}
            onOpenSession={openSessionFrom}
            pushToast={pushToast}
            initialTab={shotProjectTab}
            initialHistoryTab={shotHistoryTab}
            reviewQueue={reviewQueue}
            branchRequest={branchRequest}
            onOpenTicket={openPeek}
            onNewSession={(projectId) => {
              setNewSessionProjectId(projectId)
              setNewSessionNewBranch(true)
              setShowNewSessionForm(true)
            }}
          />
        ) : (
          <ProjectsListScreen
            projects={projects}
            sessions={sessions}
            onProjectsChanged={refreshProjects}
            onOpenProject={setOpenProjectId}
            pushToast={pushToast}
          />
        )
      ) : (
        // Sessions: one strip of tabs, the list pinned first under a house.
        // The list stays mounted beneath an open session (hidden, not
        // removed), so its filters, sort and scroll are where you left
        // them when you come back — switching tabs, not reloading a page.
        <div
          className={
            tabsPlace === 'sidebar'
              ? 'cr-session-screen cr-session-screen--no-strip'
              : 'cr-session-screen'
          }
        >
          {tabsPlace === 'top' && (
            <SessionTabs
              tabs={tabSessions}
              activeKey={openSession?.key ?? null}
              homeUnread={sessions.filter((s) => s.unread).length}
              onHome={goToSessionsList}
              onShowUnread={handleShowUnread}
              onSelect={openSessionByKey}
              onClose={closeTab}
              onCloseOthers={closeOtherTabs}
              onCloseToRight={closeTabsToRight}
              onReorder={reorderTabs}
              tabLayout={tabLayout}
              onCloseGroup={closeTabGroup}
              onCloseTabs={closeTabs}
              onChanged={refreshSessions}
              onReopenClosed={reopenableKey ? reopenClosedTab : undefined}
              pushToast={pushToast}
            />
          )}
          <div className="cr-session-body">
            <div
              className={
                openSession ? 'cr-sessions-home cr-sessions-home--behind' : 'cr-sessions-home'
              }
              aria-hidden={openSession ? true : undefined}
            >
              {gridView ? (
                // Grid tiles poll their panes; no point while hidden.
                !openSession && (
                  <GridView
                    sessions={sessions}
                    projects={projects}
                    onOpenSession={openSessionFrom}
                    onExitGrid={() => setGridView(false)}
                  />
                )
              ) : (
                <SessionsScreen
                  sessions={sessions}
                  projects={projects}
                  selectedProjectId={selectedProjectId}
                  pushToast={pushToast}
                  unreadOnly={unreadOnly}
                  onUnreadOnlyChange={setUnreadOnly}
                  statusFilter={statusFilter}
                  onStatusFilterChange={setStatusFilter}
                  onOpenTicket={openPeek}
                  onAdopted={refreshSessions}
                  onOpenSession={openSessionFrom}
                  onOpenSessionPr={(key, target) => {
                    setPrPanelRequest({ key, target })
                    openSessionByKey(key)
                  }}
                  onClearFilter={() => {
                    setSelectedProjectId(null)
                  }}
                  onNewSession={(projectId) => {
                    setNewSessionProjectId(projectId ?? null)
                    setShowNewSessionForm(true)
                  }}
                  onProjectsChanged={refreshProjects}
                  onOpenInIde={handleOpenInIde}
                />
              )}
            </div>
            {openSession && (
              <SessionDetail
                // A fresh detail per tab, so nothing — a half-typed rename,
                // an open menu, the terminal — carries over from the last.
                key={openSession.key}
                session={openSession}
                projectName={
                  projects.find((p) => p.id === openSession.record?.projectId)?.name ??
                  projects.find(
                    (p) =>
                      openSession.cwd === p.repoPath ||
                      openSession.cwd.startsWith(`${p.worktreeRoot}/`)
                  )?.name ??
                  null
                }
                // Deleted or ended from inside: its tab goes with it.
                onClose={() => closeTab(openSession.key)}
                sessions={sessions}
                projectId={projects.find((p) => p.id === openSession.record?.projectId)?.id ?? null}
                onOpenSession={openSessionByKey}
                onOpenProject={(id) => {
                  setView('projects')
                  setOpenProjectId(id)
                }}
                onSessionUpdated={refreshSessions}
                pushToast={pushToast}
                // Opens over the session, so you stay in it; the panel's
                // "Open on Backlog" carries on there.
                // The pill toggles: open, or closed if it's the one open.
                onOpenTicket={(key) => (peekTicket === key ? setPeekTicket(null) : openPeek(key))}
                onShowTicket={openPeek}
                openPrPanel={prPanelRequest?.key === openSession.key ? prPanelRequest.target : null}
                onPrPanelOpened={() => setPrPanelRequest(null)}
              />
            )}
          </div>
        </div>
      )}
    </>
  )
}
