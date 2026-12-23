// dbt lineage pieces shared by the side panel, the chat's hover card and the
// full-screen graph: a model's row, the model picker, and the run bar. One
// component per idea, so the three places can't drift apart.

import { isShortcutMod } from '../keyboard'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { DbtJob, DbtModelState, DbtNode } from '../api-dbt'
import type { DbtSession } from '../state/useDbt'
import {
  DEPTHS,
  SELECTORS,
  adjacency,
  changedModels,
  deeper,
  fillRunCommand,
  levelsAway,
  neighbourhood,
  selectorFor,
  toRunTemplate,
  toDepth,
  type Selector
} from '../lib/dbtGraph'
import { Button, IconButton, Input, Popover, SegmentedControl } from './primitives'
import PaneOutput from './PaneOutput'
import { shownRun, type DbtUi } from './dbtUi'
import './dbt-lineage.css'

const STATE_WORD: Record<DbtModelState, string> = {
  running: 'Running',
  passed: 'Passed',
  failed: 'Failed',
  skipped: 'Skipped'
}

/** "M" changed or "A" new on the branch, with its meaning on hover. */
export function ChangeTag({ change }: { change: DbtNode['change'] }): React.JSX.Element {
  if (!change) return <span className="dbt-tag dbt-tag--none" aria-hidden="true" />
  return (
    <span
      className={`dbt-tag dbt-tag--${change}`}
      title={change === 'added' ? 'New on this branch' : 'Changed on this branch'}
    >
      {change === 'added' ? 'A' : 'M'}
    </span>
  )
}

/** A model's last run state, as a dot and a word. */
export function RunState({
  state
}: {
  state: DbtModelState | undefined
}): React.JSX.Element | null {
  if (!state) return null
  return (
    <span className={`dbt-state dbt-state--${state}`}>
      <span className="dbt-state-dot" aria-hidden="true" />
      {STATE_WORD[state]}
    </span>
  )
}

const KIND_WORD: Record<DbtNode['kind'], string> = {
  model: 'MDL',
  source: 'SRC',
  seed: 'SEED',
  snapshot: 'SNAP',
  package: 'PKG'
}

export function KindTile({ kind }: { kind: DbtNode['kind'] }): React.JSX.Element {
  return (
    <span
      className={`dbt-kind dbt-kind--${kind}`}
      title={kind === 'package' ? 'From a package' : kind}
    >
      {KIND_WORD[kind]}
    </span>
  )
}

/** A model as one row of a list: change, name, run state, and Open on hover. */
export function ModelRow({
  node,
  state,
  current,
  onPick,
  onOpen
}: {
  node: DbtNode
  state?: DbtModelState
  current?: boolean
  onPick?: () => void
  onOpen?: () => void
}): React.JSX.Element {
  return (
    <div className="dbt-row" data-current={current || undefined} data-dbt-model={node.name}>
      <button
        type="button"
        className="dbt-row-main"
        onClick={onPick}
        title={node.path ?? node.name}
        aria-current={current || undefined}
      >
        <ChangeTag change={node.change} />
        <span className="dbt-row-name">{node.name}</span>
        {node.kind !== 'model' && <span className="dbt-row-kind">{node.kind}</span>}
        <RunState state={state} />
      </button>
      {onOpen && node.path && (
        <IconButton
          className="dbt-row-open"
          icon="FileText"
          label="Open SQL"
          size={28}
          variant="ghost"
          onClick={onOpen}
        />
      )}
    </div>
  )
}

/**
 * The model the lineage is drawn around: changed models first, then any
 * model by name as you type.
 */
