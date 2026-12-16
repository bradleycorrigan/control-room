import type { StateFile, SchemaVersion, PromptEntry } from './types'
import { DEFAULT_EDITOR_COMMAND } from './editors'

// The standard Dev Containers CLI (exec/devcontainer.ts).
export const DEFAULT_DEV_CONTAINER_UP = 'devcontainer up --workspace-folder {folder}'
export const DEFAULT_DEV_CONTAINER_RUN = 'devcontainer exec --workspace-folder {folder} {agent}'

// Three starting points on a fresh install, so the row under the Home composer
// is not empty. They are ordinary entries: edit or delete them in Settings.
export const DEFAULT_PROMPT_LIBRARY: PromptEntry[] = [
  {
    id: 'starter-bug',
    kind: 'template',
    name: 'Find a bug',
    text: 'Find the cause of this bug. Explain what you find and don’t change any code yet.\n\nThe bug: ',
    planMode: true
  },
  {
    id: 'starter-review',
    kind: 'template',
    name: 'Review my branch',
    text: 'Review the changes on this branch against main. List the problems, most serious first.',
    effort: 'high'
  },
  {
    id: 'starter-tests',
    kind: 'template',
    name: 'Write tests',
    text: 'Add tests for ',
    model: 'sonnet'
  }
]

const CURRENT_VERSION: SchemaVersion = 1

/**
 * Only schema version 1 has ever existed. When a future milestone bumps
 * SchemaVersion, add a case here rather than mutating StateFile in place.
 */
export function migrate(raw: unknown): StateFile {
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Partial<StateFile>

  // `ready` split out of `needs_attention` — a session finishing its turn used
  // to be reported as needing attention, and the two were notified as one. A
  // stored notifyOn predates the split, so anyone who had notifications on for
  // needs_attention keeps getting told when a session finishes, rather than
  // silently losing the notification they already asked for.
  const settings = obj.settings
  if (
    settings?.notifyOn &&
    settings.notifyOn.includes('needs_attention') &&
    !settings.notifyOn.includes('ready')
  ) {
    settings.notifyOn = [...settings.notifyOn, 'ready']
  }

  return {
    // Everything else in the file carries over as it was: starred messages,
    // day lists and notes, the chief's history, proposals, and whatever is
    // added later. Leaving them out here threw them away on every launch.
    ...obj,
    version: CURRENT_VERSION,
    projects: Array.isArray(obj.projects)
      ? obj.projects.map((p) => ({
          ...p,
          notes: typeof p.notes === 'string' ? p.notes : '',
          pinnedLinks: Array.isArray(p.pinnedLinks) ? p.pinnedLinks : [],
          autoTidyMerged: p.autoTidyMerged === true
        }))
      : [],
    sessions: Array.isArray(obj.sessions) ? obj.sessions : [],
    dismissedBackgroundAgentIds: Array.isArray(obj.dismissedBackgroundAgentIds)
      ? obj.dismissedBackgroundAgentIds
      : [],
    hiddenSessionIds: Array.isArray(obj.hiddenSessionIds) ? obj.hiddenSessionIds : [],
    settings: {
      hookPort: 47821,
      pollIntervalMs: 2000,
      terminalApp: 'Terminal',
      notifyOn: ['needs_attention', 'ready', 'done', 'errored'],
      hooksInstalled: false,
      hooksInstalledUrl: null,
      defaultModel: 'opus' as const,
      defaultEffort: 'medium' as const,
      terminalFontSize: 13,
      terminalGpu: false,
      theme: 'tokyo-night',
      themeFollowsSystem: false,
      sessionsView: 'list' as const,
      ticketsView: 'list' as const,
      sessionTabsPlace: 'top' as const,
      devContainerByDefault: false,
      devContainerUpCommand: DEFAULT_DEV_CONTAINER_UP,
      devContainerRunCommand: DEFAULT_DEV_CONTAINER_RUN,
      devContainerNeedsConfig: true,
      devContainerHookHost: 'host.docker.internal',
      hookToken: '',
      // A brand-new install has no editor until the setup dialog asks. An
      // existing state file had Cursor, the only editor there was, and has
      // already been set up: no dialog on its next launch.
      editor: obj.settings ? ('cursor' as const) : null,
      editorCommand: DEFAULT_EDITOR_COMMAND,
      setupCompletedAt: obj.settings ? Date.now() : null,
      promptLibrary: DEFAULT_PROMPT_LIBRARY,
      ...(obj.settings ?? {})
    }
  }
}
