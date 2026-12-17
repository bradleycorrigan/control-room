import { useLayoutEffect, useRef, useState } from 'react'
import { Button, Card, Icon, IconTile, IconButton, StatusDot } from './primitives'
import type { Project } from '../../../main/store/types'
import { formatHomePath } from '../lib/format-path'
import { useHomeDir } from '../state/useHomeDir'
import { relativeTime } from '../lib/format-time'
import { heatLevel, weeksThatFit } from '../lib/activity-strip'

interface Props {
  project: Project
  lastChangedAt: number | null
  activeCount: number
  /** Every session of this project, all time: kept on the card for sorting checks. */
  totalCount: number
  /** Prompts typed to Claude per day, oldest first, ending today (from a Monday). */
  activity: number[]
  /** When Claude's prompt history starts: days before it have no data, not zero. */
  historySince?: number | null
  /** No session in the last 30 days: the card reads at lower emphasis. */
  quiet?: boolean
  onOpen: () => void
  onPin: () => void
  onEdit: () => void
  onRemove: () => void
  renaming?: boolean
  renameValue?: string
  renameBusy?: boolean
  renameError?: string | null
  onRenameChange?: (value: string) => void
  onRenameSubmit?: () => void
  onRenameCancel?: () => void
  /** The tidy-up chip, in a row kept at the card's foot even when empty. */
  footer?: React.ReactNode
}

/** A project card in the Projects grid: folder glyph, name, mono path, a
 * 14-day strip of sessions started per day, and a footer with the running
 * count and the last change. Every row has a fixed slot, so cards in a row
 * line up whatever a project has. Hover raises the card and shows the
 * actions. */
function startOfDay(ms: number): number {
  const d = new Date(ms)
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}

