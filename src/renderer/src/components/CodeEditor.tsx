import { keyText } from '../lib/platform'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { EditorState, type Extension } from '@codemirror/state'
import {
  EditorView,
  crosshairCursor,
  drawSelection,
  dropCursor,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  keymap,
  lineNumbers,
  rectangularSelection
} from '@codemirror/view'
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands'
import {
  HighlightStyle,
  bracketMatching,
  foldGutter,
  foldKeymap,
  indentOnInput,
  syntaxHighlighting
} from '@codemirror/language'
import { highlightSelectionMatches, search, searchKeymap } from '@codemirror/search'
import {
  autocompletion,
  closeBrackets,
  closeBracketsKeymap,
  completionKeymap
} from '@codemirror/autocomplete'
import { getChunks, unifiedMergeView } from '@codemirror/merge'
import { tags as t } from '@lezer/highlight'
import { sql } from '@codemirror/lang-sql'
import { yaml } from '@codemirror/lang-yaml'
import { javascript } from '@codemirror/lang-javascript'
import { python } from '@codemirror/lang-python'
import { markdown } from '@codemirror/lang-markdown'
import { json } from '@codemirror/lang-json'
import { css } from '@codemirror/lang-css'
import { html } from '@codemirror/lang-html'
import './code-editor.css'

/** The language for a path, by extension, and the name the status bar shows. */
function languageFor(path: string): { name: string; ext: Extension | null } {
  const ext = path.toLowerCase().split('.').pop() ?? ''
  switch (ext) {
    case 'sql':
      return { name: 'SQL', ext: sql() }
    case 'yml':
    case 'yaml':
      return { name: 'YAML', ext: yaml() }
    case 'ts':
    case 'tsx':
      return { name: 'TypeScript', ext: javascript({ typescript: true, jsx: ext === 'tsx' }) }
    case 'js':
    case 'jsx':
    case 'mjs':
    case 'cjs':
      return { name: 'JavaScript', ext: javascript({ jsx: ext === 'jsx' }) }
    case 'py':
      return { name: 'Python', ext: python() }
    case 'md':
    case 'markdown':
      return { name: 'Markdown', ext: markdown() }
    case 'json':
      return { name: 'JSON', ext: json() }
    case 'css':
      return { name: 'CSS', ext: css() }
    case 'html':
    case 'htm':
      return { name: 'HTML', ext: html() }
    default:
      return { name: 'Plain text', ext: null }
  }
}

// Syntax colours from the theme's terminal palette, so code reads the same
// here as in the agent's own pane, in every theme. No hex: every colour is a
// token.
const highlight = HighlightStyle.define([
  {
    tag: [t.keyword, t.controlKeyword, t.operatorKeyword, t.moduleKeyword],
    color: 'var(--term-ansi-5)'
  },
  { tag: [t.string, t.special(t.string), t.regexp], color: 'var(--term-ansi-2)' },
  { tag: [t.number, t.bool, t.null, t.atom], color: 'var(--term-ansi-3)' },
  {
    tag: [t.comment, t.lineComment, t.blockComment],
    color: 'var(--text-faint)',
    fontStyle: 'italic'
  },
  { tag: [t.function(t.variableName), t.function(t.propertyName)], color: 'var(--term-ansi-4)' },
  {
    tag: [t.propertyName, t.attributeName, t.definition(t.propertyName)],
    color: 'var(--term-ansi-6)'
  },
  { tag: [t.typeName, t.className, t.namespace], color: 'var(--term-ansi-3)' },
  { tag: [t.heading], color: 'var(--text)', fontWeight: '600' },
  { tag: [t.link, t.url], color: 'var(--accent)', textDecoration: 'underline' },
  { tag: [t.operator, t.punctuation, t.separator, t.bracket], color: 'var(--text-muted)' },
  { tag: t.invalid, color: 'var(--status-error)' }
])

