// Dev-only page checks, run by `npm run gate` alongside the tab checks: each
// screen that has grown behaviour gets driven with real input and asserted
// on, one PASS/FAIL line per behaviour. Uses the fixture sessions and the
// CR_JIRA_FIXTURE sample issues. Only ever registered as a shot screen.
//
// The checks live in pages/, one file per area. This file builds the shared
// helpers, lists the sections in the order they run, and runs them.

import { trackPointer } from './failureSnapshot'
import { createHarness } from './pages/harness'
import {
  $,
  api,
  key,
  log,
  settle,
  until,
  type PagesCheckContext,
  type Section
} from './pages/helpers'
import { artifactPinning, artifacts } from './pages/artifacts'
import { backlog } from './pages/backlog'
import { branchSwitcher } from './pages/branchSwitcher'
import {
  chatDroppedImage,
  chatView,
  messageSearch,
  savedMessages,
  unsentMessages
} from './pages/chat'
import { titleBarLayout } from './pages/titleBarLayout'
import { buttonScaleScreens } from './pages/buttonScaleScreens'
import { chiefReplies } from './pages/chiefReplies'
import { chiefOneCard } from './pages/chiefOneCard'
import { queue } from './pages/queue'
import { eventLog } from './pages/eventLog'
import { eventLogRunner } from './pages/eventLogRunner'
import { chiefAsks } from './pages/chiefAsks'
import { chiefBatch } from './pages/chiefBatch'
import { chiefPlanKinds } from './pages/chiefPlanKinds'
import { chiefFreshStart, chiefSidebar } from './pages/chiefSidebar'
import { reviewSheet } from './pages/reviewSheet'
import { chief, chiefProposals, sessionCoordinator } from './pages/chief'
import {
  composerTabGroup,
  droppingScreenshot,
  homeBranches,
  resumeFromNewSessionBox
} from './pages/composer'
import { completingCycle, currentCycleCompletes, emptyDuplicateCycle } from './pages/cycles'
import { dbtLineage } from './pages/dbt'
import {
  gitTab,
  gitTabActions,
  gitTabCleanUp,
  prOtherRepo,
  pullRequestCard,
  seeChanges
} from './pages/git'
import { home, homeFlourishes, homeLayouts, homeLeftovers } from './pages/home'
import { inbox } from './pages/inbox'
import { claudeCodeTheme, screenCrashes } from './pages/misc'
import { promptSnippets, sessionNotes } from './pages/notes'
import { orbit } from './pages/orbit'
import { paletteAndTitleBar, paletteSearch, shortcutHints, titleBarTooltips } from './pages/palette'
import { filesFind, rulesTab, skillsTab } from './pages/projectTabs'
import { projectOverview, projectSidebar, projectsTidy, reviewQueue } from './pages/projects'
import { buttonScale } from './pages/buttonScale'
import { sessionHeader } from './pages/session'
import {
  inlineRenameAndArchive,
  renameSuggestions,
  sessionsFlourishes,
  sessionsGrid,
  sessionsList,
  statusDots,
  switchingScreens
} from './pages/sessions'
import { devContainers, editorAndSetup, settings } from './pages/settings'
import { sidebarOpenTabs } from './pages/sidebar'
import { sidebarConsistency } from './pages/sidebarConsistency'
import { scrollingFullScreenAgent, terminalFocusRing, terminalSettings } from './pages/terminal'
import { ticketViews } from './pages/ticketViews'
import { ticketBarFilter, ticketPanelFields, ticketSidebar } from './pages/tickets'

export type { PagesCheckContext } from './pages/helpers'

/** Closes whatever the last section left open and puts the window back as it started. */
async function resetBetweenSections(ctx: PagesCheckContext): Promise<void> {
  for (let i = 0; i < 4; i++) {
    const open =
      $('.command-palette-backdrop') ||
      $('[role="dialog"]:not([data-chief-panel="docked"])') ||
      $('[role="menu"]') ||
      $('[role="listbox"]')
    if (!open) break
    await key('Escape')
  }
  await api.invoke('dev:window-size', null)
  await ctx.goTo('home')
  // The frame sidebar, if an earlier section folded it away.
  if ($('.sidebar-column--hidden')) {
    await ctx.goTo('sessions')
    await key('b', ['meta'])
    await until(() => !$('.sidebar-column--hidden'), 2000)
    await ctx.goTo('home')
  }
  await settle()
}

