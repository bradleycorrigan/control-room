import { EmptyState, PanelHeader } from '../components/primitives'
import { relativeTime } from '../lib/format-time'
import type { ReviewQueue } from '../state/useReviewQueue'
import './review.css'

interface Props {
  queue: ReviewQueue
  /** Opens Projects on this session's branch, where its changes and "Looks good" are. */
  onOpenBranch: (sessionId: string) => boolean
}

const fileCount = (n: number): string => `${n} file${n === 1 ? '' : 's'}`

/**
 * Finished sessions with changes and no pull request, across every project.
 * A row opens that session's branch in Projects: the changes, the commit box
 * and "Looks good" live there, in each project's "To review" group. This list
 * only says where to look.
 */
export default function ReviewScreen({ queue, onOpenBranch }: Props): React.JSX.Element {
  const { groups, loaded, isMarked } = queue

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

  return (
    <div className="review-screen" data-review-list>
      <PanelHeader title="To review" />
      <ul className="review-list">
        {groups.map((g) => (
          <li key={g.sessionId}>
            <button
              type="button"
              className="review-row cr-list-row"
              data-review-group={g.sessionId}
              onClick={() => onOpenBranch(g.sessionId)}
            >
              <span className="review-row-line">
                <span className="cr-list-row__title">{g.title}</span>
                {isMarked(g) && <span className="cr-tag review-row-tag">looks good</span>}
              </span>
              <span className="cr-list-row__sub review-row-summary">{g.summary}</span>
              <span className="review-row-line">
                <span className="cr-list-row__sub">
                  {g.projectName} · {fileCount(g.files.length + g.newFiles.length)}
                </span>
                <span className="cr-list-row__fact">
                  {g.finishedAt ? `finished ${relativeTime(g.finishedAt)}` : ''}
                </span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}
