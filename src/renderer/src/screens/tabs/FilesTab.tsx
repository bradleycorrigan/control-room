import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  getFileTree,
  readFile,
  searchFiles,
  writeFile,
  type FileSearchMatch,
  type FileTreeEntry
} from '../../api'
import { onRequestOpenFile } from './openFileBus'
import { Button, Input } from '../../components/primitives'
import CodeEditor from '../../components/CodeEditor'
import { rankFiles, type FileMatch } from '../../lib/fuzzy-files'
import './FilesTab.css'

interface Props {
  projectId: string
  sessionId?: string
}

// A tree node built by splitting the flat, posix-relative paths getFileTree
// returns on "/" (plan 2.2, Files paragraph). No path is ever constructed
// here — every relPath used for readFile/writeFile/searchFiles is one the
// tree or a search result already handed back.
interface TreeDir {
  name: string
  dirs: Map<string, TreeDir>
  files: string[] // full relPath
}

function buildTree(entries: FileTreeEntry[]): TreeDir {
  const root: TreeDir = { name: '', dirs: new Map(), files: [] }
  for (const entry of entries) {
    const parts = entry.path.split('/')
    let node = root
    for (let i = 0; i < parts.length - 1; i++) {
      const part = parts[i]
      let next = node.dirs.get(part)
      if (!next) {
        next = { name: part, dirs: new Map(), files: [] }
        node.dirs.set(part, next)
      }
      node = next
    }
    node.files.push(entry.path)
  }
  return root
}

const TREE_WIDTH_KEY = 'files-tab-tree-width'
const TREE_DEFAULT = 320
const TREE_MIN = 200

function readTreeWidth(): number {
  try {
    const saved = Number(localStorage.getItem(TREE_WIDTH_KEY))
    if (Number.isFinite(saved) && saved >= TREE_MIN) return saved
  } catch {
    // No storage: use the default.
  }
  return TREE_DEFAULT
}

const MAX_FILE_RESULTS = 50
const MAX_CONTENT_RESULTS = 20

/** A path with the characters the search matched in bold. `offset` is where `text` starts in the full path. */
function Highlighted({
  text,
  offset,
  hits
}: {
  text: string
  offset: number
  hits: Set<number>
}): React.JSX.Element {
  const parts: React.ReactNode[] = []
  let run = ''
  let runHit = false
  const flush = (): void => {
    if (!run) return
    parts.push(
      runHit ? (
        <b key={parts.length} className="files-tab-hit">
          {run}
        </b>
      ) : (
        run
      )
    )
    run = ''
  }
  for (let i = 0; i < text.length; i++) {
    const hit = hits.has(offset + i)
    if (hit !== runHit) flush()
    runHit = hit
    run += text[i]
  }
  flush()
  return <>{parts}</>
}

function FileResult({
  match,
  active,
  onOpen,
  onHover
}: {
  match: FileMatch
  active: boolean
  onOpen: () => void
  onHover: () => void
}): React.JSX.Element {
  const hits = new Set(match.positions)
  const name = match.path.slice(match.nameStart)
  const dir = match.path.slice(0, match.nameStart).replace(/\/$/, '')
  return (
    <button
      type="button"
      role="option"
      aria-selected={active}
      tabIndex={-1}
      data-file-result={match.path}
      title={match.path}
      className={'files-tab-file-result' + (active ? ' files-tab-file-result-active' : '')}
      onClick={onOpen}
      onMouseMove={onHover}
    >
      <span className="files-tab-file-result-name">
        <Highlighted text={name} offset={match.nameStart} hits={hits} />
      </span>
      {dir && (
        <span className="files-tab-file-result-dir">
          <Highlighted text={dir} offset={0} hits={hits} />
        </span>
      )}
    </button>
  )
}

type SaveState = 'clean' | 'dirty' | 'saving' | 'saved' | 'error'

