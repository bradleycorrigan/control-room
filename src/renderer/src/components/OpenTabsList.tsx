import type { LiveSession } from '../../../main/store/types'
import { STATUS_WORDS } from './primitives/Badge'
import { Count, Icon, StatusDot } from './primitives'
import TabGroupPill from './TabGroupPill'
import { statusSummary, tabShortcut, tabTitle } from '../lib/tabSummary'
import { useCmdHeld } from '../state/useCmdHeld'
import SessionPeek from './SessionPeek'
import { groupLabel, hiddenTabs, tabRuns } from '../lib/tabLayout'
import type { TabLayoutActions } from '../state/useTabLayout'
import './open-tabs.css'

export interface OpenTabsProps {
  tabs: LiveSession[]
  /** null: the Sessions list is showing. */
  activeKey: string | null
  /** Unread sessions anywhere, shown beside the list row. */
  homeUnread: number
  onHome: () => void
  onSelect: (key: string) => void
  onClose: (key: string) => void
  tabLayout: TabLayoutActions
}

/**
 * The sidebar's Open page: the sessions you have open, as vertical tabs.
 * The same tabs, order, groups and folding as the strip over a session (one
 * layout, shared), so a group folded here is folded there. Groups are folders
 * headed by their coloured pill; clicking the head folds the group.
 */
export default function OpenTabsList({
  tabs,
  activeKey,
  homeUnread,
  onHome,
  onSelect,
  onClose,
  tabLayout
}: OpenTabsProps): React.JSX.Element {
  const { layout } = tabLayout
  const hidden = hiddenTabs(
    tabs.map((s) => s.key),
    layout
  )
  const visibleKeys = tabs.map((s) => s.key).filter((k) => !hidden.has(k) || k === activeKey)
  const cmdHeld = useCmdHeld()

  const row = (session: LiveSession, grouped: boolean): React.JSX.Element => {
    const active = session.key === activeKey
    const title = tabTitle(session)
    const shortcut = tabShortcut(session.key, visibleKeys)
    return (
      <SessionPeek key={session.key} session={session}>
        <div
          role="tab"
          aria-selected={active}
          tabIndex={active ? 0 : -1}
          className={[
            'open-tab',
            grouped && 'open-tab--grouped',
            active && 'open-tab--active',
            session.unread && !active && 'open-tab--unread'
          ]
            .filter(Boolean)
            .join(' ')}
          title={title}
          data-open-tab={session.key}
          onClick={() => onSelect(session.key)}
          onAuxClick={(e) => {
            if (e.button === 1) onClose(session.key)
          }}
        >
          {cmdHeld && shortcut ? (
            <span className="cr-kbd-hint" data-kbd-hint>
              {shortcut}
            </span>
          ) : (
            <StatusDot
              status={session.status}
              size={10}
              read={!session.unread}
              aria-label={session.unread ? 'unread' : undefined}
            />
          )}
          <span
            className={
              session.status === 'working' ? 'open-tab-title cr-working-title' : 'open-tab-title'
            }
          >
            {title}
          </span>
          <span className="open-tab-status">{STATUS_WORDS[session.status]}</span>
          <button
            type="button"
            className="open-tab-close"
            aria-label={`Close ${title}`}
            onClick={(e) => {
              e.stopPropagation()
              onClose(session.key)
            }}
          >
            <Icon name="X" size={12} />
          </button>
        </div>
      </SessionPeek>
    )
  }

  return (
    <div
      className="open-tabs"
      role="tablist"
      aria-orientation="vertical"
      aria-label="Open sessions"
    >
      {/* The full Sessions list, where tabs come from: the strip's house. */}
      <button
        type="button"
        className={activeKey === null ? 'open-tabs-home open-tabs-home--active' : 'open-tabs-home'}
        onClick={onHome}
        data-open-tabs-home
      >
        <Icon name="House" size={14} />
        <span className="open-tab-title">All sessions</span>
        {homeUnread > 0 && <Count value={homeUnread} />}
      </button>
      {tabs.length === 0 && (
        <p className="open-tabs-empty">
          Nothing open. Sessions you open from the list or a project show up here.
        </p>
      )}
      {tabRuns(tabs, layout).map((run) => {
        const group = run.group
        if (!group) return row(run.items[0].session, false)
        const folded = run.items.filter((i) => hidden.has(i.session.key)).map((i) => i.session)
        const label = groupLabel(group)
        return (
          <div
            key={group.id}
            role="group"
            aria-label={label}
            className="open-tabs-group"
            style={{ '--tab-colour': `var(--label-${group.colour})` } as React.CSSProperties}
          >
            <button
              type="button"
              className="open-tabs-group-head"
              aria-expanded={!group.collapsed}
              aria-label={`${label}, ${run.items.length} ${run.items.length === 1 ? 'tab' : 'tabs'}${folded.length > 0 ? `, folded: ${statusSummary(folded)}` : ''}`}
              data-open-group={group.id}
              onClick={() => tabLayout.updateGroup(group.id, { collapsed: !group.collapsed })}
            >
              <Icon name={group.collapsed ? 'ChevronRight' : 'ChevronDown'} size={12} />
              <TabGroupPill
                group={group}
                hidden={folded}
                current={folded.some((f) => f.key === activeKey)}
              />
              <span className="open-tabs-group-count">{run.items.length}</span>
            </button>
            {run.items.filter((i) => !hidden.has(i.session.key)).map((i) => row(i.session, true))}
          </div>
        )
      })}
    </div>
  )
}
