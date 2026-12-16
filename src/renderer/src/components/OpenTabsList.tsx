import { useState } from 'react'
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
  /** Move the tab at index `from` to where the tab at index `to` is, as in the strip. */
  onReorder: (from: number, to: number) => void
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
  onReorder,
  tabLayout
}: OpenTabsProps): React.JSX.Element {
  const { layout } = tabLayout
  const hidden = hiddenTabs(
    tabs.map((s) => s.key),
    layout
  )
  const visibleKeys = tabs.map((s) => s.key).filter((k) => !hidden.has(k) || k === activeKey)
  const cmdHeld = useCmdHeld()

  // Dragging a row: what it is over decides the highlight. A group box lights
  // up in its colour, a row shows a line where the drop would land, and the
  // loose strip means "leave the group".
  const [dragKey, setDragKey] = useState<string | null>(null)
  type Over = { row: string } | { group: string } | { loose: true } | null
  const [over, setOver] = useState<Over>(null)
  const overRow = over && 'row' in over ? over.row : null
  const overGroup = over && 'group' in over ? over.group : null
  const endDrag = (): void => {
    setDragKey(null)
    setOver(null)
  }
  const dragIndex = dragKey ? tabs.findIndex((s) => s.key === dragKey) : -1
  const dragGroup = dragKey ? layout.groupOf[dragKey] : undefined
  const groupOfRow = (key: string): string | undefined => layout.groupOf[key]
  const accept = (e: React.DragEvent, next: Over): void => {
    if (dragKey === null) return
    e.preventDefault()
    e.stopPropagation()
    e.dataTransfer.dropEffect = 'move'
    setOver(next)
  }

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
            dragKey === session.key && 'open-tab--dragging',
            overRow === session.key &&
              dragKey !== session.key &&
              (dragIndex < tabs.indexOf(session)
                ? 'open-tab--drop-after'
                : 'open-tab--drop-before'),
            session.unread && !active && 'open-tab--unread'
          ]
            .filter(Boolean)
            .join(' ')}
          title={title}
          data-open-tab={session.key}
          draggable
          onDragStart={(e) => {
            e.dataTransfer.effectAllowed = 'move'
            e.dataTransfer.setData('text/plain', session.key)
            setDragKey(session.key)
          }}
          onDragOver={(e) => accept(e, { row: session.key })}
          onDrop={(e) => {
            if (dragKey === null) return
            e.preventDefault()
            e.stopPropagation()
            const to = tabs.indexOf(session)
            if (dragIndex >= 0 && dragIndex !== to) onReorder(dragIndex, to)
            endDrag()
          }}
          onDragEnd={endDrag}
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
      onDragOver={(e) => accept(e, { loose: true })}
      onDrop={(e) => {
        if (dragKey === null) return
        e.preventDefault()
        if (dragGroup) tabLayout.moveToGroup([dragKey], null)
        endDrag()
      }}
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
            className={
              overGroup === group.id || (overRow && groupOfRow(overRow) === group.id)
                ? 'open-tabs-group open-tabs-group--drop'
                : 'open-tabs-group'
            }
            onDragOver={(e) => accept(e, { group: group.id })}
            onDrop={(e) => {
              if (dragKey === null) return
              e.preventDefault()
              e.stopPropagation()
              if (dragGroup !== group.id) tabLayout.moveToGroup([dragKey], group.id)
              endDrag()
            }}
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
      {/* Only while a grouped tab is in the air: the place to drop it to leave its group. */}
      {dragGroup && (
        <div
          className={
            over && 'loose' in over ? 'open-tabs-leave open-tabs-leave--over' : 'open-tabs-leave'
          }
          data-open-leave
        >
          Drop here to leave the group
        </div>
      )}
    </div>
  )
}
