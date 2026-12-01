import { useState } from 'react'
import { appendRule } from '../api'
import { CommandBar } from './primitives'
import Select from './Select'

interface Props {
  projectId: string
  hasProject: boolean
  // Pre-fills the rule text — from a terminal selection, or empty for the
  // "Add rule…" command-palette / Rules-tab entry point.
  initialText?: string
  globalPath: string
  projectPath: string | null
  onClose: () => void
  onAdded: (result: { scope: 'global' | 'project'; path: string; backupPath?: string }) => void
}

// Section 2.7 "Adding a rule in one click" — appending is the only automatic
// edit a rules file allows. The bar says where the line will go before it goes,
// and the Undo on the toast that follows restores the file.
export default function AddRuleBar({
  projectId,
  hasProject,
  initialText,
  globalPath,
  projectPath,
  onClose,
  onAdded
}: Props): React.JSX.Element {
  const [scope, setScope] = useState<'global' | 'project'>(hasProject ? 'project' : 'global')
  const [text, setText] = useState((initialText ?? '').replace(/\s*\n\s*/g, ' '))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const targetPath = scope === 'global' ? globalPath : (projectPath ?? '(no project selected)')

  const submit = async (): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      const result = await appendRule(scope, projectId, text)
      if (result.ok) {
        onAdded({ scope, path: targetPath, backupPath: result.backupPath })
        onClose()
      } else {
        setError(result.error ?? 'could not append to the rules file')
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <CommandBar
      label="Add a rule"
      fields={[
        {
          value: text,
          onChange: setText,
          placeholder: 'Rule text, e.g. - run the tests before saying done'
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
      hint={`Adds to ${targetPath}`}
      error={error}
      busy={busy}
      canSubmit={text.trim().length > 0}
      onSubmit={() => void submit()}
      onCancel={onClose}
    />
  )
}
