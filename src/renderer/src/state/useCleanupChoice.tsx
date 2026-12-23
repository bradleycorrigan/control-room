import { fileManager } from '../lib/platform'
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
export type CleanupChoice = 'aside' | 'discard' | 'force' | 'see' | 'cancel'

interface Ask {
  sessionId: string
  preview: CleanupPreview
}

const SHOWN = 6

/** "3 unsaved changes", or "1 unsaved change". */
export function unsavedWords(n: number): string {
  return `${n} unsaved change${n === 1 ? '' : 's'}`
}

/** "1 commit", or "3 commits". */
function commitWords(n: number): string {
  return `${n} commit${n === 1 ? '' : 's'}`
}

/** The one line a failed clean-up shows in place of a bare count: which files hold it up. */
export function cleanupBlockedLine(preview: CleanupPreview): string {
  const files = preview.files ?? []
  const unpushed = preview.unpushed ?? 0
  if (unpushed > 0 && (preview.changed ?? 0) === 0)
    return `Not cleaned up: ${commitWords(unpushed)} not on GitHub.`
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
    const unpushed = ask.preview.unpushed ?? 0
    const branch = ask.preview.branch
    node = (
      <Modal
        title={changed > 0 ? 'Clean up has unsaved changes' : 'Clean up has commits not on GitHub'}
        icon="TriangleAlert"
        width={480}
        onClose={() => settle('cancel')}
      >
        <div className="cr-confirm" data-cleanup-choice>
          <div className="cr-confirm-body">
            {keys.length > 0 ? (
              <p>A key file is still in the folder: move it out first.</p>
            ) : changed > 0 ? (
              <p>
                The folder has {unsavedWords(changed)}
                {branch ? ` on ${branch}` : ''}.
              </p>
            ) : (
              <p>
                {commitWords(unpushed)}
                {branch ? ` on ${branch}` : ''} {unpushed === 1 ? 'is' : 'are'} not on GitHub.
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
                        Show in {fileManager}
                      </Button>
                    </>
                  )}
                </li>
              ))}
              {files.length > SHOWN && <li>and {changed - SHOWN} more</li>}
            </ul>
            {unpushed > 0 && keys.length === 0 && (
              <p data-cleanup-keep-line>
                {changed > 0 ? `${commitWords(unpushed)} not on GitHub as well. ` : ''}
                Remove anyway keeps {unpushed === 1 ? 'it' : 'them'} as the tag cleanup-backup/
                {branch ?? 'branch'}
                {changed > 0 ? ' and puts the changes aside' : ''}, so nothing is lost.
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
                {keys.length === 0 && unpushed > 0 && (
                  <Button
                    variant="filled"
                    autoFocus
                    onClick={() => settle('force')}
                    data-cleanup-force
                  >
                    Remove anyway
                  </Button>
                )}
                {keys.length === 0 && unpushed === 0 && (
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
  choice: 'aside' | 'discard' | 'force',
  closeSession: boolean,
  changed = 0
): Promise<{ ok: boolean; error?: string; backupTag?: string }> {
  // Remove anyway puts any changes aside too: it never throws work away.
  if (choice === 'aside' || (choice === 'force' && changed > 0)) {
    const a = await putAside(projectId, 'Put aside before clean-up', sessionId)
    if (!a.ok) return { ok: false, error: a.error ?? 'Couldn’t put the changes aside.' }
  }
  return cleanupSessionBranch(sessionId, {
    discardChanges: choice === 'discard',
    closeSession: closeSession || choice === 'force',
    keepCommits: choice === 'force'
  })
}

/**
 * The function the chief's clean-up proposal calls: checks, and when unsaved
 * changes hold it up shows the dialog (`ask` from useCleanupChoice) and carries
 * out the pick. `see` opens the branch through `onSeeChanges` and reports not
 * cleaned up. Commits not on GitHub ask too; Remove anyway keeps them as a tag.
 */
export async function cleanUpSession(
  sessionId: string,
  projectId: string,
  ask: (sessionId: string, preview: CleanupPreview) => Promise<CleanupChoice>,
  opts: { onSeeChanges?: (sessionId: string) => void; pushToast?: PushToast } = {}
): Promise<{ ok: boolean; result: string }> {
  const preview = await previewCleanup(sessionId)
  if (!preview.ok) return { ok: false, result: preview.error ?? 'Couldn’t check it.' }
  let choice: 'aside' | 'discard' | 'force' | null = null
  if ((preview.changed ?? 0) > 0 || (preview.unpushed ?? 0) > 0) {
    const picked = await ask(sessionId, preview)
    if (picked === 'see') {
      opts.onSeeChanges?.(sessionId)
      return { ok: false, result: cleanupBlockedLine(preview) }
    }
    if (picked === 'cancel') return { ok: false, result: cleanupBlockedLine(preview) }
    choice = picked
  }
  const r: { ok: boolean; error?: string; backupTag?: string } = choice
    ? await cleanUpWithChoice(
        sessionId,
        projectId,
        choice,
        Boolean(preview.inUse),
        preview.changed ?? 0
      )
    : await cleanupSessionBranch(sessionId, { discardChanges: false, closeSession: true })
  return {
    ok: r.ok,
    result: r.ok
      ? `Cleaned up${r.backupTag ? ` · commits kept as ${r.backupTag}` : ''}`
      : (r.error ?? 'Clean-up failed.')
  }
}
