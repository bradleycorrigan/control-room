// Dev-only: every screen `npm run shot -- <screen> <theme>` can reach, and the
// reset that runs before each one. App hands in the state setters they drive.
// Outside a shot run App never calls this, so none of it touches normal use.

import type { Dispatch, SetStateAction } from 'react'
import { setChiefView } from '../state/chiefView'
import type { AppView } from '../components/AppShell'
import type { PrPanelTarget } from '../components/prPanelTarget'
import type { LiveSession, Project } from '../../../main/store/types'
import type { ThemeController } from '../theme/ThemeProvider'
import type { TabLayout } from '../lib/tabLayout'
import type { ToastAction, ToastOptions } from '../state/useToasts'
import { registerShotReset, registerShotScreen, initShotListener } from './shot'
import { DEFAULT_TERMINAL_FONT_SIZE } from '../state/terminalLook'
import { applyPreset, PRESETS } from '../../../main/homeGrid'
import { requestOpenFile } from '../screens/tabs/openFileBus'
import { getTheme } from '../theme/themes'
import { openSettingsAt } from '../lib/openSettings'
import {
  setAppSettings,
  saveDay,
  listProjects,
  listSessions,
  addChiefMessage,
  askChief,
  linkSessionToTicket,
  unarchiveSession,
  createSession
} from '../api'

type Setter<T> = Dispatch<SetStateAction<T>>

export interface ShotDeps {
  setShowNewSessionForm: Setter<boolean>
  setNewSessionProjectId: Setter<string | null>
  setNewSessionNewBranch: Setter<boolean>
  setPaletteOpen: Setter<boolean>
  setKeyboardHelpOpen: Setter<boolean>
  setGridView: Setter<boolean>
  setOpenSessionKey: Setter<string | null>
  setOpenProjectId: Setter<string | null>
  setSelectedProjectId: Setter<string | null>
  setShotProjectTab: Setter<string | undefined>
  setShotHistoryTab: Setter<'recent' | 'cli' | undefined>
  refreshSessions: () => Promise<void>
  refreshProjects: () => Promise<void>
  setView: Setter<AppView>
  projects: Project[]
  setCrashTest: Setter<boolean>
  sessions: LiveSession[]
  setPrPanelRequest: Setter<{ key: string; target: PrPanelTarget } | null>
  openSessionByKey: (liveKey: string) => void
  pushToast: (message: string, options?: ToastAction | ToastOptions) => void
  setJiraSetupPreview: Setter<boolean>
  setInboxOpen: Setter<boolean>
  setChiefMode: Setter<'closed' | 'panel' | 'max'>
  setOpenTabs: (next: string[]) => void
  setPeekTicket: Setter<string | null>
  replaceTabLayout: (layout: TabLayout) => void
  setSetupOpen: Setter<boolean>
  theme: ThemeController
}

