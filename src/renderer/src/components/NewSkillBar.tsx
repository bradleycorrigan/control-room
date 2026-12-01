import { useState } from 'react'
import { createSkill } from '../api'
import { CommandBar } from './primitives'
import Select from './Select'

interface Props {
  projectId: string
  hasProject: boolean
  // Pre-fills the body from a session selection (the "save from a session"
  // entry point, plan 3 section 2.6 #3). Undefined for the plain "New skill"
  // entry point.
  initialBody?: string
  onClose: () => void
  onCreated: (path: string, scope: 'global' | 'project') => void
}

const VAGUE_WORDS = ['stuff', 'things', 'misc', 'various', 'helper', 'utility', 'utils']

// A description that is too short or too generic is the single most common
// reason a skill never triggers (plan 3, 2.6 #1) — warn, don't block.
function descriptionWarning(description: string): string | null {
  const trimmed = description.trim()
  if (!trimmed) return null
  if (trimmed.length < 15)
    return 'This is quite short: Claude decides whether to use a skill from this text alone.'
  if (VAGUE_WORDS.some((w) => trimmed.toLowerCase().includes(w))) {
    return 'This reads as vague: say specifically when the skill should trigger.'
  }
  return null
}

export default function NewSkillBar({
  projectId,
  hasProject,
  initialBody,
  onClose,
  onCreated
}: Props): React.JSX.Element {
  const [scope, setScope] = useState<'global' | 'project'>(hasProject ? 'project' : 'global')
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const warning = descriptionWarning(description)

  const submit = async (): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      const result = await createSkill(
        scope,
        projectId,
        name,
        description,
        initialBody || undefined
      )
      if (result.ok && result.path) {
        onCreated(result.path, scope)
        onClose()
      } else {
        setError(result.error ?? 'could not create the skill')
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <CommandBar
      label="New skill"
      fields={[
        { value: name, onChange: setName, placeholder: 'Name, e.g. deploy-checklist' },
        {
          value: description,
          onChange: setDescription,
          placeholder: 'When should Claude use it? "Use when…"'
        }
      ]}
      trailing={
        <Select
          value={scope}
          aria-label="Where to add it"
          onChange={(e) => setScope(e.target.value as 'global' | 'project')}
          disabled={busy}
        >
          <option value="global">Global</option>
          <option value="project" disabled={!hasProject}>
            This project
          </option>
        </Select>
      }
      hint={
        warning ?? (scope === 'global' ? 'Saved to ~/.claude/skills' : 'Saved to .claude/skills')
      }
      error={error}
      busy={busy}
      canSubmit={name.trim().length > 0}
      onSubmit={() => void submit()}
      onCancel={onClose}
    />
  )
}
