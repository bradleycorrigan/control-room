import { keyText, computer, isMac } from '../lib/platform'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  copyText,
  getAppSettings,
  getDevContainerCommandStatus,
  getHooksStatus,
  installHooks,
  setAppSettings,
  uninstallHooks,
  type HooksStatus
} from '../api'
import { SidebarSection } from '../components/SidebarSection'
import { UI_SIZES, type AppSettings, type PromptEntry } from '../../../main/store/types'
import {
  Button,
  Card,
  Disclosure,
  Icon,
  IconButton,
  Input,
  PanelHeader,
  SegmentedControl,
  Skeleton,
  StatusDot,
  Switch,
  useConfirm,
  type IconName
} from '../components/primitives'
import { DEFAULT_DEV_CONTAINER_RUN, DEFAULT_DEV_CONTAINER_UP } from '../../../main/store/migrate'
import HealthSection from './HealthSection'
import { chiefKinds, type ChiefKinds } from '../../../main/engine/chiefLogic'
import { PromptEntryDialog } from '../components/PromptEntryDialog'
import { usePromptLibrary } from '../state/usePromptLibrary'
import { EditorPicker } from '../components/EditorPicker'
import { TERMINAL_FONT_SIZES } from '../state/terminalLook'
import {
  TERMINAL_CURSORS,
  TERMINAL_FONTS,
  TERMINAL_LINE_HEIGHTS,
  TERMINAL_PADDINGS,
  quickCommandsOf
} from '../state/terminalLook'
import {
  CHAT_DEFAULTS,
  CHAT_FONTS,
  CHAT_SPACINGS,
  CHAT_TEXT_SIZES,
  CHAT_WIDTHS,
  CHAT_YOU_STYLES
} from '../state/useChatAppearance'
import { SidebarPortal } from '../components/SidebarSlot'
import { useStoredState } from '../state/useStoredState'
import { OPEN_SETTINGS_EVENT } from '../lib/openSettings'
import { DRAFT_THEME_ID, type ThemeController } from '../theme/ThemeProvider'
import { allThemes, getTheme, isCustomThemeId, type Theme } from '../theme/themes'
import { ThemeEditor } from '../components/ThemeEditor'
import TerminalPreview from '../components/TerminalPreview'
import { QuickCommandsEditor } from '../components/QuickCommandsEditor'
import { ActiveBackdrop } from '../components/Backdrop'
import type { CustomThemeSpec } from '../../../main/store/types'
import './settings.css'

interface SettingsScreenProps {
  theme: ThemeController
  /** Opens the setup dialog: tools, editor and hooks in one place. */
  onOpenSetup: () => void
}

type SectionId =
  | 'appearance'
  | 'home'
  | 'terminal'
  | 'chat'
  | 'views'
  | 'chief'
  | 'sessions'
  | 'prompts'
  | 'editor'
  | 'containers'
  | 'hooks'
  | 'health'

interface SettingsSection {
  id: SectionId
  label: string
  icon: IconName
  blurb: string
}

/** The sidebar: how things look, what you work with, and the app's own plumbing. */
const SECTION_GROUPS: Array<{ id: string; title: string; sections: SettingsSection[] }> = [
  {
    id: 'look',
    title: 'Look',
    sections: [
      {
        id: 'appearance',
        label: 'Appearance',
        icon: 'Palette',
        blurb: 'The colours and size of the whole window.'
      },
      {
        id: 'home',
        label: 'Home',
        icon: 'Calendar',
        blurb: 'Your day when you open Control Room.'
      },
      {
        id: 'terminal',
        label: 'Terminal',
        icon: 'SquareTerminal',
        blurb: 'The terminal in every session.'
      },
      {
        id: 'chat',
        label: 'Chat',
        icon: 'MessageSquare',
        blurb: 'A session shown as a conversation.'
      },
      {
        id: 'views',
        label: 'Views',
        icon: 'LayoutGrid',
        blurb: 'How Sessions and Tickets look when you open them.'
      }
    ]
  },
  {
    id: 'work',
    title: 'Work',
    sections: [
      {
        id: 'chief',
        label: 'Chief',
        icon: 'ChefHat',
        blurb: 'One long-running Claude session that can see all the others.'
      },
      {
        id: 'sessions',
        label: 'New sessions',
        icon: 'CirclePlay',
        blurb: 'What a new session starts with. The composer can still change it for one session.'
      },
      {
        id: 'prompts',
        label: 'Prompts',
        icon: 'Type',
        blurb:
          'Templates are starting points on Home. Snippets are text you insert by typing ; in a message.'
      },
      {
        id: 'editor',
        label: 'Editor',
        icon: 'Code',
        blurb: 'Where “Open in …” opens a session’s worktree.'
      },
      {
        id: 'containers',
        label: 'Dev containers',
        icon: 'Container',
        blurb: `Run agents inside a dev container instead of on ${computer}.`
      }
    ]
  },
  {
    id: 'app',
    title: 'App',
    sections: [
      {
        id: 'hooks',
        label: 'Hooks',
        icon: 'Webhook',
        blurb: 'Let Claude Code tell Control Room the moment a session changes.'
      },
      {
        id: 'health',
        label: 'Health',
        icon: 'HeartPulse',
        blurb: `What Control Room needs, and whether ${computer} has it.`
      }
    ]
  }
]
const SECTIONS = SECTION_GROUPS.flatMap((g) => g.sections)

