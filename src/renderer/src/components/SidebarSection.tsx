import { Icon } from './primitives'
import { useStoredState } from '../state/useStoredState'

/**
 * A sidebar section: a small muted caption over its rows. The one caption
 * every page's sidebar uses (Tickets, Chief, Artifacts, Settings, a project's
 * branches), so they read as one app. By default the caption folds the section
 * (remembered); `fold={false}` makes it a plain label. `action` sits at the
 * caption's right, for a "+" that adds to the section.
 */
export function SidebarSection({
  id,
  title,
  first = false,
  count,
  defaultFolded = false,
  fold = true,
  action,
  children
}: {
  id: string
  title: string
  first?: boolean
  /** Starts folded until the person opens it. */
  defaultFolded?: boolean
  /** A number after the label, as on the rows. Leave it off, or the section out, when it is 0. */
  count?: number
  /** False: the caption is a label, not a fold button. */
  fold?: boolean
  action?: React.ReactNode
  children: React.ReactNode
}): React.JSX.Element {
  const [folded, setFolded] = useStoredState<boolean>(`backlog-sidebar-fold-${id}`, defaultFolded)
  const shut = fold && folded
  const label = (
    <>
      <span className="projects-rail-title">{title}</span>
      {count !== undefined && <span className="projects-rail-count">{count}</span>}
    </>
  )
  return (
    <section
      className="backlog-sidebar-section"
      data-sidebar-section={id}
      data-count={count ?? undefined}
    >
      <h2 className={`sidebar-caption${first ? ' sidebar-caption--first' : ''}`}>
        {fold ? (
          <button
            type="button"
            className="backlog-sidebar-section-head"
            aria-expanded={!folded}
            onClick={() => setFolded(!folded)}
          >
            {label}
            <Icon name={folded ? 'ChevronRight' : 'ChevronDown'} size={12} />
          </button>
        ) : (
          <span className="backlog-sidebar-section-head backlog-sidebar-section-head--label">
            {label}
          </span>
        )}
        {action}
      </h2>
      {!shut && children}
    </section>
  )
}
