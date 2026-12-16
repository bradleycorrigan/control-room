import { Icon, SegmentedControl, type IconName } from '../components/primitives'
import { SidebarPortal } from '../components/SidebarSlot'
import type { SessionBranch, WorktreePullRequest } from '../api'
import type { ReviewGroup } from '../state/useReviewQueue'
import { BranchList, type CheckoutPick } from './tabs/GitBranches'

/** What the page shows beside the sidebar. */
export type ProjectPane = 'main' | 'overview' | 'files' | 'skills' | 'rules' | 'branch' | 'graph'

const SECTIONS: { id: 'overview' | 'files' | 'skills' | 'rules'; label: string; icon: IconName }[] =
  [
    { id: 'overview', label: 'Overview', icon: 'LayoutDashboard' },
    { id: 'files', label: 'Files', icon: 'FileText' },
    { id: 'skills', label: 'Skills', icon: 'BookOpen' },
    { id: 'rules', label: 'Rules', icon: 'ListChecks' }
  ]

interface Props {
  projectName: string
  pane: ProjectPane
  onPane: (pane: ProjectPane) => void
  onBack: () => void
  counts: { skills: number | null; rules: number | null }
  /** The default branch against origin, in words ("up to date", "3 behind origin"). */
  mainWords: string | null
  mainState: 'ok' | 'behind' | 'changed' | null
  branches: SessionBranch[] | null
  prs: Record<string, WorktreePullRequest>
  /** Which branch the page shows when the pane is a branch. */
  pick: CheckoutPick
  onPick: (pick: CheckoutPick) => void
  projectChanged: number | null
  onOpenSession: (sessionId: string) => void
  onCleanUp: (sessionId: string) => void
  toReview?: ReviewGroup[]
}

/**
 * The project's own sidebar, drawn into the frame's sidebar column like
 * Settings' and Tickets': the sections, then the branches. What is selected
 * here decides what the page shows.
 */
export default function ProjectSidebar({
  projectName,
  pane,
  onPane,
  onBack,
  counts,
  mainWords,
  mainState,
  branches,
  prs,
  pick,
  onPick,
  projectChanged,
  onOpenSession,
  onCleanUp,
  toReview
}: Props): React.JSX.Element {
  const row = (
    id: ProjectPane,
    label: string,
    icon: IconName,
    trailing?: React.ReactNode
  ): React.JSX.Element => {
    const selected = pane === id
    return (
      <button
        key={id}
        type="button"
        className={`projects-rail-item projects-rail-item--compact${selected ? ' projects-rail-item-selected' : ''}`}
        aria-current={selected ? 'page' : undefined}
        data-project-section={id}
        onClick={() => onPane(id)}
      >
        <span className="projects-rail-label-wrapper">
          <span className="backlog-sidebar-icon">
            <Icon name={icon} size={16} />
          </span>
          <span className="projects-rail-label">{label}</span>
        </span>
        {trailing}
      </button>
    )
  }

  return (
    <SidebarPortal>
      <nav className="projects-rail project-sidebar" aria-label="Project">
        <div className="projects-rail-header project-sidebar-head">
          <button
            type="button"
            className="project-sidebar-back"
            onClick={onBack}
            title="Back to projects"
            aria-label="Back to projects"
          >
            <Icon name="ChevronLeft" size={16} />
          </button>
          <h2 className="project-sidebar-name" title={projectName}>
            {projectName}
          </h2>
        </div>
        <div className="projects-rail-items project-sidebar-items">
          {row(
            'main',
            'Main',
            'GitBranch',
            mainWords ? (
              <span className="project-sidebar-state" data-main-state={mainState ?? undefined}>
                {mainWords}
              </span>
            ) : null
          )}
          <div className="project-sidebar-gap" />
          {SECTIONS.map((s) => {
            const n = s.id === 'skills' ? counts.skills : s.id === 'rules' ? counts.rules : null
            return row(
              s.id,
              s.label,
              s.icon,
              n ? <span className="projects-rail-count">{n}</span> : null
            )
          })}
          <BranchList
            branches={branches}
            prs={prs}
            current={pane === 'branch' ? pick : null}
            projectChanged={projectChanged}
            onPick={(p) => {
              onPick(p)
              onPane('branch')
            }}
            onOpenSession={onOpenSession}
            onCleanup={onCleanUp}
            toReview={toReview}
            beside={
              <SegmentedControl
                aria-label="How to show branches"
                options={[
                  { value: 'list', label: 'List' },
                  { value: 'graph', label: 'Graph' }
                ]}
                value={pane === 'graph' ? 'graph' : 'list'}
                onChange={(v) => onPane(v === 'graph' ? 'graph' : 'branch')}
              />
            }
          />
        </div>
      </nav>
    </SidebarPortal>
  )
}