export default function SettingsScreen({
  theme,
  onOpenSetup
}: SettingsScreenProps): React.JSX.Element {
  const [status, setStatus] = useState<HooksStatus | null>(null)
  const [settings, setSettings] = useState<AppSettings | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [devStatus, setDevStatus] = useState<string | null>(null)
  const [stored, setSection] = useStoredState<SectionId>('settings-section', 'appearance')
  const [themesOpen, setThemesOpen] = useState(false)
  const [previewOpen, setPreviewOpen] = useState(false)
  // The theme being made or changed, if the editor is open.
  const [themeEditing, setThemeEditing] = useState<{
    spec: CustomThemeSpec
    existing: boolean
  } | null>(null)
  const { previewDraftTheme } = theme
  // Leaving Settings with the editor open drops the unsaved draft.
  useEffect(() => () => previewDraftTheme(null), [previewDraftTheme])
  const [confirmNode, confirm] = useConfirm()
  const section = SECTIONS.find((s) => s.id === stored) ?? SECTIONS[0]
  // "Manage…" links elsewhere switch an already-open Settings screen.
  useEffect(() => {
    const go = (e: Event): void => {
      const id = (e as CustomEvent<string>).detail
      if (SECTIONS.some((s) => s.id === id)) setSection(id as SectionId)
    }
    window.addEventListener(OPEN_SETTINGS_EVENT, go)
    return () => window.removeEventListener(OPEN_SETTINGS_EVENT, go)
  }, [setSection])
  const library = usePromptLibrary()
  // The entry being made or edited, in the shared dialog.
  const [editing, setEditing] = useState<(Pick<PromptEntry, 'kind'> & Partial<PromptEntry>) | null>(
    null
  )

  const refresh = (): void => {
    getHooksStatus().then(setStatus)
  }

  useEffect(() => {
    refresh()
    void getAppSettings().then(setSettings)
  }, [])

  // Whether the dev container button can show, judged by the CLI and command
  // only (not one project). Asked again whenever one of these settings changes.
  const settingsLoaded = settings !== null
  const devUp = settings?.devContainerUpCommand
  const devRun = settings?.devContainerRunCommand
  const devNeedsConfig = settings?.devContainerNeedsConfig
  useEffect(() => {
    if (!settingsLoaded) return
    let live = true
    getDevContainerCommandStatus()
      .then((result) => {
        if (!live) return
        setDevStatus(
          result.missing
            ? `Not available: ${result.missing} isn't installed or isn't on your PATH.`
            : `Ready. The dev container toggle shows in the composer${devNeedsConfig ? ' for projects with a devcontainer.json' : ''}.`
        )
      })
      .catch(() => {
        if (live) setDevStatus('Not available: the check failed.')
      })
    return () => {
      live = false
    }
  }, [settingsLoaded, devUp, devRun, devNeedsConfig])

  // Writes through immediately — there is no Save on this screen, and a
  // setting that needs one would be the only thing here that does.
  const patchSettings = async (patch: Partial<AppSettings>): Promise<void> => {
    const next = await setAppSettings(patch)
    setSettings(next)
  }

  const handleInstall = async (): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      const result = await installHooks()
      if (!result.ok) setError(result.error ?? 'failed to install hooks')
    } catch {
      setError('failed to install hooks')
    } finally {
      setBusy(false)
      refresh()
    }
  }

  const handleUninstall = async (): Promise<void> => {
    const ok = await confirm({
      title: 'Uninstall hooks?',
      body: 'Control Room removes its hooks from ~/.claude/settings.json, after backing the file up. Statuses go back to updating every 30 seconds.',
      confirmLabel: 'Uninstall hooks',
      danger: true
    })
    if (!ok) return
    setBusy(true)
    setError(null)
    try {
      const result = await uninstallHooks()
      if (!result.ok) setError(result.error ?? 'failed to uninstall hooks')
    } catch {
      setError('failed to uninstall hooks')
    } finally {
      setBusy(false)
      refresh()
    }
  }

  const themes = allThemes()
  const current = themes.find((t) => t.id === theme.themeId)

  const closeEditor = (): void => {
    previewDraftTheme(null)
    setThemeEditing(null)
  }
  // A new theme starts as a copy of the one you're using.
  const newTheme = (): void => {
    const base = getTheme(theme.themeId)
    const basedOn = isCustomThemeId(base.id)
      ? (theme.customThemes.find((t) => t.id === base.id)?.basedOn ?? base.id)
      : base.id
    const n = theme.customThemes.length
    setThemeEditing({
      existing: false,
      spec: {
        id: `custom-${Date.now().toString(36)}`,
        name: n ? `My theme ${n + 1}` : 'My theme',
        isDark: base.isDark,
        bg: base.bg,
        surface: base.surface,
        text: base.text,
        accent: base.accent,
        basedOn
      }
    })
  }
  const ownThemes = themes.filter((t) => isCustomThemeId(t.id) && t.id !== DRAFT_THEME_ID)
  // Four to hand: yours first, then the usual ones. The one in use always shows, and
  // takes the last place only when it isn't there already, so picking moves nothing.
  const usual = QUICK_THEMES.flatMap((id) => themes.find((t) => t.id === id) ?? [])
  const quickThemes = [...ownThemes, ...usual].slice(0, 4)
  if (current && current.id !== DRAFT_THEME_ID && !quickThemes.includes(current))
    quickThemes[3] = current
  const pickTheme = (id: string): void => {
    closeEditor()
    theme.setTheme(id)
  }
  const editCurrent = theme.customThemes.find((t) => t.id === theme.themeId)

  return (
    <div className="settings-layout">
      <SidebarPortal>
        <nav className="projects-rail" aria-label="Settings sections">
          {SECTION_GROUPS.map((g, n) => (
            <SidebarSection
              key={g.id}
              id={`settings-${g.id}`}
              title={g.title}
              first={n === 0}
              fold={false}
            >
              <div className="projects-rail-items settings-rail-items">
                {g.sections.map((s) => {
                  const selected = s.id === section.id
                  return (
                    <button
                      key={s.id}
                      type="button"
                      className={`projects-rail-item${selected ? ' projects-rail-item-selected' : ''}`}
                      aria-current={selected ? 'page' : undefined}
                      onClick={() => setSection(s.id)}
                    >
                      <span className="projects-rail-label-wrapper">
                        <span className="backlog-sidebar-icon">
                          <Icon name={s.icon} size={16} />
                        </span>
                        <span className="projects-rail-label">{s.label}</span>
                      </span>
                    </button>
                  )
                })}
              </div>
            </SidebarSection>
          ))}
          {/* Setup, for checking tools, editor and hooks in one go after
              the first launch. Quiet, at the foot: most days nobody needs it. */}
          <div className="settings-rail-foot">
            <button type="button" className="projects-rail-item" onClick={onOpenSetup}>
              <span className="projects-rail-label-wrapper">
                <span className="backlog-sidebar-icon">
                  <Icon name="ListChecks" size={16} />
                </span>
                <span className="projects-rail-label">Run setup again</span>
              </span>
            </button>
          </div>
        </nav>
      </SidebarPortal>

      <div className="settings-main">
        <div className="settings-page" key={section.id}>
          <header className="settings-page-header">
            <h1 className="settings-page-title">{section.label}</h1>
            <p className="settings-page-caption">{section.blurb}</p>
          </header>

          {section.id === 'views' && settings && (
            <Card className="settings-group">
              <Item label="Sessions">
                <SegmentedControl
                  value={settings.sessionsView}
                  onChange={(v) => void patchSettings({ sessionsView: v })}
                  aria-label="Sessions opens as"
                  options={[
                    { value: 'list' as const, label: 'List' },
                    { value: 'grid' as const, label: 'Grid' }
                  ]}
                />
              </Item>
              <Item label="Tickets">
                <SegmentedControl
                  value={settings.ticketsView}
                  onChange={(v) => void patchSettings({ ticketsView: v })}
                  aria-label="Tickets opens as"
                  options={[
                    { value: 'list' as const, label: 'List' },
                    { value: 'board' as const, label: 'Board' },
                    { value: 'cycle' as const, label: 'Cycle' }
                  ]}
                />
              </Item>
              <Item
                label="Open sessions"
                note="Tabs along the top of a session, or down the sidebar with no strip."
              >
                <SegmentedControl
                  value={settings.sessionTabsPlace ?? 'top'}
                  onChange={(v) => void patchSettings({ sessionTabsPlace: v })}
                  aria-label="Open sessions show as"
                  options={[
                    { value: 'top' as const, label: 'Tabs on top' },
                    { value: 'sidebar' as const, label: 'Sidebar' }
                  ]}
                />
              </Item>
            </Card>
          )}

          {section.id === 'home' && settings && (
            <>
              <Part title="Layout">
                <Picks
                  label="Home layout"
                  value={settings.homeLayout ?? 'document'}
                  onChange={(v) => void patchSettings({ homeLayout: v })}
                  options={[
                    {
                      value: 'document' as const,
                      label: 'The day as a document',
                      sketch: <LayoutSketch kind="document" />
                    },
                    {
                      value: 'grid' as const,
                      label: 'Build your own',
                      sketch: <LayoutSketch kind="grid" />
                    }
                  ]}
                />
              </Part>
              <Part title="Look">
                <Picks
                  label="Home look"
                  value={settings.homeLook ?? 'standard'}
                  onChange={(v) => void patchSettings({ homeLook: v })}
                  options={[
                    {
                      value: 'standard' as const,
                      label: 'Standard',
                      sketch: <LookSketch kind="standard" />
                    },
                    {
                      value: 'terminal' as const,
                      label: 'Terminal',
                      sketch: <LookSketch kind="terminal" />
                    }
                  ]}
                />
              </Part>
              <Card className="settings-group">
                <Item label="Date size">
                  <SegmentedControl
                    value={settings.homeDateSize ?? 'large'}
                    onChange={(v) => void patchSettings({ homeDateSize: v })}
                    aria-label="Date size"
                    options={[
                      { value: 'small' as const, label: 'Small' },
                      { value: 'medium' as const, label: 'Medium' },
                      { value: 'large' as const, label: 'Large' }
                    ]}
                  />
                </Item>
                <Item
                  as="label"
                  label="Show the chief beside your day"
                  note="Narrow windows open it from a button instead."
                >
                  <Switch
                    aria-label="Show the chief beside your day"
                    checked={settings.homeChief !== false}
                    onChange={(e) => void patchSettings({ homeChief: e.target.checked })}
                  />
                </Item>
                <Item
                  as="label"
                  label="Orbit view"
                  note="Press M on Home to see every session on one map, by project and how much it needs you."
                >
                  <Switch
                    aria-label="Orbit view"
                    checked={settings.orbitView !== false}
                    onChange={(e) => void patchSettings({ orbitView: e.target.checked })}
                  />
                </Item>
                <Item
                  label="Offer a wrap-up in the evening"
                  note="A card on Home to carry lines over and note what you want to do tomorrow."
                >
                  {settings.homeWrapUp !== false && (
                    <Input
                      type="time"
                      aria-label="Wrap-up time"
                      value={settings.homeWrapUpTime ?? '17:30'}
                      onChange={(e) =>
                        e.target.value && void patchSettings({ homeWrapUpTime: e.target.value })
                      }
                    />
                  )}
                  <Switch
                    aria-label="Offer a wrap-up in the evening"
                    checked={settings.homeWrapUp !== false}
                    onChange={(e) => void patchSettings({ homeWrapUp: e.target.checked })}
                  />
                </Item>
              </Card>
            </>
          )}

          {section.id === 'chief' && settings && (
            <>
              <Card className="settings-group">
                <Item
                  label="Model"
                  note="Applies the next time the chief starts (Chief tab, More, Restart chief)."
                >
                  <SegmentedControl
                    value={settings.chiefModel ?? 'opus'}
                    onChange={(v) => void patchSettings({ chiefModel: v })}
                    aria-label="Chief model"
                    options={[
                      { value: 'opus' as const, label: 'Opus' },
                      { value: 'sonnet' as const, label: 'Sonnet' },
                      { value: 'haiku' as const, label: 'Haiku' }
                    ]}
                  />
                </Item>
                <Item label="Shows">
                  <span className="settings-checks" role="group" aria-label="Chief shows">
                    {CHIEF_KINDS.map(([key, label]) => (
                      <label key={key} className="settings-check">
                        <input
                          type="checkbox"
                          data-chief-kind={key}
                          checked={chiefKinds(settings.chiefKinds)[key]}
                          onChange={(e) =>
                            void patchSettings({
                              chiefKinds: {
                                ...chiefKinds(settings.chiefKinds),
                                [key]: e.target.checked
                              }
                            })
                          }
                        />
                        <span>{label}</span>
                      </label>
                    ))}
                  </span>
                </Item>
              </Card>
              <Part title="Suggestions">
                <Card className="settings-group">
                  <Item
                    as="label"
                    label="Suggest replies, fixes and merges"
                    note="Nothing is sent, merged or started until you approve it."
                  >
                    <Switch
                      aria-label="Suggest replies, fixes and merges"
                      checked={settings.chiefProposals !== false}
                      onChange={(e) => void patchSettings({ chiefProposals: e.target.checked })}
                    />
                  </Item>
                  {settings.chiefProposals !== false && (
                    <Item
                      label="Nudge quiet sessions after"
                      note="Only sessions still working. One that waits for you is never nudged."
                    >
                      <SegmentedControl
                        value={String(settings.chiefNudgeHours ?? 3)}
                        onChange={(v) => void patchSettings({ chiefNudgeHours: Number(v) })}
                        aria-label="Nudge quiet sessions after"
                        options={[
                          { value: '0', label: 'Never' },
                          { value: '2', label: '2h' },
                          { value: '3', label: '3h' },
                          { value: '6', label: '6h' }
                        ]}
                      />
                    </Item>
                  )}
                </Card>
              </Part>
            </>
          )}

          {/* What a new session starts with. The composer's own picker still
              overrides it for one session; this is the value it starts from. */}
          {section.id === 'sessions' && settings && (
            <Card className="settings-group">
              <Item label="Model">
                <SegmentedControl
                  value={settings.defaultModel}
                  onChange={(v) => void patchSettings({ defaultModel: v })}
                  aria-label="Default model"
                  options={[
                    { value: 'opus' as const, label: 'Opus' },
                    { value: 'sonnet' as const, label: 'Sonnet' },
                    { value: 'haiku' as const, label: 'Haiku' }
                  ]}
                />
              </Item>
              <Item label="Thinking">
                <SegmentedControl
                  value={settings.defaultEffort}
                  onChange={(v) => void patchSettings({ defaultEffort: v })}
                  aria-label="Default thinking level"
                  options={[
                    { value: 'low' as const, label: 'Low' },
                    { value: 'medium' as const, label: 'Medium' },
                    { value: 'high' as const, label: 'High' },
                    { value: 'xhigh' as const, label: 'X-high' },
                    { value: 'max' as const, label: 'Max' }
                  ]}
                />
              </Item>
            </Card>
          )}

          {/* Dev containers: the toggle in the composer only shows where it can
              work, so these settings are all there is to it. */}
          {section.id === 'prompts' &&
            (['template', 'snippet'] as const).map((kind) => {
              const list = library.entries.filter((e) => e.kind === kind)
              const noun = kind === 'template' ? 'template' : 'snippet'
              return (
                <section key={kind} className="settings-prompts" data-prompts={kind}>
                  <Card className="settings-group">
                    <PanelHeader
                      title={kind === 'template' ? 'Templates' : 'Snippets'}
                      actions={
                        <Button size="compact" onClick={() => setEditing({ kind })}>
                          <Icon name="Plus" size={14} />
                          Add {noun}
                        </Button>
                      }
                    />
                    {list.length === 0 && (
                      <p className="settings-prompts-empty">
                        {kind === 'template'
                          ? 'No templates. Add one and it shows under the box on Home.'
                          : 'No snippets. Add one, then type ; in a message to insert it.'}
                      </p>
                    )}
                    {list.map((e) => (
                      <div key={e.id} className="settings-item" data-prompt-row={e.name}>
                        <span className="settings-item-text">
                          <span className="settings-item-label">
                            {kind === 'snippet' ? `;${e.name}` : e.name}
                          </span>
                          <span className="settings-item-note settings-prompts-preview">
                            {[
                              e.model &&
                                { opus: 'Opus', sonnet: 'Sonnet', haiku: 'Haiku' }[e.model],
                              e.effort && `${e.effort === 'xhigh' ? 'X-high' : e.effort} thinking`,
                              e.planMode && 'Plan mode'
                            ]
                              .filter(Boolean)
                              .join(' · ') || e.text.replace(/\s+/g, ' ')}
                          </span>
                        </span>
                        <span className="settings-item-control">
                          <IconButton
                            icon="Pencil"
                            label={`Edit ${e.name}`}
                            size={28}
                            variant="ghost"
                            onClick={() => setEditing(e)}
                          />
                          <IconButton
                            icon="Trash2"
                            label={`Delete ${e.name}`}
                            size={28}
                            variant="ghost"
                            onClick={async () => {
                              const ok = await confirm({
                                title: `Delete ${e.name}?`,
                                body: `This ${noun} is removed from ${computer}. Nothing else changes.`,
                                confirmLabel: `Delete ${noun}`,
                                danger: true
                              })
                              if (ok) await library.remove(e.id)
                            }}
                          />
                        </span>
                      </div>
                    ))}
                  </Card>
                </section>
              )
            })}
          {editing && (
            <PromptEntryDialog
              entry={editing}
              onSave={library.save}
              onClose={() => setEditing(null)}
            />
          )}

          {section.id === 'editor' && settings && (
            <Card className="settings-group">
              <div className="settings-item settings-item--prose">
                <EditorPicker
                  editor={settings.editor}
                  editorCommand={settings.editorCommand}
                  onChange={(patch) => void patchSettings(patch)}
                />
              </div>
            </Card>
          )}

          {section.id === 'containers' && settings && (
            <Card className="settings-group" data-settings-dev-containers>
              {devStatus && (
                <p className="settings-item settings-status" data-settings-dev-status>
                  {devStatus}
                </p>
              )}
              <Item
                as="label"
                label="Start sessions in a dev container"
                note="Turns the dev container toggle on for new sessions. You can still switch it off per session."
              >
                <Switch
                  aria-label="Start sessions in a dev container"
                  checked={settings.devContainerByDefault}
                  onChange={(e) => void patchSettings({ devContainerByDefault: e.target.checked })}
                />
              </Item>
              <CommandSetting
                label="Command that starts the agent"
                note="Runs in the session's terminal. {folder} is the session's folder. {agent} is the Claude command."
                value={settings.devContainerRunCommand}
                fallback={DEFAULT_DEV_CONTAINER_RUN}
                onSave={(v) => void patchSettings({ devContainerRunCommand: v })}
              />
              <CommandSetting
                label="Command to run first (optional)"
                note="Runs before the command above. Leave it empty if that command starts the container itself."
                value={settings.devContainerUpCommand}
                fallback={DEFAULT_DEV_CONTAINER_UP}
                allowEmpty
                onSave={(v) => void patchSettings({ devContainerUpCommand: v })}
              />
              <Item
                as="label"
                label="Only for projects with a devcontainer.json"
                note="Turn this off if you start containers with your own script."
              >
                <Switch
                  aria-label="Only for projects with a devcontainer.json"
                  checked={settings.devContainerNeedsConfig}
                  onChange={(e) =>
                    void patchSettings({ devContainerNeedsConfig: e.target.checked })
                  }
                />
              </Item>
              <CommandSetting
                label="This Mac's address from inside a container"
                note="Lets the agent in the container tell Control Room what it's doing. host.docker.internal works with Docker Desktop and OrbStack."
                value={settings.devContainerHookHost}
                fallback="host.docker.internal"
                onSave={(v) => void patchSettings({ devContainerHookHost: v })}
              />
            </Card>
          )}

          {section.id === 'appearance' && (
            <>
              <Part
                title="Theme"
                actions={
                  !themeEditing && (
                    <span className="settings-theme-actions" data-theme-actions>
                      {editCurrent && (
                        <Button
                          variant="ghost"
                          size="compact"
                          onClick={() => setThemeEditing({ spec: editCurrent, existing: true })}
                        >
                          Edit {editCurrent.name}
                        </Button>
                      )}
                      <Button variant="outlined" size="compact" onClick={newTheme}>
                        New theme
                      </Button>
                    </span>
                  )
                }
              >
                {!themesOpen && (
                  <div
                    className="settings-theme-quick"
                    role="radiogroup"
                    aria-label="Theme shortlist"
                  >
                    {quickThemes.map((t) => (
                      <ThemeCard
                        key={t.id}
                        theme={t}
                        selected={theme.themeId === t.id}
                        disabled={theme.themeFollowsSystem}
                        onPick={() => pickTheme(t.id)}
                      />
                    ))}
                  </div>
                )}
                {themeEditing && (
                  <>
                    {/* The scene plays behind a chat, so show one while you make it. */}
                    <Card className="settings-group" data-chat-appearance>
                      <ChatPreview />
                    </Card>
                    <ThemeEditor
                      key={themeEditing.spec.id}
                      initial={themeEditing.spec}
                      existing={themeEditing.existing}
                      onDraft={previewDraftTheme}
                      onCancel={closeEditor}
                      onSave={(spec) => {
                        theme.saveCustomTheme(spec)
                        setThemeEditing(null)
                      }}
                      onDelete={async () => {
                        const ok = await confirm({
                          title: `Delete ${themeEditing.spec.name}?`,
                          body: 'The theme and its picture go. If you were using it, Control Room switches to the theme it started from.',
                          confirmLabel: 'Delete theme',
                          danger: true
                        })
                        if (!ok) return
                        closeEditor()
                        theme.deleteCustomTheme(themeEditing.spec.id)
                      }}
                    />
                  </>
                )}
                <Disclosure
                  label="All themes"
                  hint={
                    current && (
                      <span className="settings-theme-hint">
                        <span
                          className="settings-theme-hint-chip"
                          style={{ background: current.surface, borderColor: current.border }}
                        >
                          <span style={{ background: current.accent }} />
                        </span>
                        {current.name}
                      </span>
                    )
                  }
                  open={themesOpen}
                  onToggle={setThemesOpen}
                >
                  <div className="theme-card-list" role="radiogroup" aria-label="Theme">
                    {ownThemes.length > 0 && (
                      <div className="theme-card-group" data-custom-themes>
                        <h3 className="theme-card-group-title">Yours</h3>
                        <div className="theme-card-grid">
                          {ownThemes.map((t) => (
                            <ThemeCard
                              key={t.id}
                              theme={t}
                              selected={theme.themeId === t.id}
                              disabled={theme.themeFollowsSystem}
                              onPick={() => pickTheme(t.id)}
                            />
                          ))}
                        </div>
                      </div>
                    )}
                    {(['dark', 'light'] as const).map((kind) => (
                      <div key={kind} className="theme-card-group">
                        <h3 className="theme-card-group-title">
                          {kind === 'dark' ? 'Dark' : 'Light'}
                        </h3>
                        <div className="theme-card-grid">
                          {themes
                            .filter((t) => !isCustomThemeId(t.id) && t.isDark === (kind === 'dark'))
                            .map((t) => (
                              <ThemeCard
                                key={t.id}
                                theme={t}
                                selected={theme.themeId === t.id}
                                disabled={theme.themeFollowsSystem}
                                onPick={() => pickTheme(t.id)}
                              />
                            ))}
                        </div>
                      </div>
                    ))}
                  </div>
                </Disclosure>
              </Part>
              <Card className="settings-group">
                <Item
                  as="label"
                  label="Follow system light/dark setting"
                  note={
                    theme.themeFollowsSystem
                      ? 'Using a configured dark theme in dark mode and a light theme in light mode.'
                      : `Switch between a dark and a light theme when ${isMac ? 'macOS' : 'your desktop'} does.`
                  }
                >
                  <Switch
                    aria-label="Follow system light/dark setting"
                    checked={theme.themeFollowsSystem}
                    onChange={(e) => theme.setFollowsSystem(e.target.checked)}
                  />
                </Item>
                {settings && (
                  <Item
                    label="Interface size"
                    note={keyText(
                      'Everything in the window, the terminal too. ⌘+ and ⌘− change it as well.'
                    )}
                  >
                    <SegmentedControl
                      value={nearestUiSize(settings.uiZoom ?? 1)}
                      onChange={(v) => void patchSettings({ uiZoom: v })}
                      aria-label="Interface size"
                      options={UI_SIZES.map((size) => ({
                        value: size,
                        label: `${Math.round(size * 100)}%`
                      }))}
                    />
                  </Item>
                )}
              </Card>
            </>
          )}

          {section.id === 'terminal' && settings && (
            <>
              <Card className="settings-group" data-terminal-appearance>
                <TerminalPreview settings={settings} />
                <Item label="Text size">
                  <SegmentedControl
                    value={settings.terminalFontSize}
                    onChange={(v) => void patchSettings({ terminalFontSize: v })}
                    aria-label="Terminal text size"
                    options={TERMINAL_FONT_SIZES.map((size) => ({
                      value: size as number,
                      label: `${size}px`
                    }))}
                  />
                </Item>
                <Item label="Font">
                  <SegmentedControl
                    value={settings.terminalFont ?? 'system'}
                    onChange={(v) => void patchSettings({ terminalFont: v })}
                    aria-label="Terminal font"
                    options={TERMINAL_FONTS.map((f) => ({ value: f.value, label: f.label }))}
                  />
                </Item>
                <Item
                  label="Line spacing"
                  note="More space between lines can leave thin gaps in the boxes Claude Code draws."
                >
                  <SegmentedControl
                    value={settings.terminalLineHeight ?? 1}
                    onChange={(v) => void patchSettings({ terminalLineHeight: v })}
                    aria-label="Terminal line spacing"
                    options={TERMINAL_LINE_HEIGHTS.map((l) => ({
                      value: l.value as number,
                      label: l.label
                    }))}
                  />
                </Item>
                <Item label="Padding">
                  <SegmentedControl
                    value={settings.terminalPadding ?? 'none'}
                    onChange={(v) => void patchSettings({ terminalPadding: v })}
                    aria-label="Terminal padding"
                    options={TERMINAL_PADDINGS.map((x) => ({ value: x.value, label: x.label }))}
                  />
                </Item>
                <Item label="Cursor">
                  <SegmentedControl
                    value={settings.terminalCursor ?? 'block'}
                    onChange={(v) => void patchSettings({ terminalCursor: v })}
                    aria-label="Terminal cursor"
                    options={TERMINAL_CURSORS.map((c) => ({ value: c.value, label: c.label }))}
                  />
                </Item>
                <Item
                  as="label"
                  label="Background behind the terminal"
                  note="The session's background, or the theme's, shows behind the terminal as it does behind the chat."
                >
                  <Switch
                    aria-label="Background behind the terminal"
                    checked={settings.terminalBackdrop ?? false}
                    onChange={(e) => void patchSettings({ terminalBackdrop: e.target.checked })}
                  />
                </Item>
              </Card>
              <Part title="Extras">
                <Card className="settings-group">
                  <Item
                    as="label"
                    label="Mark your messages"
                    note={keyText(
                      "A strip over the terminal shows the message of yours you're reading, the scrollbar marks each one, and ⌥↑ ⌥↓ jump between them."
                    )}
                  >
                    <Switch
                      aria-label="Mark your messages"
                      checked={settings.terminalMarks ?? false}
                      onChange={(e) => void patchSettings({ terminalMarks: e.target.checked })}
                    />
                  </Item>
                  <Item
                    as="label"
                    label="Quick keys bar"
                    note="Buttons under the terminal for Esc, Claude's mode, your last message and common commands. Commands are typed, not run: press Enter to run them."
                  >
                    <Switch
                      aria-label="Quick keys bar"
                      checked={settings.terminalQuickKeys ?? false}
                      onChange={(e) => void patchSettings({ terminalQuickKeys: e.target.checked })}
                    />
                  </Item>
                  {settings.terminalQuickKeys && (
                    <div className="settings-item settings-item--stack">
                      <span className="settings-item-text">
                        <span className="settings-item-label">Commands on the keys bar</span>
                        <span className="settings-item-note">
                          Any slash command, yours too. Your skills are under the bar’s Skills
                          button.
                        </span>
                      </span>
                      <QuickCommandsEditor
                        commands={quickCommandsOf(settings)}
                        onChange={(next) => void patchSettings({ terminalQuickCommands: next })}
                      />
                    </div>
                  )}
                  <Item
                    as="label"
                    label="Open a second terminal beside the agent"
                    note="Add terminal shows both side by side, instead of as tabs."
                  >
                    <Switch
                      aria-label="Open a second terminal beside the agent"
                      checked={settings.terminalSideBySide ?? false}
                      onChange={(e) => void patchSettings({ terminalSideBySide: e.target.checked })}
                    />
                  </Item>
                  <Item
                    as="label"
                    label="Draw the terminal with the GPU"
                    note="Sharper block characters. Off by default: on some Macs the graphics process crashes, and the terminal shows a sad face until it recovers."
                  >
                    <Switch
                      aria-label="Draw the terminal with the GPU"
                      checked={settings.terminalGpu ?? false}
                      onChange={(e) => void patchSettings({ terminalGpu: e.target.checked })}
                    />
                  </Item>
                </Card>
              </Part>
            </>
          )}

          {section.id === 'chat' && settings && (
            <Card className="settings-group" data-chat-appearance>
              <ChatPreview />
              <Item label="Font">
                <SegmentedControl
                  value={settings.chatFont ?? CHAT_DEFAULTS.chatFont}
                  onChange={(v) => void patchSettings({ chatFont: v })}
                  aria-label="Chat font"
                  options={CHAT_FONTS.map((f) => ({ value: f.value, label: f.label }))}
                />
              </Item>
              <Item label="Text size">
                <SegmentedControl
                  value={settings.chatTextSize ?? CHAT_DEFAULTS.chatTextSize}
                  onChange={(v) => void patchSettings({ chatTextSize: v })}
                  aria-label="Chat text size"
                  options={CHAT_TEXT_SIZES.map((size) => ({
                    value: size as number,
                    label: `${size}px`
                  }))}
                />
              </Item>
              <Item label="Spacing">
                <SegmentedControl
                  value={settings.chatSpacing ?? CHAT_DEFAULTS.chatSpacing}
                  onChange={(v) => void patchSettings({ chatSpacing: v })}
                  aria-label="Chat spacing"
                  options={CHAT_SPACINGS.map((x) => ({ value: x.value, label: x.label }))}
                />
              </Item>
              <Item label="Reading width" note="How wide the conversation runs in the window.">
                <SegmentedControl
                  value={settings.chatWidth ?? CHAT_DEFAULTS.chatWidth}
                  onChange={(v) => void patchSettings({ chatWidth: v })}
                  aria-label="Chat reading width"
                  options={CHAT_WIDTHS.map((w) => ({ value: w.value, label: w.label }))}
                />
              </Item>
              <Item label="Your messages">
                <SegmentedControl
                  value={settings.chatYouStyle ?? CHAT_DEFAULTS.chatYouStyle}
                  onChange={(v) => void patchSettings({ chatYouStyle: v })}
                  aria-label="Your messages"
                  options={CHAT_YOU_STYLES.map((x) => ({ value: x.value, label: x.label }))}
                />
              </Item>
            </Card>
          )}

          {section.id === 'hooks' &&
            (!status ? (
              <Skeleton shape="card" height={180} aria-label="Loading hooks status" />
            ) : (
              <Card className="settings-group">
                {/* A dot and a word; the raw config is one click away for
                    anyone who wants to see exactly what gets written. */}
                <div className="settings-item settings-item--prose">
                  <p className="settings-hooks-state" data-hooks-status>
                    <StatusDot
                      status={
                        !status.boundPort
                          ? 'errored'
                          : !status.hooksInstalled
                            ? 'stopped'
                            : status.missingHookEvents.length > 0
                              ? 'needs_attention'
                              : 'done'
                      }
                      size={8}
                    />
                    <span className="settings-hooks-state-word">
                      {!status.boundPort
                        ? 'Not listening'
                        : !status.hooksInstalled
                          ? 'Off'
                          : status.missingHookEvents.length > 0
                            ? 'Out of date'
                            : 'On'}
                    </span>
                    <span className="settings-hooks-state-note">
                      {!status.boundPort
                        ? 'Statuses update every 30 seconds.'
                        : !status.hooksInstalled
                          ? 'Install to see changes the moment they happen.'
                          : status.missingHookEvents.length > 0
                            ? 'Update to hear about newer events.'
                            : 'Claude Code reports each change as it happens.'}
                    </span>
                  </p>
                  {status.previewConfig && (
                    <p className="settings-hooks-detail">
                      Adds {Object.values(status.previewConfig).flat().length} hooks to
                      ~/.claude/settings.json. The file is backed up first, and nothing else in it
                      changes.
                    </p>
                  )}
                  {status.previewConfig && (
                    <Disclosure
                      className="settings-hooks-details"
                      label="Show exactly what gets written"
                      open={previewOpen}
                      onToggle={setPreviewOpen}
                    >
                      <p className="settings-hooks-detail">
                        Hook server: 127.0.0.1:{status.boundPort}
                        {status.hooksInstalledUrl
                          ? ` · installed for ${status.hooksInstalledUrl}`
                          : ''}
                      </p>
                      <pre className="settings-preview">
                        {JSON.stringify(status.previewConfig, null, 2)}
                      </pre>
                    </Disclosure>
                  )}
                  {error && <p className="settings-error">{error}</p>}
                  <div className="settings-actions">
                    <Button onClick={handleInstall} disabled={busy || !status.previewUrl}>
                      {status.missingHookEvents.length > 0 ? 'Update hooks' : 'Install hooks'}
                    </Button>
                    <Button onClick={handleUninstall} disabled={busy || !status.hooksInstalled}>
                      Uninstall hooks
                    </Button>
                  </div>
                </div>

                <div className="settings-item settings-item--prose">
                  <p className="settings-hooks-detail" data-settings-container-hooks>
                    Hooks are optional. Without them, statuses still update, from a check every 30
                    seconds. Agents in a dev container that shares {computer}&rsquo;s ~/.claude get
                    the hooks from here too. For a container with its own ~/.claude, copy the dev
                    container hooks into its settings.json.
                  </p>
                  {notice && <p className="settings-hooks-detail">{notice}</p>}
                  <div className="settings-actions">
                    <Button
                      onClick={() => {
                        void copyText(
                          JSON.stringify({ hooks: status.containerConfig }, null, 2)
                        ).then((r) =>
                          setNotice(
                            r.ok
                              ? 'Copied. Paste it into the container’s ~/.claude/settings.json.'
                              : (r.error ?? 'Couldn’t copy.')
                          )
                        )
                      }}
                    >
                      Copy dev container hooks
                    </Button>
                  </div>
                </div>
              </Card>
            ))}

          {section.id === 'health' && (
            <HealthSection onOpenSetup={onOpenSetup} onOpenSection={(id) => setSection(id)} />
          )}
        </div>
      </div>
      {confirmNode}
    </div>
  )
}

