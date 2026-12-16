import { useState } from 'react'
import type { LiveSession } from '../../../main/store/types'
import type { MenuItem as SessionCardAction } from './MenuItems'
import HandoffNoteDialog from './HandoffNoteDialog'
import SessionBackdropDialog from './SessionBackdropDialog'
import DeleteSessionsDialog from './DeleteSessionsDialog'
import {
  archiveSession,
  unarchiveSession,
  resumeSession,
  deleteSession,
  getGitStatus,
  openSessionInIde,
  copyWorktreePath,
  copyAttachCommand,
  acknowledgeSession,
  markSessionUnread,
  hideSession,
  openSessionFolderInIde,
  killSessionWindow,
  stopBackgroundAgent,
  dismissBackgroundAgent,
  killSessionProcess,
  forkSession
} from '../api'
import { useConfirm } from './primitives'
import { setSessionPinned } from '../api-projects'
import { markSessionDone } from '../lib/markDone'
import { useEditorName } from '../state/useEditorName'
import type { PushToast } from '../state/useToasts'

interface Options {
  pushToast?: PushToast
  /** Called after anything here changes a record, so the caller's list reloads. */
  onChanged: () => void
  /**
   * Turns the session's own title into a field, wherever that title is: the
   * session screen, a list row, a card. The action still belongs to the one
   * menu rather than being bolted on beside it.
   */
  onRename: (session: LiveSession) => void
}

/**
 * "Mark as unread" / "Mark as read". Every session gets it, with a record or
 * without, so it is exported for the rows that build their own menu.
 */
/** Asks App to open Projects on this session's branch: its changes, commits and pull request. */
export function seeChanges(recordId: string): void {
  window.dispatchEvent(new CustomEvent('cr:see-changes', { detail: recordId }))
}

/** Asks App to open a session in a tab, from wherever its menu was used. */
function openSessionTab(key: string): void {
  window.dispatchEvent(new CustomEvent('cr:open-session', { detail: key }))
}

/**
 * Forks a session and opens the fork in a tab. `at`: one of Claude's messages,
 * to fork from that point in the conversation rather than its end. Shared by
 * the menu's Fork and each reply's own button in the chat view.
 */
export function startFork(
  record: { id: string; title: string },
  pushToast: ((message: string) => void) | undefined,
  onChanged: () => void,
  at?: string
): void {
  pushToast?.(`Forking ${record.title}…`)
  void forkSession(record.id, at).then((result) => {
    if (!result.ok || !result.record) {
      pushToast?.(result.error ?? 'Could not fork it.')
      return
    }
    onChanged()
    openSessionTab(`record:${result.record.id}`)
  })
}

export function readAction(session: LiveSession, onChanged?: () => void): SessionCardAction {
  return session.unread
    ? {
        label: 'Mark as read',
        group: 'organise',
        onClick: () => void acknowledgeSession(session.key).then(() => onChanged?.())
      }
    : {
        label: 'Mark as unread',
        group: 'organise',
        onClick: () => void markSessionUnread(session.key).then(() => onChanged?.())
      }
}

/**
 * One menu for a session, wherever the session is shown.
 *
 * Home's recent cards carried "Mark as done" and nothing else, the project
 * board carried that plus Delete, and the full set only existed on the session
 * detail screen — so what you could do to a session depended on which surface
 * you happened to be looking at, for no reason a user could work out. The
 * actions live here; the surfaces only decide where the menu hangs.
 *
 * Returns the confirm dialog to render as well, for the few things that still
 * ask first: ending a session Control Room didn't start, and removing a
 * worktree that has uncommitted changes.
 */