export default function FilesTab({ projectId, sessionId }: Props): React.JSX.Element {
  // The shared `.project-detail-body` ancestor has no bounded height (it's a
  // plain padded block), so a CSS `height: 100%` two-pane layout collapses to
  // the content's own height instead of a fixed panel. Rather than touch that
  // shared file (a sequential-milestone file per CLAUDE.md), measure the
  // available viewport space ourselves and apply it as an explicit pixel
  // height, independent of whatever the ancestor chain does.
  const containerRef = useRef<HTMLDivElement>(null)
  const [panelHeight, setPanelHeight] = useState<number | null>(null)

  useLayoutEffect(() => {
    const el = containerRef.current
    if (!el) return

    const BOTTOM_MARGIN = 24
    const MIN_HEIGHT = 320

    const recompute = (): void => {
      const top = el.getBoundingClientRect().top
      const available = window.innerHeight - top - BOTTOM_MARGIN
      setPanelHeight(Math.max(MIN_HEIGHT, Math.round(available)))
    }

    recompute()
    // The header above can still be settling on the first frame, so measure
    // once more after it has laid out.
    const frame = requestAnimationFrame(recompute)
    window.addEventListener('resize', recompute)
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('resize', recompute)
    }
  }, [])

  // The tree's width: dragged on its right edge, kept between sessions.
  const [treeWidth, setTreeWidth] = useState(readTreeWidth)
  const [dragging, setDragging] = useState(false)
  const startResize = (e: React.PointerEvent<HTMLDivElement>): void => {
    e.preventDefault()
    const panel = containerRef.current
    if (!panel) return
    const box = panel.getBoundingClientRect()
    const max = Math.max(TREE_MIN, box.width / 2)
    const widthAt = (clientX: number): number =>
      Math.round(Math.min(max, Math.max(TREE_MIN, clientX - box.left)))
    setDragging(true)
    const onMove = (ev: PointerEvent): void => setTreeWidth(widthAt(ev.clientX))
    const onUp = (ev: PointerEvent): void => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      setDragging(false)
      const width = widthAt(ev.clientX)
      setTreeWidth(width)
      try {
        localStorage.setItem(TREE_WIDTH_KEY, String(width))
      } catch {
        // Not remembered; the width still holds for this visit.
      }
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }

  const [entries, setEntries] = useState<FileTreeEntry[]>([])
  const [treeLoading, setTreeLoading] = useState(true)
  const [treeError, setTreeError] = useState<string | null>(null)
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set())

  const [selectedPath, setSelectedPath] = useState<string | null>(null)
  const [content, setContent] = useState('')
  const [savedContent, setSavedContent] = useState('')
  const [contentLoading, setContentLoading] = useState(false)
  const [contentError, setContentError] = useState<string | null>(null)
  const [saveState, setSaveState] = useState<SaveState>('clean')
  const [saveError, setSaveError] = useState<string | null>(null)

  const [query, setQuery] = useState('')
  const [searchResults, setSearchResults] = useState<FileSearchMatch[]>([])
  const [searching, setSearching] = useState(false)
  const [searchError, setSearchError] = useState<string | null>(null)

  // Set when a search result was clicked, so the load-content effect below
  // knows to scroll to and select that line once the content arrives.
  const [jumpLine, setJumpLine] = useState<number | null>(null)

  // Find a file by name: matches every path in the project, not only the
  // folders that are open. ⌘P focuses the box while this tab is showing.
  const searchInputRef = useRef<HTMLInputElement>(null)
  const resultsRef = useRef<HTMLDivElement>(null)
  const [activeIndex, setActiveIndex] = useState(0)

  // Mount + refresh on project/session change. setState only ever happens
  // inside a promise callback, mirroring GitTab/RulesTab's pattern
  // (react-hooks/set-state-in-effect).
  useEffect(() => {
    let cancelled = false

    Promise.resolve().then(() => {
      if (cancelled) return
      setTreeLoading(true)
      setSelectedPath(null)
      setContent('')
      setSavedContent('')
      setSaveState('clean')
      setContentError(null)
    })

    getFileTree(projectId, sessionId)
      .then((result) => {
        if (cancelled) return
        setEntries(result)
        setTreeError(null)
      })
      .catch(() => {
        if (cancelled) return
        setTreeError('Could not load the file tree.')
        setEntries([])
      })
      .finally(() => {
        if (!cancelled) setTreeLoading(false)
      })

    return () => {
      cancelled = true
    }
  }, [projectId, sessionId])

  const openFile = useCallback(
    (relPath: string, line?: number): void => {
      setSelectedPath(relPath)
      setContentLoading(true)
      setContentError(null)
      setSaveState('clean')
      setSaveError(null)
      setJumpLine(line ?? null)

      readFile(projectId, relPath, sessionId)
        .then((result) => {
          if (result.ok) {
            setContent(result.content)
            setSavedContent(result.content)
            setContentError(null)
          } else {
            setContent('')
            setSavedContent('')
            setContentError(result.error)
          }
        })
        .catch(() => {
          setContent('')
          setSavedContent('')
          setContentError('Could not read this file.')
        })
        .finally(() => setContentLoading(false))
    },
    [projectId, sessionId]
  )

  // Rules/Skills cards dispatch this to open a file here as if it had been
  // clicked in the tree (plan 2.2: "Clicking a card opens its SKILL.md /
  // CLAUDE.md in the Files editor").
  useEffect(() => {
    return onRequestOpenFile((request) => {
      if (request.projectId !== projectId) return
      openFile(request.relPath)
    })
  }, [projectId, openFile])

  const handleSave = async (): Promise<void> => {
    if (!selectedPath || saveState === 'saving') return
    setSaveState('saving')
    setSaveError(null)
    try {
      const result = await writeFile(projectId, selectedPath, content, sessionId)
      if (result.ok) {
        setSavedContent(content)
        setSaveState('saved')
      } else {
        setSaveState('error')
        setSaveError(result.error ?? 'Save failed.')
      }
    } catch {
      setSaveState('error')
      setSaveError('Save failed.')
    }
  }

  const handleContentChange = (value: string): void => {
    setContent(value)
    if (saveState !== 'saving') {
      setSaveState(value === savedContent ? 'clean' : 'dirty')
    }
  }

  const toggleDir = (path: string): void => {
    setCollapsed((prev) => {
      const next = new Set(prev)
      if (next.has(path)) next.delete(path)
      else next.add(path)
      return next
    })
  }

  const tree = useMemo(() => buildTree(entries), [entries])

  const fileMatches = useMemo(
    () =>
      rankFiles(
        entries.map((e) => e.path),
        query,
        MAX_FILE_RESULTS
      ),
    [entries, query]
  )
  const active = Math.min(activeIndex, Math.max(fileMatches.length - 1, 0))

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.metaKey && !e.shiftKey && !e.altKey && !e.ctrlKey && e.key.toLowerCase() === 'p') {
        e.preventDefault()
        searchInputRef.current?.focus()
        searchInputRef.current?.select()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  useEffect(() => {
    resultsRef.current
      ?.querySelector('.files-tab-file-result-active')
      ?.scrollIntoView({ block: 'nearest' })
  }, [active, fileMatches])

  const onSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>): void => {
    if (e.key === 'ArrowDown' && fileMatches.length > 0) {
      e.preventDefault()
      setActiveIndex(Math.min(active + 1, fileMatches.length - 1))
    } else if (e.key === 'ArrowUp' && fileMatches.length > 0) {
      e.preventDefault()
      setActiveIndex(Math.max(active - 1, 0))
    } else if (e.key === 'Enter' && fileMatches[active]) {
      e.preventDefault()
      openFile(fileMatches[active].path)
    } else if (e.key === 'Escape' && query) {
      e.preventDefault()
      e.stopPropagation()
      void runSearch('')
    }
  }

  const runSearch = async (q: string): Promise<void> => {
    setQuery(q)
    setActiveIndex(0)
    if (q.trim().length === 0) {
      setSearchResults([])
      setSearchError(null)
      setSearching(false)
      return
    }
    setSearching(true)
    try {
      const results = await searchFiles(projectId, q, sessionId)
      setSearchResults(results)
      setSearchError(null)
    } catch {
      setSearchResults([])
      setSearchError('Search failed.')
    } finally {
      setSearching(false)
    }
  }

  const jumpToMatch = (match: FileSearchMatch): void => {
    openFile(match.path, match.line)
  }

  const dirty = saveState === 'dirty'

  return (
    <div
      className="files-tab"
      ref={containerRef}
      style={panelHeight != null ? { height: panelHeight } : undefined}
    >
      <div className="files-tab-tree-pane" style={{ width: treeWidth }}>
        <div className="files-tab-search">
          <Input
            ref={searchInputRef}
            type="text"
            className="files-tab-search-input"
            placeholder="Find a file  ⌘P"
            aria-label="Find a file"
            value={query}
            onChange={(e) => runSearch(e.target.value)}
            onKeyDown={onSearchKeyDown}
            spellCheck={false}
          />
        </div>

        {query.trim().length > 0 && (
          <div className="files-tab-search-results" ref={resultsRef} role="listbox">
            {!treeLoading && fileMatches.length === 0 && (
              <div className="files-tab-empty">No file names match.</div>
            )}
            {fileMatches.map((match, i) => (
              <FileResult
                key={match.path}
                match={match}
                active={i === active}
                onOpen={() => openFile(match.path)}
                onHover={() => setActiveIndex(i)}
              />
            ))}
            {searchError && <div className="files-tab-error">{searchError}</div>}
            {!searchError && searchResults.length > 0 && (
              <>
                <div className="files-tab-search-heading">In file contents</div>
                {searchResults.slice(0, MAX_CONTENT_RESULTS).map((match, i) => (
                  <button
                    type="button"
                    key={`${match.path}:${match.line}:${i}`}
                    className="files-tab-search-result"
                    onClick={() => jumpToMatch(match)}
                  >
                    <span className="files-tab-search-result-path">
                      {match.path}:{match.line}
                    </span>
                    <span className="files-tab-search-result-text">{match.text}</span>
                  </button>
                ))}
              </>
            )}
            {searching && <span className="files-tab-muted">Searching contents…</span>}
          </div>
        )}

        {treeLoading && <div className="files-tab-muted">Loading files…</div>}
        {!treeLoading && treeError && <div className="files-tab-error">{treeError}</div>}
        {!treeLoading && !treeError && entries.length === 0 && (
          <div className="files-tab-empty">No files found.</div>
        )}
        {!treeLoading && !treeError && entries.length > 0 && query.trim().length === 0 && (
          <div className="files-tab-tree">
            <TreeDirView
              dir={tree}
              basePath=""
              depth={0}
              collapsed={collapsed}
              onToggleDir={toggleDir}
              selectedPath={selectedPath}
              onSelectFile={openFile}
            />
          </div>
        )}
      </div>

      <div
        className="files-tab-resize"
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize the file list"
        data-dragging={dragging || undefined}
        onPointerDown={startResize}
      />

      <div className="files-tab-editor-pane">
        {!selectedPath && <div className="files-tab-empty-state">Pick a file from the tree.</div>}

        {selectedPath && (
          <>
            <div className="files-tab-editor-header">
              <span className="files-tab-editor-path">{selectedPath}</span>
              <span
                className={
                  'files-tab-save-word files-tab-save-word-' +
                  (saveState === 'error' ? 'error' : saveState)
                }
              >
                {saveState === 'saving' && 'Saving…'}
                {saveState === 'saved' && 'Saved'}
                {saveState === 'dirty' && 'Unsaved changes'}
                {saveState === 'clean' && 'Saved'}
                {saveState === 'error' && 'Save failed'}
              </span>
              <Button
                variant="filled"
                size="compact"
                disabled={!dirty || contentLoading || Boolean(contentError)}
                onClick={handleSave}
              >
                Save
              </Button>
            </div>

            {saveError && <div className="files-tab-error">{saveError}</div>}

            {contentLoading && <div className="files-tab-muted">Loading…</div>}
            {!contentLoading && contentError && (
              <div className="files-tab-error">{contentError}</div>
            )}
            {!contentLoading && !contentError && (
              <CodeEditor
                key={selectedPath}
                path={selectedPath}
                value={content}
                original={null}
                onChange={handleContentChange}
                onSave={() => void handleSave()}
                onCancel={() => {}}
                dirty={dirty}
                line={jumpLine ?? undefined}
                selectLine
                fill
              />
            )}
          </>
        )}
      </div>
    </div>
  )
}