/**
 * One setting in a group: label and note on the left, the control on the
 * right. Rows are told apart by a hairline, so a group is one card, not many.
 * A switch row is a `<label>`, which makes the whole row the click target.
 */
/** The themes shown before you open the whole list. */
const QUICK_THEMES = ['claude-code', 'tokyo-night', 'github-dark', 'github-light']

const CHIEF_KINDS: [keyof ChiefKinds, string][] = [
  ['questions', 'Questions'],
  ['errors', 'Errors'],
  ['ready', 'Ready to ship'],
  ['finished', 'Every finished turn']
]

function Item({
  label,
  note,
  as: Tag = 'div',
  children
}: {
  label: string
  note?: string
  as?: 'div' | 'label'
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <Tag className="settings-item">
      <span className="settings-item-text">
        <span className="settings-item-label">{label}</span>
        {note && <span className="settings-item-note">{note}</span>}
      </span>
      <span className="settings-item-control">{children}</span>
    </Tag>
  )
}

/** A heading over a group, and what you can do to it on the right. */
function Part({
  title,
  actions,
  children
}: {
  title: string
  actions?: React.ReactNode
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <section className="settings-part">
      <div className="settings-part-head">
        <h2 className="settings-part-title">{title}</h2>
        {actions}
      </div>
      {children}
    </section>
  )
}