export function registerShotScreens(deps: ShotDeps): void {
  const {
    setShowNewSessionForm,
    setNewSessionProjectId,
    setNewSessionNewBranch,
    setPaletteOpen,
    setKeyboardHelpOpen,
    setGridView,
    setOpenSessionKey,
    setOpenProjectId,
    setSelectedProjectId,
    setShotProjectTab,
    setShotHistoryTab,
    refreshSessions,
    refreshProjects,
    setView,
    projects,
    setCrashTest,
    sessions,
    setPrPanelRequest,
    openSessionByKey,
    pushToast,
    setJiraSetupPreview,
    setInboxOpen,
    setChiefMode,
    setOpenTabs,
    setPeekTicket,
    replaceTabLayout,
    setSetupOpen,
    theme
  } = deps

  // Runs before every screen in a batch, so none of them inherits what the
  // last one left open. Closing the session detail and the New session
  // modal unmounts them, which is what clears the menu and dialog state
  // living inside those components — there is nothing to reach in here.
  registerShotReset(async () => {
    setShowNewSessionForm(false)
    setNewSessionProjectId(null)
    setNewSessionNewBranch(false)
    setPaletteOpen(false)
    setKeyboardHelpOpen(false)
    setGridView(false)
    setOpenSessionKey(null)
    setOpenProjectId(null)
    setSelectedProjectId(null)
    setShotProjectTab(undefined)
    setShotHistoryTab(undefined)
    // The terminal-font-size shot leaves 17px behind on purpose, so the
    // capture can be compared against the same crop at the default. Reset
    // it here rather than in that screen, or a batch run photographs every
    // later terminal at the wrong size.
    await setAppSettings({
      terminalFontSize: DEFAULT_TERMINAL_FONT_SIZE,
      homeLayout: 'document',
      homeLook: 'standard',
      homeDateSize: 'large',
      homeWrapUp: false,
      homeChief: true,
      homeGrid: []
    })
    // Sessions arrive on a 2s poll, so a shot taken straight after boot
    // caught an empty list and captured "No sessions yet" over a fixture
    // with seven in it. Wait for real data before any screen sets up.
    await refreshSessions()
    await refreshProjects()
    // Let React commit the unmounts before the screen sets itself up, or
    // the reset and the setup land in one batch and cancel each other out.
    await new Promise((resolve) => setTimeout(resolve, 50))
  })
  registerShotScreen('home', () => {
    setView('home')
    setOpenProjectId(null)
    setOpenSessionKey(null)
    setPaletteOpen(false)
  })
  // The day with something on it: an earlier day to carry over, and lines in
  // each status. 'home-day-hover' also points at the second line.
  const seedDay = async (): Promise<void> => {
    const d = new Date()
    const pad = (n: number): string => String(n).padStart(2, '0')
    const key = (x: Date): string =>
      `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())}`
    const line = (
      id: string,
      text: string,
      over: Record<string, unknown> = {}
    ): Record<string, unknown> => ({
      id,
      text,
      done: false,
      sessionIds: [],
      createdAt: 1,
      ...over
    })
    await saveDay(key(new Date(d.getFullYear(), d.getMonth(), d.getDate() - 1)), {
      lines: [
        line('y1', 'Review the retry PR', { ticketKey: 'PROJ-102' }),
        line('y2', 'Plan the cycle')
      ],
      notes: ''
    } as never)
    await saveDay(key(d), {
      lines: [
        line('t1', 'Fix the export timeout', { ticketKey: 'PROJ-101', done: true, doneAt: 2 }),
        line('t2', 'Answer the schema question', { sessionIds: ['fixture-rec-waiting'] }),
        line('t3', 'Roll the nightly job back', { sessionIds: ['fixture-rec-errored'] }),
        line('t4', 'Draft the migration plan', { sessionIds: ['fixture-rec-working'] }),
        line('t5', 'Wrap up the docs', { sessionIds: ['fixture-rec-done'] }),
        line('t6', 'Call the vendor about the invoice')
      ],
      notes: 'Standup at 10. Ask Sam about the retry budget.'
    } as never)
  }
  registerShotScreen('home-day', async () => {
    await seedDay()
    setView('sessions')
    await new Promise((r) => setTimeout(r, 100))
    setView('home')
    setOpenProjectId(null)
    setOpenSessionKey(null)
    setPaletteOpen(false)
    await new Promise((r) => setTimeout(r, 600))
  })
  // Home with the chief docked, in the Terminal look, and as a grid with the
  // Planner preset. Each seeds a few chief messages so the panel is not empty.
  const seedChief = async (): Promise<void> => {
    const invoke = (
      window as unknown as { api: { invoke: (c: string, ...a: unknown[]) => Promise<unknown> } }
    ).api.invoke
    const at = Date.now()
    const row = (
      id: string,
      kind: string,
      title: string,
      detail: string,
      age: number,
      extra: Record<string, unknown> = {}
    ): unknown => ({
      id,
      kind,
      at: Math.max(at - age, new Date(new Date().setHours(0, 0, 0, 0)).getTime() + 1000),
      title,
      detail,
      sessionKey: null,
      sessionId: null,
      url: null,
      ticketKey: null,
      prNumber: null,
      read: false,
      cleared: false,
      ...extra
    })
    const pr = (n: number, age: number): unknown =>
      row(`shot-pr-${n}`, 'pr', `Pull request ${n}`, 'Checks passing', age, {
        url: `https://github.com/example/app/pull/${n}`,
        prNumber: n,
        sessionId: 'fixture-rec-ready',
        prReview: 'approved',
        prChecks: 'passing'
      })
    await invoke(
      'dev:inbox-seed',
      [
        row(
          'shot-q',
          'question',
          'Waiting session',
          'Which table should the export read from?',
          12 * 60_000,
          { sessionId: 'fixture-rec-waiting' }
        ),
        row(
          'shot-e',
          'failed',
          'Errored session',
          'dbt build exited with code 1: column refund_amt does not exist',
          40 * 60_000
        ),
        pr(1654, 90 * 60_000),
        pr(1655, 89 * 60_000),
        pr(1656, 88 * 60_000),
        pr(1659, 87 * 60_000),
        row('shot-h', 'question', 'Grants', 'Run passed?', 3 * 3600_000, { read: true })
      ],
      null
    ).catch(() => null)
  }
  const showHome = async (settle = 700): Promise<void> => {
    await seedDay()
    await seedChief()
    setView('sessions')
    await new Promise((r) => setTimeout(r, 100))
    setView('home')
    setOpenProjectId(null)
    setOpenSessionKey(null)
    setPaletteOpen(false)
    await new Promise((r) => setTimeout(r, settle))
  }
  registerShotScreen('home-dock', () => showHome())
  // The docked chief with four proposals (a reply, a fix, two merges in order, a ship),
  // and the same with a brief on top.
  const seedProposals = async (): Promise<void> => {
    const invoke = (
      window as unknown as { api: { invoke: (c: string, ...a: unknown[]) => Promise<unknown> } }
    ).api.invoke
    await seedDay()
    // Today lines of each plan kind: work, a question, and the note already there.
    const todayKey = new Date().toLocaleDateString('en-CA')
    const today = (await invoke('days:get', todayKey)) as { lines: unknown[]; notes: string }
    const extra = (id: string, text: string): unknown => ({
      id,
      text,
      done: false,
      sessionIds: [],
      createdAt: 2
    })
    await invoke('days:save', todayKey, {
      ...today,
      lines: [
        ...today.lines,
        extra('t7', 'fix sendgrid emails erroring everyday'),
        extra('t8', 'has anything come back re the redwood custom reports?')
      ]
    })
    await setAppSettings({ chiefProposals: true, homeChief: true })
    await invoke('dev:proposals-reset')
    await invoke('inbox:clearAll')
    const readme = (await invoke(
      'files:read',
      'fixture-project',
      'fixture-rec-done',
      'README.md'
    )) as { content?: string }
    await invoke(
      'files:write',
      'fixture-project',
      'fixture-rec-done',
      'README.md',
      `${readme.content ?? ''}shot change\n`
    )
    const at = Date.now()
    const row = (id: string, over: Record<string, unknown>): unknown => ({
      id,
      kind: 'pr',
      at: at - 30 * 60_000,
      title: 'Row',
      detail: '',
      sessionKey: null,
      sessionId: null,
      url: null,
      ticketKey: null,
      prNumber: null,
      read: false,
      cleared: false,
      ...over
    })
    const pr = (n: number, session: string, age: number, over = {}): unknown =>
      row(`pp-${n}`, {
        title: `Pull request ${n}`,
        detail: 'Checks passing',
        at: Math.max(at - age, new Date(new Date().setHours(0, 0, 0, 0)).getTime() + 1000),
        url: `https://github.com/example/app/pull/${n}`,
        prNumber: n,
        sessionId: session,
        prReview: 'approved',
        prChecks: 'passing',
        ...over
      })
    await invoke(
      'dev:chat-reply',
      'fixture-idle',
      'Merge #1659 then #1660: 1660 reads the table 1659 adds.'
    )
    await invoke(
      'dev:inbox-seed',
      [
        row('pp-q', {
          kind: 'question',
          title: 'Waiting session',
          detail: 'Can you edit ~/.claude.json, or should I?',
          at: Math.max(
            at - 12 * 60_000,
            new Date(new Date().setHours(0, 0, 0, 0)).getTime() + 1000
          ),
          sessionId: 'fixture-rec-waiting'
        }),
        pr(641, 'fixture-rec-errored', 40 * 60_000, {
          title: 'Errored session',
          detail: 'Checks failing',
          prChecks: 'failing',
          prReview: null
        }),
        pr(1660, 'fixture-rec-data-working', 90 * 60_000),
        pr(1659, 'fixture-rec-idle', 80 * 60_000),
        row('pp-fin', {
          kind: 'finished',
          title: 'Done session',
          detail: 'Finished its turn',
          at: Math.max(
            at - 20 * 60_000,
            new Date(new Date().setHours(0, 0, 0, 0)).getTime() + 1000
          ),
          sessionId: 'fixture-rec-done'
        })
      ],
      null
    )
    await invoke('dev:seed-prompt', {
      session_id: 'fixture-waiting',
      tool_name: 'AskUserQuestion',
      tool_input: {
        questions: [
          {
            question: 'Can you edit ~/.claude.json, or should I?',
            header: 'Edit',
            multiSelect: false,
            options: [{ label: 'I will edit it myself' }, { label: 'You edit it' }]
          }
        ]
      }
    })
    await new Promise((r) => setTimeout(r, 6000))
    const kept = (await invoke('proposals:list')) as unknown[]
    const cfg = (await invoke('settings:get')) as { chiefProposals?: boolean }
    await invoke(
      'dev:log',
      `proposals: ${kept.length} kept, setting ${String(cfg?.chiefProposals)}`
    )
  }
  const showProposals = async (brief: boolean): Promise<void> => {
    await seedProposals()
    setView('sessions')
    await new Promise((r) => setTimeout(r, 100))
    setView('home')
    setOpenProjectId(null)
    setOpenSessionKey(null)
    setPaletteOpen(false)
    await new Promise((r) => setTimeout(r, 800))
    if (brief) {
      const call = (
        window as unknown as { api: { invoke: (c: string, ...a: unknown[]) => Promise<unknown> } }
      ).api.invoke
      // A plain line, one linked to a ticket, one whose ticket is done, one ticked off.
      const date = new Date().toLocaleDateString('en-CA')
      const line = (id: string, text: string, ticketKey?: string): Record<string, unknown> => ({
        id,
        text,
        done: false,
        sessionIds: [],
        ticketKey,
        createdAt: Date.now()
      })
      await call('days:save', date, {
        lines: [
          line('sb-1', 'fix the nightly emails erroring every day'),
          line('sb-2', 'look into further gaps raised by the partner team', 'PROJ-103'),
          line('sb-3', 'fix the totals on the March report', 'PROJ-104'),
          line('sb-4', 'report for payments and the refund field')
        ],
        notes: ''
      })
      await call('proposals:brief', 'morning')
      await call('days:mark', date, { done: { lineId: 'sb-4', done: true } })
      await new Promise((r) => setTimeout(r, 900))
    }
  }
  registerShotScreen('chief-proposals', () => showProposals(false))
  registerShotScreen('chief-brief', () => showProposals(true))
  // Home's Needs you with a working session marked unread by hand.
  registerShotScreen('home-needs-unread', async () => {
    const triage = PRESETS.find((p) => p.id === 'triage') ?? PRESETS[0]
    await setAppSettings({ homeLayout: 'grid', homeGrid: applyPreset(triage) })
    const list = (await window.api.invoke('sessions:list')) as Array<{
      key: string
      status: string
      unread: boolean
      record: { archivedAt?: number } | null
    }>
    const pick = list.find(
      (x) =>
        !x.record?.archivedAt &&
        x.status !== 'errored' &&
        x.status !== 'needs_attention' &&
        !x.unread
    )
    if (pick) await window.api.invoke('session:markUnread', pick.key)
    await refreshSessions()
    await showHome(900)
    document.querySelector('[data-widget-body="needs"]')?.scrollIntoView({ block: 'center' })
    await new Promise((r) => setTimeout(r, 300))
  })
  // The Chief tab with its sidebar folded away.
  registerShotScreen('chief-sidebar-collapsed', async () => {
    setPaletteOpen(false)
    setChiefView('chat')
    setView('chief')
    await window.api.invoke('chief:start')
    await new Promise((r) => setTimeout(r, 2500))
    document.querySelector<HTMLElement>('[aria-label="Hide sidebar"]')?.click()
    await new Promise((r) => setTimeout(r, 700))
  })
  registerShotScreen('home-terminal', async () => {
    await setAppSettings({ homeLook: 'terminal' })
    await showHome()
  })
  // Two sessions grouped, so their lines sit in the group's box; medium date.
  for (const homeLook of ['standard', 'terminal'] as const)
    registerShotScreen(`home-groups-${homeLook}`, async () => {
      await setAppSettings({ homeLook, homeDateSize: 'medium' })
      const keys = ['record:fixture-rec-waiting', 'record:fixture-rec-errored']
      setOpenTabs(keys)
      replaceTabLayout({
        pinned: [],
        colour: {},
        groups: [{ id: 'shot-group', name: 'verifications', colour: 'red', collapsed: false }],
        groupOf: Object.fromEntries(keys.map((k) => [k, 'shot-group']))
      })
      await showHome()
    })
  registerShotScreen('home-grid', async () => {
    await setAppSettings({ homeLayout: 'grid', homeGrid: applyPreset(PRESETS[0]) })
    await showHome()
  })
  registerShotScreen('home-grid-terminal', async () => {
    await setAppSettings({
      homeLayout: 'grid',
      homeLook: 'terminal',
      homeGrid: applyPreset(PRESETS[0])
    })
    await showHome()
  })
  registerShotScreen('home-grid-edit', async () => {
    await setAppSettings({ homeLayout: 'grid', homeGrid: applyPreset(PRESETS[0]) })
    await showHome()
    document.querySelector<HTMLElement>('[data-grid-edit]')?.click()
    await new Promise((r) => setTimeout(r, 300))
  })
  // Edit layout with the Today widget held two rows down: the lifted widget, the
  // ghost where it lands, the others moved aside.
  registerShotScreen('home-grid-drag', async () => {
    await setAppSettings({
      homeLayout: 'grid',
      homeLook: 'standard',
      homeGrid: applyPreset(PRESETS[0])
    })
    await showHome()
    document.querySelector<HTMLElement>('[data-grid-edit]')?.click()
    await new Promise((r) => setTimeout(r, 300))
    const grip = document.querySelector<HTMLElement>('[data-widget="notes"] [data-widget-handle]')
    if (!grip) return
    const r = grip.getBoundingClientRect()
    const at = (type: string, target: EventTarget, x: number, y: number): void => {
      target.dispatchEvent(
        new PointerEvent(type, { bubbles: true, clientX: x, clientY: y, pointerId: 1, button: 0 })
      )
    }
    at('pointerdown', grip, r.left + 20, r.top + 10)
    at('pointermove', window, r.left + 60, r.top - 190)
    await new Promise((res) => setTimeout(res, 500))
  })
  registerShotScreen('home-day-hover', async () => {
    await seedDay()
    setView('sessions')
    await new Promise((r) => setTimeout(r, 100))
    setView('home')
    setOpenProjectId(null)
    setOpenSessionKey(null)
    setPaletteOpen(false)
    await new Promise((r) => setTimeout(r, 600))
    const row = document.querySelectorAll<HTMLElement>('[data-day-line]')[2]
    const r = row?.getBoundingClientRect()
    if (r)
      await (
        window as unknown as { api: { invoke: (c: string, ...a: unknown[]) => Promise<void> } }
      ).api.invoke('dev:input', {
        type: 'mouseMove',
        x: Math.round(r.left + 120),
        y: Math.round(r.top + r.height / 2)
      })
    await new Promise((r) => setTimeout(r, 300))
  })
  // Orbit: Home, then the M key that flips it, as a person would press it.
  registerShotScreen('orbit', async () => {
    setView('home')
    setOpenProjectId(null)
    setOpenSessionKey(null)
    setPaletteOpen(false)
    await new Promise((r) => setTimeout(r, 600))
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'm', bubbles: true }))
    await new Promise((r) => setTimeout(r, 800))
  })
  registerShotScreen('projects', () => {
    setView('projects')
    setOpenProjectId(null)
    setOpenSessionKey(null)
    setPaletteOpen(false)
  })
  const landOnProjectDetail = async (
    tab?: string,
    historyTab?: 'recent' | 'cli'
  ): Promise<void> => {
    setView('projects')
    setOpenSessionKey(null)
    setPaletteOpen(false)
    setShotProjectTab(tab ?? 'overview')
    setShotHistoryTab(historyTab)
    // React's own project list may not have finished its first IPC round
    // trip yet at shot time — fetch fresh rather than trust a possibly
    // stale closure over `projects`. No projects registered in the dev
    // store falls back to the list's own empty state, same as
    // session-detail's shot entry does for sessions.
    const list = projects.length > 0 ? projects : await listProjects()
    setOpenProjectId(list[0]?.id ?? null)
  }
  registerShotScreen('project-detail', () => landOnProjectDetail(undefined))
  registerShotScreen('project-detail-git', async () => {
    await landOnProjectDetail('git')
    // The branch list loads after the tab; wait for it, then pick a worktree.
    for (let i = 0; i < 60 && !document.querySelector('[data-session-branch]'); i++) {
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
    document.querySelector<HTMLElement>('[data-session-branch="fixture/working"]')?.click()
    await new Promise((resolve) => setTimeout(resolve, 800))
  })
  // The project's own checkout with its Switch branch list open.
  registerShotScreen('project-switch-branch', async () => {
    // As in a real repo: the folder is off main and a stray worktree holds it.
    await window.api.invoke('dev:main-stray', 'on')
    await landOnProjectDetail('git')
    for (let i = 0; i < 60 && !document.querySelector('[data-project-checkout]'); i++) {
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
    document.querySelector<HTMLElement>('[data-project-checkout]')?.click()
    for (let i = 0; i < 60 && !document.querySelector('[data-git-switch-branch]'); i++) {
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
    document.querySelector<HTMLElement>('[data-git-switch-branch]')?.click()
    await new Promise((resolve) => setTimeout(resolve, 600))
  })
  // The Active board's per-tile actions — the surface that could open a
  // session but never act on one.
  registerShotScreen('project-detail-card-menu', async () => {
    await landOnProjectDetail(undefined)
    await new Promise((resolve) => setTimeout(resolve, 400))
    document.querySelector<HTMLButtonElement>('.session-card .overflow-menu-button')?.click()
    await new Promise((resolve) => setTimeout(resolve, 150))
  })
  registerShotScreen('project-detail-files', () => landOnProjectDetail('files'))
  // The Files tab with a SQL file open, to see syntax colours and the editor's height.
  registerShotScreen('project-detail-files-open', async () => {
    await landOnProjectDetail('files')
    const fixture = (await listProjects()).find((p) => p.name === 'fixture-project')
    if (!fixture) return
    setOpenProjectId(fixture.id)
    await new Promise((resolve) => setTimeout(resolve, 600))
    requestOpenFile(fixture.id, 'config/orders.sql')
    await new Promise((resolve) => setTimeout(resolve, 500))
  })
  // The Git tab's graph view: every session branch on one timeline.
  registerShotScreen('project-detail-git-graph', async () => {
    await landOnProjectDetail('git')
    await new Promise((resolve) => setTimeout(resolve, 600))
    ;[
      ...document.querySelectorAll<HTMLButtonElement>(
        '[aria-label="How to show branches"] .cr-segmented__option'
      )
    ]
      .find((b) => b.textContent === 'Graph')
      ?.click()
    await new Promise((resolve) => setTimeout(resolve, 400))
    document.querySelector<HTMLButtonElement>('.git-graph .git-tab-load-more')?.click()
    await new Promise((resolve) => setTimeout(resolve, 150))
  })
  // The Git tab's commit log, which sits below the fold at shot height.
  registerShotScreen('project-detail-git-log', async () => {
    await landOnProjectDetail('git')
    await new Promise((resolve) => setTimeout(resolve, 800))
    for (
      let el: HTMLElement | null | undefined = document.querySelector<HTMLElement>('.git-tab');
      el;
      el = el.parentElement
    ) {
      if (el.scrollHeight > el.clientHeight + 1) el.scrollTop = el.scrollHeight
    }
    await new Promise((resolve) => setTimeout(resolve, 200))
  })
  registerShotScreen('project-detail-skills', () => landOnProjectDetail('skills'))
  registerShotScreen('project-detail-rules', () => landOnProjectDetail('rules'))
  registerShotScreen('project-detail-skill-reader', async () => {
    await landOnProjectDetail('skills')
    for (let i = 0; i < 40 && !document.querySelector('.skill-card'); i++) {
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
    document.querySelector<HTMLElement>('.skill-card')?.click()
    await new Promise((resolve) => setTimeout(resolve, 400))
  })
  registerShotScreen('error-screen', async () => {
    setPaletteOpen(false)
    setOpenSessionKey(null)
    setView('backlog')
    await new Promise((r) => setTimeout(r, 300))
    setCrashTest(true)
    await new Promise((r) => setTimeout(r, 300))
  })
  registerShotScreen('project-detail-cli', () => landOnProjectDetail('overview', 'cli'))
  // The PR panel on the fixture's Ready session (a clean PR), and on the
  // Working session's linked PR (a conflict and a failing check).
  registerShotScreen('pr-panel', async () => {
    setView('sessions')
    setPaletteOpen(false)
    const key = sessions.find((s) => s.record?.id === 'fixture-rec-ready')?.key
    if (!key) return
    setPrPanelRequest({ key, target: { kind: 'branch' } })
    openSessionByKey(key)
    await new Promise((r) => setTimeout(r, 1500))
  })
  registerShotScreen('pr-panel-conflict', async () => {
    setView('sessions')
    setPaletteOpen(false)
    const key = sessions.find((s) => s.record?.title === 'Working session')?.key
    if (!key) return
    setPrPanelRequest({
      key,
      target: {
        kind: 'linked',
        pr: {
          number: 7,
          url: 'https://github.com/example/other-repo/pull/7',
          repository: 'example/other-repo',
          state: null,
          title: null,
          isDraft: false
        }
      }
    })
    openSessionByKey(key)
    await new Promise((r) => setTimeout(r, 1500))
  })
  registerShotScreen('sessions', () => {
    setView('sessions')
    setOpenSessionKey(null)
    setPaletteOpen(false)
  })
  // Collapse used the `hidden` attribute, which a display:flex rule
  // silently overrode — the chevron turned and nothing moved. This clicks it
  // and reports how many rows are left on screen.
  registerShotScreen('sessions-collapsed', async () => {
    setView('sessions')
    setPaletteOpen(false)
    await new Promise((resolve) => setTimeout(resolve, 300))
    document.querySelector<HTMLButtonElement>('.sessions-project-collapse')?.click()
    await new Promise((resolve) => setTimeout(resolve, 200))
    pushToast(`Rows on screen: ${document.querySelectorAll('.sessions-row-line1').length}`)
    await new Promise((resolve) => setTimeout(resolve, 100))
  })
  // Terminal drops, without a real OS drag (synthetic input can start one
  // it never finishes). -hover stops at the drop target; the other drops
  // a line of text, which the shell check then reads back out of tmux.
  const dropOnTerminal = async (drop: boolean): Promise<void> => {
    setPaletteOpen(false)
    setView('sessions')
    const list = sessions.length > 0 ? sessions : await listSessions()
    setOpenSessionKey(list.find((s) => s.tmux)?.key ?? list[0]?.key ?? null)
    await new Promise((r) => setTimeout(r, 1500))
    const surface = document.querySelector('.terminal-surface')
    if (!surface) return
    const dt = new DataTransfer()
    dt.setData('text/plain', 'echo cr-drop-check')
    surface.dispatchEvent(
      new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt })
    )
    await new Promise((r) => setTimeout(r, 300))
    if (!drop) return
    const dropWith = async (build: (d: DataTransfer) => void): Promise<void> => {
      const d = new DataTransfer()
      build(d)
      surface.dispatchEvent(
        new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: d })
      )
      await new Promise((r) => setTimeout(r, 1200))
    }
    // 1. Plain text.
    await dropWith((d) => d.setData('text/plain', 'echo cr-drop-check'))
    // 2. An image with no path on disk — what a screenshot dragged from
    //    its preview thumbnail looks like. A real 1x1 PNG.
    const png = Uint8Array.from(
      atob(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
      ),
      (c) => c.charCodeAt(0)
    )
    await dropWith((d) =>
      d.items.add(new File([png], 'Screenshot 2026-09-24 at 14.30.png', { type: 'image/png' }))
    )
    // 3. A file link.
    await dropWith((d) => d.setData('text/uri-list', 'file:///tmp/cr%20drop%20link.txt'))
  }
  // Idle cost: sit on the Sessions list for 20s and count the updates main
  // pushes. scripts measure CPU between the two log lines.
  registerShotScreen('idle-updates', async () => {
    setPaletteOpen(false)
    setOpenSessionKey(null)
    setView('sessions')
    const api = (
      window as unknown as {
        api: {
          invoke: (c: string, ...a: unknown[]) => Promise<void>
          on: (c: string, fn: (p: unknown) => void) => () => void
        }
      }
    ).api
    // Past the first check and the status dots' opening pulse, so this
    // measures the app at rest.
    await new Promise((r) => setTimeout(r, 12000))
    let updates = 0
    const off = api.on('sessions:changed', () => updates++)
    await api.invoke('dev:log', 'IDLE-START')
    await new Promise((r) => setTimeout(r, 20000))
    off()
    await api.invoke('dev:log', `IDLE-END updates=${updates}`)
  })
  // How long a status change takes to reach the screen: flip the working
  // fixture session to idle and back, timing each until it arrives.
  registerShotScreen('status-latency', async () => {
    setPaletteOpen(false)
    setOpenSessionKey(null)
    setView('sessions')
    const api = (
      window as unknown as {
        api: {
          invoke: (c: string, ...a: unknown[]) => Promise<void>
          on: (c: string, fn: (p: unknown) => void) => () => void
        }
      }
    ).api
    await new Promise((r) => setTimeout(r, 4000))
    const timeTo = async (status: string, expect: string): Promise<number> => {
      const started = performance.now()
      const arrived = new Promise<number>((resolve) => {
        const off = api.on('sessions:changed', (payload) => {
          const s = (payload as LiveSession[]).find((x) => x.agentName === 'fixture-working')
          if (s?.rawStatus === expect) {
            off()
            resolve(performance.now() - started)
          }
        })
        setTimeout(() => {
          off()
          resolve(-1)
        }, 40000)
      })
      await api.invoke('dev:set-fixture-status', 'working.json', status)
      return arrived
    }
    const toIdle = await timeTo('idle', 'idle')
    const toBusy = await timeTo('busy', 'busy')
    await api.invoke(
      'dev:log',
      `LATENCY working→idle ${Math.round(toIdle)}ms, idle→working ${Math.round(toBusy)}ms`
    )
  })
  // Minimise with a session open, come back, capture straight away — the
  // moment the terminal used to show a lost-WebGL placeholder.
  registerShotScreen('terminal-restore', async () => {
    setPaletteOpen(false)
    setView('sessions')
    const list = sessions.length > 0 ? sessions : await listSessions()
    setOpenSessionKey(list.find((s) => s.tmux)?.key ?? list[0]?.key ?? null)
    await new Promise((r) => setTimeout(r, 2000))
    const api = (
      window as unknown as { api: { invoke: (c: string, ...a: unknown[]) => Promise<void> } }
    ).api
    const events: string[] = []
    document
      .querySelector('.terminal-surface canvas')
      ?.addEventListener('webglcontextlost', () => events.push('lost'))
    await api.invoke('dev:window', 'minimize')
    await new Promise((r) => setTimeout(r, 4000))
    const webglCanvas = (): number =>
      [...document.querySelectorAll<HTMLCanvasElement>('.terminal-surface canvas')].filter(
        (c) => c.getContext('webgl2') !== null
      ).length
    await api.invoke(
      'dev:log',
      `minimised: visibility=${document.visibilityState} webgl canvases=${webglCanvas()}`
    )
    await api.invoke('dev:window', 'restore')
    await new Promise((r) => setTimeout(r, 200))
    await api.invoke(
      'dev:log',
      `restore: webgl canvases=${webglCanvas()} ` +
        `events=${events.join(',') || 'none'} visibility=${document.visibilityState}`
    )
  })
  // ⌘F in a session: real keys, a word that's on screen, the match count.
  // Block characters, as Claude Code's banner draws them: rows should touch.
  registerShotScreen('terminal-blocks', async () => {
    setPaletteOpen(false)
    const api = (
      window as unknown as { api: { invoke: (c: string, ...a: unknown[]) => Promise<void> } }
    ).api
    await api.invoke(
      'dev:pane-command',
      "clear; printf ' ▐▛███▜▌\\n▝▜█████▛▘\\n  ▘▘ ▝▝\\n\\n████▀▀▀▀████\\n█  ▄▄▄▄  █\\n╭──────────╮\\n│ > prompt │\\n╰──────────╯\\n'"
    )
    setView('sessions')
    const list = sessions.length > 0 ? sessions : await listSessions()
    setOpenSessionKey(list.find((s) => s.tmux)?.key ?? list[0]?.key ?? null)
    await new Promise((r) => setTimeout(r, 2500))
  })
  registerShotScreen('terminal-search', async () => {
    setPaletteOpen(false)
    setView('sessions')
    const list = sessions.length > 0 ? sessions : await listSessions()
    setOpenSessionKey(list.find((s) => s.tmux)?.key ?? list[0]?.key ?? null)
    await new Promise((r) => setTimeout(r, 2000))
    const api = (
      window as unknown as { api: { invoke: (c: string, ...a: unknown[]) => Promise<void> } }
    ).api
    const send = (e: Record<string, unknown>): Promise<void> => api.invoke('dev:input', e)
    await send({ type: 'keyDown', keyCode: 'f', modifiers: ['meta'] })
    await send({ type: 'keyUp', keyCode: 'f', modifiers: ['meta'] })
    await new Promise((r) => setTimeout(r, 300))
    const opened = Boolean(document.querySelector('.terminal-search'))
    for (const ch of 'feature') {
      await send({ type: 'keyDown', keyCode: ch })
      await send({ type: 'char', keyCode: ch })
      await send({ type: 'keyUp', keyCode: ch })
    }
    await new Promise((r) => setTimeout(r, 500))
    const count = document.querySelector('.terminal-search-count')?.textContent ?? ''
    await api.invoke('dev:log', `SEARCH opened=${opened} count="${count}"`)
  })
  // Claude exited in a session whose pane is still open (the shell script
  // points the Ready fixture at a dead pid first): the banner shows, and
  // Start new Claude types into that same pane.
  registerShotScreen('claude-exited', async () => {
    setPaletteOpen(false)
    setView('sessions')
    setOpenSessionKey('record:fixture-rec-ready')
    await new Promise((r) => setTimeout(r, 2500))
    const api = (
      window as unknown as { api: { invoke: (c: string, ...a: unknown[]) => Promise<void> } }
    ).api
    const banner = document.querySelector('.session-detail-exited')
    const terminal = document.querySelector('.cr-session-body .terminal-surface')
    await api.invoke(
      'dev:log',
      `EXITED banner=${Boolean(banner)} terminal=${Boolean(terminal)} buttons=${[
        ...(banner?.querySelectorAll('button') ?? [])
      ]
        .map((b) => b.textContent)
        .join('|')}`
    )
    {
      const start = [...(banner?.querySelectorAll('button') ?? [])].find((b) =>
        b.textContent?.includes('Start new')
      )
      start?.click()
      await new Promise((r) => setTimeout(r, 1500))
      await api.invoke('dev:log', 'EXITED pressed start')
    }
  })
  // The Sessions list's own card grid (the Grid/List toggle), not the
  // terminal-tile grid behind 'grid'.
  registerShotScreen('sessions-grid', async () => {
    setPaletteOpen(false)
    setOpenSessionKey(null)
    setGridView(false)
    setView('sessions')
    await new Promise((r) => setTimeout(r, 800))
    document
      .querySelector<HTMLButtonElement>('.sessions-view-option[aria-label="Grid view"]')
      ?.click()
    await new Promise((r) => setTimeout(r, 400))
  })
  // Backlog with the sample issues; -start presses Start session on the
  // first one and leaves the pre-filled composer open.
  registerShotScreen('jira-setup', async () => {
    setPaletteOpen(false)
    setJiraSetupPreview(true)
    setView('backlog')
    await new Promise((r) => setTimeout(r, 800))
  })
  registerShotScreen('inbox-tray', async () => {
    // A few rows of each kind, and a "since" band, so the screenshot shows the screen at work.
    const now = Date.now()
    const row = (over: Record<string, unknown>): Record<string, unknown> => ({
      at: now,
      sessionKey: null,
      sessionId: null,
      url: null,
      ticketKey: null,
      prNumber: null,
      read: false,
      cleared: false,
      ...over
    })
    await window.api.invoke(
      'dev:inbox-seed',
      [
        row({
          id: 's1',
          kind: 'question',
          at: now - 90_000,
          title: 'CDC source',
          detail: 'Which of the two tables is the source of truth?'
        }),
        row({
          id: 's2',
          kind: 'finished',
          at: now - 4 * 60_000,
          title: 'Verifications v2 fraud checks',
          detail: 'Finished its turn'
        }),
        row({
          id: 's3',
          kind: 'pr',
          at: now - 22 * 60_000,
          title: 'Add fraud checks to verifications v2',
          detail: 'Merged',
          url: 'https://github.com/example/app/pull/1597',
          prNumber: 1597
        }),
        row({
          id: 's4',
          kind: 'ticket',
          at: now - 50 * 60_000,
          title: 'PROJ-718 Review partner reporting',
          detail: 'Moved from In Progress to In Review',
          ticketKey: 'PROJ-718',
          read: true
        }),
        row({
          id: 's5',
          kind: 'failed',
          at: now - 2 * 3600_000,
          title: 'Partner reporting',
          detail: 'Stopped with an error',
          read: true
        })
      ],
      now - 3 * 3600_000
    )
    setPaletteOpen(false)
    setInboxOpen(true)
    await new Promise((r) => setTimeout(r, 600))
  })
  // The chief, with a question, an error, a ready item and a short conversation.
  const chiefShot = async (mode: 'panel' | 'max'): Promise<void> => {
    const now = Date.now()
    const live = (await window.api.invoke('sessions:list')) as LiveSession[]
    const by = (title: string): LiveSession | undefined =>
      live.find((x) => x.record?.title === title)
    const row = (over: Record<string, unknown>): Record<string, unknown> => ({
      at: now,
      sessionKey: null,
      sessionId: null,
      url: null,
      ticketKey: null,
      prNumber: null,
      read: false,
      cleared: false,
      ...over
    })
    await window.api.invoke('inbox:clearAll')
    await window.api.invoke(
      'dev:inbox-seed',
      [
        row({
          id: 'c1',
          kind: 'question',
          at: now - 4 * 60_000,
          title: 'Waiting session',
          detail: 'Which of the two tables is the source of truth?',
          sessionKey: by('Waiting session')?.key ?? null,
          sessionId: by('Waiting session')?.record?.id ?? null
        }),
        row({
          id: 'c2',
          kind: 'failed',
          at: now - 25 * 60_000,
          title: 'Errored session',
          detail: 'Command failed: dbt build exited with code 1',
          sessionKey: by('Errored session')?.key ?? null,
          sessionId: by('Errored session')?.record?.id ?? null
        }),
        row({
          id: 'c3',
          kind: 'pr',
          at: now - 40 * 60_000,
          title: 'Add fraud checks to verifications v2',
          detail: 'Checks passing',
          url: 'https://github.com/example/app/pull/1597',
          prNumber: 1597
        }),
        row({
          id: 'c4',
          kind: 'question',
          at: now - 90 * 60_000,
          read: true,
          title: 'Partner reporting',
          detail: 'Use the monthly or the weekly table?',
          sessionKey: by('Working session')?.key ?? null,
          sessionId: by('Working session')?.record?.id ?? null
        })
      ],
      null
    )
    await window.api.invoke('dev:seed-prompt', {
      session_id: 'fixture-waiting',
      tool_name: 'AskUserQuestion',
      tool_input: {
        questions: [
          {
            question: 'Which of the two tables is the source of truth?',
            header: 'Table',
            multiSelect: false,
            options: [{ label: 'orders_raw' }, { label: 'orders_clean' }]
          }
        ]
      }
    })
    await addChiefMessage('you', 'Which sessions are blocked on me?')
    await askChief('What is blocked on me right now?')
    setPaletteOpen(false)
    setChiefMode(mode)
    await new Promise((r) => setTimeout(r, 1200))
  }
  registerShotScreen('chief-panel', () => chiefShot('panel'))
  registerShotScreen('chief-max', () => chiefShot('max'))
  // The Chief sidebar with 12 close cards from the chief, as one batch card.
  registerShotScreen('chief-batch', async () => {
    setPaletteOpen(false)
    await window.api.invoke('settings:set', { chiefProposals: true })
    await window.api.invoke('dev:proposals-reset')
    setView('chief')
    await new Promise((r) => setTimeout(r, 300))
    document.querySelector<HTMLElement>('[aria-label="Show sidebar"]')?.click()
    await window.api.invoke('dev:proposals-seed-batch', 'close', 12)
    await new Promise((r) => setTimeout(r, 1200))
  })
  registerShotScreen('chief', async () => {
    setPaletteOpen(false)
    await window.api.invoke('settings:set', { chiefProposals: true })
    await window.api.invoke('dev:proposals-reset')
    setChiefView('chat')
    setView('chief')
    await new Promise((r) => setTimeout(r, 300))
    document.querySelector<HTMLElement>('[aria-label="Show sidebar"]')?.click()
    // The shot profile may hold a dragged width; show the default.
    document
      .querySelector<HTMLElement>('.sidebar-resize-handle')
      ?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
    await window.api.invoke('chief:start')
    // A conversation, a few drafted cards, and a thread with a session that answered.
    await window.api.invoke(
      'chief:ask',
      'Which sessions are blocked on me, and what should I do first?'
    )
    const call = (name: string, args: object): Promise<unknown> =>
      window.api.invoke('dev:chief-mcp', 'tools/call', { name, arguments: args })
    await call('answer_question', {
      session: 'Waiting session',
      answer: 'orders_clean',
      reason: 'The newer table, per your notes.'
    })
    await call('ship', { session: 'Idle session', reason: 'Finished with changes, no PR.' })
    await call('send_to_session', {
      session: 'Working session',
      text: 'Add a test for the retry.'
    })
    await call('start_session', {
      project: 'fixture-project',
      title: 'Slack alert',
      prompt:
        'Investigate this alert from Slack: https://example.slack.com/archives/C000/p1234567890123456 . It says the retry job flakes about once an hour. Read the last three runs, find the common cause, and tell me whether the fix is in the job or in the test. Keep it to a short summary.'
    })
    await call('nudge', {
      session: 'Working session',
      text: 'Still on this? If you are done, write a two-line summary.'
    })
    await window.api.invoke('dev:fake-claude', 'fixture-rec-done', true)
    await window.api.invoke('delivery:send', 'fixture-rec-done', 'Say hello')
    await window.api.invoke('delivery:send', 'deleted-session', 'Are you still there?')
    await new Promise((r) => setTimeout(r, 4500))
  })
  // The Chief page's queue: a few drafted cards and a thread, then the list.
  registerShotScreen('queue', async () => {
    setPaletteOpen(false)
    await window.api.invoke('settings:set', { chiefProposals: true })
    await window.api.invoke('dev:proposals-reset')
    setChiefView('queue')
    setView('chief')
    await new Promise((r) => setTimeout(r, 300))
    await window.api.invoke('chief:start')
    const call = (name: string, args: object): Promise<unknown> =>
      window.api.invoke('dev:chief-mcp', 'tools/call', { name, arguments: args })
    await call('answer_question', {
      session: 'Waiting session',
      answer: 'orders_clean',
      reason: 'The newer table, per your notes.'
    })
    await call('ship', { session: 'Idle session', reason: 'Finished with changes, no PR.' })
    await call('send_to_session', { session: 'Working session', text: 'Add a test for the retry.' })
    await window.api.invoke('dev:fake-claude', 'fixture-rec-done', true)
    await window.api.invoke('delivery:send', 'fixture-rec-done', 'Say hello')
    await new Promise((r) => setTimeout(r, 4500))
  })
  // The Chief tab with a few open cards and the day's history under them.
  registerShotScreen('chief-history', async () => {
    setPaletteOpen(false)
    await window.api.invoke('settings:set', { chiefProposals: true })
    await window.api.invoke('dev:proposals-reset')
    setChiefView('chat')
    setView('chief')
    await new Promise((r) => setTimeout(r, 300))
    document.querySelector<HTMLElement>('[aria-label="Show sidebar"]')?.click()
    document
      .querySelector<HTMLElement>('.sidebar-resize-handle')
      ?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
    await window.api.invoke('chief:start')
    await window.api.invoke(
      'chief:ask',
      'Ship the idle session and tell the working one to add a retry test'
    )
    const call = (name: string, args: object): Promise<unknown> =>
      window.api.invoke('dev:chief-mcp', 'tools/call', { name, arguments: args })
    await window.api.invoke('dev:fake-claude', 'fixture-rec-done', true)
    await call('send_to_session', {
      session: 'fixture-rec-done',
      text: 'Add a retry test.',
      user_asked: 'tell the working one to add a retry test'
    })
    await new Promise((r) => setTimeout(r, 8000))
    await call('ship', { session: 'Idle session' })
    await call('nudge', { session: 'Working session', text: 'Still on this?' })
    await call('make_ticket', { title: 'Flaky retry job' })
    await call('answer_question', { session: 'Waiting session', answer: 'orders_clean' })
    await call('start_session', {
      project: 'fixture-project',
      title: 'Slack alert',
      prompt: 'Look at the alert.'
    })
    type P = { id: string; action: string }
    const list = await window.api.invoke<P[]>('proposals:list')
    const set = (action: string, patch: object): Promise<unknown> =>
      window.api.invoke('proposals:set', list.find((p) => p.action === action)?.id, patch)
    await set('ship', { state: 'failed', result: 'Failed: commit' })
    await set('nudge', { state: 'skipped' })
    await set('reply', { state: 'sent', result: 'Answered Waiting session: orders_clean' })
    await set('start', { state: 'skipped' })
    await set('ticket', { state: 'sent', result: 'Made PROJ-101: Flaky retry job' })
    await new Promise((r) => setTimeout(r, 1500))
    // The history sits below the cards: scroll it into view.
    document.querySelector('[data-sidebar-section="chief-done"]')?.scrollIntoView({ block: 'end' })
    await new Promise((r) => setTimeout(r, 300))
  })
  // The Chief tab with nothing in it: empty sections.
  registerShotScreen('chief-empty', async () => {
    setPaletteOpen(false)
    await window.api.invoke('settings:set', { chiefProposals: true })
    await window.api.invoke('dev:proposals-reset')
    for (const id of [
      'fixture-rec-working',
      'fixture-rec-waiting',
      'fixture-rec-errored',
      'fixture-rec-done',
      'fixture-rec-stopped',
      'deleted-session'
    ])
      await window.api.invoke('delivery:dismissThread', id)
    await window.api.invoke('delivery:send', 'deleted-session', 'Are you still there?')
    setChiefView('chat')
    setView('chief')
    await new Promise((r) => setTimeout(r, 300))
    document.querySelector<HTMLElement>('[aria-label="Show sidebar"]')?.click()
    // The shot profile may hold a dragged width; show the default.
    document
      .querySelector<HTMLElement>('.sidebar-resize-handle')
      ?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
    await new Promise((r) => setTimeout(r, 1500))
  })
  // The Chief tab with one session that replied, has work to review and a drafted ship: one card.
  registerShotScreen('chief-one-card', async () => {
    setPaletteOpen(false)
    await window.api.invoke('settings:set', { chiefProposals: true })
    await window.api.invoke('dev:proposals-reset')
    for (const id of [
      'fixture-rec-working',
      'fixture-rec-waiting',
      'fixture-rec-errored',
      'fixture-rec-done',
      'fixture-rec-stopped',
      'fixture-rec-idle',
      'deleted-session'
    ])
      await window.api.invoke('delivery:dismissThread', id)
    await window.api.invoke('dev:fake-claude', 'fixture-rec-idle', true)
    await window.api.invoke('delivery:send', 'fixture-rec-idle', 'Say hello')
    setChiefView('chat')
    setView('chief')
    await new Promise((r) => setTimeout(r, 300))
    document.querySelector<HTMLElement>('[aria-label="Show sidebar"]')?.click()
    await window.api.invoke('dev:chief-mcp', 'tools/call', {
      name: 'ship',
      arguments: { session: 'Idle session' }
    })
    await new Promise((r) => setTimeout(r, 7000))
  })
  // The chief's chat with a reply holding every part: chips, rows, a file link and choices.
  registerShotScreen('chief-rich', async () => {
    setPaletteOpen(false)
    setChiefView('chat')
    setView('chief')
    await new Promise((r) => setTimeout(r, 300))
    await window.api.invoke('chief:start')
    await window.api.invoke('chief:ask', 'Give me a rich reply on what needs me.')
    await new Promise((r) => setTimeout(r, 6000))
  })
  // The review sheet over the Chief tab, on the Idle session (finished, with changes).
  registerShotScreen('chief-review-sheet', async () => {
    setPaletteOpen(false)
    setChiefView('chat')
    setView('chief')
    await new Promise((r) => setTimeout(r, 800))
    const live = (await window.api.invoke('sessions:list')) as Array<{
      record: { id: string; title: string } | null
    }>
    const id = live.find((l) => l.record?.title === 'Idle session')?.record?.id
    void window.api.invoke(
      'dev:log',
      `review-sheet shot: ${id} of ${live.map((l) => l.record?.title).join('|')}`
    )
    window.dispatchEvent(new CustomEvent('cr:see-changes', { detail: id }))
    await new Promise((r) => setTimeout(r, 3000))
  })
  registerShotScreen('artifacts', async () => {
    localStorage.setItem('cr.artifacts.view', JSON.stringify('grid'))
    setPaletteOpen(false)
    setView('artifacts')
    await new Promise((r) => setTimeout(r, 4000))
  })
  for (const [name, mode, pick] of [
    ['artifacts-gallery', 'Gallery view', false],
    ['artifacts-list', 'List view', false],
    ['artifacts-picked', 'Grid view', true]
  ] as const) {
    registerShotScreen(name, async () => {
      setPaletteOpen(false)
      setView('artifacts')
      await new Promise((r) => setTimeout(r, 4000))
      document.querySelector<HTMLElement>(`.artifacts-screen [aria-label="${mode}"]`)?.click()
      await new Promise((r) => setTimeout(r, 600))
      if (pick) {
        const cards = [...document.querySelectorAll<HTMLElement>('[data-artifact-row]')]
        for (const el of cards.slice(0, 2))
          el.dispatchEvent(new MouseEvent('click', { bubbles: true, metaKey: true }))
        await new Promise((r) => setTimeout(r, 500))
      }
    })
  }
  registerShotScreen('artifacts-preview', async () => {
    localStorage.setItem('cr.artifacts.view', JSON.stringify('grid'))
    setPaletteOpen(false)
    setView('artifacts')
    await new Promise((r) => setTimeout(r, 4000))
    document
      .querySelectorAll<HTMLElement>('[data-artifact-row]')
      .forEach((el) => el.textContent?.includes('Funnel report') && el.click())
    await new Promise((r) => setTimeout(r, 800))
  })
  registerShotScreen('backlog', async () => {
    setPaletteOpen(false)
    setView('backlog')
    await new Promise((r) => setTimeout(r, 800))
  })
  registerShotScreen('backlog-plan', async () => {
    setPaletteOpen(false)
    setView('backlog')
    await new Promise((r) => setTimeout(r, 800))
    document.querySelector<HTMLButtonElement>('[aria-label="Plan kestrel"]')?.click()
    await new Promise((r) => setTimeout(r, 500))
  })
  // The planner at real volume: 60 more tickets in the fixture first.
  registerShotScreen('backlog-plan-full', async () => {
    setPaletteOpen(false)
    await window.api.invoke('dev:jira-filler', 60)
    setView('backlog')
    await new Promise((r) => setTimeout(r, 1000))
    document.querySelector<HTMLButtonElement>('[aria-label="Plan kestrel"]')?.click()
    await new Promise((r) => setTimeout(r, 500))
  })
  // Completing a cycle: the ended-cycle prompt, then its review dialog.
  registerShotScreen('backlog-complete', async () => {
    setPaletteOpen(false)
    setView('backlog')
    await new Promise((r) => setTimeout(r, 1000))
    ;[...document.querySelectorAll<HTMLButtonElement>('[data-cycle-ended] button')]
      .find((b) => b.textContent?.includes('Complete it'))
      ?.click()
    await new Promise((r) => setTimeout(r, 500))
  })
  registerShotScreen('backlog-board', async () => {
    setPaletteOpen(false)
    setView('backlog')
    await new Promise((r) => setTimeout(r, 800))
    document.querySelector<HTMLButtonElement>('[aria-label="Board view"]')?.click()
    await new Promise((r) => setTimeout(r, 400))
  })
  // Tickets at real volume, mid-cycle, in each of its views.
  const fullTickets = async (view: 'List' | 'Board' | 'Cycle', count: number): Promise<void> => {
    setPaletteOpen(false)
    const day = 86_400_000
    await window.api.invoke('dev:jira-sprint-patch', 1, {
      startDate: new Date(Date.now() - 8 * day).toISOString(),
      endDate: new Date(Date.now() + 4 * day).toISOString()
    })
    await window.api.invoke('dev:jira-filler', count)
    setView('backlog')
    await new Promise((r) => setTimeout(r, 1000))
    document.querySelector<HTMLButtonElement>(`[aria-label="${view} view"]`)?.click()
    await new Promise((r) => setTimeout(r, 900))
  }
  registerShotScreen('backlog-full', async () => {
    await fullTickets('List', 60)
    // What a row looks like under the pointer or with focus.
    const row = document.querySelector<HTMLElement>('.backlog-row[data-issue="FILL-2"]')
    row?.querySelector<HTMLElement>('.backlog-row-actions button')?.focus()
  })
  registerShotScreen('backlog-board-full', () => fullTickets('Board', 12))
  registerShotScreen('backlog-cycle', () => fullTickets('Cycle', 18))
  // Tickets with sessions on them, in each view, then in a small window.
  for (const [name, view] of [
    ['backlog-sessions', 'List'],
    ['backlog-board-sessions', 'Board'],
    ['backlog-cycle-sessions', 'Cycle'],
    ['backlog-small', 'List']
  ] as const) {
    registerShotScreen(name, async () => {
      await window.api.invoke('jira:link', 'fixture-rec-waiting', 'PROJ-102')
      await window.api.invoke('jira:link', 'fixture-rec-ready', 'TEAM-201')
      if (name === 'backlog-small')
        await window.api.invoke('dev:window-size', { width: 900, height: 700 })
      await fullTickets(view, 6)
    })
  }
  registerShotScreen('backlog-finish', async () => {
    await fullTickets('List', 6)
    document
      .querySelector<HTMLElement>('.backlog-row[data-issue="PROJ-101"] .backlog-status-circle')
      ?.click()
    await new Promise((r) => setTimeout(r, 700))
  })
  // Every ticket in the cycle done: the notice, then the recap.
  registerShotScreen('backlog-recap', async () => {
    await fullTickets('List', 6)
    const board = (await window.api.invoke('jira:board', false)) as {
      ok: boolean
      value: { issues: { key: string; sprint: { state: string } | null }[] }
    }
    for (const i of board.value.issues)
      if (i.sprint?.state === 'active') await window.api.invoke('jira:move', i.key, 'Done')
    setView('home')
    await new Promise((r) => setTimeout(r, 300))
    setView('backlog')
    await new Promise((r) => setTimeout(r, 1200))
    document.querySelector<HTMLElement>('[data-cycle-clear] button')?.click()
    await new Promise((r) => setTimeout(r, 900))
    document.querySelector<HTMLElement>('.cycle-recap-toggle')?.click()
    await new Promise((r) => setTimeout(r, 300))
  })
  // The Cycle view beside an open ticket.
  registerShotScreen('backlog-cycle-open', async () => {
    await window.api.invoke('jira:link', 'fixture-rec-waiting', 'PROJ-102')
    await window.api.invoke('jira:link', 'fixture-rec-ready', 'TEAM-201')
    await fullTickets('Cycle', 6)
    document.querySelector<HTMLElement>('.cycle-lane--ticket .cycle-lane-title')?.click()
    await new Promise((r) => setTimeout(r, 900))
  })
  registerShotScreen('backlog-drawer', async () => {
    setPaletteOpen(false)
    setView('backlog')
    await new Promise((r) => setTimeout(r, 800))
    document.querySelector<HTMLButtonElement>('[aria-label="List view"]')?.click()
    await new Promise((r) => setTimeout(r, 300))
    document.querySelector<HTMLElement>('.backlog-row[data-issue="PROJ-101"]')?.click()
    await new Promise((r) => setTimeout(r, 600))
  })
  registerShotScreen('backlog-drawer-comments', async () => {
    setPaletteOpen(false)
    setView('backlog')
    await new Promise((r) => setTimeout(r, 800))
    document.querySelector<HTMLButtonElement>('[aria-label="List view"]')?.click()
    await new Promise((r) => setTimeout(r, 300))
    document.querySelector<HTMLElement>('.backlog-row[data-issue="PROJ-101"]')?.click()
    await new Promise((r) => setTimeout(r, 1000))
    const panel = document.querySelector<HTMLElement>('.backlog-drawer')
    if (panel) panel.scrollTop = panel.scrollHeight
    await new Promise((r) => setTimeout(r, 300))
  })
  registerShotScreen('backlog-drawer-wide', async () => {
    setPaletteOpen(false)
    setView('backlog')
    await new Promise((r) => setTimeout(r, 800))
    document.querySelector<HTMLButtonElement>('[aria-label="List view"]')?.click()
    await new Promise((r) => setTimeout(r, 300))
    document.querySelector<HTMLElement>('.backlog-row[data-issue="PROJ-101"]')?.click()
    await new Promise((r) => setTimeout(r, 600))
    document.querySelector<HTMLElement>('[data-drawer-expand]')?.click()
    await new Promise((r) => setTimeout(r, 400))
  })
  registerShotScreen('backlog-columns', async () => {
    setPaletteOpen(false)
    setView('backlog')
    await new Promise((r) => setTimeout(r, 800))
    document.querySelector<HTMLButtonElement>('[aria-label="More"]')?.click()
    await new Promise((r) => setTimeout(r, 300))
    ;[...document.querySelectorAll<HTMLButtonElement>('.backlog-menu .cr-popover-item')]
      .find((b) => b.textContent?.includes('Columns'))
      ?.click()
    await new Promise((r) => setTimeout(r, 500))
  })
  registerShotScreen('backlog-board-epics', async () => {
    setPaletteOpen(false)
    setView('backlog')
    await new Promise((r) => setTimeout(r, 800))
    document.querySelector<HTMLButtonElement>('[aria-label="Board view"]')?.click()
    document
      .querySelector<HTMLButtonElement>('.backlog-menu-button[aria-label^="Display"]')
      ?.click()
    await new Promise((r) => setTimeout(r, 300))
    const item = (n: string): HTMLButtonElement | undefined =>
      [
        ...document.querySelectorAll<HTMLButtonElement>(
          '.backlog-display-menu [role="menuitemcheckbox"]'
        )
      ].find((b) => b.textContent?.startsWith(n))
    if (item('Epic')?.getAttribute('aria-checked') !== 'true') item('Epic')?.click()
    await new Promise((r) => setTimeout(r, 100))
    if (item('Status')?.getAttribute('aria-checked') === 'true') item('Status')?.click()
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await new Promise((r) => setTimeout(r, 400))
  })
  registerShotScreen('backlog-create', async () => {
    setPaletteOpen(false)
    setView('backlog')
    await new Promise((r) => setTimeout(r, 800))
    ;[...document.querySelectorAll<HTMLButtonElement>('.backlog-header-actions button')]
      .find((b) => b.textContent?.includes('New ticket'))
      ?.click()
    await new Promise((r) => setTimeout(r, 600))
  })
  registerShotScreen('backlog-start', async () => {
    setPaletteOpen(false)
    setView('backlog')
    await new Promise((r) => setTimeout(r, 800))
    const start = [...document.querySelectorAll<HTMLButtonElement>('.backlog-row button')].find(
      (b) => b.textContent === 'Start session'
    )
    start?.click()
    await new Promise((r) => setTimeout(r, 600))
    const api = (
      window as unknown as { api: { invoke: (c: string, ...a: unknown[]) => Promise<void> } }
    ).api
    const textarea = document.querySelector<HTMLTextAreaElement>('[role="dialog"] textarea')
    await api.invoke(
      'dev:log',
      `BACKLOG composer=${Boolean(textarea)} title="${document.querySelector('[role="dialog"] .cr-modal-title')?.textContent}" prompt="${(textarea?.value ?? '').slice(0, 60).replace(/\n/g, ' | ')}"`
    )
  })
  registerShotScreen('terminal-drop-hover', () => dropOnTerminal(false))
  registerShotScreen('terminal-drop', () => dropOnTerminal(true))
  // Page checks (Backlog, Home, Sessions rows, Settings, session header,
  // terminal find) — run by the gate next to the tab checks.
  registerShotScreen('pages-interactions', async () => {
    setPaletteOpen(false)
    setOpenTabs([])
    const { runPagesCheck } = await import('./pagesCheck')
    await runPagesCheck({
      goTo: async (target) => {
        // A fresh start for each group of checks: whatever an earlier one
        // left open (a panel, the palette, the composer, a ticket over the
        // screen, focus in a text box) closes first.
        setPaletteOpen(false)
        setShowNewSessionForm(false)
        setPeekTicket(null)
        setCrashTest(false)
        setInboxOpen(false)
        ;(document.activeElement as HTMLElement | null)?.blur()
        setOpenSessionKey(null)
        setGridView(false)
        if (target === 'chief') setChiefView('chat')
        if (target === 'queue') setChiefView('queue')
        setView(target === 'composer' ? 'home' : target === 'queue' ? 'chief' : target)
        // 'composer' is Home with the New session sheet open over it.
        if (target === 'composer') setShowNewSessionForm(true)
        await new Promise((r) => setTimeout(r, 150))
      },
      openInbox: async () => {
        setInboxOpen(true)
        await new Promise((r) => setTimeout(r, 250))
      },
      openFirstSession: async () => {
        const list = sessions.length > 0 ? sessions : await listSessions()
        const target = list.find((s) => s.tmux && s.record) ?? list[0]
        if (target) openSessionByKey(target.key)
      },
      refreshSessions: async () => {
        refreshSessions()
        await new Promise((r) => setTimeout(r, 400))
      },
      groupSessions: async (keys, name, colour) => {
        // The sessions open as tabs in one group, as if you had grouped them in the Open sidebar.
        setOpenTabs(keys)
        replaceTabLayout({
          pinned: [],
          colour: {},
          groups: keys.length ? [{ id: 'check-group', name, colour, collapsed: false }] : [],
          groupOf: Object.fromEntries(keys.map((k) => [k, 'check-group']))
        })
        await new Promise((r) => setTimeout(r, 400))
      },
      crashScreen: async () => {
        setCrashTest(true)
        await new Promise((r) => setTimeout(r, 300))
      }
    })
  })
  // Real-input interaction check for tabs; results go to the run output.
  registerShotScreen('tabs-interactions', async () => {
    setPaletteOpen(false)
    setOpenTabs([])
    const { runTabsCheck } = await import('./tabsCheck')
    await runTabsCheck({
      goToSessionsList: async () => {
        setOpenSessionKey(null)
        setGridView(false)
        setSelectedProjectId(null)
        setView('sessions')
      },
      goHome: async () => {
        setOpenSessionKey(null)
        setView('home')
      }
    })
  })
  // Three open tabs, the last one active — the strip only shows from two.
  registerShotScreen('session-tabs', async () => {
    setView('sessions')
    setPaletteOpen(false)
    const list = sessions.length > 0 ? sessions : await listSessions()
    const picks = list.filter((s) => s.record).slice(0, 4)
    setOpenTabs(picks.map((s) => s.key))
    setOpenSessionKey(picks[2]?.key ?? picks[0]?.key ?? null)
  })
  // Pinned, coloured and grouped tabs: one pinned, a coloured lone tab, a
  // named group with the active tab in it, and a folded unnamed group.
  registerShotScreen('session-tabs-layout', async () => {
    setView('sessions')
    setPaletteOpen(false)
    const list = sessions.length > 0 ? sessions : await listSessions()
    const k = list.filter((s) => s.record).map((s) => s.key)
    setOpenTabs(k.slice(0, 7))
    replaceTabLayout({
      pinned: [k[0]],
      colour: { [k[1]]: 'orange' },
      groups: [
        { id: 'shot-a', name: 'Review', colour: 'blue', collapsed: false },
        { id: 'shot-b', name: '', colour: 'green', collapsed: true }
      ],
      groupOf: { [k[2]]: 'shot-a', [k[3]]: 'shot-a', [k[4]]: 'shot-b', [k[5]]: 'shot-b' }
    })
    setOpenSessionKey(k[3] ?? null)
    await new Promise((r) => setTimeout(r, 800))
  })
  // The sidebar's Open page with a named group holding the active tab and
  // a folded one (tabs in the sidebar, so the page is Open).
  registerShotScreen('sidebar-open-groups', async () => {
    setView('sessions')
    setPaletteOpen(false)
    await setAppSettings({ sessionTabsPlace: 'sidebar' })
    const list = sessions.length > 0 ? sessions : await listSessions()
    const k = list.filter((s) => s.record).map((s) => s.key)
    setOpenTabs(k.slice(0, 7))
    replaceTabLayout({
      pinned: [],
      colour: {},
      groups: [
        { id: 'shot-a', name: 'Review', colour: 'blue', collapsed: false },
        { id: 'shot-b', name: 'Later', colour: 'green', collapsed: true }
      ],
      groupOf: { [k[1]]: 'shot-a', [k[2]]: 'shot-a', [k[3]]: 'shot-a', [k[4]]: 'shot-b' }
    })
    setOpenSessionKey(k[2] ?? null)
    await new Promise((r) => setTimeout(r, 800))
  })
  // The same pins, colours and groups, seen from Home's cards and the
  // Sessions list.
  for (const target of ['home', 'sessions'] as const) {
    registerShotScreen(`tab-labels-${target}`, async () => {
      setPaletteOpen(false)
      const list = sessions.length > 0 ? sessions : await listSessions()
      const k = list.filter((s) => s.record).map((s) => s.key)
      setOpenTabs(k.slice(0, 7))
      replaceTabLayout({
        pinned: [k[0]],
        colour: { [k[1]]: 'orange' },
        groups: [
          { id: 'shot-a', name: 'Review', colour: 'blue', collapsed: false },
          { id: 'shot-b', name: '', colour: 'green', collapsed: true }
        ],
        groupOf: { [k[2]]: 'shot-a', [k[3]]: 'shot-a', [k[4]]: 'shot-b', [k[5]]: 'shot-b' }
      })
      setOpenSessionKey(null)
      setGridView(false)
      setView(target)
      await new Promise((r) => setTimeout(r, 800))
    })
  }
  // Enough tabs to overflow the strip, the last one active: it sits flush
  // with the header's right edge.
  registerShotScreen('session-tabs-edge', async () => {
    setView('sessions')
    setPaletteOpen(false)
    const list = sessions.length > 0 ? sessions : await listSessions()
    const picks = list.filter((s) => s.record)
    setOpenTabs(picks.map((s) => s.key))
    setOpenSessionKey(picks[picks.length - 1]?.key ?? null)
    await new Promise((r) => setTimeout(r, 800))
  })
  // The chat view on the waiting session, with a question and a permission
  // prompt held open as the hook would.
  registerShotScreen('session-chat-shell', async () => {
    try {
      sessionStorage.setItem('cr-session-view', 'chat')
    } catch {
      // shot runs have storage; nothing to do without it
    }
    // A ! command with output, so the shot shows it open.
    await window.api.invoke('dev:chat-lines', 'fixture-waiting', [
      {
        type: 'user',
        message: { role: 'user', content: '<bash-input>./print-key.sh</bash-input>' }
      },
      {
        type: 'user',
        message: {
          role: 'user',
          content:
            "<bash-stdout>ALTER USER svc SET RSA_PUBLIC_KEY='MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAxyz';\nfingerprint: SHA256:" +
            'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA'.repeat(4) +
            '</bash-stdout><bash-stderr>warning: key reused</bash-stderr>'
        }
      }
    ])
    setView('sessions')
    setPaletteOpen(false)
    const list = sessions.length > 0 ? sessions : await listSessions()
    setOpenSessionKey(list.find((s) => s.claudeSessionId === 'fixture-waiting')?.key ?? null)
    await new Promise((r) => setTimeout(r, 800))
  })
  // A long turn under way: Claude's notes on the way, with its steps between.
  registerShotScreen('session-chat-live', async () => {
    try {
      sessionStorage.setItem('cr-session-view', 'chat')
    } catch {
      // shot runs have storage; nothing to do without it
    }
    const said = (text: string): object => ({
      type: 'assistant',
      message: { role: 'assistant', content: [{ type: 'text', text }] }
    })
    const ran = (id: string, description: string): object => ({
      type: 'assistant',
      message: {
        role: 'assistant',
        content: [{ type: 'tool_use', id, name: 'Bash', input: { command: 'pwd', description } }]
      }
    })
    await window.api.invoke('dev:chat-lines', 'fixture-working', [
      said(
        'The diff looks right, but `strict: false` has gone from `config.yaml`. I’m checking whether that is already the default.'
      ),
      ran('shot-1', 'Search the docs'),
      said('Nothing to worry about: the docs say `strict` defaults to false. Next, the tests.'),
      ran('shot-2', 'Run the tests'),
      ran('shot-3', 'Read the failures'),
      said('Three tests fail, and all three are mine: I added a field after the last run.'),
      ran('shot-4', 'Run the three failing tests again')
    ])
    setView('sessions')
    setPaletteOpen(false)
    const list = sessions.length > 0 ? sessions : await listSessions()
    setOpenSessionKey(list.find((s) => s.claudeSessionId === 'fixture-working')?.key ?? null)
    await new Promise((r) => setTimeout(r, 1200))
  })
  registerShotScreen('session-chat', async () => {
    try {
      sessionStorage.setItem('cr-session-view', 'chat')
    } catch {
      // shot runs have storage; nothing to do without it
    }
    await window.api.invoke('dev:seed-prompt', {
      session_id: 'fixture-waiting',
      tool_name: 'AskUserQuestion',
      tool_input: {
        questions: [
          {
            question: 'Delete the branches whose pull requests were closed without merging?',
            header: 'Closed PRs',
            multiSelect: false,
            options: [
              {
                label: 'Only merged ones',
                description: 'Leave closed, unmerged branches alone.'
              },
              { label: 'Closed ones too', description: 'Delete every branch whose PR is closed.' }
            ]
          }
        ]
      }
    })
    await window.api.invoke('dev:seed-prompt', {
      session_id: 'fixture-waiting',
      tool_name: 'Bash',
      tool_input: { command: 'git branch -D fixture/old-cleanup' },
      permission_suggestions: [
        { type: 'addRules', rules: [{ toolName: 'Bash' }], behavior: 'allow' }
      ]
    })
    setView('sessions')
    setPaletteOpen(false)
    const list = sessions.length > 0 ? sessions : await listSessions()
    setOpenSessionKey(list.find((s) => s.claudeSessionId === 'fixture-waiting')?.key ?? null)
    await new Promise((r) => setTimeout(r, 800))
  })
  // Saved messages: star the fixture chat's first message and replies, then
  // show them in the chat (the strip) or on Artifacts › Saved messages.
  const seedSaved = async (): Promise<void> => {
    type E = { kind: string; id: string; text: string; at: string | null }
    const have = await window.api.invoke<{ entryId: string }[]>('saved:list')
    const t = await window.api.invoke<{ entries?: E[] } | null>(
      'chat:transcript',
      'fixture-waiting'
    )
    const talk = (t?.entries ?? []).filter((e) => e.kind === 'user' || e.kind === 'assistant')
    const picks = [talk[0], talk[talk.length - 1]].filter((e): e is E => !!e)
    for (const e of picks) {
      if (have.some((h) => h.entryId === e.id)) continue
      await window.api.invoke('saved:toggle', 'fixture-waiting', {
        id: e.id,
        role: e.kind,
        text: e.text,
        at: e.at
      })
    }
    const first = (await window.api.invoke<{ id: string; entryId: string }[]>('saved:list')).find(
      (m) => m.entryId === picks[0]?.id
    )
    if (first) await window.api.invoke('saved:rename', first.id, 'Worktree cleanup ask')
  }
  registerShotScreen('saved-chat', async () => {
    try {
      sessionStorage.setItem('cr-session-view', 'chat')
    } catch {
      // shot runs have storage; nothing to do without it
    }
    await seedSaved()
    setView('sessions')
    setPaletteOpen(false)
    const list = sessions.length > 0 ? sessions : await listSessions()
    setOpenSessionKey(list.find((s) => s.claudeSessionId === 'fixture-waiting')?.key ?? null)
    await new Promise((r) => setTimeout(r, 1500))
  })
  registerShotScreen('saved-page', async () => {
    await seedSaved()
    setPaletteOpen(false)
    setView('artifacts')
    await new Promise((r) => setTimeout(r, 1500))
    const item = [
      ...document.querySelectorAll<HTMLElement>('[data-artifacts-rail] .projects-rail-item')
    ].find((el) => el.textContent?.trim().startsWith('Saved messages'))
    item?.click()
    await new Promise((r) => setTimeout(r, 600))
  })
  // A message Claude never got, in the chat, with the pop-up that says so.
  registerShotScreen('session-unsent', async () => {
    try {
      sessionStorage.setItem('cr-session-view', 'chat')
    } catch {
      // shot runs have storage; nothing to do without it
    }
    setPaletteOpen(false)
    setView('sessions')
    setOpenSessionKey('record:fixture-rec-waiting')
    await new Promise((r) => setTimeout(r, 2500))
    await window.api.invoke(
      'dev:unsent',
      'fixture-rec-waiting',
      'Use the orders model for the totals, and keep the old table until Friday.'
    )
    await new Promise((r) => setTimeout(r, 1500))
  })
  registerShotScreen('saved-reader', async () => {
    await window.api.invoke('saved:toggle', 'fixture-claude-deleted', {
      id: 'shot-gone',
      role: 'assistant',
      text: '## Done\n\nThe export reads from the **orders** model now.\n\n- Refunds come out as negative rows\n- The old table is still there\n\n```sh\nnpm test\n```',
      at: new Date(Date.now() - 86_400_000).toISOString()
    })
    await seedSaved()
    setPaletteOpen(false)
    setView('artifacts')
    await new Promise((r) => setTimeout(r, 1500))
    ;[...document.querySelectorAll<HTMLElement>('[data-artifacts-rail] .projects-rail-item')]
      .find((el) => el.textContent?.trim().startsWith('Saved messages'))
      ?.click()
    await new Promise((r) => setTimeout(r, 600))
    document.querySelector<HTMLElement>('[data-saved-card="shot-gone"] [data-saved-text]')?.click()
    await new Promise((r) => setTimeout(r, 900))
  })
  // dbt lineage on the Errored session (its worktree is a dbt project in the
  // fixture): the side panel, then the full-screen graph with every level.
  const openDbtSession = async (): Promise<(ms: number) => Promise<void>> => {
    try {
      sessionStorage.setItem('cr-session-view', 'chat')
    } catch {
      // shot runs have storage; nothing to do without it
    }
    setView('sessions')
    setPaletteOpen(false)
    const list = sessions.length > 0 ? sessions : await listSessions()
    setOpenSessionKey(list.find((s) => s.claudeSessionId === 'fixture-errored')?.key ?? null)
    const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
    for (let i = 0; i < 80 && !document.querySelector('[data-lineage-toggle]'); i++) await wait(100)
    document.querySelector<HTMLButtonElement>('[data-lineage-toggle]')?.click()
    for (let i = 0; i < 40 && !document.querySelector('[data-dbt-panel]'); i++) await wait(100)
    return wait
  }
  registerShotScreen('session-dbt-panel', async () => {
    const wait = await openDbtSession()
    await wait(800)
  })
  registerShotScreen('session-dbt-full', async () => {
    const wait = await openDbtSession()
    document
      .querySelector<HTMLButtonElement>('[data-dbt-panel] [aria-label="Full screen"]')
      ?.click()
    for (let i = 0; i < 40 && !document.querySelector('[data-dbt-full] .dbt-node'); i++)
      await wait(100)
    await wait(800)
  })
  // The chat view while Claude works: the working line at the foot.
  registerShotScreen('session-chat-working', async () => {
    try {
      sessionStorage.setItem('cr-session-view', 'chat')
    } catch {
      // shot runs have storage; nothing to do without it
    }
    setView('sessions')
    setPaletteOpen(false)
    const list = sessions.length > 0 ? sessions : await listSessions()
    setOpenSessionKey(list.find((s) => s.claudeSessionId === 'fixture-working')?.key ?? null)
    await new Promise((r) => setTimeout(r, 2500))
  })
  // A turn's work folded to one line, then opened: Claude's note, each step,
  // and one command opened to show all of it.
  for (const opened of [false, true]) {
    registerShotScreen(opened ? 'session-chat-work-open' : 'session-chat-work', async () => {
      try {
        sessionStorage.setItem('cr-session-view', 'chat')
      } catch {
        // shot runs have storage; nothing to do without it
      }
      setView('sessions')
      setPaletteOpen(false)
      const list = sessions.length > 0 ? sessions : await listSessions()
      setOpenSessionKey(list.find((s) => s.claudeSessionId === 'fixture-waiting')?.key ?? null)
      await new Promise((r) => setTimeout(r, 1500))
      document.querySelector('[data-chat-work]')?.scrollIntoView({ block: 'center' })
      if (opened) {
        document.querySelector<HTMLElement>('.cr-chat-work-summary')?.click()
        await new Promise((r) => setTimeout(r, 200))
        document.querySelectorAll<HTMLElement>('[data-chat-work] .cr-chat-tool')[1]?.click()
      }
      await new Promise((r) => setTimeout(r, 300))
    })
  }
  // A message sent while Claude works: it shows at once, marked queued.
  registerShotScreen('session-chat-queued', async () => {
    try {
      sessionStorage.setItem('cr-session-view', 'chat')
    } catch {
      // shot runs have storage; nothing to do without it
    }
    setView('sessions')
    setPaletteOpen(false)
    const list = sessions.length > 0 ? sessions : await listSessions()
    setOpenSessionKey(list.find((s) => s.claudeSessionId === 'fixture-working')?.key ?? null)
    await new Promise((r) => setTimeout(r, 1500))
    const box = document.querySelector<HTMLTextAreaElement>('.cr-chat-input')
    if (box) {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set?.call(
        box,
        '# and add the org id too'
      )
      box.dispatchEvent(new Event('input', { bubbles: true }))
    }
    await new Promise((r) => setTimeout(r, 100))
    document.querySelector<HTMLElement>('.cr-chat-send')?.click()
    await new Promise((r) => setTimeout(r, 300))
  })
  // The chat view's history: a long paste folded, its file as a chip, and a
  // reply with a code block (hovered, so its copy button shows).
  registerShotScreen('session-chat-history', async () => {
    try {
      sessionStorage.setItem('cr-session-view', 'chat')
    } catch {
      // shot runs have storage; nothing to do without it
    }
    setView('sessions')
    setPaletteOpen(false)
    const list = sessions.length > 0 ? sessions : await listSessions()
    setOpenSessionKey(list.find((s) => s.claudeSessionId === 'fixture-waiting')?.key ?? null)
    await new Promise((r) => setTimeout(r, 1500))
    document.querySelectorAll('[data-chat-you]')[1]?.scrollIntoView({ block: 'start' })
    await new Promise((r) => setTimeout(r, 300))
  })
  // A dropped screenshot listed under a message: drawn as the picture.
  registerShotScreen('session-chat-dropped-image', async () => {
    try {
      sessionStorage.setItem('cr-session-view', 'chat')
    } catch {
      // shot runs have storage; nothing to do without it
    }
    setView('sessions')
    setPaletteOpen(false)
    const list = sessions.length > 0 ? sessions : await listSessions()
    setOpenSessionKey(list.find((s) => s.claudeSessionId === 'fixture-done')?.key ?? null)
    await new Promise((r) => setTimeout(r, 3500))
    // This session has no terminal, so it opens on the placeholder: pick Chat.
    ;[...document.querySelectorAll<HTMLElement>('.session-detail-actions .cr-segmented__option')]
      .find((b) => b.textContent?.trim() === 'Chat')
      ?.click()
    await new Promise((r) => setTimeout(r, 1500))
  })
  // The chat's boxes in focus: find open with a query, the message box
  // typed into, a question's "something else" field in use. Each should
  // show one ring, never a box inside a box.
  registerShotScreen('session-chat-focus', async () => {
    try {
      sessionStorage.setItem('cr-session-view', 'chat')
    } catch {
      // shot runs have storage; nothing to do without it
    }
    await window.api.invoke('dev:seed-prompt', {
      session_id: 'fixture-waiting',
      tool_name: 'AskUserQuestion',
      tool_input: {
        questions: [
          {
            question: 'Which branches should go?',
            header: 'Branches',
            multiSelect: false,
            options: [{ label: 'Only merged ones', description: 'Leave the rest.' }]
          }
        ]
      }
    })
    setView('sessions')
    setPaletteOpen(false)
    const list = sessions.length > 0 ? sessions : await listSessions()
    setOpenSessionKey(list.find((s) => s.claudeSessionId === 'fixture-waiting')?.key ?? null)
    await new Promise((r) => setTimeout(r, 1500))
    const fill = (el: HTMLInputElement | HTMLTextAreaElement | null, value: string): void => {
      if (!el) return
      const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement : HTMLInputElement
      Object.getOwnPropertyDescriptor(proto.prototype, 'value')?.set?.call(el, value)
      el.dispatchEvent(new Event('input', { bubbles: true }))
    }
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', metaKey: true }))
    await new Promise((r) => setTimeout(r, 300))
    fill(document.querySelector<HTMLInputElement>('.cr-chat-find-input'), 'worktree')
    fill(
      document.querySelector<HTMLTextAreaElement>('.cr-chat-input'),
      'Only the merged ones, thanks'
    )
    document.querySelector<HTMLTextAreaElement>('.cr-chat-input')?.focus()
    await new Promise((r) => setTimeout(r, 400))
  })
  registerShotScreen('session-detail', async () => {
    setView('sessions')
    setPaletteOpen(false)
    // React's own session list may not have finished its first IPC round
    // trip yet at shot time — fetch fresh rather than trust a possibly
    // stale closure over `sessions` (same fix as project-detail's shot
    // entry above; this one used to silently fall back to the plain
    // sessions list instead of opening a card).
    const list = sessions.length > 0 ? sessions : await listSessions()
    setOpenSessionKey(list[0]?.key ?? null)
  })
  // A session with its ticket's panel open over it: the terminal has to
  // keep drawing what it had. -before is the same session without it.
  const openTicketSession = async (): Promise<void> => {
    setView('sessions')
    setPaletteOpen(false)
    const list = await listSessions()
    const first =
      list.find((s) => s.record?.id === 'fixture-rec-ready') ?? list.find((s) => s.record)
    if (first?.record) await linkSessionToTicket(first.record.id, 'PROJ-101')
    setOpenSessionKey(first?.key ?? null)
    await new Promise((r) => setTimeout(r, 2500))
  }
  registerShotScreen('session-ticket-before', openTicketSession)
  // The Working session's header: its PRs, then the artifact it published,
  // with the artifact's menu open.
  registerShotScreen('session-artifact-menu', async () => {
    setPaletteOpen(false)
    const list = await listSessions()
    const working = list.find((s) => s.record?.id === 'fixture-rec-working')
    setView('sessions')
    setOpenSessionKey(working?.key ?? null)
    const prs = (): HTMLElement | undefined =>
      [...document.querySelectorAll<HTMLElement>('.cr-pill-folder')].find((el) =>
        /PRs/.test(el.textContent ?? '')
      )
    for (let i = 0; i < 60 && !prs(); i++) {
      await new Promise((r) => setTimeout(r, 100))
    }
    prs()?.click()
    await new Promise((r) => setTimeout(r, 400))
  })
  registerShotScreen('session-ticket-panel', async () => {
    await openTicketSession()
    for (let i = 0; i < 50 && !document.querySelector('.session-detail-ticket'); i++) {
      await new Promise((r) => setTimeout(r, 100))
    }
    document.querySelector<HTMLElement>('.session-detail-ticket')?.click()
    await new Promise((r) => setTimeout(r, 2500))
  })
  // Resume's positive case. The plain 'session-detail' shot opens list[0],
  // which is never the resumable record, so the control shipped verified only
  // in its hidden state. This targets the fixture's stopped-and-resumable
  // session by record id so the visible state is checkable too.
  registerShotScreen('new-session', async () => {
    setView('sessions')
    setPaletteOpen(false)
    setShowNewSessionForm(true)
  })
  // The project picker sits at the very bottom of the New session modal, so
  // it is the one menu whose panel lands outside the modal's clipped box —
  // this is the shot that catches it going missing again.
  registerShotScreen('new-session-projects', async () => {
    setView('sessions')
    setPaletteOpen(false)
    setShowNewSessionForm(true)
    await new Promise((resolve) => setTimeout(resolve, 300))
    document.querySelector<HTMLButtonElement>('.home-add-project-pill')?.click()
  })
  registerShotScreen('session-detail-menu', async () => {
    setView('sessions')
    setPaletteOpen(false)
    const list = sessions.length > 0 ? sessions : await listSessions()
    setOpenSessionKey(list[0]?.key ?? null)
    await new Promise((resolve) => setTimeout(resolve, 300))
    document.querySelector<HTMLButtonElement>('button[aria-label="More actions"]')?.click()
  })
  // Proves the menu is arrow-navigable and that the focus ring is visible:
  // open, then step down twice, so the shot lands on the third item.
  registerShotScreen('titlebar-menu-keyboard', async () => {
    setView('sessions')
    await new Promise((resolve) => setTimeout(resolve, 300))
    document.querySelector<HTMLButtonElement>('.app-titlebar-menu-button')?.click()
    await new Promise((resolve) => setTimeout(resolve, 150))
    for (let i = 0; i < 2; i++) {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
    // Says in the shot which row focus actually landed on, so the check does
    // not rest on spotting a 2px ring in a screenshot.
    pushToast(`Focus: ${document.activeElement?.textContent?.trim() ?? 'nothing'}`)
    await new Promise((resolve) => setTimeout(resolve, 100))
  })
  registerShotScreen('history-cli', () => landOnProjectDetail('overview', 'cli'))
  // The worktree choice only exists once a project is picked, so the shot
  // has to pick one before there is anything to look at.
  registerShotScreen('new-session-worktree', async () => {
    setView('sessions')
    setPaletteOpen(false)
    setShowNewSessionForm(true)
    await new Promise((resolve) => setTimeout(resolve, 300))
    document.querySelector<HTMLButtonElement>('.home-add-project-pill')?.click()
    await new Promise((resolve) => setTimeout(resolve, 150))
    // The longest project name available, because a short one hides a row
    // that is too narrow for a real one.
    const items = Array.from(
      document.querySelectorAll<HTMLButtonElement>('.home-composer-popover-item')
    )
    const longest = items.sort(
      (a, b) => (b.textContent?.length ?? 0) - (a.textContent?.length ?? 0)
    )[0]
    ;(longest ?? items[0])?.click()
    await new Promise((resolve) => setTimeout(resolve, 250))
    // Nothing in this row may wrap: an option taller than its 28px means a
    // label broke across lines, which is what "cramped" looked like.
    const measure = (): string => {
      const opts = Array.from(document.querySelectorAll('.cr-segmented__option'))
      const tallest = Math.max(
        0,
        ...opts.map((el) => Math.round(el.getBoundingClientRect().height))
      )
      const row = document.querySelector('.home-composer-chips')
      return `${Math.round(row?.getBoundingClientRect().height ?? 0)}/${tallest}`
    }
    const checkout = measure()
    Array.from(document.querySelectorAll<HTMLButtonElement>('.cr-segmented__option'))
      .find((el) => /new worktree/i.test(el.textContent ?? ''))
      ?.click()
    await new Promise((resolve) => setTimeout(resolve, 250))
    // row height / tallest option, in both modes. 34/28 is one line; an
    // option above 28 means a label broke, and a row above ~34 means the
    // whole line wrapped.
    pushToast(`checkout ${checkout} · worktree ${measure()}`)
    await new Promise((resolve) => setTimeout(resolve, 200))
  })
  // Escape precedence: with a menu open inside the New session modal, one
  // Escape must close the menu and leave the modal standing. Before the
  // dismiss stack, both listened separately and both acted on the press.
  registerShotScreen('escape-precedence', async () => {
    setView('sessions')
    setShowNewSessionForm(true)
    await new Promise((resolve) => setTimeout(resolve, 300))
    document.querySelector<HTMLButtonElement>('.home-add-project-pill')?.click()
    await new Promise((resolve) => setTimeout(resolve, 150))
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await new Promise((resolve) => setTimeout(resolve, 150))
    pushToast(
      `Menu: ${document.querySelector('.home-composer-popover') ? 'open' : 'closed'} · Modal: ${
        document.querySelector('.cr-modal') ? 'open' : 'closed'
      }`
    )
    await new Promise((resolve) => setTimeout(resolve, 100))
  })
  // Toasts used to render behind the title bar. This is the shot that says
  // whether they are visible, so it deliberately fires one long enough to
  // wrap and one with an action button.
  registerShotScreen('toast', async () => {
    setView('sessions')
    pushToast('Session deleted: feature/working. The worktree was removed.')
    pushToast('Hooks installed. Claude Code will report status to Control Room.')
    await new Promise((resolve) => setTimeout(resolve, 200))
  })
  registerShotScreen('titlebar-menu', async () => {
    setView('sessions')
    setPaletteOpen(false)
    await new Promise((resolve) => setTimeout(resolve, 300))
    document.querySelector<HTMLButtonElement>('.app-titlebar-menu-button')?.click()
  })
  // Why a session's terminal does or does not render — the fixture has had
  // real tmux panes all along and the detail screen still says there is no
  // pane to mirror, which has blocked every terminal check so far.
  // The terminal text size, checked the only way it can be: by looking.
  // This sets 17px on a terminal that is already running and leaves it
  // there, so the capture is compared against the same crop at 13px. Every
  // DOM proxy tried here lied — .xterm-rows has no height under the WebGL
  // renderer, and .xterm-helper-textarea is a constant 7.5x15 whatever the
  // terminal is doing. The setting is restored afterwards so the next shot
  // in a batch starts where it expects to.
  registerShotScreen('terminal-font-size', async () => {
    setView('sessions')
    setPaletteOpen(false)
    const list = sessions.length > 0 ? sessions : await listSessions()
    setOpenSessionKey(list.find((s) => s.tmux)?.key ?? list[0]?.key ?? null)
    await new Promise((resolve) => setTimeout(resolve, 800))
    await setAppSettings({ terminalFontSize: 17 })
    await new Promise((resolve) => setTimeout(resolve, 1200))
  })
  registerShotScreen('session-tmux-join', async () => {
    setView('sessions')
    const list = sessions.length > 0 ? sessions : await listSessions()
    const s0 = list[0]
    setOpenSessionKey(s0?.key ?? null)
    await new Promise((resolve) => setTimeout(resolve, 400))
    pushToast(`${s0?.record?.title ?? '?'} cwd=${s0?.cwd ?? '?'} tmux=${JSON.stringify(s0?.tmux)}`)
    await new Promise((resolve) => setTimeout(resolve, 100))
  })
  // Clicks an OSC 8 hyperlink in a real terminal. The link points at a
  // file:// URL, which main refuses and logs — proving our handler ran,
  // without opening anything. If xterm's own handler were still in play a
  // confirm dialog would appear instead and nothing would be logged.
  registerShotScreen('terminal-link-click', async () => {
    setView('sessions')
    const list = sessions.length > 0 ? sessions : await listSessions()
    setOpenSessionKey(list[0]?.key ?? null)
    await new Promise((resolve) => setTimeout(resolve, 1500))
    const screenEl = document.querySelector('.xterm-screen')
    if (!screenEl) {
      pushToast('No terminal on screen')
      return
    }
    const rect = screenEl.getBoundingClientRect()
    const rows = document.querySelectorAll('.xterm-rows > div').length || 24
    const cellH = rect.height / rows
    const cols = 80
    const cellW = rect.width / cols
    // Row 1, a few characters into "CLICKME".
    const x = rect.left + cellW * 3.5
    const y = rect.top + cellH * 0.5
    for (const type of ['mousedown', 'mouseup', 'click']) {
      screenEl.dispatchEvent(
        new MouseEvent(type, { bubbles: true, clientX: x, clientY: y, button: 0 })
      )
    }
    await new Promise((resolve) => setTimeout(resolve, 300))
    pushToast(`Clicked at ${Math.round(x)},${Math.round(y)}`)
    await new Promise((resolve) => setTimeout(resolve, 200))
  })
  // One of the asks that used to be a system confirm() dialog.
  // Clicking a card on a project page did nothing: the session detail only
  // renders under the Sessions view, and opening stopped switching to it.
  // Scrolls Home to the very bottom and reports the gap between the last
  // card and the end of the scroll. Padding on a flex scroll container is
  // silently dropped, so this measures rather than trusts the stylesheet.
  // Marking a session done has to clear it off Home. That is the whole
  // point of the action, and it is a filter in one file away from silently
  // not happening — so the round trip is exercised rather than assumed.
  registerShotScreen('home-mark-done', async () => {
    setView('home')
    setPaletteOpen(false)
    await new Promise((resolve) => setTimeout(resolve, 500))
    const titles = (): string[] =>
      Array.from(document.querySelectorAll('.session-card-title')).map(
        (el) => el.textContent?.trim() ?? ''
      )
    const before = titles()
    const list = sessions.length > 0 ? sessions : await listSessions()
    const target = list.find(
      (s) => s.record && !s.record.archivedAt && before.includes(s.record.title)
    )
    if (!target?.record) {
      pushToast('no eligible session on Home to mark done')
      return
    }
    const marked = target.record.title
    // Through the card's own menu, not the API behind it: the point of this
    // check is that the control on Home works, and calling archiveSession
    // directly would pass even with no menu on the card at all.
    const card = Array.from(document.querySelectorAll('.session-card')).find((el) =>
      el.querySelector('.session-card-title')?.textContent?.includes(marked)
    )
    card?.querySelector<HTMLButtonElement>('.cr-icon-button')?.click()
    await new Promise((resolve) => setTimeout(resolve, 200))
    const item = Array.from(document.querySelectorAll<HTMLButtonElement>('.cr-popover-item')).find(
      (el) => /mark as done/i.test(el.textContent ?? '')
    )
    if (!item) {
      pushToast('no "Mark as done" on the card menu')
      return
    }
    await new Promise((resolve) => setTimeout(resolve, 400))
    item.click()
    await new Promise((resolve) => setTimeout(resolve, 600))
    const after = titles()
    pushToast(
      `"${marked}": on Home ${before.length} -> ${after.length} cards, still listed: ${after.includes(marked)}`
    )
    await new Promise((resolve) => setTimeout(resolve, 200))
    await unarchiveSession(target.record.id)
    await refreshSessions()
  })
  // The card menu itself, left open.
  // The sessions list row menu, so the third of the three can be compared
  // with the other two.
  registerShotScreen('sessions-row-menu', async () => {
    setView('sessions')
    setPaletteOpen(false)
    await new Promise((resolve) => setTimeout(resolve, 700))
    // The row's own overflow trigger, not the project header's — the first
    // .overflow-menu-button on the page belongs to the project row above.
    // The row's own trigger. `.sessions-row-overflow` is the row's wrapper —
    // matching on .overflow-menu-button alone opened the project header's
    // menu instead, which is a different menu entirely.
    document
      .querySelector('.sessions-row-overflow')
      ?.querySelector<HTMLButtonElement>('.overflow-menu-button')
      ?.click()
    await new Promise((resolve) => setTimeout(resolve, 300))
  })
  registerShotScreen('home-card-menu', async () => {
    setView('home')
    setPaletteOpen(false)
    await new Promise((resolve) => setTimeout(resolve, 600))
    document
      .querySelector('.session-card')
      ?.querySelector<HTMLButtonElement>('.cr-icon-button')
      ?.click()
    await new Promise((resolve) => setTimeout(resolve, 300))
  })
  // Rename from a card. It is the one action in that menu that needed new
  // UI to exist there at all, so it is the one most likely to be a menu
  // entry that opens nothing.
  registerShotScreen('home-card-rename', async () => {
    setView('home')
    setPaletteOpen(false)
    await new Promise((resolve) => setTimeout(resolve, 600))
    const card = document.querySelector('.session-card')
    const was = card?.querySelector('.session-card-title')?.textContent?.trim() ?? '?'
    card?.querySelector<HTMLButtonElement>('.cr-icon-button')?.click()
    await new Promise((resolve) => setTimeout(resolve, 200))
    Array.from(document.querySelectorAll<HTMLButtonElement>('.cr-popover-item'))
      .find((el) => /rename/i.test(el.textContent ?? ''))
      ?.click()
    await new Promise((resolve) => setTimeout(resolve, 300))
    const field = document.querySelector<HTMLInputElement>('input[aria-label="Session name"]')
    if (!field) {
      pushToast('Rename opened no dialog')
      return
    }
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set
    setter?.call(field, `${was} renamed`)
    field.dispatchEvent(new Event('input', { bubbles: true }))
    await new Promise((resolve) => setTimeout(resolve, 150))
    Array.from(document.querySelectorAll<HTMLButtonElement>('button'))
      .find((el) => el.textContent?.trim() === 'Rename')
      ?.click()
    await new Promise((resolve) => setTimeout(resolve, 800))
    const now = document.querySelector('.session-card-title')?.textContent?.trim() ?? '?'
    pushToast(`"${was}" -> "${now}"`)
    await new Promise((resolve) => setTimeout(resolve, 200))
  })
  // A big text paste becomes a chip, not a wall of text and not an "empty
  // paste" error. Driven through a real paste event on the textarea.
  registerShotScreen('home-paste-text', async () => {
    setView('home')
    setPaletteOpen(false)
    await new Promise((resolve) => setTimeout(resolve, 500))
    const box = document.querySelector<HTMLTextAreaElement>('.home-composer textarea')
    if (!box) {
      pushToast('no composer textarea')
      return
    }
    box.focus()
    const data = new DataTransfer()
    data.setData(
      'text/plain',
      Array.from({ length: 120 }, (_, i) => `line ${i + 1} of a pasted log`).join('\n')
    )
    box.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true }))
    await new Promise((resolve) => setTimeout(resolve, 900))
    const chip = document.querySelector('.cr-attachment-chip-name')?.textContent?.trim()
    pushToast(`chip: "${chip ?? 'none'}" · composer holds ${box.value.length} chars`)
    await new Promise((resolve) => setTimeout(resolve, 200))
  })
  registerShotScreen('home-scrolled', async () => {
    setView('home')
    await new Promise((resolve) => setTimeout(resolve, 400))
    // Which element actually scrolls, rather than which one the stylesheet
    // says should — padding on the wrong element is invisible.
    const scrollers = Array.from(document.querySelectorAll('*'))
      .filter((el) => el.scrollHeight > el.clientHeight + 4)
      .map((el) => `${el.className || el.tagName}:${el.scrollHeight - el.clientHeight}`)
    pushToast(`Scrolling: ${scrollers.join(' | ').slice(0, 220)}`)
    const scroller = document.querySelector('.home-screen')
    if (!scroller) {
      pushToast('No home scroller')
      return
    }
    scroller.scrollTop = scroller.scrollHeight
    await new Promise((resolve) => setTimeout(resolve, 200))
    const cards = document.querySelectorAll('.session-card')
    const last = cards[cards.length - 1]
    const gap = last
      ? Math.round(scroller.getBoundingClientRect().bottom - last.getBoundingClientRect().bottom)
      : -1
    pushToast(`Gap below last card: ${gap}px`)
    await new Promise((resolve) => setTimeout(resolve, 200))
  })
  // Home with a project picked and New worktree selected — the branch box
  // only exists in that state.
  // Creates a session on a new worktree and reports whether the branch and
  // directory actually appeared. This is the path that failed with "branch
  // 'session/…' not found locally or on origin".
  // A sweep of the creation flows as a user drives them, through the
  // composer rather than the API behind it. Each check reports its own
  // toast, so the capture carries the whole run.
  // The starting-up state, caught in the window between the record existing
  // and discovery joining its pane. That window is exactly where "Not
  // running" used to be shown.
  // ⌘⏎ must start the session wherever focus is in the composer. Bound to
  // the prompt box alone, it stopped working the moment you touched the
  // branch field or the run-location switch.
  registerShotScreen('composer-cmd-enter', async () => {
    const results: string[] = []
    for (const spot of ['textarea', 'branch', 'switch']) {
      // The project page's composer: the branch field and the run-location
      // switch only exist once a project is chosen, and those are two of the
      // three places focus can be.
      await landOnProjectDetail(undefined)
      await new Promise((resolve) => setTimeout(resolve, 900))
      const box = document.querySelector<HTMLTextAreaElement>('.home-composer textarea')
      if (!box) {
        results.push(`${spot}: no composer`)
        continue
      }
      Array.from(document.querySelectorAll<HTMLButtonElement>('.cr-segmented__option'))
        .find((el) => /new worktree/i.test(el.textContent ?? ''))
        ?.click()
      await new Promise((resolve) => setTimeout(resolve, 200))
      Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set?.call(
        box,
        `cmd-enter from ${spot}`
      )
      box.dispatchEvent(new Event('input', { bubbles: true }))
      await new Promise((resolve) => setTimeout(resolve, 200))

      const target =
        spot === 'textarea'
          ? box
          : spot === 'branch'
            ? document.querySelector<HTMLElement>('.home-branch-input')
            : Array.from(
                document.querySelectorAll<HTMLButtonElement>('.cr-segmented__option')
              ).find((el) => /new worktree/i.test(el.textContent ?? ''))
      if (!target) {
        results.push(`${spot}: not found`)
        continue
      }
      target.focus()
      // A session either got made or it did not. The button's label is no
      // use as the observable: on success the app navigates to the new
      // session, so the composer — and its button — is gone either way.
      const before = (await listSessions()).length
      target.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', metaKey: true, bubbles: true })
      )
      await new Promise((resolve) => setTimeout(resolve, 4000))
      const after = (await listSessions()).length
      results.push(`${spot}: ${after > before ? 'started' : 'NOTHING HAPPENED'}`)
    }
    pushToast(results.join('  |  '))
    await new Promise((resolve) => setTimeout(resolve, 300))
  })
  registerShotScreen('session-starting', async () => {
    const list = projects.length > 0 ? projects : await listProjects()
    const project = list.find((p) => p.id !== 'general')
    if (!project) return pushToast('no project')
    const result = await createSession({
      creationId: crypto.randomUUID(),
      projectId: project.id,
      basedOn: 'new'
    })
    if (!result.ok || !result.record) return pushToast(`create failed: ${result.error}`)
    setView('sessions')
    await refreshSessions()
    setOpenSessionKey(`record:${result.record.id}`)
    // Deliberately short: discovery runs on a 2s poll, so waiting for it
    // would photograph the terminal instead of the state under test.
    await new Promise((resolve) => setTimeout(resolve, 500))
    const live = (await listSessions()).find((x) => x.record?.id === result.record?.id)
    pushToast(
      live
        ? `tmuxWindowId=${Boolean(live.record?.tmuxWindowId)} tmux=${Boolean(live.tmux)} alive=${live.alive} status=${live.status} reason=${live.record?.waitingReason ?? 'none'}`
        : 'no live session for the new record'
    )
    await new Promise((resolve) => setTimeout(resolve, 300))
  })
  registerShotScreen('flows-create', async () => {
    const say = (m: string): void => pushToast(m)
    const list = projects.length > 0 ? projects : await listProjects()
    const project = list.find((p) => p.id !== 'general')
    if (!project) return say('no project to create in')

    await landOnProjectDetail(undefined)
    await new Promise((resolve) => setTimeout(resolve, 900))

    const type = (text: string): boolean => {
      const box = document.querySelector<HTMLTextAreaElement>('.home-composer textarea')
      if (!box) return false
      Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set?.call(
        box,
        text
      )
      box.dispatchEvent(new Event('input', { bubbles: true }))
      return true
    }
    const fill = (sel: string, text: string): boolean => {
      const el = document.querySelector<HTMLInputElement>(sel)
      if (!el) return false
      Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set?.call(
        el,
        text
      )
      el.dispatchEvent(new Event('input', { bubbles: true }))
      return true
    }
    const pick = (label: RegExp): void => {
      Array.from(document.querySelectorAll<HTMLButtonElement>('.cr-segmented__option'))
        .find((el) => label.test(el.textContent ?? ''))
        ?.click()
    }
    const start = (): void => {
      Array.from(document.querySelectorAll<HTMLButtonElement>('button'))
        .find(
          (el) => !el.dataset.devContainerStart && /^Start in/.test(el.textContent?.trim() ?? '')
        )
        ?.click()
    }
    const countBefore = (await listSessions()).length

    // 1. Worktree session with a branch name of our own.
    const named = `sweep/${Date.now().toString(36)}`
    if (!type('sweep: worktree with a named branch')) return say('no composer on the project page')
    pick(/new worktree/i)
    await new Promise((resolve) => setTimeout(resolve, 200))
    if (!fill('.home-branch-input', named)) say('no branch field in worktree mode')
    await new Promise((resolve) => setTimeout(resolve, 200))
    start()
    await new Promise((resolve) => setTimeout(resolve, 6000))
    const after1 = await listSessions()
    const made = after1.find((x) => x.record?.branch === named)
    say(`named worktree: ${made ? `ok on ${made.record?.branch}` : 'NOT CREATED'}`)

    // 2. The same branch name again — must fail cleanly, not half-create.
    await landOnProjectDetail(undefined)
    await new Promise((resolve) => setTimeout(resolve, 900))
    type('sweep: duplicate branch name')
    pick(/new worktree/i)
    await new Promise((resolve) => setTimeout(resolve, 200))
    fill('.home-branch-input', named)
    await new Promise((resolve) => setTimeout(resolve, 200))
    start()
    await new Promise((resolve) => setTimeout(resolve, 6000))
    const err = document.querySelector('.home-composer-error')?.textContent?.trim()
    const after2 = await listSessions()
    say(`duplicate branch (${after2.length - after1.length} new): ${err ?? 'NO ERROR SHOWN'}`)

    // 3. This-checkout session.
    await landOnProjectDetail(undefined)
    await new Promise((resolve) => setTimeout(resolve, 900))
    type('sweep: investigate in the checkout')
    pick(/this checkout/i)
    await new Promise((resolve) => setTimeout(resolve, 200))
    start()
    await new Promise((resolve) => setTimeout(resolve, 6000))
    const after3 = await listSessions()
    say(
      `checkout session: ${after3.length - after2.length} new (total ${after3.length - countBefore} this run)`
    )
    await refreshSessions()
    await new Promise((resolve) => setTimeout(resolve, 400))
  })
  // Resume and delete, driven from the UI. Delete is the destructive one,
  // so it is checked against the filesystem afterwards, not just the list.
  registerShotScreen('flows-lifecycle', async () => {
    const results: string[] = []
    const say = (m: string): void => {
      results.push(m)
    }
    await landOnProjectDetail(undefined)
    await new Promise((resolve) => setTimeout(resolve, 900))
    const scroller = document.querySelector('.project-detail')
    scroller?.scrollTo(0, scroller.scrollHeight)
    await new Promise((resolve) => setTimeout(resolve, 400))

    // Resume, from History's Done tab.
    const tab = (label: RegExp): void => {
      Array.from(document.querySelectorAll<HTMLButtonElement>('.cr-segmented__option'))
        .find((el) => label.test(el.textContent?.trim() ?? ''))
        ?.click()
    }
    tab(/^Done/)
    await new Promise((resolve) => setTimeout(resolve, 400))
    const resume = Array.from(document.querySelectorAll<HTMLButtonElement>('button')).find(
      (el) => el.textContent?.trim() === 'Resume'
    )
    if (!resume) {
      say('resume: no Resume button under Done')
    } else {
      resume.click()
      await new Promise((resolve) => setTimeout(resolve, 25000))
      tab(/^Done/)
      await new Promise((resolve) => setTimeout(resolve, 300))
      const counts = Array.from(document.querySelectorAll('.cr-segmented__option'))
        .map((el) => el.textContent?.trim() ?? '')
        .filter((t) => /^(Active|Done|Ended)/.test(t))
        .join(' · ')
      say(`resume: ${counts}`)
    }

    // Delete, from a card menu on the Active board.
    scroller?.scrollTo(0, 0)
    await new Promise((resolve) => setTimeout(resolve, 400))
    const card = document.querySelector('.session-card')
    const title = card?.querySelector('.session-card-title')?.textContent?.trim() ?? '?'
    card?.querySelector<HTMLButtonElement>('.cr-icon-button')?.click()
    await new Promise((resolve) => setTimeout(resolve, 250))
    Array.from(document.querySelectorAll<HTMLButtonElement>('.cr-popover-item'))
      .find((el) => /^Delete/.test(el.textContent?.trim() ?? ''))
      ?.click()
    await new Promise((resolve) => setTimeout(resolve, 600))
    // The fixture's worktrees carry uncommitted changes on purpose, so the
    // dialog refuses until this is ticked. That refusal is the guard working;
    // tick it so the destructive path itself gets exercised.
    const discard = Array.from(
      document.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')
    ).find((el) => /discard/i.test(el.closest('label')?.textContent ?? ''))
    if (discard && !discard.checked) discard.click()
    await new Promise((resolve) => setTimeout(resolve, 300))
    const confirm = Array.from(document.querySelectorAll<HTMLButtonElement>('button')).find((el) =>
      /^Confirm delete$/.test(el.textContent?.trim() ?? '')
    )
    if (!confirm) {
      say('delete: no confirm button in the dialog')
    } else {
      confirm.click()
      await new Promise((resolve) => setTimeout(resolve, 5000))
      // A deleted record is kept on purpose, so the check is where it
      // lands, not whether it survived: Ended, never Done.
      const rec = (await listSessions()).find((x) => x.record?.title === title)?.record
      say(`delete "${title}": ${rec ? `kept, deletedAt=${Boolean(rec.deletedAt)}` : 'record gone'}`)
    }
    await refreshSessions()
    // Where a deleted session lands, and that it is not offered a Resume it
    // could only fail at.
    scroller?.scrollTo(0, scroller.scrollHeight)
    await new Promise((resolve) => setTimeout(resolve, 500))
    tab(/^Ended/)
    await new Promise((resolve) => setTimeout(resolve, 400))
    const rows = Array.from(document.querySelectorAll('.history-row, .cr-history-row'))
    const endedText = document.querySelector('.history-list, .cr-history-list')?.textContent ?? ''
    say(
      `ended tab: has "${title}" = ${endedText.includes(title)}, resume offered = ${/Resume/.test(endedText)} (${rows.length} rows)`
    )
    pushToast(results.join('  |  '))
    await new Promise((resolve) => setTimeout(resolve, 400))
  })
  registerShotScreen('create-worktree-session', async () => {
    const list = projects.length > 0 ? projects : await listProjects()
    const project = list.find((p) => p.id !== 'general')
    if (!project) {
      pushToast('No project to create in')
      return
    }
    const result = await createSession({
      creationId: crypto.randomUUID(),
      projectId: project.id,
      basedOn: 'new',
      prompt: undefined
    })
    pushToast(
      result.ok
        ? `Created on ${result.record?.branch ?? '?'} at ${result.record?.worktreePath ?? '?'}`
        : `Failed: ${result.error}`
    )
    await new Promise((resolve) => setTimeout(resolve, 300))
  })
  registerShotScreen('home-worktree', async () => {
    setView('home')
    await new Promise((resolve) => setTimeout(resolve, 400))
    document.querySelector<HTMLButtonElement>('.home-add-project-pill')?.click()
    await new Promise((resolve) => setTimeout(resolve, 150))
    document.querySelector<HTMLButtonElement>('.home-composer-popover-item')?.click()
    await new Promise((resolve) => setTimeout(resolve, 200))
    const segs = (): HTMLButtonElement[] =>
      Array.from(document.querySelectorAll<HTMLButtonElement>('.cr-segmented__option'))
    const worktreeX = (): number =>
      Math.round(
        segs()
          .find((el) => /new worktree/i.test(el.textContent ?? ''))
          ?.getBoundingClientRect().left ?? -1
      )
    // The switch must not move when you use it. This row is centred, so a
    // branch field that appears in one mode and not the other used to shift
    // both options ~114px sideways: the one you just clicked slid out from
    // under the pointer. Reported rather than eyeballed, because eyeballing
    // a screenshot is exactly what missed it.
    // Toggle to "This checkout" and back: the composer already opens in
    // worktree mode, so clicking "New worktree" is a no-op that moves
    // nothing and measures nothing.
    const before = worktreeX()
    segs()
      .find((el) => /this checkout/i.test(el.textContent ?? ''))
      ?.click()
    await new Promise((resolve) => setTimeout(resolve, 250))
    const during = worktreeX()
    segs()
      .find((el) => /new worktree/i.test(el.textContent ?? ''))
      ?.click()
    await new Promise((resolve) => setTimeout(resolve, 250))
    pushToast(`"New worktree" left: ${before} -> ${during} -> ${worktreeX()}`)
    await new Promise((resolve) => setTimeout(resolve, 200))
  })
  // Marking a session done has to move its row out of History's Active tab
  // then and there. The list is loaded once per project, so a refresh that
  // reloads live sessions instead of records leaves the row sitting exactly
  // where it was — which is what was reported.
  registerShotScreen('history-mark-done', async () => {
    await landOnProjectDetail(undefined)
    await new Promise((resolve) => setTimeout(resolve, 600))
    const scroller = document.querySelector('.project-detail')
    scroller?.scrollTo(0, scroller.scrollHeight)
    await new Promise((resolve) => setTimeout(resolve, 300))
    const counts = (): string =>
      Array.from(document.querySelectorAll('.cr-segmented__option'))
        .map((el) => el.textContent?.trim() ?? '')
        .filter((t) => /^(Active|Done|Ended)/.test(t))
        .join(' · ')
    const before = counts()
    const markDone = Array.from(document.querySelectorAll<HTMLButtonElement>('button')).find(
      (el) => el.textContent?.trim() === 'Mark done'
    )
    if (!markDone) {
      pushToast('no "Mark done" button in History')
      return
    }
    markDone.click()
    await new Promise((resolve) => setTimeout(resolve, 800))
    pushToast(`${before}  ->  ${counts()}`)
    await new Promise((resolve) => setTimeout(resolve, 200))
  })
  registerShotScreen('history-done', async () => {
    await landOnProjectDetail(undefined)
    await new Promise((resolve) => setTimeout(resolve, 500))
    const scroller = document.querySelector('.project-detail')
    scroller?.scrollTo(0, scroller.scrollHeight)
    await new Promise((resolve) => setTimeout(resolve, 200))
    const tabs = Array.from(document.querySelectorAll<HTMLButtonElement>('.cr-segmented__option'))
    const doneTab = tabs.find((el) => /^done/i.test(el.textContent?.trim() ?? ''))
    doneTab?.click()
    // Says so rather than photographing whichever tab was already selected,
    // which is what the old /archived/ match quietly started doing the
    // moment the tab was renamed.
    if (!doneTab) console.error('dev-shot: no "Done" tab to click')
    await new Promise((resolve) => setTimeout(resolve, 250))
    scroller?.scrollTo(0, scroller.scrollHeight)
    await new Promise((resolve) => setTimeout(resolve, 200))
  })
  registerShotScreen('project-scrolled', async () => {
    await landOnProjectDetail(undefined)
    await new Promise((resolve) => setTimeout(resolve, 500))
    const scroller = document.querySelector('.project-detail')
    if (!scroller) {
      pushToast('No project scroller')
      return
    }
    scroller.scrollTop = scroller.scrollHeight
    await new Promise((resolve) => setTimeout(resolve, 200))
    const last = scroller.lastElementChild
    const gap = last
      ? Math.round(scroller.getBoundingClientRect().bottom - last.getBoundingClientRect().bottom)
      : -1
    pushToast(`Gap below last section: ${gap}px`)
    await new Promise((resolve) => setTimeout(resolve, 200))
  })
  registerShotScreen('open-from-project', async () => {
    await landOnProjectDetail(undefined)
    await new Promise((resolve) => setTimeout(resolve, 400))
    document.querySelector<HTMLButtonElement>('.session-card')?.click()
    await new Promise((resolve) => setTimeout(resolve, 400))
  })
  registerShotScreen('confirm-remove-project', async () => {
    setView('sessions')
    setPaletteOpen(false)
    await new Promise((resolve) => setTimeout(resolve, 300))
    document.querySelector<HTMLButtonElement>('.overflow-menu-button')?.click()
    await new Promise((resolve) => setTimeout(resolve, 150))
    const items = Array.from(document.querySelectorAll<HTMLButtonElement>('.overflow-menu-item'))
    items.find((el) => /remove/i.test(el.textContent ?? ''))?.click()
    await new Promise((resolve) => setTimeout(resolve, 200))
  })
  registerShotScreen('session-menu', async () => {
    await landOnProjectDetail(undefined)
    await new Promise((resolve) => setTimeout(resolve, 400))
    document.querySelector<HTMLButtonElement>('.session-card .overflow-menu-button')?.click()
    await new Promise((resolve) => setTimeout(resolve, 300))
  })
  registerShotScreen('confirm-dialog', async () => {
    await landOnProjectDetail(undefined)
    await new Promise((resolve) => setTimeout(resolve, 400))
    document.querySelector<HTMLButtonElement>('.session-card .overflow-menu-button')?.click()
    await new Promise((resolve) => setTimeout(resolve, 150))
    const items = Array.from(document.querySelectorAll<HTMLButtonElement>('.cr-popover-item'))
    items.find((el) => /delete/i.test(el.textContent ?? ''))?.click()
    await new Promise((resolve) => setTimeout(resolve, 200))
  })
  registerShotScreen('session-detail-resumable', async () => {
    setView('sessions')
    setPaletteOpen(false)
    const list = sessions.length > 0 ? sessions : await listSessions()
    const resumable = list.find((s) => s.record?.id === 'fixture-rec-resumable')
    setOpenSessionKey(resumable?.key ?? list[0]?.key ?? null)
  })
  // Plan 4 Part 10 verification — expanded terminal, same screen, plus a
  // synthetic ⌘⏎ (SessionDetail's own maximize shortcut) so the shot
  // harness can capture the expanded state without a private test rig.
  registerShotScreen('session-detail-maximized', async () => {
    setView('sessions')
    setPaletteOpen(false)
    const list = sessions.length > 0 ? sessions : await listSessions()
    setOpenSessionKey(list[0]?.key ?? null)
    await new Promise((resolve) => setTimeout(resolve, 300))
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', metaKey: true }))
  })
  // Verification shots for plan 4 Part 7.2/7.4 — these two panels are
  // collapsed/closed by default, so land on the screen, wait a tick for
  // the first render, then simulate the same click a person would make to
  // open them, rather than adding a private "start open" test-only prop.
  registerShotScreen('project-detail-worktree-settings', async () => {
    setView('projects')
    setOpenSessionKey(null)
    setPaletteOpen(false)
    setShotProjectTab(undefined)
    setShotHistoryTab(undefined)
    const list = projects.length > 0 ? projects : await listProjects()
    setOpenProjectId(list[0]?.id ?? null)
    await new Promise((resolve) => setTimeout(resolve, 300))
    // Matched on the visible label, which CSS uppercases — so match it
    // case-insensitively rather than on a shape the DOM never had.
    const toggle = Array.from(
      document.querySelectorAll<HTMLButtonElement>('.cr-disclosure-header')
    ).find((el) => /worktree settings/i.test(el.textContent ?? ''))
    toggle?.click()
    await new Promise((resolve) => setTimeout(resolve, 400))
    document.querySelector('.cr-worktree-preview')?.scrollIntoView({ block: 'center' })
  })
  registerShotScreen('project-detail-worktree-overlay', async () => {
    setView('projects')
    setOpenSessionKey(null)
    setPaletteOpen(false)
    setShotProjectTab(undefined)
    setShotHistoryTab(undefined)
    const list = projects.length > 0 ? projects : await listProjects()
    setOpenProjectId(list[0]?.id ?? null)
    await new Promise((resolve) => setTimeout(resolve, 300))
    Array.from(document.querySelectorAll<HTMLButtonElement>('.cr-disclosure-header'))
      .find((el) => /^\s*worktrees/i.test(el.textContent ?? ''))
      ?.click()
    await new Promise((resolve) => setTimeout(resolve, 800))
    Array.from(document.querySelectorAll<HTMLElement>('.cr-worktree-card--clickable'))
      .find((c) => /fixture\/working/.test(c.textContent ?? ''))
      ?.querySelector<HTMLElement>('.cr-worktree-card-path')
      ?.click()
    await new Promise((resolve) => setTimeout(resolve, 1200))
  })
  registerShotScreen('project-detail-history', async () => {
    setView('projects')
    setOpenSessionKey(null)
    setPaletteOpen(false)
    setShotProjectTab(undefined)
    setShotHistoryTab(undefined)
    const list = projects.length > 0 ? projects : await listProjects()
    setOpenProjectId(list[0]?.id ?? null)
    await new Promise((resolve) => setTimeout(resolve, 900))
    document.querySelector('.history-bar')?.scrollIntoView({ block: 'start' })
  })
  registerShotScreen('project-detail-worktrees', async () => {
    setView('projects')
    setOpenSessionKey(null)
    setPaletteOpen(false)
    setShotProjectTab(undefined)
    setShotHistoryTab(undefined)
    const list = projects.length > 0 ? projects : await listProjects()
    setOpenProjectId(list[0]?.id ?? null)
    await new Promise((resolve) => setTimeout(resolve, 300))
    const toggle = Array.from(
      document.querySelectorAll<HTMLButtonElement>('.cr-disclosure-header')
    ).find((el) => /^\s*worktrees/i.test(el.textContent ?? ''))
    toggle?.click()
    await new Promise((resolve) => setTimeout(resolve, 600))
    toggle?.scrollIntoView({ block: 'start' })
  })
  // The branch view with its pull request card: the ready session's PR has a
  // failed check, so the card shows its log and "Ask Claude to fix".
  registerShotScreen('branch-pr-card', async () => {
    await landOnProjectDetail('git')
    for (let i = 0; i < 60 && !document.querySelector('[data-session-branch]'); i++) {
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
    document.querySelector<HTMLElement>('[data-session-branch="fixture/ready"]')?.click()
    for (let i = 0; i < 60 && !document.querySelector('[data-pr-check]'); i++) {
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
    document.querySelector<HTMLElement>('[data-pr-check="failed"] button')?.click()
    await new Promise((resolve) => setTimeout(resolve, 900))
  })
  // The same PR as a chip in the session's header, opened into the card.
  registerShotScreen('session-pr-chip', async () => {
    setView('sessions')
    setPaletteOpen(false)
    const list = sessions.length > 0 ? sessions : await listSessions()
    setOpenSessionKey(list.find((s) => s.record?.id === 'fixture-rec-ready')?.key ?? null)
    const chip = (): HTMLElement | null =>
      document.querySelector<HTMLElement>('[data-pr-header-chip] button')
    for (let i = 0; i < 60 && !chip(); i++) await new Promise((r) => setTimeout(r, 100))
    chip()?.click()
    await new Promise((r) => setTimeout(r, 1200))
  })
  registerShotScreen('session-detail-context-window', async () => {
    setView('sessions')
    setPaletteOpen(false)
    const list = sessions.length > 0 ? sessions : await listSessions()
    setOpenSessionKey(list[0]?.key ?? null)
    await new Promise((resolve) => setTimeout(resolve, 600))
    document.querySelector<HTMLButtonElement>('button[aria-label="More actions"]')?.click()
    await new Promise((resolve) => setTimeout(resolve, 150))
    Array.from(
      document.querySelectorAll<HTMLButtonElement>('.session-detail-menu [role="menuitem"]')
    )
      .find((b) => b.textContent?.trim() === 'Token usage')
      ?.click()
  })
  // Shots for the add-rule and new-skill bars and the keyboard help, so
  // each can be looked at in the real app.
  registerShotScreen('add-rule-dialog', async () => {
    await landOnProjectDetail('rules')
    await new Promise((resolve) => setTimeout(resolve, 300))
    document.querySelector<HTMLButtonElement>('[data-rules-add]')?.click()
  })
  registerShotScreen('new-skill-dialog', async () => {
    await landOnProjectDetail('skills')
    await new Promise((resolve) => setTimeout(resolve, 300))
    document.querySelector<HTMLButtonElement>('.skills-tab-new-button')?.click()
  })
  registerShotScreen('keyboard-help', () => {
    setView('sessions')
    setOpenSessionKey(null)
    setPaletteOpen(false)
    setKeyboardHelpOpen(true)
  })
  registerShotScreen('setup', () => {
    setView('sessions')
    setOpenSessionKey(null)
    setPaletteOpen(false)
    setSetupOpen(true)
  })
  // The terminal-tile grid, in each of its layouts. The layout is remembered
  // in localStorage, so the shot sets it before the grid mounts.
  for (const layout of ['urgency', 'activity'] as const) {
    registerShotScreen(layout === 'urgency' ? 'grid' : 'grid-activity', async () => {
      localStorage.setItem('grid-layout', JSON.stringify(layout))
      setView('sessions')
      setOpenSessionKey(null)
      setGridView(false)
      setPaletteOpen(false)
      await new Promise((r) => setTimeout(r, 100))
      setGridView(true)
      await new Promise((r) => setTimeout(r, 1500))
    })
  }
  registerShotScreen('gallery', () => {
    setView('gallery')
    setPaletteOpen(false)
  })
  registerShotScreen('settings', () => {
    setView('settings')
    setPaletteOpen(false)
  })
  // One Settings section per shot.
  for (const section of [
    'home',
    'views',
    'sessions',
    'editor',
    'containers',
    'appearance',
    'terminal',
    'chat',
    'chief',
    'prompts',
    'hooks',
    'health'
  ]) {
    registerShotScreen(`settings-${section}`, () => {
      openSettingsAt(section)
      setView('settings')
      setPaletteOpen(false)
    })
  }
  // Appearance with the theme picker open.
  registerShotScreen('settings-themes', async () => {
    openSettingsAt('appearance')
    setView('settings')
    setPaletteOpen(false)
    await new Promise((r) => setTimeout(r, 300))
    const toggle = document.querySelector<HTMLElement>('.settings-page .cr-disclosure-header')
    if (toggle?.getAttribute('aria-expanded') !== 'true') toggle?.click()
    await new Promise((r) => setTimeout(r, 300))
  })
  // Each moving-scene layer, behind the Chat page's preview, as an
  // unsaved draft theme (Backdrop.tsx).
  for (const kind of ['blobs', 'gradient', 'stars', 'snow', 'rain', 'waves', 'grid'] as const) {
    registerShotScreen(`theme-scene-${kind}`, async () => {
      openSettingsAt('chat')
      const base = getTheme(theme.themeId)
      theme.previewDraftTheme({
        id: 'custom-shot',
        name: 'Shot',
        isDark: base.isDark,
        bg: base.bg,
        surface: base.surface,
        text: base.text,
        accent: base.accent,
        basedOn: base.id,
        backdropDim: 0.35,
        backdropMotion: false,
        scene: {
          layers: [
            {
              kind,
              colours: [base.accent, base.status.working, base.status.done],
              seconds: 20,
              amount: kind === 'blobs' ? 4 : kind === 'waves' ? 3 : 6,
              opacity: 0.9,
              angle: kind === 'rain' ? 14 : 120
            }
          ]
        }
      })
      setView('settings')
      setPaletteOpen(false)
      await new Promise((r) => setTimeout(r, 400))
      document.querySelector('[data-chat-appearance]')?.scrollIntoView({ block: 'start' })
      await new Promise((r) => setTimeout(r, 300))
    })
  }
  registerShotScreen('command-palette', () => {
    setView('sessions')
    setOpenSessionKey(null)
    setPaletteOpen(true)
  })
  // The palette with a query, its filters and the preview of the first result.
  const typeInPalette = async (text: string): Promise<HTMLInputElement | null> => {
    const input = document.querySelector<HTMLInputElement>('.command-palette-input')
    if (input) {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, text)
      input.dispatchEvent(new Event('input', { bubbles: true }))
    }
    return input
  }
  registerShotScreen('palette-preview', async () => {
    setView('sessions')
    setOpenSessionKey(null)
    setPaletteOpen(true)
    await new Promise((r) => setTimeout(r, 400))
    await typeInPalette('session')
    await new Promise((r) => setTimeout(r, 1500))
  })
  // A question to the chief, answered inline.
  registerShotScreen('palette-ask', async () => {
    setView('sessions')
    setOpenSessionKey(null)
    setPaletteOpen(true)
    await new Promise((r) => setTimeout(r, 400))
    const input = await typeInPalette('which sessions need me?')
    await new Promise((r) => setTimeout(r, 400))
    input?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    await new Promise((r) => setTimeout(r, 2500))
  })
  // The palette with a word typed that two messages of the Waiting session hold.
  registerShotScreen('message-search', async () => {
    setView('sessions')
    setOpenSessionKey(null)
    setPaletteOpen(true)
    await new Promise((r) => setTimeout(r, 400))
    const input = document.querySelector<HTMLInputElement>('.command-palette-input')
    if (input) {
      // React tracks the value itself, so set it the way the browser does.
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(
        input,
        'worktrees'
      )
      input.dispatchEvent(new Event('input', { bubbles: true }))
    }
    await new Promise((r) => setTimeout(r, 1200))
  })
  // Route through the theme controller (not a raw DOM attribute write) so
  // it doesn't race with ThemeProvider's own settings-driven effect.
  initShotListener((themeId) => theme.setTheme(themeId))
}
