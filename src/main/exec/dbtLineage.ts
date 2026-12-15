// dbt lineage for a session's worktree, read straight from the SQL files.
//
// dbt's own lineage lives in target/manifest.json, but writing that takes
// `dbt parse`: a minute or more on a large project, and stale again the moment
// the agent edits a model. Reading `ref()` and `source()` calls takes
// milliseconds and follows every edit. It misses refs that Jinja builds at run
// time, which are rare in practice.
//
// No electron imports here, so scripts/verify-dbt.ts can run it under node.

import { readdir, readFile, stat } from 'node:fs/promises'
import { basename, extname, join, relative, sep } from 'node:path'

export type DbtNodeKind = 'model' | 'source' | 'seed' | 'snapshot' | 'package'

export interface DbtNode {
  /** Models, seeds and snapshots by name; sources as `source:<source>.<table>`. */
  id: string
  name: string
  kind: DbtNodeKind
  /** Relative to the worktree, with forward slashes. Null for sources and package models. */
  path: string | null
  /** From the model's own `config(materialized=...)`, when it sets one. */
  materialized: string | null
  /** Against the branch's base: changed, new, or neither. */
  change: 'modified' | 'added' | null
}

export interface DbtGraph {
  nodes: DbtNode[]
  /** [parent id, child id] */
  edges: Array<[string, string]>
}

const SKIP_DIRS = new Set(['dbt_packages', 'target', 'node_modules', 'logs', '.venv', 'venv'])

/** True when the folder is a dbt project: it has a dbt_project.yml at its root. */
export async function isDbtProject(root: string): Promise<boolean> {
  try {
    return (await stat(join(root, 'dbt_project.yml'))).isFile()
  } catch {
    return false
  }
}