export default function ProjectRow({
  project,
  lastChangedAt,
  activeCount,
  totalCount,
  activity,
  historySince = null,
  quiet = false,
  onOpen,
  onPin,
  onEdit,
  onRemove,
  renaming = false,
  renameValue = '',
  renameBusy = false,
  renameError = null,
  onRenameChange,
  onRenameSubmit,
  onRenameCancel,
  footer
}: Props): React.JSX.Element {
  const isGeneral = project.id === 'general'
  const iconName = isGeneral ? 'Terminal' : 'Folder'
  const homeDir = useHomeDir()
  const displayPath = formatHomePath(project.repoPath, homeDir)
  // As many whole weeks as the card is wide, as on GitHub: fixed squares,
  // more history on a wider card. `activity` covers the most it could need.
  const mapRef = useRef<HTMLDivElement>(null)
  const [weeks, setWeeks] = useState(18)
  useLayoutEffect(() => {
    const el = mapRef.current
    if (!el) return undefined
    const fit = (): void => setWeeks(weeksThatFit(el.clientWidth))
    fit()
    const ro = new ResizeObserver(fit)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  // `activity` starts on a Monday, so its length says which weekday today is.
  const thisWeek = ((activity.length - 1) % 7) + 1
  const shown = activity.slice(-(7 * (weeks - 1) + thisWeek))
  const maxCount = Math.max(1, ...shown)
  const startedInWindow = shown.reduce((sum, n) => sum + n, 0)

  return (
    <Card
      level="flat"
      className={`project-row-card${quiet ? ' project-row-card--quiet' : ''}`}
      data-session-count={totalCount}
      onClick={onOpen}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          onOpen()
        }
      }}
    >
      <div className="project-row-head">
        <IconTile icon={iconName} size={28} />
        {renaming ? (
          <form
            className="project-row-rename-form"
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => {
              e.preventDefault()
              onRenameSubmit?.()
            }}
          >
            <input
              autoFocus
              value={renameValue}
              onChange={(e) => onRenameChange?.(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') onRenameCancel?.()
              }}
              disabled={renameBusy}
            />
            <Button type="submit" size="compact" disabled={renameBusy}>
              {renameBusy ? 'Saving…' : 'Save'}
            </Button>
            <Button
              type="button"
              size="compact"
              variant="ghost"
              onClick={onRenameCancel}
              disabled={renameBusy}
            >
              Cancel
            </Button>
          </form>
        ) : (
          <>
            {/* The pin is grouped with the name, so it sits beside the thing
                it describes. Shown at rest: the actions only appear on hover. */}
            <div className="project-row-title-group">
              <h3 className="project-row-name" title={project.name}>
                {project.name}
              </h3>
              {project.pinned && (
                <span className="project-row-pinned" aria-label="Pinned">
                  <Icon name="Pin" size={12} />
                </span>
              )}
            </div>
            {/* Over the card's top-right corner, so showing them moves nothing. */}
            <div className="project-row-actions" onClick={(e) => e.stopPropagation()}>
              <IconButton
                icon={project.pinned ? 'PinOff' : 'Pin'}
                label={project.pinned ? 'Unpin project' : 'Pin project'}
                tooltip={project.pinned ? 'Unpin' : 'Pin to the top'}
                size={28}
                variant="ghost"
                onClick={onPin}
              />
              <IconButton
                icon="Pencil"
                label="Rename project"
                size={28}
                variant="ghost"
                onClick={onEdit}
              />
              <IconButton
                icon="Trash2"
                label="Remove project"
                size={28}
                variant="ghost"
                onClick={onRemove}
              />
            </div>
          </>
        )}
      </div>
      {/* The rtl/ellipsis trick below truncates from the start so the end of a
          long path (the part that tells projects apart) stays visible. Plain
          text inside it puts the leading "/" at the end instead, so a <bdi>
          isolates the path's own direction from that trick. */}
      <p className="project-row-path" title={project.repoPath}>
        <bdi>{displayPath}</bdi>
      </p>
      {renameError && <p className="project-row-error">{renameError}</p>}
      <div className="project-strip-head">
        <span>Last {weeks} weeks</span>
        {/* Prompts in the weeks shown, not every session ever: the old total
            sat beside "Last N weeks" and counted from the beginning. */}
        <span>
          {startedInWindow} prompt{startedInWindow === 1 ? '' : 's'}
        </span>
      </div>
      {/* GitHub-style: a column per week (Monday at the top), a square per
          day, darker for more prompts that day. Days before Claude's history
          begins are outlined only: no data, rather than a quiet day. */}
      <div
        ref={mapRef}
        className="project-heatmap"
        role="img"
        aria-label={`${startedInWindow} prompt${startedInWindow === 1 ? '' : 's'} in the last ${weeks} weeks`}
      >
        {shown.map((n, i) => {
          const day = new Date()
          day.setHours(12, 0, 0, 0)
          day.setDate(day.getDate() - (shown.length - 1 - i))
          const when = day.toLocaleDateString(undefined, {
            weekday: 'short',
            day: 'numeric',
            month: 'short'
          })
          const before = historySince !== null && day.getTime() < startOfDay(historySince)
          return (
            <span
              key={i}
              className={
                before
                  ? 'project-heatmap-day project-heatmap-day--none'
                  : `project-heatmap-day project-heatmap-day--${heatLevel(n, maxCount)}`
              }
              data-count={before ? undefined : n}
              title={
                before
                  ? `${when}: before Claude's history starts`
                  : `${n === 0 ? 'No' : n} prompt${n === 1 ? '' : 's'}, ${when}`
              }
            />
          )
        })}
      </div>
      <div className="project-row-foot">
        <span className="project-row-running">
          <StatusDot status={activeCount > 0 ? 'working' : 'stopped'} size={8} />
          {activeCount > 0 ? `${activeCount} running` : 'no sessions running'}
        </span>
        <span className="project-row-changed">{relativeTime(lastChangedAt)}</span>
      </div>
      <div className="project-row-tidy">{footer}</div>
    </Card>
  )
}
