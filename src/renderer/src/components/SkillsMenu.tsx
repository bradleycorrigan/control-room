import { useRef, useState } from 'react'
import { Icon, Popover } from './primitives'
import { listSkills } from '../api'
import type { SkillInfo } from '../../../main/exec/skills'

/**
 * The quick keys bar's Skills button: your global skills (~/.claude/skills)
 * and this project's, read when it opens. Picking one types /its-name into
 * the terminal, ready for you to add to and send.
 */
export function SkillsMenu({
  projectId,
  onPick
}: {
  projectId?: string
  onPick: (name: string) => void
}): React.JSX.Element {
  const anchor = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const [skills, setSkills] = useState<SkillInfo[] | null>(null)
  const show = (): void => {
    setOpen(true)
    void listSkills(projectId).then(setSkills)
  }
  const groups: Array<{ title: string; list: SkillInfo[] }> = [
    { title: 'Yours', list: (skills ?? []).filter((s) => s.scope === 'global') },
    { title: 'This project', list: (skills ?? []).filter((s) => s.scope === 'project') }
  ].filter((g) => g.list.length > 0)
  return (
    <>
      <button
        ref={anchor}
        type="button"
        className="terminal-quick-key"
        aria-haspopup="menu"
        aria-expanded={open}
        data-quick-skills
        onClick={() => (open ? setOpen(false) : show())}
      >
        Skills
        <Icon name="ChevronUp" size={12} />
      </button>
      <Popover
        open={open}
        onClose={() => setOpen(false)}
        anchorRef={anchor}
        placement="top-start"
        gap={6}
        className="skills-menu"
        aria-label="Skills"
      >
        {skills === null ? (
          <div className="skills-menu-note">Reading your skills…</div>
        ) : groups.length === 0 ? (
          <div className="skills-menu-note">
            No skills yet. Add them in ~/.claude/skills, or the project’s .claude/skills.
          </div>
        ) : (
          groups.map((g) => (
            <div key={g.title}>
              <div className="skills-menu-heading">{g.title}</div>
              {g.list.map((s) => (
                <button
                  key={`${s.scope}:${s.name}`}
                  type="button"
                  role="menuitem"
                  className="cr-popover-item skills-menu-item"
                  title={s.description}
                  data-skill={s.name}
                  onClick={() => {
                    setOpen(false)
                    onPick(s.name)
                  }}
                >
                  <span className="skills-menu-name">/{s.name}</span>
                  {s.description && (
                    <span className="skills-menu-description">{s.description}</span>
                  )}
                </button>
              ))}
            </div>
          ))
        )}
      </Popover>
    </>
  )
}
