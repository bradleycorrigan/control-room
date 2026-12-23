import { computer } from '../lib/platform'
import { useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { PromptEntry } from '../../../main/store/types'
import { usePromptLibrary } from '../state/usePromptLibrary'
import { Icon, IconButton, Popover, useConfirm } from './primitives'
import { openSettingsAt } from '../lib/openSettings'
import { PromptEntryDialog } from './PromptEntryDialog'
import './prompt-library.css'

/** What a template saved from the box takes from it. */
export type PromptDraft = Pick<PromptEntry, 'text' | 'model' | 'effort' | 'planMode'>

/**
 * A message box's Snippets button: a menu of saved snippets to insert, and
 * "Save as snippet" for what is in the box. The new-session box passes
 * `canSaveTemplate` and gets "Save as template" too, which keeps the box's
 * model, thinking and plan mode with the prompt. Same menu in both boxes.
 */
export function PromptMenu({
  disabled,
  draft,
  canSaveTemplate = false,
  onApplyTemplate,
  onInsert
}: {
  disabled?: boolean
  /** What is in the box now. */
  draft: PromptDraft
  canSaveTemplate?: boolean
  /** Home's box: templates fill the prompt and its options; listed above snippets. */
  onApplyTemplate?: (t: PromptEntry) => void
  onInsert: (text: string) => void
}): React.JSX.Element {
  const anchor = useRef<HTMLSpanElement>(null)
  const [open, setOpen] = useState(false)
  const [saving, setSaving] = useState<PromptEntry['kind'] | null>(null)
  const { entries, save, remove } = usePromptLibrary()
  const [confirmNode, confirm] = useConfirm()
  const snippets = entries.filter((e) => e.kind === 'snippet')
  const templates = entries.filter((e) => e.kind === 'template')
  const hasText = draft.text.trim() !== ''
  const close = (): void => setOpen(false)
  return (
    <span ref={anchor} className="cr-attach-menu" data-prompt-menu>
      <IconButton
        icon="Type"
        label="Snippets"
        size={28}
        variant={open ? 'filled' : 'ghost'}
        disabled={disabled}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => (open ? close() : setOpen(true))}
      />
      <Popover
        open={open}
        onClose={close}
        anchorRef={anchor}
        placement="top-start"
        gap={8}
        className="prompt-menu"
        aria-label="Snippets"
      >
        {onApplyTemplate && templates.length > 0 && (
          <>
            <div className="home-composer-popover-heading">Templates</div>
            {templates.map((t) => (
              <button
                key={t.id}
                type="button"
                role="menuitem"
                className="cr-popover-item"
                data-template={t.name}
                title={t.text}
                onClick={() => {
                  close()
                  onApplyTemplate(t)
                }}
              >
                <span className="cr-popover-item-icon" aria-hidden="true" />
                {t.name}
              </button>
            ))}
            <div className="home-composer-popover-heading">Snippets</div>
          </>
        )}
        {snippets.length === 0 ? (
          <div className="prompt-menu-empty">
            No snippets yet. Save what’s in the box, then type ; to insert it.
          </div>
        ) : (
          snippets.map((s) => (
            // A row: insert on the name, delete on the × that shows on hover.
            <div key={s.id} className="prompt-menu-row">
              <button
                type="button"
                role="menuitem"
                className="cr-popover-item"
                data-snippet={s.name}
                title={s.text}
                onClick={() => {
                  close()
                  onInsert(s.text)
                }}
              >
                <span className="cr-popover-item-icon" aria-hidden="true" />
                {s.name}
              </button>
              <IconButton
                icon="X"
                label={`Delete ${s.name}`}
                size={28}
                variant="ghost"
                className="prompt-menu-remove"
                onClick={async () => {
                  close()
                  const ok = await confirm({
                    title: `Delete ${s.name}?`,
                    body: `This snippet is removed from ${computer}. Nothing else changes.`,
                    confirmLabel: 'Delete snippet',
                    danger: true
                  })
                  if (ok) await remove(s.id)
                }}
              />
            </div>
          ))
        )}
        {hasText && (
          <>
            <div role="separator" className="cr-popover-separator" />
            <button
              type="button"
              role="menuitem"
              className="cr-popover-item"
              data-save-as="snippet"
              onClick={() => {
                close()
                setSaving('snippet')
              }}
            >
              <span className="cr-popover-item-icon" aria-hidden="true">
                <Icon name="Plus" size={14} />
              </span>
              Save as snippet…
            </button>
            {canSaveTemplate && (
              <button
                type="button"
                role="menuitem"
                className="cr-popover-item"
                data-save-as="template"
                onClick={() => {
                  close()
                  setSaving('template')
                }}
              >
                <span className="cr-popover-item-icon" aria-hidden="true">
                  <Icon name="Plus" size={14} />
                </span>
                Save as template…
              </button>
            )}
          </>
        )}
        <div role="separator" className="cr-popover-separator" />
        <button
          type="button"
          role="menuitem"
          className="cr-popover-item"
          data-manage-prompts
          onClick={() => {
            close()
            openSettingsAt('prompts')
          }}
        >
          <span className="cr-popover-item-icon" aria-hidden="true">
            <Icon name="Settings" size={14} />
          </span>
          Manage snippets and templates…
        </button>
      </Popover>
      {confirmNode}
      {saving &&
        // Out on the page, not inside the box: a box can clip or transform what
        // is inside it, and a key typed in the dialog must not reach the box.
        createPortal(
          <PromptEntryDialog
            entry={{
              kind: saving,
              text: draft.text.trim(),
              ...(saving === 'template'
                ? { model: draft.model, effort: draft.effort, planMode: draft.planMode }
                : {})
            }}
            onSave={save}
            onClose={() => setSaving(null)}
          />,
          document.body
        )}
    </span>
  )
}
