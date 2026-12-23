import { isShortcutMod } from '../../keyboard'
import { useEffect, useRef, useState } from 'react'
import { htmlToWiki, wikiToHtml } from './wikiEdit'
import './wiki-editor.css'

/**
 * Edits a Jira description as formatted text: headings, lists, code, links.
 * It opens from the wiki markup and hands back wiki markup, so Jira never sees
 * HTML (see wikiEdit.ts for what survives the trip). Text it can't edit
 * (tables, quotes, mentions, images) shows as a block or chip and is saved
 * back exactly as it was.
 */
const TOOLS = [
  { name: 'heading', label: 'H', title: 'Heading', className: 'wiki-tool--heading' },
  { name: 'bold', label: 'B', title: 'Bold', className: 'wiki-tool--bold' },
  { name: 'italic', label: 'I', title: 'Italic', className: 'wiki-tool--italic' },
  { name: 'bullets', label: 'List', title: 'Bulleted list', className: '' },
  { name: 'numbers', label: '1.', title: 'Numbered list', className: '' },
  {
    name: 'code',
    label: 'Code',
    title: 'Code (select text for inline code)',
    className: 'wiki-tool--code'
  },
  { name: 'link', label: 'Link', title: 'Link', className: '' }
]

export default function WikiEditor({
  wiki,
  people,
  onChange,
  onSubmit
}: {
  /** The markup it opens with. Later changes to this don't reset the editor. */
  wiki: string
  people?: Record<string, string>
  /** Called with the markup after every edit. */
  onChange: (wiki: string) => void
  /** ⌘Enter. */
  onSubmit: () => void
}): React.JSX.Element {
  const box = useRef<HTMLDivElement>(null)
  const range = useRef<Range | null>(null)
  const [linking, setLinking] = useState(false)
  const [url, setUrl] = useState('')

  useEffect(() => {
    if (!box.current) return
    box.current.innerHTML = wikiToHtml(wiki, people)
    box.current.focus()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- opens once with what it was given
  }, [])

  const sync = (): void => {
    if (box.current) onChange(htmlToWiki(box.current.innerHTML))
  }
  const run = (command: string, value?: string): void => {
    box.current?.focus()
    document.execCommand(command, false, value)
    sync()
  }
  const blockIs = (tag: string): boolean => {
    const node = window.getSelection()?.anchorNode
    const el = node instanceof Element ? node : node?.parentElement
    return Boolean(el?.closest(tag) && box.current?.contains(el))
  }
  const heading = (): void => run('formatBlock', blockIs('h2') ? 'p' : 'h2')
  const codeBlock = (): void => run('formatBlock', blockIs('pre') ? 'p' : 'pre')
  const inlineCode = (): void => {
    const sel = window.getSelection()
    const text = sel?.toString() ?? ''
    if (!text || text.includes('\n')) return
    run(
      'insertHTML',
      `<code>${text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</code>`
    )
  }
  const startLink = (): void => {
    const sel = window.getSelection()
    if (!sel || sel.rangeCount === 0 || !box.current?.contains(sel.anchorNode)) return
    range.current = sel.getRangeAt(0).cloneRange()
    setUrl('')
    setLinking(true)
  }
  const applyLink = (): void => {
    let href = url.trim()
    setLinking(false)
    if (!href) return
    if (!/^[a-z][a-z0-9+.-]*:/i.test(href)) href = `https://${href}`
    const sel = window.getSelection()
    if (range.current) {
      sel?.removeAllRanges()
      sel?.addRange(range.current)
    }
    box.current?.focus()
    if (sel?.isCollapsed) {
      const safe = href.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;')
      document.execCommand('insertHTML', false, `<a href="${safe}">${safe}</a>`)
    } else document.execCommand('createLink', false, href)
    sync()
  }

  const act = (name: string): void => {
    if (name === 'heading') heading()
    else if (name === 'bold') run('bold')
    else if (name === 'italic') run('italic')
    else if (name === 'bullets') run('insertUnorderedList')
    else if (name === 'numbers') run('insertOrderedList')
    else if (name === 'code') {
      if (window.getSelection()?.toString()) inlineCode()
      else codeBlock()
    } else startLink()
  }

  return (
    <div className="wiki-editor">
      <div className="wiki-toolbar" role="toolbar" aria-label="Formatting">
        {TOOLS.map((t) => (
          <button
            key={t.name}
            type="button"
            className={`wiki-tool ${t.className ?? ''}`.trim()}
            title={t.title}
            aria-label={t.title}
            // Keep the selection in the text while a button is pressed.
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => act(t.name)}
          >
            {t.label}
          </button>
        ))}
      </div>
      {linking && (
        <div className="wiki-link-row">
          <input
            autoFocus
            className="backlog-picker-input"
            aria-label="Link address"
            placeholder="Paste or type an address, then Enter"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            // Escape (handled by the panel, which blurs the box) or a click away closes it.
            onBlur={() => setLinking(false)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                applyLink()
              }
            }}
          />
        </div>
      )}
      <div
        ref={box}
        className="wiki-editable backlog-wiki"
        role="textbox"
        aria-multiline="true"
        aria-label="Description"
        contentEditable
        suppressContentEditableWarning
        spellCheck
        onInput={sync}
        onPaste={(e) => {
          // Plain text only: pasted web pages bring styles Jira can't hold.
          e.preventDefault()
          document.execCommand('insertText', false, e.clipboardData.getData('text/plain'))
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && isShortcutMod(e)) {
            e.preventDefault()
            onSubmit()
          }
        }}
      />
    </div>
  )
}