const editorTheme = EditorView.theme({
  '&': { color: 'var(--text)', backgroundColor: 'var(--term-bg)' },
  '.cm-content': { caretColor: 'var(--accent)' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--accent)' },
  '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection': {
    backgroundColor: 'color-mix(in srgb, var(--accent) 28%, transparent)'
  },
  '.cm-gutters': {
    backgroundColor: 'var(--term-bg)',
    color: 'var(--text-faint)',
    border: 'none'
  },
  '.cm-activeLine': { backgroundColor: 'color-mix(in srgb, var(--text) 5%, transparent)' },
  '.cm-activeLineGutter': { backgroundColor: 'transparent', color: 'var(--text-muted)' },
  '.cm-matchingBracket': {
    backgroundColor: 'color-mix(in srgb, var(--accent) 22%, transparent)',
    outline: 'none'
  },
  '.cm-selectionMatch': { backgroundColor: 'color-mix(in srgb, var(--accent) 14%, transparent)' },
  '.cm-searchMatch': {
    backgroundColor: 'color-mix(in srgb, var(--status-attention) 28%, transparent)'
  },
  '.cm-searchMatch.cm-searchMatch-selected': {
    backgroundColor: 'color-mix(in srgb, var(--status-attention) 50%, transparent)'
  },
  '.cm-tooltip': {
    backgroundColor: 'var(--surface-raised)',
    border: '1px solid var(--border)',
    color: 'var(--text)'
  },
  '.cm-tooltip-autocomplete > ul > li[aria-selected]': {
    backgroundColor: 'var(--accent-soft)',
    color: 'var(--text)'
  },
  // The inline diff against the base: what you added, and what's gone.
  '.cm-changedLine, .cm-insertedLine': {
    backgroundColor: 'color-mix(in srgb, var(--status-done) 10%, transparent)'
  },
  '.cm-changedText': {
    backgroundColor: 'color-mix(in srgb, var(--status-done) 26%, transparent)'
  },
  '.cm-deletedChunk': {
    backgroundColor: 'color-mix(in srgb, var(--status-error) 10%, transparent)'
  },
  '.cm-deletedChunk .cm-deletedText, .cm-deletedChunk del': {
    backgroundColor: 'color-mix(in srgb, var(--status-error) 24%, transparent)',
    textDecoration: 'none'
  },
  '.cm-changedLineGutter': { backgroundColor: 'var(--status-done)' },
  '.cm-deletedLineGutter': { backgroundColor: 'var(--status-error)' }
})

/** A small "Undo change" on each changed block; the merge view's Accept means nothing here. */
function chunkControl(type: 'reject' | 'accept', action: (e: MouseEvent) => void): HTMLElement {
  if (type === 'accept') {
    const none = document.createElement('span')
    none.hidden = true
    return none
  }
  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'cm-undo-change'
  button.textContent = 'Undo change'
  button.title = 'Put this block back as it was in the base commit'
  button.onmousedown = (e) => action(e)
  return button
}

export interface CodeEditorProps {
  path: string
  value: string
  /** The file at the diff's base commit, for inline changes; null for a new file. */
  original: string | null
  onChange: (text: string) => void
  onSave: () => void
  /** Escape with nothing unsaved. */
  onCancel: () => void
  dirty: boolean
  /** Shows the file without letting you change it: no saving, no undo controls. */
  readOnly?: boolean
  /** A line (1-based) to put the cursor on and scroll to when the file opens. */
  line?: number
  /** Selects the whole of `line` instead of only putting the cursor on it. */
  selectLine?: boolean
  /** Grows to the height of its parent and scrolls inside, instead of capping at 70% of the window. */
  fill?: boolean
}

/**
 * A code editor for one file of the diff: line numbers, syntax colours,
 * brackets, folding, find and replace (⌘F), comment toggle (⌘/), word
 * completion, and the changes against the diff's base shown inline as you
 * type, each with an Undo change. ⌘S saves.
 */
