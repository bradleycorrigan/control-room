import { useCallback, useEffect, useRef, useState } from 'react'
import {
  listRules,
  readRule,
  restoreRuleBackup,
  suggestRules,
  writeFile,
  type ReadFileResult,
  type RuleInfo,
  type RuleSuggestion
} from '../../api'
import AddRuleBar from '../../components/AddRuleBar'
import MarkdownText from '../../components/MarkdownText'
import DocOutline from '../../components/DocOutline'
import { Button, EmptyState, Textarea, useConfirm } from '../../components/primitives'
import { useStoredState } from '../../state/useStoredState'
import type { ToastAction } from '../../state/useToasts'
import './RulesTab.css'

interface Props {
  projectId: string
  pushToast: (message: string, action?: ToastAction) => void
}

type SuggestState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'error'; error: string }
  | { status: 'done'; suggestions: RuleSuggestion[]; sessionsRead: number }

// Every CLAUDE.md that governs this project, drawn widest to narrowest: the
// global ~/.claude/CLAUDE.md (everywhere), the project's own root CLAUDE.md,
// then one per folder that has its own. A session in models/v2 reads all of
// them, so they stack as a ladder. The selected file reads on the right and,
// when it sits inside the project, edits in place through files:write (which
// refuses anything outside a registered project). The global file is shown,
// never written: it lives outside every project.
export default function RulesTab({ projectId, pushToast }: Props): React.JSX.Element {
  const [rules, setRules] = useState<RuleInfo[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [showAddRule, setShowAddRule] = useState(false)
  const [addText, setAddText] = useState<string | undefined>(undefined)
  const [addingSuggestion, setAddingSuggestion] = useState<string | null>(null)
  const [selectedPath, setSelectedPath] = useState<string | null>(null)
  const [suggest, setSuggest] = useState<SuggestState>({ status: 'idle' })
  const [dismissed, setDismissed] = useStoredState<string[]>(`cr.rules.dismissed.${projectId}`, [])
  const [confirmNode, confirm] = useConfirm()
  // Editing lives here so the ladder can ask before it drops unsaved text.
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')
  const [original, setOriginal] = useState('')

  const reload = useCallback(() => {
    let cancelled = false
    listRules(projectId)
      .then((result) => {
        if (cancelled) return
        setRules(result)
        setError(null)
      })
      .catch(() => {
        if (cancelled) return
        setError('Could not load rules.')
        setRules([])
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [projectId])

  // setState only ever happens inside a promise callback, never synchronously
  // reachable from the effect body (react-hooks/set-state-in-effect).
  useEffect(() => reload(), [reload])

  const ladder = buildLadder(rules)
  const selected =
    ladder.find((r) => r.rule.path === selectedPath && r.rule.exists)?.rule ??
    ladder.find((r) => r.rule.exists)?.rule ??
    null

  const globalRule = rules.find((r) => r.scope === 'global')
  // The dialog can only target the project's root CLAUDE.md or the global one.
  const projectRootRule = rules.find((r) => r.scope === 'project' && r.dir === '')

  const select = async (rule: RuleInfo): Promise<void> => {
    if (rule.path === selected?.path) return
    if (editing && draft !== original) {
      const ok = await confirm({
        title: 'Discard your changes?',
        body: 'You have unsaved changes to this rule file.',
        confirmLabel: 'Discard',
        danger: true
      })
      if (!ok) return
    }
    setEditing(false)
    setSelectedPath(rule.path)
  }

  const handleAdded = (result: {
    scope: 'global' | 'project'
    path: string
    backupPath?: string
  }): void => {
    reload()
    if (addingSuggestion !== null) {
      const added = addingSuggestion
      setSuggest((s) =>
        s.status === 'done'
          ? { ...s, suggestions: s.suggestions.filter((x) => x.text !== added) }
          : s
      )
      setAddingSuggestion(null)
    }
    const undo = result.backupPath
      ? {
          label: 'Undo',
          onClick: () => {
            restoreRuleBackup(result.scope, projectId, result.backupPath!).then((r) => {
              pushToast(r.ok ? 'Restored.' : (r.error ?? 'Could not restore the backup.'))
              reload()
            })
          }
        }
      : undefined
    pushToast(`Added to ${tildify(result.path)}.`, undo)
  }

  const runSuggest = (): void => {
    setSuggest({ status: 'loading' })
    suggestRules(projectId)
      .then((r) =>
        setSuggest(
          r.ok
            ? { status: 'done', suggestions: r.suggestions, sessionsRead: r.sessionsRead }
            : { status: 'error', error: r.error }
        )
      )
      .catch(() => setSuggest({ status: 'error', error: 'Could not ask Claude.' }))
  }

  const visibleSuggestions =
    suggest.status === 'done' ? suggest.suggestions.filter((s) => !dismissed.includes(s.text)) : []

  return (
    <div className="rules-tab">
      <div className="rules-tab-toolbar">
        <Button
          variant="outlined"
          size="compact"
          onClick={runSuggest}
          disabled={suggest.status === 'loading'}
        >
          Suggest rules
        </Button>
        <Button
          variant="filled"
          size="compact"
          data-rules-add
          onClick={() => {
            setAddText(undefined)
            setAddingSuggestion(null)
            setShowAddRule(true)
          }}
        >
          Add to rules…
        </Button>
      </div>

      {suggest.status !== 'idle' && (
        <section className="rules-suggest" aria-label="Suggested rules">
          <div className="rules-suggest-head">
            <span className="rules-suggest-title">Suggested rules</span>
            {suggest.status !== 'loading' && (
              <Button variant="ghost" size="compact" onClick={() => setSuggest({ status: 'idle' })}>
                Hide
              </Button>
            )}
          </div>
          {suggest.status === 'loading' && (
            <p className="rules-tab-muted" role="status">
              Reading your sessions from the last 14 days…
            </p>
          )}
          {suggest.status === 'error' && <p className="rules-tab-error">{suggest.error}</p>}
          {suggest.status === 'done' && visibleSuggestions.length === 0 && (
            <p className="rules-tab-muted">
              {suggest.sessionsRead === 0
                ? 'No sessions from the last 14 days to read.'
                : 'No new rules found in your recent sessions.'}
            </p>
          )}
          {visibleSuggestions.map((s) => (
            <div key={s.text} className="rules-suggest-item" data-suggestion>
              <div className="rules-suggest-main">
                <span className="rules-suggest-text">{s.text}</span>
                <span className="rules-suggest-sub">
                  {s.reason && <>{s.reason} </>}
                  Said in {s.sessions} {s.sessions === 1 ? 'session' : 'sessions'}.
                </span>
              </div>
              <div className="rules-suggest-actions">
                <Button
                  variant="outlined"
                  size="compact"
                  onClick={() => {
                    setAddText(`- ${s.text}`)
                    setAddingSuggestion(s.text)
                    setShowAddRule(true)
                  }}
                >
                  Add
                </Button>
                <Button
                  variant="ghost"
                  size="compact"
                  onClick={() => setDismissed([...dismissed, s.text])}
                >
                  Dismiss
                </Button>
              </div>
            </div>
          ))}
        </section>
      )}

      {showAddRule && (
        <AddRuleBar
          projectId={projectId}
          hasProject={projectRootRule !== undefined}
          initialText={addText}
          globalPath={globalRule?.path ?? ''}
          projectPath={projectRootRule?.path ?? null}
          onClose={() => setShowAddRule(false)}
          onAdded={handleAdded}
        />
      )}

      {loading && <div className="rules-tab-muted">Loading rules…</div>}
      {!loading && error && <div className="rules-tab-error">{error}</div>}
      {!loading && !error && rules.length === 0 && (
        <EmptyState
          icon="BookOpen"
          art="no-rules"
          title="No rules yet"
          body="CLAUDE.md files for this project show up here. Use Add to rules to start one."
        />
      )}

      {!loading && !error && rules.length > 0 && (
        <div className="rules-split">
          <nav className="rules-ladder" aria-label="Rule files, widest scope first">
            {ladder.map(({ rule, depth, last }) => (
              <LadderRow
                key={`${rule.scope}:${rule.path}`}
                rule={rule}
                depth={depth}
                last={last}
                selected={rule.path === selected?.path}
                onSelect={() => void select(rule)}
              />
            ))}
          </nav>
          {selected ? (
            <RulePane
              key={selected.path}
              projectId={projectId}
              rule={selected}
              editing={editing}
              draft={draft}
              original={original}
              setEditing={setEditing}
              setDraft={setDraft}
              setOriginal={setOriginal}
              onSaved={() => {
                reload()
                pushToast('Saved')
              }}
            />
          ) : (
            <div className="rules-pane rules-pane--empty">
              <p className="rules-tab-muted">No rule file yet. Use Add to rules to start one.</p>
            </div>
          )}
        </div>
      )}
      {confirmNode}
    </div>
  )
}

interface LadderItem {
  rule: RuleInfo
  depth: number
  last: boolean
}

/**
 * Widest scope first: everywhere, the project root, then folders in path
 * order. A folder sits one step in from each rule folder above it, so
 * models/v2 hangs under models when both have a file.
 */
function buildLadder(rules: RuleInfo[]): LadderItem[] {
  const global = rules.filter((r) => r.scope === 'global')
  const project = rules
    .filter((r) => r.scope === 'project')
    .sort((a, b) => (a.dir ?? '').localeCompare(b.dir ?? ''))
  const dirs = project.map((r) => r.dir ?? '')
  const items = [
    ...global.map((rule) => ({ rule, depth: 0 })),
    ...project.map((rule) => {
      const dir = rule.dir ?? ''
      const above = dirs.filter((d) => d !== dir && (d === '' || dir.startsWith(`${d}/`))).length
      return { rule, depth: 1 + above }
    })
  ]
  // A row is last in its branch when the ladder steps back out to a shallower
  // row before another row at the same depth.
  return items.map((item, i) => {
    let last = true
    for (const next of items.slice(i + 1)) {
      if (next.depth < item.depth) break
      if (next.depth === item.depth) {
        last = false
        break
      }
    }
    return { ...item, last }
  })
}

function scopeName(rule: RuleInfo): string {
  if (rule.scope === 'global') return 'Everywhere'
  return rule.dir ? rule.dir : 'This project'
}

/** A path for display only: the home directory as ~. The renderer never acts on it. */
function tildify(p: string): string {
  return p.replace(/^\/Users\/[^/]+/, '~')
}

/** "now", "5m", "3h", "2d", "6w". */
function shortAge(ms: number): string {
  const minutes = Math.floor((Date.now() - ms) / 60_000)
  if (minutes < 1) return 'now'
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h`
  const days = Math.floor(hours / 24)
  if (days < 14) return `${days}d`
  return `${Math.floor(days / 7)}w`
}

function sizeAndAge(rule: RuleInfo): string {
  if (!rule.exists) return 'Not created'
  const parts: string[] = []
  if (rule.lines !== undefined) parts.push(`${rule.lines} ${rule.lines === 1 ? 'line' : 'lines'}`)
  if (rule.mtimeMs !== undefined) parts.push(shortAge(rule.mtimeMs))
  return parts.join(' · ')
}

function LadderRow({
  rule,
  depth,
  last,
  selected,
  onSelect
}: {
  rule: RuleInfo
  depth: number
  last: boolean
  selected: boolean
  onSelect: () => void
}): React.JSX.Element {
  const canOpen = rule.exists
  return (
    <button
      type="button"
      className={`rules-ladder-row${selected ? ' rules-ladder-row--selected' : ''}${last ? ' rules-ladder-row--last' : ''}${canOpen ? '' : ' rules-ladder-row--inert'}`}
      style={{ '--rule-depth': depth } as React.CSSProperties}
      data-rule={rule.scope}
      data-depth={depth}
      aria-current={selected ? 'true' : undefined}
      onClick={canOpen ? onSelect : undefined}
    >
      <span className="rules-ladder-name">{scopeName(rule)}</span>
      <span className="rules-ladder-path" title={rule.path}>
        {rule.relPath ?? tildify(rule.path)}
      </span>
      <span className="rules-ladder-meta">{sizeAndAge(rule)}</span>
    </button>
  )
}

function RulePane({
  projectId,
  rule,
  editing,
  draft,
  original,
  setEditing,
  setDraft,
  setOriginal,
  onSaved
}: {
  projectId: string
  rule: RuleInfo
  editing: boolean
  draft: string
  original: string
  setEditing: (v: boolean) => void
  setDraft: (v: string) => void
  setOriginal: (v: string) => void
  onSaved: () => void
}): React.JSX.Element {
  const [result, setResult] = useState<ReadFileResult | null>(null)
  const [version, setVersion] = useState(0)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const bodyRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let cancelled = false
    void readRule(projectId, rule.path).then((r) => {
      if (!cancelled) setResult(r)
    })
    return () => {
      cancelled = true
    }
  }, [projectId, rule.path, version])

  // Only a file inside the project can be written: files:write refuses the rest.
  const writable = rule.scope === 'project' && rule.exists && rule.relPath !== undefined
  const content = result?.ok ? result.content : ''
  const dirty = editing && draft !== original

  const startEdit = (): void => {
    setOriginal(content)
    setDraft(content)
    setSaveError(null)
    setEditing(true)
  }
  const cancel = (): void => {
    setEditing(false)
    setSaveError(null)
  }
  const save = async (): Promise<void> => {
    if (!writable || saving) return
    setSaving(true)
    setSaveError(null)
    try {
      const r = await writeFile(projectId, rule.relPath!, draft)
      if (r.ok) {
        setEditing(false)
        setVersion((v) => v + 1)
        onSaved()
      } else setSaveError(r.error ?? 'Could not save the file.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <section className="rules-pane" aria-label={`${scopeName(rule)} rules`}>
      <header className="rules-pane-head">
        <div className="rules-pane-title">
          <span className="rules-pane-name">{scopeName(rule)}</span>
          <span className="rules-pane-path" title={rule.path}>
            {tildify(rule.path)}
          </span>
        </div>
        {editing ? (
          <div className="rules-pane-actions">
            <Button variant="ghost" size="compact" onClick={cancel} disabled={saving}>
              Cancel
            </Button>
            <Button
              variant="filled"
              size="compact"
              onClick={() => void save()}
              disabled={saving || !dirty}
            >
              {saving ? 'Saving…' : 'Save'}
            </Button>
          </div>
        ) : writable ? (
          <Button variant="outlined" size="compact" onClick={startEdit} disabled={!result?.ok}>
            Edit
          </Button>
        ) : (
          <span className="rules-pane-note">Read only: outside this project</span>
        )}
      </header>

      {!editing && <DocOutline text={content} bodyRef={bodyRef} />}

      <div className="rules-pane-body" ref={bodyRef}>
        {!result && <p className="rules-tab-muted">Loading…</p>}
        {result && !result.ok && (
          <p className="rules-tab-error">Couldn’t read it: {result.error}</p>
        )}
        {result?.ok && editing && (
          <>
            <Textarea
              className="rules-editor"
              aria-label={`Edit ${scopeName(rule)} rules`}
              value={draft}
              spellCheck={false}
              autoFocus
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
                  e.preventDefault()
                  void save()
                } else if (e.key === 'Escape' && !dirty) {
                  e.preventDefault()
                  cancel()
                }
              }}
            />
            {saveError && <p className="rules-tab-error">{saveError}</p>}
          </>
        )}
        {result?.ok &&
          !editing &&
          (content.trim() ? (
            <MarkdownText text={content} />
          ) : (
            <p className="rules-tab-muted">This file is empty.</p>
          ))}
      </div>
    </section>
  )
}