/** A choice made from small pictures: the picture is what you get. */
function Picks<T extends string>({
  label,
  value,
  onChange,
  options
}: {
  label: string
  value: T
  onChange: (value: T) => void
  options: { value: T; label: string; sketch: React.ReactNode }[]
}): React.JSX.Element {
  return (
    <div className="settings-picks" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={o.value === value}
          aria-label={o.label}
          className="settings-pick"
          data-pick={o.value}
          onClick={() => onChange(o.value)}
        >
          <span className="settings-pick-sketch" aria-hidden="true">
            {o.sketch}
          </span>
          <span className="settings-pick-foot">
            <span>{o.label}</span>
            {o.value === value && <Icon name="Check" size={14} />}
          </span>
        </button>
      ))}
    </div>
  )
}

const SKETCH_DATE = new Date().toLocaleDateString(undefined, {
  weekday: 'short',
  day: 'numeric',
  month: 'long'
})
const bars = (widths: number[]): React.JSX.Element[] =>
  widths.map((w, i) => <span key={i} className="sketch-bar" style={{ width: `${w}%` }} />)

function LayoutSketch({ kind }: { kind: 'document' | 'grid' }): React.JSX.Element {
  if (kind === 'document')
    return (
      <span className="sketch-document">
        <span className="sketch-column">
          <span className="sketch-date">{SKETCH_DATE}</span>
          {bars([60, 85, 72, 50])}
        </span>
        <span className="sketch-box" />
      </span>
    )
  return (
    <span className="sketch-column">
      <span className="sketch-date">{SKETCH_DATE}</span>
      <span className="sketch-grid">
        {[0, 1, 2, 3].map((i) => (
          <span key={i} className="sketch-box">
            {bars([50, 85])}
          </span>
        ))}
      </span>
    </span>
  )
}

