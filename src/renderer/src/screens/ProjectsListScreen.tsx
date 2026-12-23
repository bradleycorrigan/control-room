import { useEffect, useMemo, useRef, useState } from 'react'
import type { LiveSession, Project } from '../../../main/store/types'
import ProjectRow from '../components/ProjectRow'
import WorktreeCleanupDialog from '../components/WorktreeCleanupDialog'
import { Button, Icon, SegmentedControl, useConfirm } from '../components/primitives'
import { addProject, getProjectTidy, removeProject, updateProject, type ProjectTidy } from '../api'
import { bucketByDay, heatmapDays } from '../lib/activity-strip'
import { resolveSessionProjectId } from '../state/useSessions'
import type { PushToast } from '../state/useToasts'

type SortMode = 'changed' | 'lastSession' | 'activeSessions' | 'visits'

const SORT_OPTIONS: { value: SortMode; label: string }[] = [
  { value: 'changed', label: 'Recently changed' },
  { value: 'lastSession', label: 'Last session' },
  { value: 'activeSessions', label: 'Active sessions' },
  { value: 'visits', label: 'Most visited' }
]

interface Props {
  projects: Project[]
  sessions: LiveSession[]
  onProjectsChanged: () => void
  onOpenProject: (id: string) => void
  pushToast: PushToast
}