export function ModelPicker({
  dbt,
  value,
  onChange
}: {
  dbt: DbtSession
  value: string | null
  onChange: (model: string) => void
}): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const anchor = useRef<HTMLButtonElement>(null)
  const changed = useMemo(() => changedModels(dbt.lineage.graph), [dbt.lineage.graph])
  const matches = useMemo(() => {
    const q = query.trim().toLowerCase()
    const pickable = dbt.lineage.graph.nodes.filter((n) => n.kind !== 'source')
    if (!q) return changed.length ? changed : pickable.slice(0, 40)
    return pickable
      .filter((n) => n.name.toLowerCase().includes(q))
      .sort(
        (a, b) =>
          Number(!a.name.toLowerCase().startsWith(q)) -
            Number(!b.name.toLowerCase().startsWith(q)) || a.name.localeCompare(b.name)
      )
      .slice(0, 40)
  }, [query, changed, dbt.lineage.graph.nodes])
  return (
    <>
      <button
        ref={anchor}
        type="button"
        className="dbt-picker"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <span className="dbt-picker-name">{value ?? 'Pick a model'}</span>
        <svg
          width="10"
          height="10"
          viewBox="0 0 10 10"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.4"
          aria-hidden="true"
        >
          <path d="M2 4l3 3 3-3" />
        </svg>
      </button>
      <Popover
        open={open}
        onClose={() => {
          setOpen(false)
          setQuery('')
        }}
        anchorRef={anchor}
        placement="bottom-start"
        className="dbt-picker-menu"
        role="dialog"
        aria-label="Pick a model"
      >
        <Input
          autoFocus
          placeholder="Find a model"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && matches[0]) {
              onChange(matches[0].name)
              setOpen(false)
              setQuery('')
            }
          }}
        />
        {!query && changed.length > 0 && (
          <div className="dbt-picker-heading">Changed on this branch</div>
        )}
        <div className="dbt-picker-list" role="listbox">
          {matches.length === 0 && <div className="dbt-picker-empty">No model called that</div>}
          {matches.map((n) => (
            <button
              key={n.id}
              type="button"
              role="option"
              aria-selected={n.name === value}
              className="dbt-picker-item"
              onClick={() => {
                onChange(n.name)
                setOpen(false)
                setQuery('')
              }}
            >
              <ChangeTag change={n.change} />
              <span className="dbt-row-name">{n.name}</span>
            </button>
          ))}
        </div>
      </Popover>
    </>
  )
}

const OUTCOME_WORD: Record<DbtJob['outcome'], string> = {
  running: 'Running',
  passed: 'Passed',
  failed: 'Failed',
  stopped: 'Stopped',
  finished: 'Finished'
}