function LookSketch({ kind }: { kind: 'standard' | 'terminal' }): React.JSX.Element {
  const term = kind === 'terminal'
  return (
    <span className={`sketch-column sketch-look--${kind}`}>
      <span className="sketch-date">{SKETCH_DATE}</span>
      <span className="sketch-heading">{term ? '── Today ─────────' : 'Today'}</span>
      {['Reply about the invoice', 'Draft the plan'].map((text) => (
        <span key={text} className="sketch-line">
          {!term && <span className="sketch-dot" />}
          {term ? `[ ] ${text}` : text}
        </span>
      ))}
    </span>
  )
}

/** A few lines in the chat's own classes, so each choice shows here as it will in a session. */
function ChatPreview(): React.JSX.Element {
  return (
    <div className="settings-chat-preview" aria-hidden="true">
      <ActiveBackdrop />
      <div className="cr-chat-you-wrap">
        <div className="cr-chat-you">why does the terminal stay dark?</div>
      </div>
      <div className="cr-chat-claude">
        <div className="md-text">
          <p>
            tmux answers the background question itself, and nobody had told it the app went light.
            Fixed: the app now tells it first.
          </p>
        </div>
      </div>
    </div>
  )
}

/**
 * One line of text, saved when you leave the box (this screen has no Save).
 * Empty goes back to the default, unless `allowEmpty`; Reset shows only once
 * the value differs from the default.
 */