export default function CodeEditor({
  path,
  value,
  original,
  onChange,
  onSave,
  onCancel,
  dirty,
  readOnly = false,
  line,
  selectLine = false,
  fill = false
}: CodeEditorProps): React.JSX.Element {
  const host = useRef<HTMLDivElement>(null)
  const view = useRef<EditorView | null>(null)
  const [cursor, setCursor] = useState({ line: 1, col: 1 })
  const [changes, setChanges] = useState(0)
  // Latest callbacks, read by the keymap without rebuilding the editor.
  const latest = useRef({ onChange, onSave, onCancel, dirty })
  useLayoutEffect(() => {
    latest.current = { onChange, onSave, onCancel, dirty }
  })
  const language = languageFor(path)

  useEffect(() => {
    if (!host.current) return
    const extensions: Extension[] = [
      lineNumbers(),
      highlightActiveLineGutter(),
      highlightSpecialChars(),
      history(),
      foldGutter(),
      drawSelection(),
      dropCursor(),
      EditorState.allowMultipleSelections.of(true),
      indentOnInput(),
      syntaxHighlighting(highlight, { fallback: true }),
      bracketMatching(),
      closeBrackets(),
      autocompletion(),
      rectangularSelection(),
      crosshairCursor(),
      highlightActiveLine(),
      highlightSelectionMatches(),
      search({ top: true }),
      keymap.of([
        {
          key: 'Mod-s',
          preventDefault: true,
          run: () => {
            latest.current.onSave()
            return true
          }
        },
        {
          key: 'Escape',
          run: () => {
            if (latest.current.dirty) return false
            latest.current.onCancel()
            return true
          }
        },
        ...closeBracketsKeymap,
        ...defaultKeymap,
        ...searchKeymap,
        ...historyKeymap,
        ...foldKeymap,
        ...completionKeymap,
        indentWithTab
      ]),
      editorTheme,
      EditorView.updateListener.of((u) => {
        if (u.docChanged) latest.current.onChange(u.state.doc.toString())
        if (u.docChanged || u.selectionSet) {
          const head = u.state.selection.main.head
          const line = u.state.doc.lineAt(head)
          setCursor({ line: line.number, col: head - line.from + 1 })
          setChanges(getChunks(u.state)?.chunks.length ?? 0)
        }
      })
    ]
    if (language.ext) extensions.push(language.ext)
    if (readOnly) extensions.push(EditorState.readOnly.of(true))
    if (original !== null)
      extensions.push(
        unifiedMergeView({
          original,
          gutter: true,
          highlightChanges: true,
          syntaxHighlightDeletions: true,
          mergeControls: chunkControl
        })
      )
    const v = new EditorView({
      state: EditorState.create({ doc: value, extensions }),
      parent: host.current
    })
    view.current = v
    if (line && line > 0) {
      const target = v.state.doc.line(Math.min(line, v.state.doc.lines))
      const at = target.from
      v.dispatch({
        selection: selectLine ? { anchor: target.from, head: target.to } : { anchor: at },
        effects: EditorView.scrollIntoView(at, { y: 'center' })
      })
    }
    setChanges(getChunks(v.state)?.chunks.length ?? 0)
    v.focus()
    return () => {
      v.destroy()
      view.current = null
    }
    // Built once per file: later text comes from the editor itself.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, original])

  return (
    <div className={'code-editor' + (fill ? ' code-editor--fill' : '')} data-code-editor={path}>
      <div ref={host} className="code-editor-host" aria-label={`Edit ${path}`} />
      <div className="code-editor-status">
        <span>
          Ln {cursor.line}, Col {cursor.col}
        </span>
        {original !== null && (
          <span data-code-editor-changes>
            {changes === 0
              ? 'No changes from base'
              : `${changes} changed ${changes === 1 ? 'block' : 'blocks'}`}
          </span>
        )}
        <span>{language.name}</span>
        <span className="code-editor-keys">
          {keyText(readOnly ? '⌘F find' : '⌘F find · ⌘/ comment · ⌘S save')}
        </span>
      </div>
    </div>
  )
}
