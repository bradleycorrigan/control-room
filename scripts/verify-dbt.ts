// Checks the dbt lineage reader and run-output reader (src/main/exec/dbtLineage.ts)
// and the graph helpers the lineage views draw from (src/renderer/src/lib/dbtGraph.ts).
//
// Run: npx tsx scripts/verify-dbt.ts

import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  projectPaths,
  readDbtOutput,
  readSqlRefs,
  scanDbtGraph,
  isDbtProject
} from '../src/main/exec/dbtLineage'
import {
  adjacency,
  changedModels,
  deeper,
  fillRunCommand,
  levelsAway,
  lineOf,
  modelForPath,
  neighbourhood,
  placeColumns,
  selectorFor,
  toRunTemplate
} from '../src/renderer/src/lib/dbtGraph'

let failures = 0
function check(name: string, ok: boolean, detail = ''): void {
  if (!ok) failures++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : ` ${detail}`}`)
}

// --- reading SQL
{
  const r = readSqlRefs(`
    {{ config(materialized='incremental', unique_key='id') }}
    with a as (select * from {{ ref('stg_orders') }}),
    b as (select * from {{ ref("other_pkg", "dim_dates") }}),
    c as (select * from {{ source('shop', 'payments') }})
    {# select * from {{ ref('commented_out') }} #}
    select * from {{ ref('stg_orders') }}
  `)
  check(
    'sql: refs, once each',
    JSON.stringify(r.refs) === '["stg_orders","dim_dates"]',
    JSON.stringify(r.refs)
  )
  check('sql: a two-argument ref is the model', r.refs.includes('dim_dates'))
  check('sql: a commented-out ref is ignored', !r.refs.includes('commented_out'))
  check(
    'sql: sources',
    JSON.stringify(r.sources) === '[["shop","payments"]]',
    JSON.stringify(r.sources)
  )
  check('sql: materialized from config()', r.materialized === 'incremental', String(r.materialized))
  check('sql: no config gives null', readSqlRefs('select 1').materialized === null)
}

// --- dbt_project.yml paths
{
  check(
    'paths: inline list',
    JSON.stringify(projectPaths('model-paths: ["models", "more"]\n', 'model-paths', 'models')) ===
      '["models","more"]'
  )
  check(
    'paths: block list',
    JSON.stringify(
      projectPaths('model-paths:\n  - "src/models"\nseed-paths: []\n', 'model-paths', 'models')
    ) === '["src/models"]'
  )
  check(
    'paths: missing key falls back',
    JSON.stringify(projectPaths('name: x\n', 'seed-paths', 'seeds')) === '["seeds"]'
  )
}

// --- run output
{
  const out = readDbtOutput(
    [
      'Using cached prod manifest (12m old)',
      '12:04:31  Running with dbt=1.9.4',
      '12:04:35  1 of 3 START sql view model dbt_dev.stg_orders ........ [RUN]',
      '12:04:41  1 of 3 OK created sql view model dbt_dev.stg_orders ... [SUCCESS 1 in 5.8s]',
      '12:04:41  2 of 3 START sql table model "db"."dbt_dev"."orders" .... [RUN]',
      '12:04:49  2 of 3 ERROR creating sql table model "db"."dbt_dev"."orders" ... [ERROR in 8.0s]',
      '12:04:49  3 of 3 SKIP relation dbt_dev.orders_monthly .............. [SKIP]',
      '12:04:50  Done. PASS=1 WARN=0 ERROR=1 SKIP=1 TOTAL=3'
    ].join('\n')
  )
  check('output: passed model', out.models.stg_orders === 'passed', JSON.stringify(out.models))
  check(
    'output: quoted relation, failed',
    out.models.orders === 'failed',
    JSON.stringify(out.models)
  )
  check('output: skipped', out.models.orders_monthly === 'skipped')
  check(
    'output: summary',
    out.summary === 'PASS=1 WARN=0 ERROR=1 SKIP=1 TOTAL=3',
    String(out.summary)
  )
  check('output: verdict failed', out.verdict === 'failed')
  const ok = readDbtOutput(
    '\x1b[32m1 of 1 OK created sql view model a.b\x1b[0m\nDone. PASS=1 WARN=0 ERROR=0 SKIP=0 TOTAL=1'
  )
  check('output: colours stripped, passed', ok.models.b === 'passed' && ok.verdict === 'passed')
  check('output: nothing yet', readDbtOutput('$ dbt build').verdict === null)
}

// --- run commands
{
  const t = 'dbt build --defer -s {select}'
  check(
    'command: selector filled',
    fillRunCommand(t, 'orders', selectorFor('orders', 'up')) === 'dbt build --defer -s +orders'
  )
  check('command: both ways', selectorFor('orders', 'both') === '+orders+')
  check(
    'command: {model}',
    fillRunCommand('dbt run -m {model} --full-refresh', 'orders', '+orders') ===
      'dbt run -m orders --full-refresh'
  )
  check(
    'template: selector put back',
    toRunTemplate('dbt build -s +orders --target dev', 'orders', '+orders') ===
      'dbt build -s {select} --target dev'
  )
  check(
    'template: model put back when the selector was edited',
    toRunTemplate('dbt build -s orders+', 'orders', '+orders') === 'dbt build -s {model}+'
  )
}

// --- a project on disk
async function onDisk(): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), 'cr-dbt-'))
  try {
    const w = (rel: string, body: string): void => {
      mkdirSync(join(root, rel, '..'), { recursive: true })
      writeFileSync(join(root, rel), body)
    }
    w('dbt_project.yml', "name: shop\nmodel-paths: ['models']\n")
    w('models/staging/stg_orders.sql', "select * from {{ source('shop', 'orders') }}")
    w('models/staging/stg_customers.sql', "select * from {{ source('shop', 'customers') }}")
    w(
      'models/marts/orders.sql',
      "select * from {{ ref('stg_orders') }} join {{ ref('stg_customers') }} using (id) join {{ ref('countries') }} using (c)"
    )
    w(
      'models/marts/orders_monthly.sql',
      "{{ config(materialized='table') }} select * from {{ ref('orders') }}"
    )
    w('seeds/countries.csv', 'code\nGB\n')
    w('dbt_packages/pkg/models/ignored.sql', "select * from {{ ref('nope') }}")
    w('target/compiled/ignored.sql', 'select 1')

    const g = await scanDbtGraph(
      root,
      new Map([
        ['models/marts/orders.sql', 'modified'],
        ['models/marts/orders_monthly.sql', 'added']
      ])
    )
    const names = g.nodes.map((n) => n.name).sort()
    check('scan: dbt project detected', await isDbtProject(root))
    check(
      'scan: models, seed and sources, nothing from dbt_packages or target',
      JSON.stringify(names) ===
        '["countries","orders","orders_monthly","shop.customers","shop.orders","stg_customers","stg_orders"]',
      JSON.stringify(names)
    )
    check('scan: seed kind', g.nodes.find((n) => n.name === 'countries')?.kind === 'seed')
    check(
      'scan: change marks',
      g.nodes.find((n) => n.name === 'orders')?.change === 'modified' &&
        g.nodes.find((n) => n.name === 'orders_monthly')?.change === 'added'
    )
    check(
      'scan: paths are relative with slashes',
      g.nodes.find((n) => n.name === 'orders')?.path === 'models/marts/orders.sql'
    )
    check('scan: edges', g.edges.length === 6, String(g.edges.length))
    check(
      'graph: changed models listed by name',
      changedModels(g)
        .map((n) => n.name)
        .join() === 'orders,orders_monthly'
    )
    check(
      'graph: model for a path',
      modelForPath(g, 'models/staging/stg_orders.sql')?.name === 'stg_orders'
    )
    check('graph: a non-model path is nothing', modelForPath(g, 'README.md') === null)

    const adj = adjacency(g)
    const one = neighbourhood(g, adj, 'orders', 1, 1)
    check(
      'neighbourhood: one level each way',
      [...one.nodes.keys()].sort().join() ===
        'countries,orders,orders_monthly,stg_customers,stg_orders',
      [...one.nodes.keys()].sort().join()
    )
    check(
      'neighbourhood: upstream distance is negative',
      one.dist.get('stg_orders') === -1 && one.dist.get('orders_monthly') === 1
    )
    const away = levelsAway(adj, 'orders')
    check(
      'levelsAway: two levels up to the sources, one down',
      away.up === 2 && away.down === 1,
      JSON.stringify(away)
    )
    check(
      'deeper: 1 → 2, 3 → All',
      deeper(1) === 2 && deeper(3) === 'all' && deeper('all') === 'all'
    )
    check('neighbourhood: hidden sources counted', one.hiddenUp.get('stg_orders') === 1)
    const opened = neighbourhood(g, adj, 'orders', 1, 1, new Set(['stg_orders']))
    check(
      "neighbourhood: +N opens one model's parents",
      opened.nodes.has('source:shop.orders') && !opened.nodes.has('source:shop.customers')
    )
    const all = neighbourhood(g, adj, 'orders_monthly', 'all', 'all')
    check('neighbourhood: all levels reach the sources', all.nodes.has('source:shop.customers'))
    check(
      'layers: sources first, every edge runs left to right',
      all.edges.every(([p, c]) => (all.layer.get(p) ?? 0) < (all.layer.get(c) ?? 0))
    )
    const placed = placeColumns(all)
    check('layout: one column per layer', placed.cols === 4, String(placed.cols))
    const colOf = new Map(placed.placed.map((x) => [x.id, x.col]))
    check(
      'layout: a model sits next to its nearest child, not out at the far left',
      colOf.get('countries') === colOf.get('orders')! - 1,
      `countries ${colOf.get('countries')}, orders ${colOf.get('orders')}`
    )
    check(
      'layout: every line runs left to right',
      all.edges.every(([p, c]) => colOf.get(p)! < colOf.get(c)!)
    )
    const overlap = placed.placed.some((a) =>
      placed.placed.some((b) => a !== b && a.col === b.col && Math.abs(a.row - b.row) < 0.999)
    )
    check('layout: no two models overlap in a column', !overlap)
    // A wide fan: three parents into two children, crossed by name order.
    const fan = {
      nodes: ['a', 'b', 'c', 'x', 'y'].map((id) => ({ ...g.nodes[0], id, name: id })),
      edges: [
        ['a', 'y'],
        ['b', 'x'],
        ['c', 'y'],
        ['a', 'x']
      ] as Array<[string, string]>
    }
    const fanNb = neighbourhood(
      fan,
      adjacency(fan),
      'x',
      'all',
      'all',
      new Set(['a', 'b', 'c', 'x', 'y']),
      new Set(['a', 'b', 'c', 'x', 'y'])
    )
    const fanPlaced = placeColumns(fanNb)
    check('layout: every model of a fan is placed', fanPlaced.placed.length === 5)
    const skip = {
      nodes: ['p', 'm', 'q'].map((id) => ({ ...g.nodes[0], id, name: id })),
      edges: [
        ['p', 'm'],
        ['m', 'q'],
        ['p', 'q']
      ] as Array<[string, string]>
    }
    const skipPlaced = placeColumns(neighbourhood(skip, adjacency(skip), 'q', 'all', 'all'))
    check(
      'layout: a line that skips a column bends through it',
      skipPlaced.bends.get('p>q')?.length === 1 && skipPlaced.bends.get('p>m')?.length === 0,
      JSON.stringify([...skipPlaced.bends])
    )
    check(
      'line: a source reaches only its own chain',
      [...lineOf(all, 'stg_customers')].sort().join() ===
        'orders,orders_monthly,source:shop.customers,stg_customers'
    )

    // A cycle (half-edited files) mustn't hang the layout.
    const cyc = {
      nodes: g.nodes,
      edges: [...g.edges, ['orders_monthly', 'orders'] as [string, string]]
    }
    const nc = neighbourhood(cyc, adjacency(cyc), 'orders', 'all', 'all')
    check('cycle: still lays out', placeColumns(nc).cols >= 1)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

void onDisk().then(() => {
  if (failures) {
    console.error(`${failures} check(s) failed`)
    process.exit(1)
  }
  console.log('All checks passed')
})