export async function runPagesCheck(ctx: PagesCheckContext): Promise<void> {
  trackPointer()

  // Focus and blur events only fire in the frontmost window; a run behind
  // another app used to "fail" whatever relied on them.
  await api.invoke('dev:window', 'restore')

  // Session ↔ ticket links persist on disk; a run cut short leaves its own
  // behind. Start clean.
  {
    const links = await api.invoke<Record<string, string>>('jira:links')
    for (const id of Object.keys(links)) await api.invoke('jira:link', id, null)
  }

  const h = createHarness(ctx)
  const { check } = h

  // The order here is the order they run, and the names are what the gate's
  // PAGE_SHARDS, PAGE_SERIAL and --grep match. Don't rename or reorder.
  const sections: Section[] = [
    backlog(h),
    droppingScreenshot(h),
    home(h),
    homeLayouts(h),
    homeLeftovers(h),
    homeBranches(h),
    sessionsList(h),
    buttonScale(h),
    settings(h),
    editorAndSetup(h),
    devContainers(h),
    switchingScreens(h),
    artifacts(h),
    artifactPinning(h),
    chatView(h),
    chatDroppedImage(h),
    scrollingFullScreenAgent(h),
    savedMessages(h),
    unsentMessages(h),
    messageSearch(h),
    terminalSettings(h),
    sessionHeader(h),
    projectsTidy(h),
    projectOverview(h),
    rulesTab(h),
    skillsTab(h),
    filesFind(h),
    gitTab(h),
    gitTabCleanUp(h),
    gitTabActions(h),
    branchSwitcher(h),
    projectSidebar(h),
    reviewQueue(h),
    sessionCoordinator(h),
    seeChanges(h),
    prOtherRepo(h),
    renameSuggestions(h),
    pullRequestCard(h),
    sessionsFlourishes(h),
    sessionsGrid(h),
    sidebarOpenTabs(h),
    sidebarConsistency(h),
    homeFlourishes(h),
    orbit(h),
    composerTabGroup(h),
    screenCrashes(h),
    terminalFocusRing(h),
    paletteSearch(h),
    paletteAndTitleBar(h),
    shortcutHints(h),
    titleBarTooltips(h),
    titleBarLayout(h),
    buttonScaleScreens(h),
    claudeCodeTheme(h),
    inbox(h),
    currentCycleCompletes(h),
    emptyDuplicateCycle(h),
    chief(h),
    chiefProposals(h),
    chiefSidebar(h),
    reviewSheet(h),
    chiefOneCard(h),
    queue(h),
    chiefAsks(h),
    chiefBatch(h),
    eventLog(h),
    eventLogRunner(h),
    chiefFreshStart(h),
    chiefReplies(h),
    chiefPlanKinds(h),
    completingCycle(h),
    ticketBarFilter(h),
    statusDots(h),
    resumeFromNewSessionBox(h),
    dbtLineage(h),
    ticketSidebar(h),
    ticketPanelFields(h),
    ticketViews(h),
    sessionNotes(h),
    promptSnippets(h),
    inlineRenameAndArchive(h)
  ]

  // CR_PAGES_SECTIONS (the gate's --grep): comma-separated, each matched as a
  // case-insensitive part of a section name. Unset or empty runs every section.
  // Sections always run in the order they're listed above.
  const filter = (await api.invoke<string>('dev:pages-sections')) ?? ''
  const wanted = filter
    .split(',')
    .map((w) => w.trim().toLowerCase())
    .filter(Boolean)
  const picked = sections.filter(
    (s) => wanted.length === 0 || wanted.some((w) => s.name.toLowerCase().includes(w))
  )
  if (picked.length === 0)
    await check(
      'the section filter matches at least one section',
      false,
      `"${filter}" matches none of: ${sections.map((s) => s.name).join('; ')}`
    )
  const times: string[] = []
  for (const section of picked) {
    const t0 = Date.now()
    await resetBetweenSections(ctx)
    await section.run()
    times.push(`${section.name} ${Math.round((Date.now() - t0) / 1000)}s`)
  }
  await log(`SECTIONS ran: ${picked.map((s) => s.name).join(', ') || 'none'}`)
  await log(`SECTIONS times: ${times.join('; ') || 'none'}`)

  const { passed, failed } = h.counts()
  await log(`SUMMARY ${passed} passed, ${failed} failed`)
}
