import { useCallback, useEffect, useMemo, useState } from 'react'
import { getSkillUsage, listProjects, listSkills, readSkill, type SkillInfo } from '../../api'
import { Button, Card, Count, EmptyState, Input } from '../../components/primitives'
import { requestOpenFile } from './openFileBus'
import NewSkillBar from '../../components/NewSkillBar'
import DocReader from '../../components/DocReader'
import type { ToastAction } from '../../state/useToasts'
import './SkillsTab.css'

interface Props {
  projectId: string
  pushToast: (message: string, action?: ToastAction) => void
}

// Read-only rows from ~/.claude/skills/, <project>/.claude/skills/ and
// plugin skill directories (plan 2.2, Skills paragraph). Clicking a row opens
// its SKILL.md in a reader (skills:read), global skills included; from there,
// a project skill's "Open in Files" goes to the editor via the openFileBus
// (FilesTab subscribes to that itself).
//
// skills:list hands back each skill's real, absolute filesystem path
// (main/exec/skills.ts). The openFileBus contract (see its file header)
// requires a path relative to the resolved project root, because it is
// replayed straight into files:read, and files:read's resolveProjectPath
// rejects an absolute path outright. So a project-scope skill's absolute
// path is turned into a project-relative one here by stripping the
// project's own repoPath prefix — repoPath itself came from main (via
// projects:list), never constructed by this tab, so this is a string
// transform on two main-supplied paths, not the renderer inventing a
// filesystem path to act on. A global skill has no project-relative
// expression at all (it lives outside every registered project root), so
// its card is shown read-only with its real path as text and is not
// clickable — sending it through the bus would only produce a silent
// files:read failure.
function toProjectRelativePath(repoPath: string | null, absoluteSkillDir: string): string | null {
  if (!repoPath) return null
  // absoluteSkillDir is the skill's directory (main/exec/skills.ts's
  // SkillInfo.path), not the SKILL.md file inside it — append the filename
  // so callers get a file path files:read will actually accept, never a
  // directory it rejects with "not a file".
  if (absoluteSkillDir === repoPath) return 'SKILL.md'
  const prefix = repoPath.endsWith('/') ? repoPath : repoPath + '/'
  if (!absoluteSkillDir.startsWith(prefix)) return null
  return `${absoluteSkillDir.slice(prefix.length)}/SKILL.md`
}

