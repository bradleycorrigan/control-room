import { useChiefUi } from '../state/useChief'
import type { ReviewQueue } from '../state/useReviewQueue'
import ChiefSays from './ChiefSays'
import ChiefQuote from './ChiefQuote'
import ChiefActions from './ChiefActions'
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
 * and "Looks good" live there, in each project's "To review" group. Each card
 * has See changes and Open session. It sits in the Chief tab's side panel.
 */
export default function ReviewList({ queue, onOpenBranch }: Props): React.JSX.Element {
  const ui = useChiefUi()
  const { groups, isMarked } = queue

  return (
    <div className="chief-side-cards" role="list" data-review-list>
      {groups.map((g) => (
        <ChiefSays
          key={g.sessionId}
          at={g.finishedAt ?? 0}
          dot="done"
          title={g.title}
          what={[
            g.projectName,
            fileCount(g.files.length + g.newFiles.length),
            isMarked(g) ? 'looks good' : null
          ]
            .filter(Boolean)
            .join(' · ')}
          time={false}
          boxed
          onOpenTitle={() => ui.openSessionKey(`record:${g.sessionId}`)}
          role="listitem"
          data-review-group={g.sessionId}
        >
          {g.summary && <ChiefQuote text={g.summary} />}
          <ChiefActions
            menuLabel={`More for ${g.title}`}
            actions={[
              {
                label: 'See changes',
                primary: true,
                outlined: true,
                onClick: () => void onOpenBranch(g.sessionId),
                attrs: { 'data-review-open': true }
              },
              {
                label: 'Open session',
                extra: true,
                onClick: () => ui.openSessionKey(`record:${g.sessionId}`),
                attrs: { 'data-chief-open-session': true }
              }
            ]}
          />
        </ChiefSays>
      ))}
    </div>
  )
}
