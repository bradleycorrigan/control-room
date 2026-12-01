// What a new worktree does, in the order src/main/engine/sessions.ts does it:
// fetch, branch, sparse checkout, ignored files, then `<setup> && <agent>` in
// the pane. A pure function so the settings screen can show it live and a
// node-only check can pin the order.

export interface WorktreeStepInput {
  fetchBeforeCreate: boolean
  baseBranch: string
  /** One folder per line or comma, as typed. */
  sparseDirectories: string
  ignoredFilesMode: 'symlink' | 'copy' | 'none'
  setupCommand: string
}

export interface WorktreeStep {
  /** Which rule made it, so a check can find it. */
  kind: 'fetch' | 'branch' | 'sparse' | 'ignored' | 'setup' | 'agent'
  label: string
  /** Full text when the label is cut short. */
  title?: string
}

const SETUP_MAX = 28

export function buildWorktreeSteps(input: WorktreeStepInput): WorktreeStep[] {
  const steps: WorktreeStep[] = []
  if (input.fetchBeforeCreate) steps.push({ kind: 'fetch', label: 'git fetch' })
  const base = input.baseBranch.trim()
  steps.push({
    kind: 'branch',
    label: base ? `branch from ${base}` : "branch from the remote's default branch"
  })
  const folders = input.sparseDirectories
    .split(/[\n,]/)
    .map((d) => d.trim())
    .filter(Boolean).length
  if (folders > 0) {
    steps.push({
      kind: 'sparse',
      label: `check out ${folders} folder${folders === 1 ? '' : 's'}`
    })
  }
  if (input.ignoredFilesMode === 'symlink') {
    steps.push({ kind: 'ignored', label: 'link ignored files' })
  } else if (input.ignoredFilesMode === 'copy') {
    steps.push({ kind: 'ignored', label: 'copy ignored files' })
  }
  const setup = input.setupCommand.trim()
  if (setup) {
    const long = setup.length > SETUP_MAX
    steps.push({
      kind: 'setup',
      label: long ? `${setup.slice(0, SETUP_MAX - 1)}…` : setup,
      title: long ? setup : undefined
    })
  }
  steps.push({ kind: 'agent', label: 'claude' })
  return steps
}