export default function SkillsTab({ projectId, pushToast }: Props): React.JSX.Element {
  const [skills, setSkills] = useState<SkillInfo[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  // Sessions per skill name over the last 30 days. null until the scan is back,
  // so the cards show first and fill in their usage line after.
  const [usage, setUsage] = useState<Record<string, number> | null>(null)
  const [repoPath, setRepoPath] = useState<string | null>(null)
  const [showNewSkill, setShowNewSkill] = useState(false)
  const [reading, setReading] = useState<SkillInfo | null>(null)

  const reload = useCallback(() => {
    let cancelled = false
    listSkills(projectId)
      .then((result) => {
        if (cancelled) return
        setSkills(result)
        setError(null)
      })
      .catch(() => {
        if (cancelled) return
        setError('Could not load skills.')
        setSkills([])
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [projectId])

  // Mirrors GitTab/RulesTab's mount pattern: setState only ever happens
  // inside a promise callback, never synchronously reachable from the effect
  // body (react-hooks/set-state-in-effect).
  useEffect(() => {
    const cancel = reload()

    // Needed only to turn a project-scope skill's absolute path into a
    // project-relative one (see toProjectRelativePath above). A failure
    // here just means project-scope cards fall back to the same
    // "can't be opened here" state as global ones — it never blocks the
    // list itself from loading.
    let cancelled = false
    listProjects()
      .then((projects) => {
        if (cancelled) return
        const project = projects.find((p) => p.id === projectId)
        setRepoPath(project?.repoPath ?? null)
      })
      .catch(() => {
        if (cancelled) return
        setRepoPath(null)
      })

    getSkillUsage()
      .then((result) => {
        if (!cancelled) setUsage(result)
      })
      .catch(() => {
        if (!cancelled) setUsage(null)
      })

    return () => {
      cancelled = true
      cancel()
    }
  }, [projectId, reload])

  const query = search.trim().toLowerCase()
  const sections = useMemo(() => {
    const matches = (skill: SkillInfo): boolean =>
      !query ||
      skill.name.toLowerCase().includes(query) ||
      skill.description.toLowerCase().includes(query)
    return [
      {
        id: 'project',
        title: 'This project',
        skills: skills.filter((x) => x.scope === 'project' && matches(x))
      },
      {
        id: 'global',
        title: 'Everywhere',
        skills: skills.filter((x) => x.scope === 'global' && matches(x))
      }
    ].filter((section) => section.skills.length > 0)
  }, [skills, query])

  const flat = useMemo(() => sections.flatMap((section) => section.skills), [sections])

  return (
    <div className={`skills-tab${reading ? ' skills-tab--reading' : ''}`}>
      <div className="skills-tab-toolbar">
        <Input
          type="search"
          className="skills-tab-search"
          placeholder="Search skills"
          aria-label="Search skills"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <Button
          variant="filled"
          className="skills-tab-new-button"
          onClick={() => setShowNewSkill(true)}
        >
          New skill
        </Button>
      </div>

      {showNewSkill && (
        <NewSkillBar
          projectId={projectId}
          hasProject={repoPath !== null}
          onClose={() => setShowNewSkill(false)}
          onCreated={(_path, scope) => {
            pushToast(`Skill created (${scope}).`)
            reload()
          }}
        />
      )}

      <div className={`skills-body${reading ? ' skills-body--reading' : ''}`}>
        <div className="skills-list">
          {loading && <div className="skills-tab-muted">Loading skills…</div>}
          {!loading && error && <div className="skills-tab-error">{error}</div>}

          {!loading && !error && skills.length === 0 && (
            <EmptyState
              icon="BookOpen"
              art="no-skills"
              title="No skills yet"
              body="Skills you add to this project or to your own folder show up here."
            />
          )}

          {!loading && !error && skills.length > 0 && sections.length === 0 && (
            <EmptyState
              icon="SearchX"
              art="no-results"
              title="No skills match"
              body={`Nothing matches "${search.trim()}". Try a shorter search.`}
            />
          )}

          {!loading &&
            !error &&
            sections.map((section) => (
              <section
                key={section.id}
                className="skills-tab-section"
                data-skills-section={section.id}
              >
                <h3 className="skills-tab-heading">
                  {section.title}{' '}
                  <Count value={section.skills.length} className="skills-tab-count" />
                </h3>
                <div className="skills-tab-grid">
                  {section.skills.map((skill) => (
                    <SkillCard
                      key={`${skill.scope}:${skill.path}`}
                      skill={skill}
                      usage={usage}
                      selected={reading?.path === skill.path}
                      onOpen={() => setReading(skill)}
                    />
                  ))}
                </div>
              </section>
            ))}
        </div>
        {reading &&
          (() => {
            const relPath =
              reading.scope === 'project' ? toProjectRelativePath(repoPath, reading.path) : null
            const at = flat.findIndex((x) => x.path === reading.path)
            const step = (delta: -1 | 1): void => {
              const next = flat[at < 0 ? (delta === 1 ? 0 : flat.length - 1) : at + delta]
              if (next) setReading(next)
            }
            return (
              <DocReader
                key={reading.path}
                inline
                title={reading.name}
                location={`${tildify(reading.path)}/SKILL.md`}
                load={() => readSkill(projectId, reading.path)}
                onOpenInFiles={
                  relPath
                    ? () => {
                        setReading(null)
                        requestOpenFile(projectId, relPath)
                      }
                    : undefined
                }
                onStep={flat.length > 1 ? step : undefined}
                position={at >= 0 ? `${at + 1} of ${flat.length}` : undefined}
                onClose={() => setReading(null)}
              />
            )
          })()}
      </div>
    </div>
  )
}

/** A path for display only: the home directory as ~. The renderer never acts on it. */
function tildify(p: string): string {
  return p.replace(/^\/Users\/[^/]+/, '~')
}

/** What the last 30 days of transcripts say about one skill. Empty until they have been read. */
function usageLabel(usage: Record<string, number> | null, name: string): string {
  if (!usage) return ''
  const n = usage[name] ?? 0
  if (n === 0) return 'not used in 30 days'
  return `used in ${n} ${n === 1 ? 'session' : 'sessions'} · 30 days`
}

/** One skill as a card: its name and what it is for, then how it has been used and how big it is. */
function SkillCard({
  skill,
  usage,
  selected,
  onOpen
}: {
  skill: SkillInfo
  usage: Record<string, number> | null
  selected: boolean
  onOpen: () => void
}): React.JSX.Element {
  const fileCountLabel = skill.fileCount === 1 ? '1 file' : `${skill.fileCount} files`
  return (
    <Card
      className="skill-card"
      role="button"
      tabIndex={0}
      data-skill={skill.name}
      onClick={onOpen}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          onOpen()
        }
      }}
      aria-label={`Read ${skill.name}`}
      aria-current={selected ? 'true' : undefined}
    >
      <span className="skill-card-name">{skill.name}</span>
      <span className="skill-card-desc" title={skill.description}>
        {skill.description}
      </span>
      <div className="skill-card-footer">
        <span data-skill-usage>{usageLabel(usage, skill.name)}</span>
        <span>{fileCountLabel}</span>
      </div>
    </Card>
  )
}
