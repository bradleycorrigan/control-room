import { fileManager } from '../lib/platform'
import { Button } from './primitives'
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
  /** The project folder, shortened for reading. */
  path: string
  onCopyPath: () => void
  onReveal: () => void
  /** Opens the project's own folder; the only "Open in editor" on this page. */
  onOpenInEditor: () => void
}

/**
 * The band at the top of a project's Overview: where it stands in four facts,
 * and the project folder with the ways to open it. The name is in the sidebar.
 */
export default function ProjectOverviewHeader({
  defaultBranch,
  openPrs,
  running,
  lastActivityAt,
  path,
  onCopyPath,
  onReveal,
  onOpenInEditor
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
      <div className="project-overview-folder">
        <button
          type="button"
          className="project-overview-path"
          onClick={onCopyPath}
          title="Copy the path"
        >
          <bdi>{path}</bdi>
        </button>
        <Button variant="ghost" size="compact" onClick={onReveal}>
          Show in {fileManager}
        </Button>
        <Button variant="outlined" size="compact" onClick={onOpenInEditor}>
          Open project in editor
        </Button>
      </div>
    </div>
  )
}
