import { relativeTime } from '../lib/format-time'
import type { ReviewQueue } from '../state/useReviewQueue'
import { ChiefSideRow } from './ChiefSideRow'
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
 * only says where to look. It sits in the Chief tab's side panel.
 */
export default function ReviewList({ queue, onOpenBranch }: Props): React.JSX.Element {
  const { groups, loaded, isMarked } = queue

  if (loaded && groups.length === 0) {
    return (
      <p className="chief-side-empty" data-review-empty>
        Nothing finished is waiting on you.
      </p>
    )
  }

  return (
    <div className="chief-srows" data-review-list>
      {groups.map((g) => (
        <ChiefSideRow
          key={g.sessionId}
          dot="done"
          title={g.title}
          sub={`${g.projectName} · ${fileCount(g.files.length + g.newFiles.length)} · ${g.summary}`}
          tag={isMarked(g) ? 'looks good' : undefined}
          fact={g.finishedAt ? relativeTime(g.finishedAt) : undefined}
          onOpen={() => onOpenBranch(g.sessionId)}
          menu={[]}
          menuLabel={`More for ${g.title}`}
          data-review-group={g.sessionId}
        />
      ))}
    </div>
  )
}
