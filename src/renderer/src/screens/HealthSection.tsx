import { computer } from '../lib/platform'
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  checkSetupTools,
  detectEditors,
  getAppSettings,
  getHooksStatus,
  getJiraStatus,
  installHooks
} from '../api'
import { Button, Card, Skeleton, StatusDot } from '../components/primitives'
import type { SessionStatus } from '../../../main/store/types'

type State = 'found' | 'missing' | 'outdated'

interface HealthRow {
  id: string
  name: string
  state: State
  /** Missing, but nothing breaks without it: shown quieter than a real fault. */
  optional?: boolean
  /** A version or a path. */
  detail: string
  /** Only where the app can fix it. */
  fix?: { label: string; run: () => void | Promise<void> }
}

const WORD: Record<State, string> = { found: 'Found', missing: 'Missing', outdated: 'Out of date' }

function dotFor(row: HealthRow): SessionStatus {
  if (row.state === 'found') return 'done'
  if (row.state === 'outdated') return 'needs_attention'
  return row.optional ? 'stopped' : 'errored'
}

const TOOL_NOTE: Record<string, string> = {
  tmux: 'Runs every session',
  claude: 'The agent',
  git: 'Worktrees and branches',
  gh: 'Pull requests'
}

/**
 * Everything the setup dialog checks, plus hooks and Jira, in one live list.
 * A row offers a fix only where the app can make one.
 */
export default function HealthSection({
  onOpenSetup,
  onOpenSection
}: {
  onOpenSetup: () => void
  onOpenSection: (id: 'editor' | 'hooks') => void
}): React.JSX.Element {
  const [rows, setRows] = useState<HealthRow[] | null>(null)
  const [checking, setChecking] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const live = useRef(true)
  // The hooks fix re-checks everything once it has written; it can't name `run` itself.
  const again = useRef<() => Promise<void>>(async () => {})

  const run = useCallback(async (): Promise<void> => {
    const [tools, editors, settings, hooks, jira] = await Promise.all([
      checkSetupTools().catch(() => []),
      detectEditors().catch(() => []),
      getAppSettings().catch(() => null),
      getHooksStatus().catch(() => null),
      getJiraStatus().catch(() => null)
    ])
    if (!live.current) return
    const next: HealthRow[] = []

    for (const t of tools) {
      next.push({
        id: t.name,
        name: t.name,
        state: t.found ? 'found' : 'missing',
        optional: t.optional,
        detail: t.found ? (t.path ?? '') : (TOOL_NOTE[t.name] ?? ''),
        fix: t.found ? undefined : { label: 'Re-run setup', run: onOpenSetup }
      })
    }

    if (settings) {
      const chosen = settings.editor
      const known = editors.find((e) => e.id === chosen)
      const ok = chosen === 'custom' ? Boolean(settings.editorCommand) : Boolean(known?.installed)
      next.push({
        id: 'editor',
        name: 'Editor',
        state: ok ? 'found' : 'missing',
        detail: !chosen
          ? 'None chosen'
          : chosen === 'custom'
            ? settings.editorCommand
            : known
              ? known.installed
                ? known.name
                : `${known.name} isn’t on ${computer}`
              : chosen,
        fix: ok ? undefined : { label: 'Choose editor', run: () => onOpenSection('editor') }
      })
    }

    if (hooks) {
      const outdated = hooks.hooksInstalled && hooks.missingHookEvents.length > 0
      const state: State = !hooks.hooksInstalled ? 'missing' : outdated ? 'outdated' : 'found'
      next.push({
        id: 'hooks',
        name: 'Hooks',
        state,
        optional: true,
        detail:
          state === 'found'
            ? 'In ~/.claude/settings.json'
            : state === 'outdated'
              ? `${hooks.missingHookEvents.length} newer event${hooks.missingHookEvents.length === 1 ? '' : 's'} not installed`
              : 'Statuses update every 30 seconds without them',
        fix:
          state !== 'found' && hooks.previewUrl
            ? {
                label: state === 'outdated' ? 'Update hooks' : 'Install hooks',
                run: async () => {
                  const r = await installHooks().catch(() => ({
                    ok: false,
                    error: 'Couldn’t install hooks.'
                  }))
                  if (!r.ok) setError(r.error ?? 'Couldn’t install hooks.')
                  else setError(null)
                  await again.current()
                }
              }
            : undefined
      })
      next.push({
        id: 'hook-server',
        name: 'Hook server',
        state: hooks.boundPort ? 'found' : 'missing',
        detail: hooks.boundPort ? `127.0.0.1:${hooks.boundPort}` : 'Not listening on a port'
      })
    }

    if (jira) {
      next.push({
        id: 'jira',
        name: 'Jira',
        state: jira.configured ? 'found' : 'missing',
        optional: true,
        detail: jira.configured ? (jira.site ?? '') : 'Set up from the Tickets screen'
      })
    }

    setRows(next)
    setChecking(false)
  }, [onOpenSetup, onOpenSection])

  const recheck = useCallback((): void => {
    setChecking(true)
    void run()
  }, [run])

  useEffect(() => {
    live.current = true
    again.current = async () => recheck()
    void run()
    return () => {
      live.current = false
    }
  }, [run, recheck])

  return (
    <>
      {!rows ? (
        <Card className="settings-group" aria-label="Checking">
          <Skeleton shape="row" height={44} />
          <Skeleton shape="row" height={44} />
          <Skeleton shape="row" height={44} />
        </Card>
      ) : (
        <Card className="settings-group" data-settings-health>
          <ul className="settings-health-list" aria-label="Health checks">
            {rows.map((row) => (
              <li key={row.id} className="settings-health-row" data-health-row={row.id}>
                <span className="settings-health-name">{row.name}</span>
                <span className="settings-health-detail" title={row.detail}>
                  {row.detail}
                </span>
                <span className="settings-health-state" data-health-state={row.state}>
                  <StatusDot status={dotFor(row)} size={8} />
                  {WORD[row.state]}
                </span>
                <span className="settings-health-action">
                  {row.fix && (
                    <Button
                      variant="outlined"
                      size="compact"
                      disabled={checking}
                      onClick={() => void row.fix?.run()}
                    >
                      {row.fix.label}
                    </Button>
                  )}
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}
      {error && <p className="settings-error">{error}</p>}
      <div className="settings-actions settings-health-foot">
        <Button disabled={checking} onClick={recheck}>
          {checking ? 'Checking…' : 'Check again'}
        </Button>
      </div>
    </>
  )
}