function TreeDirView({
  dir,
  basePath,
  depth,
  collapsed,
  onToggleDir,
  selectedPath,
  onSelectFile
}: {
  dir: TreeDir
  basePath: string
  depth: number
  collapsed: Set<string>
  onToggleDir: (path: string) => void
  selectedPath: string | null
  onSelectFile: (relPath: string) => void
}): React.JSX.Element {
  const sortedDirs = Array.from(dir.dirs.values()).sort((a, b) => a.name.localeCompare(b.name))
  const sortedFiles = [...dir.files].sort((a, b) => a.localeCompare(b))

  return (
    <>
      {sortedDirs.map((child) => {
        const childPath = basePath ? `${basePath}/${child.name}` : child.name
        const isCollapsed = collapsed.has(childPath)
        return (
          <div key={childPath} className="files-tab-tree-node">
            <button
              type="button"
              className="files-tab-tree-dir"
              style={{ paddingLeft: 8 + depth * 14 }}
              onClick={() => onToggleDir(childPath)}
              title={childPath}
              aria-expanded={!isCollapsed}
            >
              <span className="files-tab-tree-caret">{isCollapsed ? '▸' : '▾'}</span>
              {child.name}
            </button>
            {!isCollapsed && (
              <TreeDirView
                dir={child}
                basePath={childPath}
                depth={depth + 1}
                collapsed={collapsed}
                onToggleDir={onToggleDir}
                selectedPath={selectedPath}
                onSelectFile={onSelectFile}
              />
            )}
          </div>
        )
      })}
      {sortedFiles.map((relPath) => {
        const name = relPath.slice(relPath.lastIndexOf('/') + 1)
        const isSelected = relPath === selectedPath
        return (
          <button
            type="button"
            key={relPath}
            className={'files-tab-tree-file' + (isSelected ? ' files-tab-tree-file-selected' : '')}
            style={{ paddingLeft: 8 + depth * 14 }}
            onClick={() => onSelectFile(relPath)}
            title={relPath}
            aria-current={isSelected ? 'true' : undefined}
          >
            {name}
          </button>
        )
      })}
    </>
  )
}
