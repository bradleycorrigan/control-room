import { keyStore, keyText } from '../../lib/platform'
import { Fragment, useRef, useState } from 'react'
import {
  Button,
  Icon,
  IconButton,
  Input,
  Popover,
  type IconName,
  Step,
  Steps
} from '../../components/primitives'
import { configureJira, openExternal, type SavedView, type JiraStatus } from '../../api'
import { Avatar, StatusGlyph } from '../backlogGlyphs'
import { CycleFilter, GROUP_LABELS, GroupBy, SORT_OPTIONS, SortBy, UNASSIGNED } from './shared'

/** Cycle and status filters, in one menu; the button counts what's active. */
export function FilterMenu({
  cycles,
  onCycles,
  sprintName,
  activeSprintId,
  onPlanCycle,
  upcoming,
  columns,
  hidden,
  onHidden,
  people,
  assignees,
  assigneesNarrowed,
  onAssignees,
  epicActive,
  onClearEpic
}: {
  /** [] is every open ticket. */
  cycles: CycleFilter[]
  onCycles: (c: CycleFilter[]) => void
  sprintName: string | null
  /** The active cycle's id, for "Plan cycle" on that row — null with none open. */
  activeSprintId: number | null
  /** Opens the planning view for a cycle — reachable here even with the
   * sidebar hidden, where the sidebar row's own hover action isn't. */
  onPlanCycle: (sprintId: number) => void
  upcoming: { id: number; name: string }[]
  columns: { name: string; category: string; count: number }[]
  hidden: string[]
  onHidden: (names: string[]) => void
  people: { value: string; label: string; count: number }[]
  /** The people shown: the tab's, or the ones picked here. */
  assignees: string[]
  /** Picked here, beyond a tab: counts as a filter. */
  assigneesNarrowed: boolean
  onAssignees: (picked: string[]) => void
  epicActive: boolean
  onClearEpic: () => void
}): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const anchor = useRef<HTMLDivElement>(null)
  const active =
    (cycles.length > 0 ? 1 : 0) +
    (hidden.length > 0 ? 1 : 0) +
    (assigneesNarrowed ? 1 : 0) +
    (epicActive ? 1 : 0)
  const doneColumns = columns.filter((c) => c.category === 'done').map((c) => c.name)
  const doneHidden = doneColumns.length > 0 && doneColumns.every((n) => hidden.includes(n))
  // "All open" clears the cycle filter; each cycle is a checkbox, so several
  // can be shown together.
  const radio = (value: CycleFilter, label: string): React.JSX.Element => {
    const on = value === 'all' ? cycles.length === 0 : cycles.includes(value)
    return (
      <button
        type="button"
        role={value === 'all' ? 'menuitemradio' : 'menuitemcheckbox'}
        aria-checked={on}
        className="cr-popover-item backlog-menu-item"
        onClick={() =>
          onCycles(
            value === 'all' ? [] : on ? cycles.filter((c) => c !== value) : [...cycles, value]
          )
        }
      >
        {value === 'all' ? (
          <>
            <span>{label}</span>
            {on && <Icon name="Check" size={14} />}
          </>
        ) : (
          <span className="backlog-menu-item-label">
            <span className={`backlog-check-box${on ? ' backlog-check-box--on' : ''}`}>
              {on && <Icon name="Check" size={11} />}
            </span>
            {label}
          </span>
        )}
      </button>
    )
  }
  /** A cycle's filter row, with a "Plan" action reachable here too — the
   * only way in when the sidebar (whose row has its own hover action) is
   * hidden. */
  const cycleRow = (
    value: CycleFilter,
    label: string,
    planId: number | null
  ): React.JSX.Element => (
    <div className="backlog-menu-cycle-row">
      {radio(value, label)}
      {planId !== null && (
        <IconButton
          icon="LayoutList"
          label={`Plan ${label}`}
          tooltip="Plan cycle"
          size={28}
          onClick={() => {
            setOpen(false)
            onPlanCycle(planId)
          }}
        />
      )}
    </div>
  )
  return (
    <div ref={anchor}>
      <button
        type="button"
        className={`backlog-menu-button${active ? ' backlog-menu-button--active' : ''}`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Filter${active ? `: ${active} active` : ''}`}
        onClick={() => setOpen((v) => !v)}
      >
        <Icon name="ListFilter" size={14} />
        Filter
        {active > 0 && <span className="backlog-menu-badge">{active}</span>}
      </button>
      <Popover
        open={open}
        onClose={() => setOpen(false)}
        anchorRef={anchor}
        placement="bottom-end"
        className="backlog-menu backlog-filter-menu"
        aria-label="Filter"
      >
        <div className="backlog-menu-heading">Cycle</div>
        {radio('all', 'All open')}
        {cycleRow(
          'current',
          sprintName ? `Current cycle (${sprintName})` : 'Current cycle',
          activeSprintId
        )}
        {upcoming.map((sp) => (
          <Fragment key={sp.id}>{cycleRow(`sprint:${sp.id}`, sp.name, sp.id)}</Fragment>
        ))}
        {radio('backlog', 'Backlog')}
        <div className="backlog-menu-separator" role="separator" />
        <div className="backlog-menu-heading backlog-menu-heading--row">
          Status
          {doneColumns.length > 0 && (
            <button
              type="button"
              className="backlog-link backlog-link--quiet"
              onClick={() =>
                onHidden(
                  doneHidden
                    ? hidden.filter((n) => !doneColumns.includes(n))
                    : [...new Set([...hidden, ...doneColumns])]
                )
              }
            >
              {doneHidden ? 'Show done' : 'Hide done'}
            </button>
          )}
        </div>
        {columns.map((c) => {
          const shown = !hidden.includes(c.name)
          return (
            <button
              key={c.name}
              type="button"
              role="menuitemcheckbox"
              data-status-option=""
              aria-checked={shown}
              className="cr-popover-item backlog-menu-item"
              onClick={() =>
                onHidden(shown ? [...hidden, c.name] : hidden.filter((n) => n !== c.name))
              }
            >
              <span className="backlog-menu-item-label">
                <span className={`backlog-check-box${shown ? ' backlog-check-box--on' : ''}`}>
                  {shown && <Icon name="Check" size={11} />}
                </span>
                <StatusGlyph name={c.name} category={c.category} />
                {c.name}
              </span>
              <span className="backlog-group-count">{c.count}</span>
            </button>
          )
        })}
        <div className="backlog-menu-separator" role="separator" />
        <div className="backlog-menu-heading backlog-menu-heading--row">
          Assignee
          {assignees.length > 0 && (
            <button
              type="button"
              className="backlog-link backlog-link--quiet"
              onClick={() => onAssignees([])}
            >
              Everyone
            </button>
          )}
        </div>
        <div className="backlog-filter-people">
          {people.map((p) => {
            // No pick means everyone, so everyone shows ticked; untick one to
            // leave them out, and ticking the last one back is Everyone again.
            const everyone = assignees.length === 0
            const on = everyone || assignees.includes(p.value)
            const toggle = (): void => {
              const picked = everyone
                ? people.map((x) => x.value).filter((v) => v !== p.value)
                : on
                  ? assignees.filter((a) => a !== p.value)
                  : [...assignees, p.value]
              onAssignees(people.every((x) => picked.includes(x.value)) ? [] : picked)
            }
            return (
              <button
                key={p.value}
                type="button"
                role="menuitemcheckbox"
                aria-checked={on}
                className="cr-popover-item backlog-menu-item"
                onClick={toggle}
              >
                <span className="backlog-menu-item-label">
                  <span className={`backlog-check-box${on ? ' backlog-check-box--on' : ''}`}>
                    {on && <Icon name="Check" size={11} />}
                  </span>
                  <Avatar name={p.value === UNASSIGNED ? null : p.label} size={16} />
                  {p.label}
                </span>
                {/* Just them, in one click, without unticking everyone else. */}
                <span
                  role="button"
                  tabIndex={-1}
                  className="backlog-filter-only"
                  onClick={(e) => {
                    e.stopPropagation()
                    onAssignees([p.value])
                  }}
                >
                  Only
                </span>
                <span className="backlog-group-count">{p.count}</span>
              </button>
            )
          })}
        </div>
        {active > 0 && (
          <>
            <div className="backlog-menu-separator" role="separator" />
            <button
              type="button"
              className="cr-popover-item"
              onClick={() => {
                onCycles([])
                onHidden([])
                onAssignees([])
                onClearEpic()
              }}
            >
              Clear filters
            </button>
          </>
        )}
      </Popover>
    </div>
  )
}
export function DisplayMenu({
  grouping,
  onGrouping,
  sort,
  onSort,
  onCollapseAll,
  anyCollapsed,
  onColumns
}: {
  grouping: GroupBy[]
  onGrouping: (next: GroupBy[]) => void
  sort: SortBy
  onSort: (next: SortBy) => void
  onCollapseAll: (collapse: boolean) => void
  anyCollapsed: boolean
  onColumns: () => void
}): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const anchor = useRef<HTMLDivElement>(null)
  const toggle = (g: GroupBy): void => {
    if (grouping.includes(g)) {
      const next = grouping.filter((x) => x !== g)
      onGrouping(next.length ? next : ['status'])
    } else {
      onGrouping(grouping.length >= 2 ? [grouping[0], g] : [...grouping, g])
    }
  }
  return (
    <div ref={anchor}>
      <button
        type="button"
        className="backlog-menu-button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Display: grouped by ${grouping.map((g) => GROUP_LABELS[g]).join(', then ')}`}
        onClick={() => setOpen((v) => !v)}
      >
        <Icon name="SlidersHorizontal" size={14} />
        Display
      </button>
      <Popover
        open={open}
        onClose={() => setOpen(false)}
        anchorRef={anchor}
        placement="bottom-end"
        className="backlog-menu backlog-display-menu"
        aria-label="Display"
      >
        <div className="backlog-menu-heading backlog-menu-heading--row">
          Group by, up to two in order
          {grouping.length === 2 && (
            <button
              type="button"
              className="backlog-link backlog-link--quiet"
              aria-label={`Swap order: ${GROUP_LABELS[grouping[1]]} first`}
              onClick={() => onGrouping([grouping[1], grouping[0]])}
            >
              Swap order
            </button>
          )}
        </div>
        {(Object.keys(GROUP_LABELS) as GroupBy[]).map((g) => {
          const at = grouping.indexOf(g)
          return (
            <button
              key={g}
              type="button"
              role="menuitemcheckbox"
              aria-checked={at >= 0}
              className="cr-popover-item backlog-menu-item"
              onClick={() => toggle(g)}
            >
              <span>{GROUP_LABELS[g]}</span>
              {at >= 0 && <span className="backlog-group-order">{at + 1}</span>}
            </button>
          )
        })}
        <div className="backlog-menu-separator" role="separator" />
        <div className="backlog-menu-heading">Order within a group</div>
        {SORT_OPTIONS.map(([value, label]) => (
          <button
            key={value}
            type="button"
            role="menuitemradio"
            aria-checked={sort === value}
            className="cr-popover-item backlog-menu-item"
            data-sort={value}
            onClick={() => onSort(value)}
          >
            <span>{label}</span>
            {sort === value && <Icon name="Check" size={14} />}
          </button>
        ))}
        <div className="backlog-menu-separator" role="separator" />
        <button
          type="button"
          role="menuitem"
          className="cr-popover-item"
          onClick={() => onCollapseAll(!anyCollapsed)}
        >
          <Icon name={anyCollapsed ? 'ChevronsUpDown' : 'ChevronsDownUp'} size={14} />
          {anyCollapsed ? 'Expand all groups' : 'Collapse all groups'}
        </button>
        <button
          type="button"
          role="menuitem"
          className="cr-popover-item"
          onClick={() => {
            setOpen(false)
            onColumns()
          }}
        >
          <Icon name="Columns3" size={14} />
          Columns…
        </button>
      </Popover>
    </div>
  )
}
export function OverflowMenu({
  items
}: {
  items: { label: string; icon: IconName; run: () => void }[]
}): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const anchor = useRef<HTMLDivElement>(null)
  return (
    <div ref={anchor}>
      <IconButton
        icon="Ellipsis"
        label="More"
        size={28}
        variant="ghost"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      />
      <Popover
        open={open}
        onClose={() => setOpen(false)}
        anchorRef={anchor}
        placement="bottom-end"
        className="backlog-menu"
        aria-label="More"
      >
        {items.map((it) => (
          <button
            key={it.label}
            type="button"
            role="menuitem"
            className="cr-popover-item"
            onClick={() => {
              setOpen(false)
              it.run()
            }}
          >
            <Icon name={it.icon} size={14} />
            {it.label}
          </button>
        ))}
      </Popover>
    </div>
  )
}
/** Saved views as tabs beside Everyone / Mine / Unassigned; ⌥1–9 to jump. */
export function SavedViews({
  views,
  countFor,
  activeId,
  changed,
  onApply,
  onSave,
  onUpdate,
  onDelete
}: {
  views: SavedView[]
  /** In the sidebar: each view gets an icon and its ticket count. */
  countFor?: (v: SavedView) => number
  activeId: string | null
  /** The view you're in has been changed since it was opened. */
  changed: boolean
  onApply: (v: SavedView) => void
  onSave: (name: string) => void
  /** Save the changes over the view you're in. */
  onUpdate: () => void
  onDelete: (id: string) => void
}): React.JSX.Element {
  const [naming, setNaming] = useState(false)
  const [name, setName] = useState('')
  const anchor = useRef<HTMLDivElement>(null)
  return (
    <>
      {views.length > 0 && <span className="backlog-filter-divider" aria-hidden="true" />}
      {views.map((v, i) => (
        <span
          key={v.id}
          className={`backlog-view-tab${v.id === activeId ? ' backlog-view-tab--selected' : ''}`}
        >
          <button
            type="button"
            className="backlog-filter"
            title={i < 9 ? `${v.name} (${keyText(`⌥${i + 1}`)})` : v.name}
            aria-pressed={v.id === activeId}
            onClick={() => onApply(v)}
          >
            {countFor && (
              <span className="backlog-sidebar-icon">
                <Icon name="ListFilter" size={16} />
              </span>
            )}
            {countFor ? <span className="backlog-view-name">{v.name}</span> : v.name}
            {v.id === activeId && changed && (
              <span
                className="backlog-view-tab-changed"
                aria-label="changed"
                title="Changed since you opened it"
              />
            )}
            {countFor && <span className="projects-rail-count">{countFor(v)}</span>}
          </button>
          {v.id === activeId && changed && (
            <>
              <button
                type="button"
                className="backlog-link backlog-link--quiet backlog-view-tab-action"
                onClick={onUpdate}
              >
                Save
              </button>
              <button
                type="button"
                className="backlog-link backlog-link--quiet backlog-view-tab-action"
                title="Back to the view as saved"
                onClick={() => onApply(v)}
              >
                Reset
              </button>
            </>
          )}
          <button
            type="button"
            className="backlog-view-tab-remove"
            aria-label={`Delete view ${v.name}`}
            title="Delete view"
            onClick={() => onDelete(v.id)}
          >
            <Icon name="X" size={12} />
          </button>
        </span>
      ))}
      {!activeId && (
        <div ref={anchor}>
          <button
            type="button"
            className="backlog-filter backlog-filter--add"
            title="Save these filters as a view"
            onClick={() => setNaming(true)}
          >
            <Icon name="Plus" size={12} /> Save view
          </button>
          <Popover
            open={naming}
            onClose={() => setNaming(false)}
            anchorRef={anchor}
            placement="bottom-start"
            role="dialog"
            className="backlog-menu backlog-save-view"
            aria-label="Save view"
          >
            <form
              onSubmit={(e) => {
                e.preventDefault()
                if (!name.trim()) return
                onSave(name.trim())
                setName('')
                setNaming(false)
              }}
            >
              <input
                autoFocus
                className="backlog-picker-input"
                aria-label="View name"
                placeholder="Name this view"
                value={name}
                onChange={(e) => setName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    e.currentTarget.form?.requestSubmit()
                  }
                }}
              />
              <p className="backlog-note">Keeps who, cycle, grouping, list or board, and search.</p>
            </form>
          </Popover>
        </div>
      )}
    </>
  )
}
// ---------------------------------------------------------------------------