function elapsed(job: DbtJob, now: number): string {
  const s = Math.max(0, Math.round(((job.endedAt ?? now) - job.startedAt) / 1000))
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`
}

function useNow(on: boolean): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!on) return
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [on])
  return now
}

/**
 * Running a model in dev: the selector, the command (yours to edit, with
 * "Make default" to keep the edit for the project), Run or Stop, and what
 * the last run did, with its output a click away. `compact` leaves out the
 * selector and the output, for the hover card.
 */
export function RunBar({
  dbt,
  model,
  compact
}: {
  dbt: DbtSession
  model: string
  compact?: boolean
}): React.JSX.Element {
  const [selector, setSelector] = useState<Selector>('up')
  const select = selectorFor(model, selector)
  const filled = fillRunCommand(dbt.lineage.runCommand, model, select)
  const [edited, setEdited] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [showOutput, setShowOutput] = useState(false)
  const [saved, setSaved] = useState(false)
  // Another model, selector or saved command: start again from the filled one.
  const resetKey = `${model}|${selector}|${dbt.lineage.runCommand}`
  const [syncedKey, setSyncedKey] = useState(resetKey)
  if (resetKey !== syncedKey) {
    setSyncedKey(resetKey)
    setEdited(null)
    setError(null)
    setSaved(false)
  }
  const command = edited ?? filled
  const status = dbt.status
  const job = status?.job ?? null
  const running = job?.outcome === 'running'
  const installing = running && job?.kind === 'deps'
  const run = shownRun(dbt)
  const now = useNow(running)

  const start = async (): Promise<void> => {
    setError(null)
    const err = await dbt.run(command, model)
    if (err) setError(err)
  }

  return (
    <div className="dbt-run" data-compact={compact || undefined}>
      {!compact && <PackagesLine dbt={dbt} onShowOutput={() => setShowOutput(true)} />}
      {!compact && (
        <div className="dbt-run-select">
          <span className="dbt-run-label">Select</span>
          <SegmentedControl
            aria-label="Which models to run"
            options={SELECTORS.map((s) => ({
              value: s.value,
              label: selectorFor('model', s.value)
            }))}
            value={selector}
            onChange={setSelector}
          />
        </div>
      )}
      <div className="dbt-run-row">
        <Input
          className="dbt-run-input"
          aria-label="Command to run"
          spellCheck={false}
          value={command}
          onChange={(e) => setEdited(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (isShortcutMod(e) || !compact) && !running) {
              e.preventDefault()
              void start()
            }
          }}
        />
        {running && job?.kind === 'run' ? (
          <Button variant="outlined" size="compact" onClick={dbt.stop}>
            Stop
          </Button>
        ) : (
          <Button
            variant="filled"
            size="compact"
            disabled={running || !command.trim()}
            onClick={() => void start()}
            title={installing ? 'Packages are still installing' : undefined}
          >
            {installing ? 'Installing…' : 'Run'}
          </Button>
        )}
      </div>
      {edited !== null && edited.trim() !== filled && edited.trim() && (
        <div className="dbt-run-default">
          <button
            type="button"
            className="dbt-link"
            onClick={() => {
              void dbt
                .saveRunCommand(toRunTemplate(edited.trim(), model, select))
                .then(() => setSaved(true))
            }}
          >
            Make this the default for every model
          </button>
        </div>
      )}
      {saved && <div className="dbt-run-note">Saved as the project&apos;s run command.</div>}
      {error && <div className="dbt-run-error">{error}</div>}
      {run && (
        <div className="dbt-run-last">
          <span className={`dbt-state dbt-state--${run.outcome}`}>
            <span className="dbt-state-dot" aria-hidden="true" />
            {OUTCOME_WORD[run.outcome]}
          </span>
          <span className="dbt-run-last-text" title={run.command}>
            {run.summary ?? run.command}
          </span>
          <span className="dbt-run-last-time">{elapsed(run, now)}</span>
          {!compact && (
            <button type="button" className="dbt-link" onClick={() => setShowOutput((o) => !o)}>
              {showOutput ? 'Hide output' : 'Show output'}
            </button>
          )}
        </div>
      )}
      {!compact && showOutput && status?.paneId && (
        <div className="dbt-run-output">
          <PaneOutput paneId={status.paneId} />
        </div>
      )}
    </div>
  )
}

/** Packages: installing, installed, or failed with a way to try again. */
function PackagesLine({
  dbt,
  onShowOutput
}: {
  dbt: DbtSession
  onShowOutput: () => void
}): React.JSX.Element | null {
  const p = dbt.status?.packages
  if (!p || p === 'none') return null
  const word =
    p === 'installing'
      ? 'Installing packages'
      : p === 'installed'
        ? 'Packages installed'
        : p === 'failed'
          ? "Packages didn't install"
          : 'Packages not installed'
  const tone = p === 'installing' ? 'running' : p === 'installed' ? 'passed' : 'failed'
  return (
    <div className="dbt-run-packages">
      <span className={`dbt-state dbt-state--${tone}`}>
        <span className="dbt-state-dot" aria-hidden="true" />
        {word}
      </span>
      <span className="dbt-spacer" />
      {p === 'installing' && (
        <button type="button" className="dbt-link" onClick={onShowOutput}>
          Show output
        </button>
      )}
      {(p === 'failed' || p === 'missing') && (
        <>
          <button type="button" className="dbt-link" onClick={onShowOutput}>
            Show output
          </button>
          <button type="button" className="dbt-link" onClick={dbt.installPackages}>
            Try again
          </button>
        </>
      )}
    </div>
  )
}

/**
 * The side panel: one model, the models it reads from and the ones that
 * read from it, and a run bar for it. Full screen is a click away for
 * anything more tangled.
 */
export function LineagePanel({
  ui,
  focus,
  onFocus,
  onClose
}: {
  ui: DbtUi
  focus: string | null
  onFocus: (model: string) => void
  onClose: () => void
}): React.JSX.Element {
  const { dbt } = ui
  const graph = dbt.lineage.graph
  const [up, setUp] = useState('1')
  const [down, setDown] = useState('1')
  const adj = useMemo(() => adjacency(graph), [graph])
  const changedCount = useMemo(() => changedModels(graph).length, [graph])
  const focusNode = focus ? (graph.nodes.find((n) => n.name === focus) ?? null) : null
  const nb = useMemo(
    () => (focusNode ? neighbourhood(graph, adj, focusNode.id, toDepth(up), toDepth(down)) : null),
    [graph, adj, focusNode, up, down]
  )
  const total = useMemo(
    () => (focusNode ? levelsAway(adj, focusNode.id) : { up: 0, down: 0 }),
    [adj, focusNode]
  )
  const run = shownRun(dbt)
  // Models grouped by how many steps they are from the focus: -2, -1 above
  // it, 1, 2 below, each group sorted by name.
  const levels = (sign: -1 | 1): Array<[number, DbtNode[]]> => {
    const by = new Map<number, DbtNode[]>()
    for (const n of nb?.nodes.values() ?? []) {
      const d = nb!.dist.get(n.id) ?? 0
      if (Math.sign(d) !== sign) continue
      if (!by.has(d)) by.set(d, [])
      by.get(d)!.push(n)
    }
    for (const list of by.values()) list.sort((a, b) => a.name.localeCompare(b.name))
    return [...by.entries()].sort((a, b) => a[0] - b[0])
  }
  const upstream = levels(-1)
  const downstream = levels(1)
  const shownUp = upstream.length
  const shownDown = downstream.length
  const row = (n: DbtNode, current = false): React.JSX.Element => (
    <ModelRow
      key={n.id}
      node={n}
      current={current}
      state={run?.models[n.name]}
      onPick={n.kind === 'source' || current ? undefined : () => onFocus(n.name)}
      onOpen={n.path ? () => ui.openFile(n.path!) : undefined}
    />
  )
  const group = ([d, list]: [number, DbtNode[]]): React.JSX.Element => {
    const steps = Math.abs(d)
    return (
      <section key={d} className="dbt-level" data-dbt-level={d}>
        <div className="dbt-level-head">
          <span className="dbt-level-name">
            {steps} level{steps === 1 ? '' : 's'} {d < 0 ? 'up' : 'down'}
          </span>
          {steps === 1 && (
            <span className="dbt-level-hint">{d < 0 ? 'direct parents' : 'direct children'}</span>
          )}
          <span className="dbt-level-count">{list.length}</span>
        </div>
        {list.map((n) => row(n))}
      </section>
    )
  }
  // A working "show more" line when there are levels past what's drawn.
  const more = (dir: 'up' | 'down'): React.JSX.Element | null => {
    const left = dir === 'up' ? total.up - shownUp : total.down - shownDown
    if (left <= 0) return null
    const set = dir === 'up' ? setUp : setDown
    const now = toDepth(dir === 'up' ? up : down)
    return (
      <button
        type="button"
        className="dbt-level-more"
        data-dbt-more={dir}
        onClick={() => set(String(deeper(now)))}
      >
        Show {left} more level{left === 1 ? '' : 's'} {dir}
      </button>
    )
  }
  return (
    <aside className="dbt-panel" aria-label="Lineage" data-dbt-panel>
      <div className="dbt-panel-head">
        <div className="dbt-panel-title">
          <span>Lineage</span>
          <span className="dbt-panel-sub">
            {changedCount === 0
              ? 'No models changed on this branch yet'
              : `${changedCount} model${changedCount === 1 ? '' : 's'} changed on this branch`}
          </span>
        </div>
        <IconButton
          icon="Maximize2"
          label="Full screen"
          keys="⇧⌘L"
          size={28}
          variant="ghost"
          onClick={() => ui.openLineage(focus ?? undefined)}
        />
        <IconButton icon="X" label="Close lineage" size={28} variant="ghost" onClick={onClose} />
      </div>
      <div className="dbt-panel-controls">
        <ModelPicker dbt={dbt} value={focus} onChange={onFocus} />
        <div className="dbt-panel-levels">
          <span className="dbt-panel-field">
            Up
            <SegmentedControl
              aria-label="Levels upstream"
              fill
              options={DEPTHS}
              value={up}
              onChange={setUp}
            />
          </span>
          <span className="dbt-panel-field">
            Down
            <SegmentedControl
              aria-label="Levels downstream"
              fill
              options={DEPTHS}
              value={down}
              onChange={setDown}
            />
          </span>
        </div>
      </div>
      <div className="dbt-panel-body">
        {!focusNode ? (
          <p className="dbt-panel-empty">
            Pick a model to see what it reads from and what reads from it.
          </p>
        ) : (
          <>
            <div className="dbt-levels">
              {more('up')}
              {upstream.map(group)}
              <section className="dbt-level dbt-level--focus" data-dbt-level={0}>
                {row(focusNode, true)}
              </section>
              {downstream.map(group)}
              {more('down')}
            </div>
            {upstream.length === 0 && downstream.length === 0 && (
              <p className="dbt-panel-empty">
                Nothing reads from this model, and it reads from nothing.
              </p>
            )}
          </>
        )}
      </div>
      {focusNode && focusNode.kind !== 'source' && focusNode.kind !== 'package' && (
        <div className="dbt-panel-foot">
          <RunBar dbt={dbt} model={focusNode.name} />
        </div>
      )}
    </aside>
  )
}

const HOVER_LIST_MAX = 4

/** What shows when you rest on a model's file in the chat. */
export function ModelHoverCard({ ui, node }: { ui: DbtUi; node: DbtNode }): React.JSX.Element {
  const graph = ui.dbt.lineage.graph
  const adj = useMemo(() => adjacency(graph), [graph])
  const byId = useMemo(() => new Map(graph.nodes.map((n) => [n.id, n])), [graph])
  const run = shownRun(ui.dbt)
  const list = (ids: string[], label: string): React.JSX.Element => (
    <div className="dbt-hover-list">
      <div className="dbt-panel-label">{label}</div>
      {ids.length === 0 && <div className="dbt-hover-none">None</div>}
      {ids.slice(0, HOVER_LIST_MAX).map((id) => {
        const n = byId.get(id)
        return (
          <div key={id} className="dbt-hover-item" title={n?.name ?? id}>
            <ChangeTag change={n?.change ?? null} />
            <span className="dbt-row-name">{n?.name ?? id}</span>
          </div>
        )
      })}
      {ids.length > HOVER_LIST_MAX && (
        <div className="dbt-hover-none">{ids.length - HOVER_LIST_MAX} more</div>
      )}
    </div>
  )
  const state = run?.models[node.name]
  return (
    <div className="dbt-hover" data-dbt-hover>
      <div className="dbt-hover-head">
        <ChangeTag change={node.change} />
        <span className="dbt-hover-name">{node.name}</span>
        <RunState state={state} />
      </div>
      <div className="dbt-hover-meta">
        {[
          node.change === 'added'
            ? 'New on this branch'
            : node.change === 'modified'
              ? 'Changed on this branch'
              : 'Unchanged on this branch',
          node.materialized
        ]
          .filter(Boolean)
          .join(', ')}
      </div>
      <div className="dbt-hover-cols">
        {list(adj.parents.get(node.id) ?? [], 'Parents')}
        {list(adj.children.get(node.id) ?? [], 'Children')}
      </div>
      {node.kind !== 'source' && node.kind !== 'package' && (
        <RunBar dbt={ui.dbt} model={node.name} compact />
      )}
      <div className="dbt-hover-foot">
        <button type="button" className="dbt-link" onClick={() => ui.openLineage(node.name)}>
          Show lineage
        </button>
      </div>
    </div>
  )
}
