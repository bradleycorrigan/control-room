import { useState } from 'react'
import type { PromptEntry } from '../../../main/store/types'
import { Button, Input, Modal, SegmentedControl, Switch, Textarea } from './primitives'
import './prompt-library.css'

type Model = NonNullable<PromptEntry['model']>
type Effort = NonNullable<PromptEntry['effort']>

/**
 * Makes or edits one snippet or template: the one dialog behind Settings'
 * Add and Edit and the composers' "Save as". A template also carries the
 * options a new session starts with; each can be left on "Any" to keep
 * whatever the composer has.
 */
export function PromptEntryDialog({
  entry,
  onSave,
  onClose
}: {
  /** Fill it in to edit; a new entry passes the kind and any starting text. */
  entry: Pick<PromptEntry, 'kind'> & Partial<PromptEntry>
  onSave: (entry: PromptEntry) => void | Promise<void>
  onClose: () => void
}): React.JSX.Element {
  const isNew = !entry.id
  const template = entry.kind === 'template'
  const [name, setName] = useState(entry.name ?? '')
  const [text, setText] = useState(entry.text ?? '')
  const [model, setModel] = useState<Model | 'any'>(entry.model ?? 'any')
  const [effort, setEffort] = useState<Effort | 'any'>(entry.effort ?? 'any')
  const [planMode, setPlanMode] = useState(entry.planMode ?? false)
  const [busy, setBusy] = useState(false)
  const ready = name.trim() !== '' && text.trim() !== ''
  const noun = template ? 'template' : 'snippet'

  const submit = async (): Promise<void> => {
    if (!ready || busy) return
    setBusy(true)
    const saved: PromptEntry = {
      id: entry.id ?? crypto.randomUUID(),
      kind: entry.kind,
      // A snippet is typed after ";", so it can't hold spaces.
      name: template ? name.trim() : name.trim().replace(/\s+/g, '-'),
      text
    }
    if (template) {
      if (model !== 'any') saved.model = model
      if (effort !== 'any') saved.effort = effort
      if (planMode) saved.planMode = true
    }
    await onSave(saved)
    onClose()
  }

  return (
    <Modal
      title={`${isNew ? 'New' : 'Edit'} ${noun}`}
      icon={template ? 'Sparkles' : 'Type'}
      width={560}
      trapFocus
      onClose={onClose}
    >
      <form
        className="prompt-dialog"
        data-prompt-dialog={entry.kind}
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
        onKeyDown={(e) => {
          // React events bubble through the component tree, so a key typed here
          // would reach the composer this dialog was opened from (⌘⏎ there starts
          // a session). Keep every key inside the dialog.
          e.stopPropagation()
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
            e.preventDefault()
            void submit()
          }
        }}
      >
        <label className="prompt-dialog-field">
          <span className="prompt-dialog-label">Name</span>
          <Input
            aria-label="Name"
            value={name}
            maxLength={40}
            placeholder={template ? 'Review my branch' : 'pr-summary'}
            onChange={(e) => setName(e.target.value)}
            autoFocus
          />
          {!template && (
            <span className="prompt-dialog-note">
              Type <kbd>;</kbd> and this name in a message to insert it.
            </span>
          )}
        </label>
        <label className="prompt-dialog-field">
          <span className="prompt-dialog-label">{template ? 'Prompt' : 'Text'}</span>
          <Textarea
            aria-label={template ? 'Prompt' : 'Text'}
            rows={6}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
        </label>
        {template && (
          <>
            <div className="prompt-dialog-row">
              <span className="prompt-dialog-label">Model</span>
              <SegmentedControl
                value={model}
                onChange={setModel}
                aria-label="Model"
                options={[
                  { value: 'any' as const, label: 'Any' },
                  { value: 'opus' as const, label: 'Opus' },
                  { value: 'sonnet' as const, label: 'Sonnet' },
                  { value: 'haiku' as const, label: 'Haiku' }
                ]}
              />
            </div>
            <div className="prompt-dialog-row">
              <span className="prompt-dialog-label">Thinking</span>
              <SegmentedControl
                value={effort}
                onChange={setEffort}
                aria-label="Thinking"
                options={[
                  { value: 'any' as const, label: 'Any' },
                  { value: 'low' as const, label: 'Low' },
                  { value: 'medium' as const, label: 'Medium' },
                  { value: 'high' as const, label: 'High' },
                  { value: 'xhigh' as const, label: 'X-high' },
                  { value: 'max' as const, label: 'Max' }
                ]}
              />
            </div>
            <label className="prompt-dialog-row">
              <span className="prompt-dialog-label">Plan mode</span>
              <Switch
                checked={planMode}
                aria-label="Plan mode"
                onChange={(e) => setPlanMode(e.target.checked)}
              />
            </label>
          </>
        )}
        <div className="cr-confirm-actions">
          <Button type="button" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="filled" disabled={!ready || busy}>
            {isNew ? `Save ${noun}` : 'Save'}
          </Button>
        </div>
      </form>
    </Modal>
  )
}