function CommandSetting({
  label,
  note,
  value,
  fallback,
  allowEmpty = false,
  onSave
}: {
  label: string
  note: string
  value: string
  fallback: string
  allowEmpty?: boolean
  onSave: (value: string) => void
}): React.JSX.Element {
  const [draft, setDraft] = useState(value)
  // A save from elsewhere (Reset, another window) replaces what's shown.
  const [shown, setShown] = useState(value)
  if (shown !== value) {
    setShown(value)
    setDraft(value)
  }
  const save = (): void => {
    const next = draft.trim() || (allowEmpty ? '' : fallback)
    setDraft(next)
    if (next !== value) onSave(next)
  }
  // The box grows to show the whole command, wrapped, instead of hiding its end.
  const fieldRef = useRef<HTMLTextAreaElement>(null)
  useLayoutEffect(() => {
    const el = fieldRef.current
    if (!el) return
    el.style.height = 'auto'
    // scrollHeight leaves out the border, so add back the border's height.
    el.style.height = `${el.scrollHeight + el.offsetHeight - el.clientHeight}px`
  }, [draft])
  return (
    <div className="settings-item settings-item--stack">
      <span className="settings-item-text">
        <span className="settings-item-label">{label}</span>
        <span className="settings-item-note">{note}</span>
      </span>
      <span className="settings-command-field">
        <textarea
          ref={fieldRef}
          aria-label={label}
          className="cr-textarea settings-command-input"
          rows={1}
          spellCheck={false}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={save}
          onKeyDown={(e) => {
            // A command is one line: Enter saves, and never adds a newline.
            if (e.key === 'Enter') {
              e.preventDefault()
              e.currentTarget.blur()
            }
          }}
        />
        {value !== fallback && (
          <Button variant="ghost" size="compact" onClick={() => onSave(fallback)}>
            Reset
          </Button>
        )}
      </span>
    </div>
  )
}

