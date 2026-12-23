import { isShortcutMod } from '../keyboard'
import { ariaKeys } from '../components/primitives/keyCombo'
import { useRef, useState } from 'react'
import { MenuItems } from '../components/MenuItems'
import { Popover } from '../components/primitives'
import Icon from '../components/primitives/Icon'
import type { IconName } from '../components/primitives'
import type { MenuItem } from '../components/MenuItems'
import { OverflowMenu } from './SessionsScreen'
import { GroupSwatch } from '../components/TabGroupPill'
import { SidebarSection } from '../components/SidebarSection'
import { LABEL_IDS } from '../theme/themes'
import { LABEL_NAMES } from '../lib/tabLayout'
import type { ArtifactFolder } from '../api'
import {
  DRAG_ARTIFACT,
  DRAG_FOLDER,
  dragChip,
  useArtifactLibrary,
  type Place
} from '../state/artifactLibrary'
import { useStoredState } from '../state/useStoredState'
import { useSavedMessages } from '../state/savedMessages'
import './project-rail.css'
import './artifacts.css'

const same = (a: Place, b: Place): boolean =>
  a.type === b.type &&
  (a.type !== 'folder' || (b.type === 'folder' && a.id === b.id)) &&
  (a.type !== 'tag' || (b.type === 'tag' && a.tag === b.tag))

/**
 * The Artifacts screen's side panel, a small file explorer: count tiles for
 * everything, what's unfiled and your saved messages, your folders (coloured,
 * nested; drop a card or a folder on one to move it there), your tags, and
 * what you hid at the bottom. Built from the Sessions
 * panel's own pieces so the two read as one app.
 */
