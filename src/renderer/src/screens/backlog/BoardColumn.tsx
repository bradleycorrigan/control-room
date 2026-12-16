import { type JiraColumn, type JiraIssue } from '../../api'
import { Avatar, PriorityGlyph, StatusGlyph } from '../backlogGlyphs'
import { DRAG_TYPE } from '../backlogStatus'
import { useDropHighlight } from './useDropHighlight'
import { PickCheck } from '../../components/selection'
import { RowActions, ticketHandlers } from './shared'
import { BranchMark, Editable, IssuePills, SessionChip, SlackButton } from './ListRows'

export function BoardColumn({
  column,
  category,
  items,
  onDropIssue,
  headless = false,
  filteredOut = false,
  ...p
}: {
  column: JiraColumn
  category: string
  items: JiraIssue[]
  onDropIssue: (key: string) => void
  /** In a swimlane: the header is shown once above all lanes instead. */
  headless?: boolean
  /** Its tickets are hidden by the status filter; it's still a drop target. */
  filteredOut?: boolean
} & RowActions): React.JSX.Element {
  const { over, enter, leave, clear } = useDropHighlight()
  return (
    <div
      className={[
        'backlog-column',
        over ? 'backlog-column--over' : '',
        filteredOut ? 'backlog-column--filtered' : ''
      ].join(' ')}
      data-status={column.name}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes(DRAG_TYPE)) return
        e.preventDefault()
        e.dataTransfer.dropEffect = 'move'
        enter()
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) leave()
      }}
      onDrop={(e) => {
        e.preventDefault()
        e.stopPropagation()
        clear()
        const key = e.dataTransfer.getData(DRAG_TYPE)
        if (key) onDropIssue(key)
      }}
    >
      {!headless && (
        <h3 className="backlog-column-title">
          <StatusGlyph name={column.name} category={category} />
          <span className="backlog-group-name" title={column.statuses.join(', ')}>
            {column.name}
          </span>
          <span className="backlog-group-count">{filteredOut ? 'hidden' : items.length}</span>
        </h3>
      )}
      {filteredOut && (
        <p className="backlog-column-note">Filtered out. Drop a ticket here to move it.</p>
      )}
      <div className="backlog-column-cards">
        {items.map((issue) => {
          const entries = p.sessionsFor(issue)
          return (
            <div
              key={issue.key}
              className={[
                'backlog-card',
                entries.length ? 'backlog-card--in-session' : '',
                p.openKey === issue.key ? 'backlog-card--selected' : '',
                p.selected.includes(issue.key) ? 'backlog-card--picked' : ''
              ].join(' ')}
              data-issue={issue.key}
              data-nav-item=""
              {...ticketHandlers(issue, p)}
            >
              {/* In the bottom-right corner, the one spot on a card that does
                  nothing else (priority and assignee are both click-to-edit);
                  it takes no room until it shows. */}
              <PickCheck
                on={p.selected.includes(issue.key)}
                label={`Select ${issue.key}`}
                className={`backlog-card-pick${p.selected.length ? ' backlog-card-pick--shown' : ''}`}
                onToggle={() => p.onSelect(issue.key, 'toggle')}
              />
              <div className="backlog-card-top">
                <Editable
                  label={`Priority: ${issue.priority ?? 'none'}`}
                  onEdit={p.selected.length ? undefined : (a) => p.onEdit('priority', issue, a)}
                >
                  <PriorityGlyph priority={issue.priority} />
                </Editable>
                <span className="backlog-row-key">{issue.key}</span>
                <span className="backlog-card-spacer" />
                <BranchMark issue={issue} entries={entries} prFor={p.prFor} onCopy={p.onCopy} />
                <SlackButton issue={issue} />
                <Editable
                  label={`Assignee: ${issue.assignee ?? 'unassigned'}`}
                  onEdit={p.selected.length ? undefined : (a) => p.onEdit('assignee', issue, a)}
                >
                  <Avatar name={issue.assignee} />
                </Editable>
              </div>
              <div className="backlog-card-summary">{issue.summary}</div>
              <IssuePills
                issue={issue}
                showStatus={false}
                showEpic={p.showEpic}
                showCycle={p.showCycle}
                compact
                onEdit={
                  p.selected.length ? undefined : (field, anchor) => p.onEdit(field, issue, anchor)
                }
              />
              <SessionChip entries={entries} onOpenSession={p.onOpenSession} />
            </div>
          )
        })}
      </div>
    </div>
  )
}