function isLive(status: LiveSession['status']): boolean {
  return status !== 'stopped' && status !== 'missing'
}

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`

/** One chip at the card's foot that opens the cleanup dialog. It names the
 * idle worktrees when there are any, else the branches never pushed. */
function TidyChip({
  tidy,
  onCleanUp
}: {
  tidy: ProjectTidy
  onCleanUp: () => void
}): React.JSX.Element | null {
  const label =
    tidy.idleWorktrees > 0
      ? plural(tidy.idleWorktrees, 'idle worktree', 'idle worktrees')
      : tidy.neverPushed > 0
        ? plural(tidy.neverPushed, 'branch never pushed', 'branches never pushed')
        : null
  if (!label) return null
  return (
    <Button
      variant="outlined"
      size="compact"
      className="project-tidy-clean"
      title="Clean up worktrees"
      onClick={(e) => {
        // The whole card opens the project; this opens the dialog instead.
        e.stopPropagation()
        onCleanUp()
      }}
      onKeyDown={(e) => e.stopPropagation()}
    >
      {label}
    </Button>
  )
}

export default function ProjectsListScreen({
  projects,
  sessions,
  onProjectsChanged,
  onOpenProject,
  pushToast
}: Props): React.JSX.Element {
  const [sortMode, setSortMode] = useState<SortMode>('changed')
  // Read once, so the strips stay put while the list re-renders.
  const [now] = useState(() => Date.now())
  // Prompts you typed to Claude, per project, from Claude's own history:
  // it goes back further than this app's own session records.
  const [prompts, setPrompts] = useState<{
    byProject: Record<string, number[]>
    since: number | null
  } | null>(null)
  useEffect(() => {
    let live = true
    const load = (): void =>
      void window.api
        .invoke<{ byProject: Record<string, number[]>; since: number | null }>(
          'projects:promptActivity'
        )
        .then((r) => {
          if (live) setPrompts(r)
        })
    load()
    const t = setInterval(load, 60_000)
    return () => {
      live = false
      clearInterval(t)
    }
  }, [])
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [renameValue, setRenameValue] = useState('')
  const [renameBusy, setRenameBusy] = useState(false)
  const [renameError, setRenameError] = useState<string | null>(null)
  const [tidyById, setTidyById] = useState<Record<string, ProjectTidy>>({})
  const [cleanupProject, setCleanupProject] = useState<Project | null>(null)
  const requested = useRef(new Set<string>())

  // Loaded lazily, after the list has rendered, three projects at a time —
  // each one shells out in main (which caches it for two minutes). General
  // is the home directory, not a repo, so it has nothing to show.
  useEffect(() => {
    const queue = projects
      .filter((p) => p.id !== 'general' && !requested.current.has(p.id))
      .map((p) => p.id)
    for (const id of queue) requested.current.add(id)
    const worker = async (): Promise<void> => {
      for (let id = queue.shift(); id !== undefined; id = queue.shift()) {
        const projectId = id
        const tidy = await getProjectTidy(projectId).catch(() => null)
        if (tidy) setTidyById((prev) => ({ ...prev, [projectId]: tidy }))
        else requested.current.delete(projectId)
      }
    }
    void Promise.all([worker(), worker(), worker()])
  }, [projects])

  const refreshTidy = (projectId: string): void => {
    getProjectTidy(projectId, true)
      .then((tidy) => setTidyById((prev) => ({ ...prev, [projectId]: tidy })))
      .catch(() => undefined)
  }

  const byProject = useMemo(() => {
    const map = new Map<
      string,
      {
        activeCount: number
        totalCount: number
        lastChangedAt: number | null
        activity: number[]
        quiet: boolean
      }
    >()

    for (const project of projects) {
      const projectSessions = sessions.filter(
        (s) => resolveSessionProjectId(s, projects) === project.id
      )
      const activeCount = projectSessions.filter((s) => isLive(s.status)).length
      // Not updatedAt: that's stamped with now on every check, so every
      // project with a session read "changed just now".
      const lastChangedAt = projectSessions.reduce<number | null>((max, s) => {
        const at = s.activityAt ?? s.record?.createdAt ?? null
        return at !== null && (max === null || at > max) ? at : max
      }, null)
      map.set(project.id, {
        activeCount,
        totalCount: projectSessions.length,
        lastChangedAt: lastChangedAt ?? project.addedAt,
        activity: bucketByDay(prompts?.byProject[project.id] ?? [], now, heatmapDays(now)),
        // Nothing started or active in 30 days.
        quiet: !projectSessions.some(
          (s) => (s.activityAt ?? s.record?.createdAt ?? 0) > now - 30 * 24 * 60 * 60 * 1000
        )
      })
    }
    return map
  }, [projects, sessions, now, prompts])

  const sorted = useMemo(() => {
    const copy = [...projects]
    copy.sort((a, b) => {
      // General project sorts first, regardless of sort mode.
      if (a.id === 'general' && b.id !== 'general') return -1
      if (a.id !== 'general' && b.id === 'general') return 1
      // Pinned rows sort next, before other projects.
      if (!!a.pinned !== !!b.pinned) return a.pinned ? -1 : 1

      const infoA = byProject.get(a.id)
      const infoB = byProject.get(b.id)
      if (sortMode === 'activeSessions')
        return (infoB?.activeCount ?? 0) - (infoA?.activeCount ?? 0)
      if (sortMode === 'visits') return (infoB?.totalCount ?? 0) - (infoA?.totalCount ?? 0)
      if (sortMode === 'lastSession')
        return (infoB?.lastChangedAt ?? 0) - (infoA?.lastChangedAt ?? 0)
      // Default to 'changed'
      return (infoB?.lastChangedAt ?? 0) - (infoA?.lastChangedAt ?? 0)
    })
    return copy
  }, [projects, byProject, sortMode])

  const [confirmNode, confirm] = useConfirm()

  const handleAdd = async (): Promise<void> => {
    const project = await addProject()
    if (project) onProjectsChanged()
  }

  const handlePin = async (project: Project): Promise<void> => {
    const result = await updateProject(project.id, { pinned: !project.pinned })
    if (!result) {
      pushToast('Couldn’t update the project')
      return
    }
    // The row re-sorts under the cursor, which on its own reads as a glitch
    // rather than a result. Naming it is enough — the pin beside the name
    // says what the state is, so the toast does not have to explain it.
    pushToast(project.pinned ? `${project.name} unpinned` : `${project.name} pinned`)
    onProjectsChanged()
  }

  const startRename = (project: Project): void => {
    setRenamingId(project.id)
    setRenameValue(project.name)
    setRenameError(null)
  }

  const cancelRename = (): void => {
    setRenamingId(null)
    setRenameError(null)
  }

  const submitRename = async (project: Project): Promise<void> => {
    const trimmed = renameValue.trim()
    if (!trimmed) {
      setRenameError('name cannot be empty')
      return
    }
    if (trimmed === project.name) {
      setRenamingId(null)
      return
    }
    setRenameBusy(true)
    setRenameError(null)
    try {
      const result = await updateProject(project.id, { name: trimmed })
      if (!result) {
        setRenameError('failed to rename project')
        return
      }
      setRenamingId(null)
      onProjectsChanged()
    } catch {
      setRenameError('failed to rename project')
    } finally {
      setRenameBusy(false)
    }
  }

  const handleRemove = async (project: Project): Promise<void> => {
    const confirmed = await confirm({
      title: `Remove ${project.name}?`,
      body: 'This only removes it from Control Room. The repo on disk is never touched.',
      confirmLabel: 'Remove project',
      danger: true
    })
    if (!confirmed) return
    await removeProject(project.id)
    onProjectsChanged()
  }

  return (
    <div className="projects-list-screen">
      {confirmNode}
      {cleanupProject && (
        <WorktreeCleanupDialog
          projectId={cleanupProject.id}
          projectName={cleanupProject.name}
          onClose={() => setCleanupProject(null)}
          onCleaned={() => refreshTidy(cleanupProject.id)}
          pushToast={pushToast}
        />
      )}
      <div className="projects-list-header">
        <div className="projects-list-title-row">
          <div className="projects-list-title-block">
            <h1 className="projects-list-title">Projects</h1>
            <p className="projects-list-count">
              {projects.length} project{projects.length === 1 ? '' : 's'}
            </p>
          </div>
          <div className="projects-list-header-buttons">
            <div className="projects-list-sort">
              <Icon name="ArrowUpDown" size={16} />
              <SegmentedControl
                options={SORT_OPTIONS}
                value={sortMode}
                onChange={setSortMode}
                aria-label="Sort projects by"
              />
            </div>
            <Button variant="filled" size="default" onClick={handleAdd}>
              Add project
            </Button>
          </div>
        </div>
      </div>

      {projects.length === 0 ? (
        <div className="empty-state-block">
          <p className="empty-state-title">No projects yet</p>
          <p className="empty-state-caption">Add a git repo to start a session against it.</p>
          {/* The header's "Add project" button (above) is already the screen's one filled
              action (plan 3, 1.6 / checklist #7) — this stays outlined so the empty state
              never doubles up on it. */}
          <Button variant="outlined" onClick={handleAdd}>
            Add project
          </Button>
        </div>
      ) : (
        <div className="project-card-grid">
          {sorted.map((project) => {
            const info = byProject.get(project.id)
            const isRenaming = renamingId === project.id
            return (
              <ProjectRow
                key={project.id}
                project={project}
                lastChangedAt={info?.lastChangedAt ?? null}
                activity={info?.activity ?? bucketByDay([], now, heatmapDays(now))}
                historySince={prompts?.since ?? null}
                quiet={info?.quiet ?? true}
                activeCount={info?.activeCount ?? 0}
                totalCount={info?.totalCount ?? 0}
                onOpen={() => onOpenProject(project.id)}
                onPin={() => handlePin(project)}
                onEdit={() => startRename(project)}
                onRemove={() => handleRemove(project)}
                renaming={isRenaming}
                renameValue={isRenaming ? renameValue : ''}
                renameBusy={renameBusy}
                renameError={isRenaming ? renameError : null}
                onRenameChange={(value) => setRenameValue(value)}
                onRenameSubmit={() => submitRename(project)}
                onRenameCancel={cancelRename}
                footer={
                  tidyById[project.id] && (
                    <TidyChip
                      tidy={tidyById[project.id]}
                      onCleanUp={() => setCleanupProject(project)}
                    />
                  )
                }
              />
            )
          })}
        </div>
      )}
    </div>
  )
}