export default function ArtifactsRail(): React.JSX.Element {
  const lib = useArtifactLibrary()
  const savedCount = useSavedMessages().list.length
  const all = lib.artifacts ?? []
  const visible = all.filter((a) => !a.hidden)
  const [expanded, setExpanded] = useStoredState<string[]>('cr.artifacts.expanded', [])
  // A folder being named: a new one (under `parent`), or an existing one.
  const [naming, setNaming] = useState<
    { kind: 'new'; parent: string | null } | { kind: 'rename'; id: string } | null
  >(null)
  const [dropOn, setDropOn] = useState<string | null>(null)
  // Read out by screen readers after a move made from the keyboard.
  const [said, say] = useState('')

  const directCount = (id: string): number => visible.filter((a) => a.folder === id).length
  const deepCount = (id: string): number => {
    const ids = lib.within(id)
    return visible.filter((a) => a.folder && ids.has(a.folder)).length
  }
  const children = (parent: string | null): ArtifactFolder[] =>
    lib.folders.filter((f) => f.parent === parent).sort((a, b) => a.name.localeCompare(b.name))

  const startNew = (parent: string | null): void => {
    if (parent && !expanded.includes(parent)) setExpanded([...expanded, parent])
    setNaming({ kind: 'new', parent })
  }

  /** A drop target: a folder, or the top of the library (id null). */
  const dropProps = (
    id: string | null,
    key: string
  ): Pick<React.HTMLAttributes<HTMLElement>, 'onDragOver' | 'onDragLeave' | 'onDrop'> & {
    'data-drop-target'?: true
  } => ({
    onDragOver: (e) => {
      const types = e.dataTransfer.types
      if (!types.includes(DRAG_ARTIFACT) && !types.includes(DRAG_FOLDER)) return
      e.preventDefault()
      e.dataTransfer.dropEffect = 'move'
      if (dropOn !== key) setDropOn(key)
    },
    onDragLeave: () => setDropOn((k) => (k === key ? null : k)),
    onDrop: (e) => {
      e.preventDefault()
      setDropOn(null)
      const url = e.dataTransfer.getData(DRAG_ARTIFACT)
      const folder = e.dataTransfer.getData(DRAG_FOLDER)
      if (url) void lib.file([url], id)
      else if (folder && folder !== id) void lib.moveFolder(folder, id)
    },
    ...(dropOn === key ? { 'data-drop-target': true as const } : {})
  })

  const item = (
    place: Place,
    icon: IconName | React.ReactNode,
    label: string,
    count: number,
    extra: Partial<React.ButtonHTMLAttributes<HTMLButtonElement>> & { 'data-tile'?: string } = {}
  ): React.JSX.Element => (
    <button
      type="button"
      className={
        same(lib.place, place)
          ? 'projects-rail-item projects-rail-item-selected'
          : 'projects-rail-item'
      }
      onClick={() => lib.setPlace(place)}
      {...extra}
    >
      <span className="projects-rail-label-wrapper">
        {typeof icon === 'string' ? <Icon name={icon as IconName} size={16} /> : icon}
        <span className="projects-rail-label">{label}</span>
      </span>
      {count > 0 && (
        <span className="projects-rail-count-wrapper">
          <span className="projects-rail-count">{count}</span>
        </span>
      )}
    </button>
  )

  /** A count tile: a view of the library as a button. Icon and name on one
   * line, the number large under it. */
  const tile = (place: Place, icon: IconName, label: string, count: number): React.JSX.Element => {
    const selected = same(lib.place, place)
    return (
      <button
        type="button"
        className={[
          'projects-rail-item',
          'artifacts-tile',
          selected && 'projects-rail-item-selected'
        ]
          .filter(Boolean)
          .join(' ')}
        aria-label={label}
        aria-pressed={selected}
        data-tile={place.type}
        onClick={() => lib.setPlace(place)}
      >
        <span className="artifacts-tile-head">
          <Icon name={icon} size={14} />
          <span className="artifacts-tile-label">{label.split(' ')[0]}</span>
        </span>
        <span className="artifacts-tile-count">{count}</span>
      </button>
    )
  }

  const swatch = (id: string): React.JSX.Element => <GroupSwatch colour={lib.colourOf(id)} />

  const nameField = (initial: string, onDone: (name: string | null) => void): React.JSX.Element => (
    <input
      autoFocus
      className="artifacts-rail-name"
      aria-label="Folder name"
      defaultValue={initial}
      placeholder="Folder name"
      onBlur={(e) => onDone(e.currentTarget.value.trim() || null)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault()
          onDone(e.currentTarget.value.trim() || null)
        } else if (e.key === 'Escape') {
          e.preventDefault()
          e.stopPropagation()
          onDone(null)
        }
      }}
    />
  )

  const newRow = (parent: string | null): React.JSX.Element | null =>
    naming?.kind === 'new' && naming.parent === parent ? (
      <div className="projects-rail-row">
        <span className="projects-rail-disclosure-slot" />
        <span className="artifacts-rail-naming">
          <span className="artifacts-rail-new-swatch" aria-hidden="true" />
          {nameField('', (name) => {
            setNaming(null)
            if (name)
              void lib.createFolder(name, parent).then((f) => {
                if (f) lib.setPlace({ type: 'folder', id: f.id })
              })
          })}
        </span>
      </div>
    ) : null

  /** The folder just above this one at its level: where ⌘→ puts it. */
  const above = (f: ArtifactFolder): ArtifactFolder | undefined => {
    const siblings = children(f.parent)
    return siblings[siblings.findIndex((x) => x.id === f.id) - 1]
  }
  const moveIn = (f: ArtifactFolder): void => {
    const into = above(f)
    if (!into) return say(`${f.name} is first here: nothing above to move it into.`)
    if (!expanded.includes(into.id)) setExpanded([...expanded, into.id])
    void lib.moveFolder(f.id, into.id).then(() => say(`Moved ${f.name} into ${into.name}.`))
  }
  const moveOut = (f: ArtifactFolder): void => {
    if (!f.parent) return say(`${f.name} is already at the top.`)
    const parent = lib.folders.find((x) => x.id === f.parent)
    void lib
      .moveFolder(f.id, parent?.parent ?? null)
      .then(() => say(`Moved ${f.name} out of ${parent?.name ?? 'its folder'}.`))
  }

  const folderActions = (f: ArtifactFolder): MenuItem[] => [
    { label: 'New folder inside', icon: 'FolderPlus', onClick: () => startNew(f.id) },
    { label: 'Rename', icon: 'Pencil', onClick: () => setNaming({ kind: 'rename', id: f.id }) },
    {
      label: 'Colour',
      icon: 'Palette',
      onClick: () => undefined,
      submenu: LABEL_IDS.map((c) => ({
        label: LABEL_NAMES[c],
        lead: <GroupSwatch colour={c} />,
        icon: lib.colourOf(f.id) === c ? ('Check' as const) : undefined,
        onClick: () => void lib.colourFolder(f.id, c)
      }))
    },
    ...(above(f)
      ? [
          {
            label: `Move into ${above(f)!.name}`,
            icon: 'CornerDownRight' as const,
            shortcut: '⌘→',
            onClick: () => moveIn(f)
          }
        ]
      : []),
    ...(f.parent
      ? [
          {
            label: 'Move out a level',
            icon: 'CornerLeftUp' as const,
            shortcut: '⌘←',
            onClick: () => moveOut(f)
          }
        ]
      : []),
    {
      label: 'Delete folder',
      icon: 'Trash2',
      group: 'delete',
      onClick: () => void lib.deleteFolder(f.id)
    }
  ]

  // Right-click anywhere in the library: on a folder, that folder's menu; on
  // anything else, New folder. Opens at the pointer.
  const [context, setContext] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null)
  const contextAnchor = useRef<HTMLSpanElement>(null)
  const onContextMenu = (e: React.MouseEvent): void => {
    if ((e.target as HTMLElement).closest('input, textarea')) return
    e.preventDefault()
    const id = (e.target as HTMLElement).closest<HTMLElement>('[data-artifact-folder]')?.dataset
      .artifactFolder
    const folder = id ? lib.folders.find((f) => f.id === id) : undefined
    setContext({
      x: e.clientX,
      y: e.clientY,
      items: folder
        ? folderActions(folder)
        : [{ label: 'New folder', icon: 'FolderPlus', onClick: () => startNew(null) }]
    })
  }

  const folderRow = (f: ArtifactFolder): React.JSX.Element => {
    const kids = children(f.id)
    const open = expanded.includes(f.id)
    const actions = folderActions(f)
    return (
      <div key={f.id} className="projects-rail-project" data-artifact-folder={f.id}>
        <div
          className="projects-rail-row artifacts-rail-folder"
          data-folder-colour={lib.colourOf(f.id)}
          style={{ '--folder-colour': `var(--label-${lib.colourOf(f.id)})` } as React.CSSProperties}
          {...dropProps(f.id, f.id)}
        >
          <span className="projects-rail-disclosure-slot">
            {(kids.length > 0 || (naming?.kind === 'new' && naming.parent === f.id)) && (
              <button
                type="button"
                className="projects-rail-disclosure"
                aria-expanded={open}
                aria-label={`${open ? 'Hide' : 'Show'} folders in ${f.name}`}
                onClick={() =>
                  setExpanded(open ? expanded.filter((x) => x !== f.id) : [...expanded, f.id])
                }
              >
                <Icon name={open ? 'ChevronDown' : 'ChevronRight'} size={12} />
              </button>
            )}
          </span>
          {naming?.kind === 'rename' && naming.id === f.id ? (
            <span className="artifacts-rail-naming">
              {swatch(f.id)}
              {nameField(f.name, (name) => {
                setNaming(null)
                if (name && name !== f.name) void lib.renameFolder(f.id, name)
              })}
            </span>
          ) : (
            item({ type: 'folder', id: f.id }, swatch(f.id), f.name, deepCount(f.id), {
              draggable: true,
              'aria-keyshortcuts': `${ariaKeys('⌘ArrowRight')} ${ariaKeys('⌘ArrowLeft')}`,
              onKeyDown: (e) => {
                if (!isShortcutMod(e)) return
                if (e.key === 'ArrowRight') {
                  e.preventDefault()
                  moveIn(f)
                } else if (e.key === 'ArrowLeft') {
                  e.preventDefault()
                  moveOut(f)
                }
              },
              title:
                directCount(f.id) !== deepCount(f.id)
                  ? `${directCount(f.id)} here, ${deepCount(f.id)} with the folders inside`
                  : undefined,
              onDragStart: (e) => {
                e.dataTransfer.setData(DRAG_FOLDER, f.id)
                dragChip(e, f.name, 'folder')
                e.dataTransfer.effectAllowed = 'move'
              }
            })
          )}
          <OverflowMenu
            actions={actions}
            label={`${f.name} folder actions`}
            className="artifacts-rail-menu"
          />
        </div>
        {(open || (naming?.kind === 'new' && naming.parent === f.id)) && (
          <div className="artifacts-rail-kids">
            {kids.map((k) => folderRow(k))}
            {newRow(f.id)}
          </div>
        )}
      </div>
    )
  }

  const hidden = all.filter((a) => a.hidden).length
  const pinned = visible.filter((a) => a.pinnedAt).length
  return (
    <div className="projects-rail artifacts-rail" data-artifacts-rail onContextMenu={onContextMenu}>
      <span
        ref={contextAnchor}
        aria-hidden="true"
        style={{
          position: 'fixed',
          left: context?.x ?? 0,
          top: context?.y ?? 0,
          width: 0,
          height: 0
        }}
      />
      <Popover
        open={Boolean(context)}
        onClose={() => setContext(null)}
        anchorRef={contextAnchor}
        placement="bottom-start"
        aria-label="Library actions"
      >
        <MenuItems items={context?.items ?? []} onPicked={() => setContext(null)} />
      </Popover>
      <span className="cr-visually-hidden" role="status" aria-live="polite">
        {said}
      </span>
      <div className="projects-rail-items artifacts-rail-scroll">
        <div className="sidebar-rows artifacts-tiles" {...dropProps(null, '__top')}>
          {tile({ type: 'all' }, 'LayoutGrid', 'All artifacts', visible.length)}
          {tile({ type: 'unfiled' }, 'Inbox', 'Unfiled', visible.filter((a) => !a.folder).length)}
        </div>

        <div className="sidebar-rows artifacts-rail-views">
          {item({ type: 'saved' }, 'Star', 'Saved messages', savedCount, { 'data-tile': 'saved' })}
          {(pinned > 0 || lib.place.type === 'pinned') &&
            item({ type: 'pinned' }, 'Pin', 'Pinned', pinned)}
        </div>

        <SidebarSection
          id="artifact-folders"
          title="Folders"
          fold={false}
          action={
            <button
              type="button"
              className="artifacts-rail-add"
              onClick={() => startNew(null)}
              title="New folder"
              aria-label="New folder"
            >
              <Icon name="Plus" size={14} />
            </button>
          }
        >
          <div className="sidebar-rows">
            {children(null).map((f) => folderRow(f))}
            {newRow(null)}
            {lib.folders.length === 0 && naming === null && (
              <button
                type="button"
                className="projects-rail-item artifacts-rail-hint"
                onClick={() => startNew(null)}
              >
                <span className="projects-rail-label-wrapper">
                  <Icon name="FolderPlus" size={16} />
                  <span className="projects-rail-label">New folder</span>
                </span>
              </button>
            )}
          </div>
        </SidebarSection>

        {lib.tags.length > 0 && (
          <SidebarSection id="artifact-tags" title="Tags" fold={false}>
            <div className="sidebar-rows">
              {lib.tags.map(({ tag, count }) => (
                <div key={tag} className="artifacts-rail-tag" data-artifact-tag={tag}>
                  {item({ type: 'tag', tag }, 'Hash', tag, count)}
                </div>
              ))}
            </div>
          </SidebarSection>
        )}

        {hidden > 0 && (
          <div className="sidebar-rows artifacts-rail-hidden">
            {item({ type: 'hidden' }, 'EyeOff', 'Hidden', hidden)}
          </div>
        )}
      </div>
    </div>
  )
}