/**
 * One theme, as a card: a small sketch of the app in its own colours (the
 * page, the sidebar, three sessions with their status dots, the accent
 * button), then its name and its five status colours. The colours are the
 * theme's data, so they're set inline: this is the one place a theme is
 * drawn without being applied.
 */
function ThemeCard({
  theme: t,
  selected,
  disabled,
  onPick
}: {
  theme: Theme
  selected: boolean
  disabled: boolean
  onPick: () => void
}): React.JSX.Element {
  const line = (width: string, colour: string): React.JSX.Element => (
    <span className="theme-card-line" style={{ width, background: colour }} />
  )
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      disabled={disabled}
      className={`theme-card${selected ? ' theme-card--selected' : ''}`}
      style={{
        background: t.surface,
        borderColor: selected ? t.accent : t.border,
        boxShadow: selected ? `inset 0 0 0 1px ${t.accent}` : undefined,
        color: t.text
      }}
      onClick={onPick}
      title={t.name}
    >
      <span className="theme-card-preview" style={{ background: t.bg, borderColor: t.border }}>
        <span className="theme-card-side" style={{ background: t.bgSunken, borderColor: t.border }}>
          {line('70%', t.textMuted)}
          {line('50%', t.textFaint)}
          {line('60%', t.textFaint)}
        </span>
        <span className="theme-card-main">
          {[t.status.attention, t.status.working, t.status.done].map((dot, i) => (
            <span key={i} className="theme-card-row" style={{ background: t.surface }}>
              <span className="theme-card-dot" style={{ background: dot }} />
              {line(['62%', '48%', '56%'][i], t.text)}
            </span>
          ))}
          <span className="theme-card-button" style={{ background: t.accent }} />
        </span>
      </span>
      <span className="theme-card-foot">
        <span className="theme-card-name">{t.name}</span>
        <span className="theme-swatch-dots">
          {[t.status.working, t.status.attention, t.status.done, t.status.idle, t.status.error].map(
            (c, i) => (
              <span key={i} className="theme-swatch-dot" style={{ background: c }} />
            )
          )}
        </span>
      </span>
    </button>
  )
}

/** The listed size nearest a zoom factor (main's uiZoom.ts does the same). */
function nearestUiSize(factor: number): number {
  return UI_SIZES.reduce((best, s) => (Math.abs(s - factor) < Math.abs(best - factor) ? s : best))
}