export function JiraSetup({
  encryptionUnavailable,
  onConnected
}: {
  encryptionUnavailable: boolean
  onConnected: (status: JiraStatus) => void
}): React.JSX.Element {
  const [site, setSite] = useState('')
  const [email, setEmail] = useState('')
  const [token, setToken] = useState('')
  const [projects, setProjects] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const submit = async (): Promise<void> => {
    setBusy(true)
    setError(null)
    const result = await configureJira({ site, email, token, projects: projects.split(/[\s,]+/) })
    setBusy(false)
    if (result.ok) onConnected(result.value)
    else setError(result.error)
  }

  return (
    <form
      className="backlog-setup"
      onSubmit={(e) => {
        e.preventDefault()
        void submit()
      }}
    >
      <h1 className="backlog-title">Connect Jira</h1>
      <p className="backlog-caption">
        See every ticket in your projects, edit them, move them across the board, and start a
        session from any of them. Three steps.
      </p>
      <Steps>
        <Step
          number={1}
          title="Your Jira site"
          note="Where your team’s tickets live, the email you sign in with, and the projects to show."
        >
          <label className="backlog-field">
            <span>Jira site</span>
            <Input
              placeholder="yourcompany.atlassian.net"
              value={site}
              onChange={(e) => setSite(e.target.value)}
            />
          </label>
          <label className="backlog-field">
            <span>Your Jira email</span>
            <Input
              type="email"
              placeholder="you@company.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </label>
          <label className="backlog-field">
            <span>Projects</span>
            <Input
              placeholder="PROJ, TEAM"
              value={projects}
              onChange={(e) => setProjects(e.target.value)}
            />
          </label>
        </Step>
        <Step
          number={2}
          title="An API token"
          note="Jira’s password for apps like this one. Create one, copy it, and paste it here."
        >
          <Button
            variant="outlined"
            size="compact"
            type="button"
            className="backlog-setup-token-button"
            onClick={() =>
              void openExternal('https://id.atlassian.com/manage-profile/security/api-tokens')
            }
          >
            <Icon name="ExternalLink" size={14} />
            Create a token on Atlassian
          </Button>
          <label className="backlog-field">
            <span>API token</span>
            <Input
              type="password"
              autoComplete="off"
              value={token}
              onChange={(e) => setToken(e.target.value)}
            />
          </label>
        </Step>
        <Step
          number={3}
          title="Connect"
          note={`Control Room checks with Jira before it saves anything. The token is encrypted with ${keyStore} and only ever sent to your Jira site. Changes you make here are made in Jira as you.`}
        >
          {encryptionUnavailable && (
            <p className="backlog-error">
              This Mac isn&rsquo;t letting Control Room encrypt anything right now, so the token
              can&rsquo;t be saved.
            </p>
          )}
          {error && <p className="backlog-error">{error}</p>}
          <div>
            <Button variant="filled" type="submit" disabled={busy || encryptionUnavailable}>
              {busy ? 'Checking with Jira…' : 'Connect'}
            </Button>
          </div>
        </Step>
      </Steps>
    </form>
  )
}
