import { useCallback, useRef, useState } from 'react'
import { Button, Modal } from '../components/primitives'
import {
  cleanupSessionBranch,
  previewCleanup,
  putAside,
  revealCleanupFile,
  type CleanupPreview
} from '../api'
import type { PushToast } from './useToasts'

/** What the person picked in the dialog that names the files holding up a clean-up. */
export type CleanupChoice = 'aside' | 'discard' | 'see' | 'cancel'

interface Ask {
  sessionId: string
  preview: CleanupPreview
}

const SHOWN = 6

/** "3 unsaved changes", or "1 unsaved change". */
export function unsavedWords(n: number): string {
  return `${n} unsaved change${n === 1 ? '' : 's'}`
}

/** The one line a failed clean-up shows in place of a bare count: which files hold it up. */
export function cleanupBlockedLine(preview: CleanupPreview): string {
  const files = preview.files ?? []
  if ((preview.keyFiles ?? []).length > 0)
    return 'A key file is still in the folder: move it out first.'
  if (files.length === 0) return `Not cleaned up: it has ${unsavedWords(preview.changed ?? 0)}.`
  const shown = files.slice(0, 2).join(', ')
  const more = (preview.changed ?? files.length) - Math.min(2, files.length)
  return `Not cleaned up: ${shown}${more > 0 ? ` and ${more} more` : ''} not saved.`
}

/**
 * The dialog for a clean-up that would lose unsaved changes. It names the
 * files and offers the ways out: see them, put them aside and carry on, or
 * discard them (after a second ask). A secret file (a key) gets none of the
 * destructive options: it is never stashed or deleted, only revealed so you
 * can move it out of the folder yourself.
 *
 * Render `node` once. `ask` resolves with the choice and does nothing else;
 * `cleanUpSession` below carries the choice out.
 */
export function useCleanupChoice(): [
  React.ReactNode,
  (sessionId: string, preview: CleanupPreview) => Promise<CleanupChoice>
] {
  const [ask, setAsk] = useState<Ask | null>(null)
  const [sure, setSure] = useState(false)
  const resolveRef = useRef<((c: CleanupChoice) => void) | null>(null)

  const settle = useCallback((c: CleanupChoice) => {
    resolveRef.current?.(c)
    resolveRef.current = null
    setAsk(null)
    setSure(false)
  }, [])

  const open = useCallback((sessionId: string, preview: CleanupPreview): Promise<CleanupChoice> => {
    resolveRef.current?.('cancel')
    setSure(false)
    setAsk({ sessionId, preview })
    return new Promise<CleanupChoice>((resolve) => {
      resolveRef.current = resolve
    })
  }, [])

  let node: React.ReactNode = null
  if (ask) {
    const keys = ask.preview.keyFiles ?? []
    // Key files first: they are what the person has to act on.
    const files = [...(ask.preview.files ?? [])].sort(
      (a, b) => Number(keys.includes(b)) - Number(keys.includes(a))
    )
    const changed = ask.preview.changed ?? files.length
    node = (
      <Modal
        title="Clean up has unsaved changes"
        icon="TriangleAlert"
        width={480}
        onClose={() => settle('cancel')}
      >
        <div className="cr-confirm" data-cleanup-choice>
          <div className="cr-confirm-body">
            {keys.length > 0 ? (
              <p>A key file is still in the folder: move it out first.</p>
            ) : (
              <p>
                The folder has {unsavedWords(changed)}
                {ask.preview.branch ? ` on ${ask.preview.branch}` : ''}.
              </p>
            )}
            <ul className="git-cleanup-list">
              {files.slice(0, SHOWN).map((f) => (
                <li key={f} data-cleanup-file>
                  {f}
                  {keys.includes(f) && (
                    <>
                      {' '}
                      <Button
                        size="compact"
                        variant="ghost"
                        onClick={() => void revealCleanupFile(ask.sessionId, f)}
                      >
                        Reveal in Finder
                      </Button>
                    </>
                  )}
                </li>
              ))}
              {files.length > SHOWN && <li>and {changed - SHOWN} more</li>}
            </ul>
            {(ask.preview.unpushed ?? 0) > 0 && keys.length === 0 && (
              <p>
                {ask.preview.unpushed} commit{ask.preview.unpushed === 1 ? ' is' : 's are'} not
                pushed and go with the branch.
              </p>
            )}
            {sure && (
              <p className="git-cleanup-warn">
                This throws {unsavedWords(changed)} away. It cannot be undone.
              </p>
            )}
          </div>
          <div className="cr-confirm-actions">
            {sure ? (
              <>
                <Button onClick={() => setSure(false)}>Back</Button>
                <Button
                  variant="filled"
                  className="cr-confirm-danger"
                  autoFocus
                  data-cleanup-discard-confirm
                  onClick={() => settle('discard')}
                >
                  Discard and clean up
                </Button>
              </>
            ) : (
              <>
                <Button onClick={() => settle('see')} data-cleanup-see>
                  See changes
                </Button>
                {keys.length === 0 && (
                  <>
                    <Button onClick={() => setSure(true)} data-cleanup-discard>
                      Discard and clean up
                    </Button>
                    <Button variant="filled" onClick={() => settle('aside')} data-cleanup-aside>
                      Put aside and clean up
                    </Button>
                  </>
                )}
              </>
            )}
          </div>
        </div>
      </Modal>
    )
  }
  return [node, open]
}