/** The folders dbt_project.yml names for one kind of file, or dbt's default. */
export function projectPaths(yml: string, key: string, fallback: string): string[] {
  const inline = new RegExp(`^${key}\\s*:\\s*\\[([^\\]]*)\\]`, 'm').exec(yml)
  if (inline) {
    const list = inline[1]
      .split(',')
      .map((s) => s.trim().replace(/^['"]|['"]$/g, ''))
      .filter(Boolean)
    if (list.length) return list
  }
  const block = new RegExp(`^${key}\\s*:\\s*\\n((?:\\s+-\\s*.+\\n?)+)`, 'm').exec(yml)
  if (block) {
    const list = block[1]
      .split('\n')
      .map((l) =>
        l
          .replace(/^\s*-\s*/, '')
          .trim()
          .replace(/^['"]|['"]$/g, '')
      )
      .filter(Boolean)
    if (list.length) return list
  }
  return [fallback]
}

export interface SqlRefs {
  refs: string[]
  sources: Array<[string, string]>
  materialized: string | null
}

/**
 * The models and sources one SQL file reads from. `ref('pkg', 'model')` is a
 * model in another package; the model name is the last argument either way.
 * Jinja comments are dropped first, so a commented-out ref doesn't draw a line.
 */
export function readSqlRefs(sql: string): SqlRefs {
  const text = sql.replace(/\{#[\s\S]*?#\}/g, '')
  const refs = new Set<string>()
  const refRe = /\bref\(\s*(['"])([^'"]+)\1(?:\s*,\s*(['"])([^'"]+)\3)?/g
  for (let m = refRe.exec(text); m; m = refRe.exec(text)) refs.add(m[4] ?? m[2])
  const sources = new Map<string, [string, string]>()
  const srcRe = /\bsource\(\s*(['"])([^'"]+)\1\s*,\s*(['"])([^'"]+)\3/g
  for (let m = srcRe.exec(text); m; m = srcRe.exec(text))
    sources.set(`${m[2]}.${m[4]}`, [m[2], m[4]])
  const mat = /\bconfig\([^)]*?\bmaterialized\s*=\s*['"](\w+)['"]/.exec(text)
  return { refs: [...refs], sources: [...sources.values()], materialized: mat ? mat[1] : null }
}

async function walk(dir: string, exts: string[], out: string[]): Promise<void> {
  let entries
  try {
    entries = await readdir(dir, { withFileTypes: true })
  } catch {
    return
  }
  for (const e of entries) {
    if (e.name.startsWith('.')) continue
    const full = join(dir, e.name)
    if (e.isDirectory()) {
      if (!SKIP_DIRS.has(e.name)) await walk(full, exts, out)
    } else if (exts.includes(extname(e.name).toLowerCase())) out.push(full)
  }
}

const toPosix = (p: string): string => p.split(sep).join('/')

/**
 * The project's whole graph. `changes` maps a worktree-relative path to how
 * the branch changed it; anything not in it is unchanged.
 */
export async function scanDbtGraph(
  root: string,
  changes: Map<string, 'modified' | 'added'>
): Promise<DbtGraph> {
  let yml = ''
  try {
    yml = await readFile(join(root, 'dbt_project.yml'), 'utf8')
  } catch {
    // No project file: the defaults below still find a conventional layout.
  }
  const nodes = new Map<string, DbtNode>()
  const edges: Array<[string, string]> = []
  const add = (n: DbtNode): void => {
    if (!nodes.has(n.id)) nodes.set(n.id, n)
  }

  const seedFiles: string[] = []
  for (const d of projectPaths(yml, 'seed-paths', 'seeds'))
    await walk(join(root, d), ['.csv'], seedFiles)
  for (const f of seedFiles) {
    const path = toPosix(relative(root, f))
    const name = basename(f, extname(f))
    add({
      id: name,
      name,
      kind: 'seed',
      path,
      materialized: null,
      change: changes.get(path) ?? null
    })
  }

  const sqlFiles: Array<{ file: string; kind: 'model' | 'snapshot' }> = []
  for (const [key, fallback, kind] of [
    ['model-paths', 'models', 'model'],
    ['snapshot-paths', 'snapshots', 'snapshot']
  ] as const) {
    const found: string[] = []
    for (const d of projectPaths(yml, key, fallback)) await walk(join(root, d), ['.sql'], found)
    for (const file of found) sqlFiles.push({ file, kind })
  }

  const read = await Promise.all(
    sqlFiles.map(async ({ file, kind }) => {
      let sql = ''
      try {
        sql = await readFile(file, 'utf8')
      } catch {
        // Deleted between the walk and the read: drawn with no parents.
      }
      return { file, kind, refs: readSqlRefs(sql) }
    })
  )

  for (const { file, kind, refs } of read) {
    const path = toPosix(relative(root, file))
    // A snapshot's name is in its {% snapshot name %} block, not its file
    // name, but the two match by convention.
    const name = basename(file, '.sql')
    nodes.set(name, {
      id: name,
      name,
      kind,
      path,
      materialized: refs.materialized,
      change: changes.get(path) ?? null
    })
  }
  for (const { file, refs } of read) {
    const child = basename(file, '.sql')
    for (const r of refs.refs) {
      // A ref that isn't a file here is a model from an installed package.
      add({ id: r, name: r, kind: 'package', path: null, materialized: null, change: null })
      edges.push([r, child])
    }
    for (const [src, table] of refs.sources) {
      const id = `source:${src}.${table}`
      add({
        id,
        name: `${src}.${table}`,
        kind: 'source',
        path: null,
        materialized: null,
        change: null
      })
      edges.push([id, child])
    }
  }
  return { nodes: [...nodes.values()], edges }
}

// ---------------------------------------------------------------------------
// Reading a run's output.

export type DbtModelState = 'running' | 'passed' | 'failed' | 'skipped'

export interface DbtRunReading {
  models: Record<string, DbtModelState>
  /** dbt's closing line, such as "PASS=4 WARN=0 ERROR=0 SKIP=0 TOTAL=4". */
  summary: string | null
  /** passed / failed once dbt has said so; null while it hasn't. */
  verdict: 'passed' | 'failed' | null
}

// The last dotted part of "schema.name" or "db"."schema"."name".
const relName = (rel: string): string =>
  (rel.split('.').pop() ?? rel).replace(/["`]/g, '').replace(/\.+$/, '')

/**
 * What dbt's console output says happened, model by model. Reads the lines
 * dbt prints for every node ("1 of 4 START sql table model dev.orders",
 * "1 of 4 OK created sql table model dev.orders", "ERROR creating",
 * "SKIP relation") and the "Done. PASS=… ERROR=…" line at the end.
 */
export function readDbtOutput(text: string): DbtRunReading {
  const models: Record<string, DbtModelState> = {}
  let summary: string | null = null
  let verdict: 'passed' | 'failed' | null = null
  // eslint-disable-next-line no-control-regex
  const clean = text.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '')
  for (const line of clean.split('\n')) {
    let m = /\d+ of \d+ START .*?\b(?:model|seed|snapshot)\s+(\S+)/.exec(line)
    if (m) {
      models[relName(m[1])] = 'running'
      continue
    }
    m =
      /\d+ of \d+ OK (?:created|loaded|snapshotted|inserted).*?\b(?:model|seed|snapshot)\s+(\S+)/.exec(
        line
      )
    if (m) {
      models[relName(m[1])] = 'passed'
      continue
    }
    m =
      /\d+ of \d+ ERROR (?:creating|loading|snapshotting).*?\b(?:model|seed|snapshot)\s+(\S+)/.exec(
        line
      )
    if (m) {
      models[relName(m[1])] = 'failed'
      continue
    }
    m = /\d+ of \d+ SKIP relation\s+(\S+)/.exec(line)
    if (m) {
      models[relName(m[1])] = 'skipped'
      continue
    }
    m = /Done\.\s+(PASS=\d+.*?TOTAL=\d+)/.exec(line)
    if (m) {
      summary = m[1].replace(/\s+/g, ' ').trim()
      const errors = /ERROR=(\d+)/.exec(summary)
      verdict = errors && Number(errors[1]) > 0 ? 'failed' : 'passed'
      continue
    }
    if (/Encountered an error|Compilation Error|Runtime Error|Database Error/.test(line)) {
      verdict = 'failed'
    }
  }
  return { models, summary, verdict }
}

export const DEFAULT_DBT_RUN_COMMAND = 'dbt build -s {select}'
export const DBT_DEPS_COMMAND = 'dbt deps'

// ---------------------------------------------------------------------------
// Shapes the renderer reads (here, not in dbtRun.ts or ipc-dbt.ts, because
// those import main-only code).

export interface DbtLineage {
  graph: DbtGraph
  /** The project's run command, with {select} and {model} still in it. */
  runCommand: string
}

export interface DbtJob {
  kind: 'deps' | 'run'
  command: string
  /** The model the run was started from; null for deps. */
  model: string | null
  startedAt: number
  endedAt: number | null
  /** running until the shell is back; then what dbt said, or `finished` when it said nothing we know. */
  outcome: 'running' | 'passed' | 'failed' | 'stopped' | 'finished'
  summary: string | null
  models: Record<string, DbtModelState>
}

export interface DbtStatus {
  /** The window's pane, for the output view. Null until something has run. */
  paneId: string | null
  /** missing: the project uses packages and dbt_packages is empty. */
  packages: 'none' | 'missing' | 'installing' | 'installed' | 'failed'
  job: DbtJob | null
  /** The last model run, kept while deps or nothing else is running. */
  lastRun: DbtJob | null
}