export function useSessionActions({
  pushToast,
  onChanged,
  onRename
}: Options): [React.ReactNode, (session: LiveSession) => SessionCardAction[]] {
  const [writingHandoff, setWritingHandoff] = useState<LiveSession | null>(null)
  const [choosingBackdrop, setChoosingBackdrop] = useState<LiveSession | null>(null)
  const [deleting, setDeleting] = useState<NonNullable<LiveSession['record']> | null>(null)

  const [confirmNode, confirm] = useConfirm()
  const editor = useEditorName()

  // Every session gets this menu, in this order, on every screen: Home, the
  // Sessions list and the session itself. Grouped: work on it, organise it,
  // copy from it, end it. An item that can never apply to a kind of session is
  // left out; one that can't be used right now stays put, greyed, saying why.
  const actionsFor = (session: LiveSession): SessionCardAction[] => {
    const record = session.record
    return record ? recordActions(session, record) : elsewhereActions(session)
  }

  /**
   * A session Control Room didn't start: running in another terminal (a
   * worktree opened in Cursor, say), or a background agent. Nothing stored to
   * rename or archive, so: open its folder, hide it, or end it.
   */
  const elsewhereActions = (session: LiveSession): SessionCardAction[] => {
    const id = session.claudeSessionId
    const actions: SessionCardAction[] = [
      {
        label: `Open in ${editor}`,
        icon: 'FolderOpen',
        group: 'work',
        disabled: id ? undefined : 'It isn’t working in a folder Control Room can open',
        onClick: () => {
          if (!id) return
          void openSessionFolderInIde(id).then((result) => {
            if (!result.ok) pushToast?.(result.error ?? `Could not open in ${editor}.`)
          })
        }
      },
      readAction(session, onChanged)
    ]
    if (!id && session.backgroundAgentId) {
      const agentId = session.backgroundAgentId
      actions.push({
        label: 'Hide',
        group: 'organise',
        onClick: () => void dismissBackgroundAgent(agentId).then(() => onChanged())
      })
    }
    if (id) {
      actions.push({
        label: 'Hide',
        group: 'organise',
        onClick: () => {
          void hideSession(id).then((result) => {
            pushToast?.(
              result.ok
                ? 'Hidden. It won’t come back, even while it keeps running.'
                : (result.error ?? 'Could not hide it.')
            )
            if (result.ok) onChanged()
          })
        }
      })
    }
    if (session.tmux || session.backgroundAgentId || session.claudePid) {
      actions.push({
        label: 'End session…',
        group: 'end',
        danger: true,
        onClick: () => void endElsewhere(session)
      })
    }
    return actions
  }

  // Stops a session Control Room didn't start: its terminal window if it's in
  // ours, `claude stop` for a background agent, else its process. Then hides
  // it, so a process slow to go doesn't flicker back.
  const endElsewhere = async (session: LiveSession): Promise<void> => {
    const ok = await confirm({
      title: session.backgroundAgentId ? 'Stop this background agent?' : 'End this session?',
      body: session.tmux
        ? `This closes its terminal window (${session.tmux.sessionName}:${session.tmux.windowName}) and stops Claude in it.`
        : session.backgroundAgentId
          ? 'Its conversation is kept: resume it later with `claude attach`.'
          : 'Claude stops in the other terminal it runs in. Its conversation stays in Claude’s history.',
      confirmLabel: session.backgroundAgentId ? 'Stop agent' : 'End session',
      danger: true
    })
    if (!ok) return
    const result = session.tmux
      ? await killSessionWindow(session.tmux.windowId)
      : session.backgroundAgentId
        ? await stopBackgroundAgent(session.backgroundAgentId)
        : session.claudePid
          ? await killSessionProcess(session.claudePid)
          : { ok: false, error: 'nothing to stop' }
    if (!result.ok) {
      // `claude stop`'s own background service can be wedged, and then it
      // fails every time. Offer what always works: stop showing it.
      if (session.backgroundAgentId) {
        const hide = await confirm({
          title: result.error ?? 'Couldn’t stop the agent.',
          body: 'Hide it instead? It keeps running; Control Room stops showing it.',
          confirmLabel: 'Hide it'
        })
        if (hide && (await dismissBackgroundAgent(session.backgroundAgentId)).ok) onChanged()
        return
      }
      pushToast?.(result.error ?? 'Could not end it.')
      return
    }
    if (session.claudeSessionId) await hideSession(session.claudeSessionId)
    pushToast?.('Session ended.')
    onChanged()
  }

  // Archive: stops Claude, closes its terminal and files the session under
  // Done. The branch and worktree stay. Undo files it back under Active and
  // starts Claude again where it left off.
  const archive = async (
    session: LiveSession,
    record: NonNullable<LiveSession['record']>
  ): Promise<void> => {
    const hadTerminal = Boolean(session.tmux)
    // Undo resumes the conversation but not a turn cut off halfway, so a
    // working agent gets asked about first.
    if (session.status === 'working') {
      const ok = await confirm({
        title: 'Archive a session that’s working?',
        body: 'Claude stops mid-turn. Undo brings the session back, but not the unfinished turn.',
        confirmLabel: 'Stop and archive',
        danger: true
      })
      if (!ok) return
    }
    if (session.tmux) {
      const killed = await killSessionWindow(session.tmux.windowId)
      if (!killed.ok) {
        pushToast?.(killed.error ?? 'Could not close its terminal.', { tone: 'error' })
        return
      }
    }
    const result = await archiveSession(record.id)
    if (!result.ok) {
      pushToast?.(result.error ?? 'Could not archive it.', { tone: 'error' })
      return
    }
    onChanged()
    pushToast?.(`${record.title} archived.`, {
      tone: 'success',
      action: {
        label: 'Undo',
        onClick: () =>
          void (async () => {
            const back = await unarchiveSession(record.id)
            if (!back.ok) {
              pushToast?.(back.error ?? 'Could not undo that.', { tone: 'error' })
              return
            }
            if (hadTerminal) await resumeSession(record.id)
            onChanged()
          })()
      }
    })
  }

  // Removes a session's worktree. A clean one goes straight away: its branch
  // keeps the work. One with uncommitted changes asks first, because those
  // are the only copy.
  const removeWorktree = async (record: NonNullable<LiveSession['record']>): Promise<void> => {
    const status = await getGitStatus(record.projectId, record.id)
    const changed = status?.files.length ?? 0
    if (changed > 0) {
      const ok = await confirm({
        title: 'Remove a worktree with uncommitted changes?',
        body: `${changed} changed ${changed === 1 ? 'file' : 'files'} in ${record.branch ?? record.title} will be lost for good.`,
        confirmLabel: 'Remove and discard',
        danger: true
      })
      if (!ok) return
    }
    const result = await deleteSession(record.id, true, changed > 0)
    if (!result.ok) {
      pushToast?.(result.error ?? 'Could not remove the worktree.', { tone: 'error' })
      return
    }
    pushToast?.(result.warning ?? 'Worktree removed.', { tone: 'success' })
    onChanged()
  }

  const recordActions = (
    session: LiveSession,
    record: NonNullable<LiveSession['record']>
  ): SessionCardAction[] => {
    const noTerminal = session.tmux
      ? undefined
      : session.status === 'stopped' || session.status === 'missing'
        ? 'It has no terminal: Claude isn’t running'
        : 'Its terminal isn’t attached yet'
    return [
      // Work on it.
      ...(record.deletedAt || record.investigation
        ? []
        : [
            {
              label: 'See changes',
              icon: 'FileDiff',
              group: 'work',
              onClick: () => seeChanges(record.id)
            } satisfies SessionCardAction
          ]),
      {
        label: `Open in ${editor}`,
        icon: 'FolderOpen',
        group: 'work',
        onClick: () => {
          void openSessionInIde(record.id).then((result) => {
            if (!result.ok) pushToast?.(result.error ?? `Could not open in ${editor}.`)
          })
        }
      },
      // Needs a worktree and branch to build anything from — the same
      // record every other action here already requires.
      { label: 'Write hand-off note…', group: 'work', onClick: () => setWritingHandoff(session) },
      // A copy to try something else in. Left out once its worktree is
      // gone: there's no work to copy.
      ...(record.deletedAt
        ? []
        : [
            {
              label: 'Fork',
              icon: 'GitFork',
              group: 'work',
              disabled:
                record.claudeSessionId || record.originalClaudeSessionId
                  ? undefined
                  : 'It has no conversation to copy yet',
              onClick: () => startFork(record, pushToast, onChanged)
            } satisfies SessionCardAction
          ]),
      // Organise it.
      {
        label: 'Rename',
        icon: 'Pencil',
        group: 'organise',
        onClick: () => onRename(session)
      },
      // What moves behind its chat, instead of the theme's.
      {
        label: 'Background…',
        icon: 'Image',
        group: 'organise',
        onClick: () => setChoosingBackdrop(session)
      },
      {
        label: record.pinned ? 'Unpin' : 'Pin',
        icon: record.pinned ? 'PinOff' : 'Pin',
        group: 'organise',
        onClick: () => {
          void setSessionPinned(record.id, !record.pinned).then((result) => {
            if (result.ok) onChanged()
            else pushToast?.(result.error ?? 'Could not pin it.')
          })
        }
      },
      readAction(session, onChanged),
      record.archivedAt
        ? {
            label: 'Move back to Active',
            icon: 'RotateCcw',
            group: 'organise',
            onClick: () => {
              void unarchiveSession(record.id).then((result) => {
                pushToast?.(
                  result.ok
                    ? `${record.title} is active again.`
                    : (result.error ?? 'Could not move it back.')
                )
                if (result.ok) onChanged()
              })
            }
          }
        : {
            label: 'Mark as done',
            icon: 'CircleCheck',
            group: 'organise',
            onClick: () => {
              void markSessionDone(record, pushToast, onChanged)
            }
          },
      // Copy from it.
      {
        label: 'Copy worktree path',
        group: 'copy',
        onClick: () => {
          void copyWorktreePath(record.id).then((result) => {
            pushToast?.(
              result.ok ? 'Worktree path copied.' : (result.error ?? 'Failed to copy the path.')
            )
          })
        }
      },
      ...(session.backgroundAgentId
        ? []
        : [
            {
              label: 'Copy attach command',
              group: 'copy',
              disabled: noTerminal,
              onClick: (): void => {
                void copyAttachCommand(record.id).then((result) => {
                  pushToast?.(
                    result.ok
                      ? 'Attach command copied.'
                      : (result.error ?? 'Failed to copy the attach command.')
                  )
                })
              }
            }
          ]),
      // End it. Archive puts it away and can be undone; removing the worktree
      // can't be, so it is the one thing here that asks first.
      ...(record.archivedAt
        ? []
        : [
            {
              label: 'Archive',
              icon: 'Archive',
              group: 'end',
              onClick: () => void archive(session, record)
            } satisfies SessionCardAction
          ]),
      // Once it's done, Archive has gone, and with the worktree gone too the
      // menu had no way left to get rid of it. Delete ends it for good: it
      // closes the terminal, can take the worktree with it, and leaves the
      // lists (History keeps it, as ended).
      ...(record.archivedAt && !record.deletedAt
        ? [
            {
              label: 'Delete…',
              icon: 'Trash2',
              group: 'end',
              danger: true,
              onClick: () => setDeleting(record)
            } satisfies SessionCardAction
          ]
        : []),
      ...(record.investigation || record.deletedAt || record.worktreeRemovedAt
        ? []
        : [
            {
              label: 'Remove worktree…',
              icon: 'Trash2',
              group: 'end',
              danger: true,
              onClick: () => void removeWorktree(record)
            } satisfies SessionCardAction
          ])
    ]
  }

  const node = (
    <>
      {confirmNode}
      {deleting && (
        <DeleteSessionsDialog
          records={[deleting]}
          onCancel={() => setDeleting(null)}
          onDone={(failed) => {
            setDeleting(null)
            onChanged()
            pushToast?.(
              failed.length === 0
                ? `${deleting.title} deleted.`
                : `Couldn't delete ${deleting.title}: ${failed[0].error}`,
              { tone: failed.length === 0 ? 'success' : 'error' }
            )
          }}
        />
      )}
      {choosingBackdrop?.record && (
        <SessionBackdropDialog
          record={choosingBackdrop.record}
          onClose={() => setChoosingBackdrop(null)}
          onChanged={onChanged}
          pushToast={pushToast}
        />
      )}
      {writingHandoff?.record && (
        <HandoffNoteDialog
          record={writingHandoff.record}
          onClose={() => setWritingHandoff(null)}
          pushToast={pushToast}
        />
      )}
    </>
  )

  return [node, actionsFor]
}