/**
 * Carries out a choice from the dialog above. Put aside saves the changes to
 * the project's stash (they stay findable in the branch's Put aside list),
 * then removes the folder and branch.
 */
export async function cleanUpWithChoice(
  sessionId: string,
  projectId: string,
  choice: 'aside' | 'discard',
  closeSession: boolean
): Promise<{ ok: boolean; error?: string }> {
  if (choice === 'aside') {
    const a = await putAside(projectId, 'Put aside before clean-up', sessionId)
    if (!a.ok) return { ok: false, error: a.error ?? 'Could not put the changes aside.' }
  }
  return cleanupSessionBranch(sessionId, { discardChanges: choice === 'discard', closeSession })
}

/**
 * The function the chief's clean-up proposal calls: checks, and when unsaved
 * changes hold it up shows the dialog (`ask` from useCleanupChoice) and carries
 * out the pick. `see` opens the branch through `onSeeChanges` and reports not
 * cleaned up. Unpushed commits still stop it: nothing here deletes those.
 */
export async function cleanUpSession(
  sessionId: string,
  projectId: string,
  ask: (sessionId: string, preview: CleanupPreview) => Promise<CleanupChoice>,
  opts: { onSeeChanges?: (sessionId: string) => void; pushToast?: PushToast } = {}
): Promise<{ ok: boolean; result: string }> {
  const preview = await previewCleanup(sessionId)
  if (!preview.ok) return { ok: false, result: preview.error ?? 'Could not check it.' }
  if ((preview.unpushed ?? 0) > 0)
    return {
      ok: false,
      result: `Not cleaned up: it has ${preview.unpushed} unpushed commit${preview.unpushed === 1 ? '' : 's'}.`
    }
  let choice: 'aside' | 'discard' | null = null
  if ((preview.changed ?? 0) > 0) {
    const picked = await ask(sessionId, preview)
    if (picked === 'see') {
      opts.onSeeChanges?.(sessionId)
      return { ok: false, result: cleanupBlockedLine(preview) }
    }
    if (picked === 'cancel') return { ok: false, result: cleanupBlockedLine(preview) }
    choice = picked
  }
  const r = choice
    ? await cleanUpWithChoice(sessionId, projectId, choice, Boolean(preview.inUse))
    : await cleanupSessionBranch(sessionId, { discardChanges: false, closeSession: true })
  return { ok: r.ok, result: r.ok ? 'Cleaned up' : (r.error ?? 'Clean-up failed.') }
}
