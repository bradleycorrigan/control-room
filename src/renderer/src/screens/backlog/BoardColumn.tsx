import { type JiraColumn, type JiraIssue } from '../../api'
import { Avatar, PriorityGlyph, StatusGlyph } from '../backlogGlyphs'
import { DRAG_TYPE } from '../backlogStatus'
import { useDropHighlight } from './useDropHighlight'
import { PickCheck } from '../../components/selection'
import { formatWork, hoursLeft } from './cyclePlan'
import { EditField, RowActions, ticketHandlers } from './shared'
import {
  AgeMark,
  BranchMark,
  Editable,
  EpicTag,
  EstimateTag,
  SessionChip,
  SlackButton
} from './ListRows'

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
  const work = formatWork(hoursLeft(items))
  const edit = (field: EditField, issue: JiraIssue): ((a: HTMLElement) => void) | undefined =>
    p.selected.length ? undefined : (a) => p.onEdit(field, issue, a)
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
          {work && (
            <span className="backlog-group-work" title="Estimated work not done yet">
              {work}
            </span>
          )}
        </h3>
      )}
      {filteredOut && (
        <p className="backlog-column-note">Filtered out. Drop a ticket here to move it.</p>
      )}
      <div className="backlog-column-cards">
        {items.map((issue) => {
          const selecting = p.selected.length > 0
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
              <div className="backlog-card-top">
                <span className="backlog-row-key">{issue.key}</span>
                {/* In the gap after the key: it covers nothing and moves nothing. */}
                <PickCheck
                  on={p.selected.includes(issue.key)}
                  label={`Select ${issue.key}`}
                  className={`backlog-card-pick${selecting ? ' backlog-card-pick--shown' : ''}`}
                  onToggle={() => p.onSelect(issue.key, 'toggle')}
                />
                <span className="backlog-card-spacer" />
                <SlackButton issue={issue} />
                <AgeMark issue={issue} />
                <Editable
                  label={`Assignee: ${issue.assignee ?? 'unassigned'}`}
                  onEdit={edit('assignee', issue)}
                >
                  <Avatar name={issue.assignee} />
                </Editable>
              </div>
              <div className="backlog-card-summary">{issue.summary}</div>
              <div className="backlog-card-facts">
                <Editable
                  label={`Priority: ${issue.priority ?? 'none'}`}
                  onEdit={edit('priority', issue)}
                >
                  <PriorityGlyph priority={issue.priority} />
                </Editable>
                {p.showEpic && (
                  <EpicTag
                    issue={issue}
                    onEdit={edit('epic', issue)}
                    onFilter={selecting ? undefined : p.onFilter}
                  />
                )}
                <span className="backlog-card-spacer" />
                <EstimateTag issue={issue} onEdit={edit('estimate', issue)} />
              </div>
              {(entries.length > 0 || issue.pullRequests) && (
                <div className="backlog-card-foot">
                  <SessionChip entries={entries} onOpenSession={p.onOpenSession} />
                  {entries.length > 0 && <span className="backlog-card-spacer" />}
                  <BranchMark
                    issue={issue}
                    entries={entries}
                    prFor={p.prFor}
                    onCopy={p.onCopy}
                    words
                  />
                </div>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}
