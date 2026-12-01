import { relativeTime } from '../lib/format-time'
import './project-overview.css'

interface Props {
  /** The branch new work starts from. Undefined while it loads. */
  defaultBranch: string | null | undefined
  /** Open pull requests on this project's worktree branches. Undefined while they load. */
  openPrs: number | undefined
  /** Sessions with a live agent, shells excluded. */
  running: number
  /** When anything in the project last happened (epoch ms), or null. */
  lastActivityAt: number | null
  /** Switches to the Git, Files, Skills or Rules tab. */
  onOpenTab: (id: 'git' | 'files' | 'skills' | 'rules') => void
}

const LINKS: { id: 'git' | 'files' | 'skills' | 'rules'; label: string }[] = [
  { id: 'git', label: 'Git' },
  { id: 'files', label: 'Files' },
  { id: 'skills', label: 'Skills' },
  { id: 'rules', label: 'Rules' }
]

/**
 * The band at the top of a project's Overview: where it stands in four facts,
 * and a quiet way into the other tabs. The name and folder sit just above, in
 * the page header, so they are not said twice.
 */
export default function ProjectOverviewHeader({
  defaultBranch,
  openPrs,
  running,
  lastActivityAt,
  onOpenTab
}: Props): React.JSX.Element {
  return (
    <div className="project-overview-header" aria-label="Project summary">
      <dl className="project-overview-facts">
        <div className="project-overview-fact" data-fact="branch">
          <dt>Default branch</dt>
          <dd className="project-overview-mono">{defaultBranch ?? '…'}</dd>
        </div>
        <div className="project-overview-fact" data-fact="prs">
          <dt>Open PRs</dt>
          <dd>{openPrs ?? '…'}</dd>
        </div>
        <div className="project-overview-fact" data-fact="running">
          <dt>Sessions</dt>
          <dd>
            <span
              className={`project-overview-dot${running > 0 ? ' project-overview-dot--running' : ''}`}
              aria-hidden
            />
            {running > 0 ? `${running} running` : 'None running'}
          </dd>
        </div>
        <div className="project-overview-fact" data-fact="activity">
          <dt>Last activity</dt>
          <dd>{lastActivityAt === null ? 'None yet' : relativeTime(lastActivityAt)}</dd>
        </div>
      </dl>
      <nav className="project-overview-links" aria-label="Project sections">
        {LINKS.map((l) => (
          <button key={l.id} type="button" onClick={() => onOpenTab(l.id)}>
            {l.label}
          </button>
        ))}
      </nav>
    </div>
  )
}
