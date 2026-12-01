import { useEffect, useRef, useState } from 'react'
import type { ReadFileResult } from '../api'
import { parseFrontmatter } from '../lib/frontmatter'
import { Button, IconButton, Modal, Skeleton } from './primitives'
import CopyButton from './CopyButton'
import DocOutline from './DocOutline'
import MarkdownText from './MarkdownText'
import './doc-reader.css'

/**
 * A skill or rule file, whole, to read. `inline` draws it as a pane beside a
 * list (the Skills tab); without it, a dialog. Read-only; "Open in Files"
 * goes to the editor when the file is inside the project. Give it `onStep`
 * and ←/→ (or K/J) move to the previous or next document in the list.
 */
export default function DocReader({
  title,
  location,
  load,
  onOpenInFiles,
  onStep,
  position,
  inline = false,
  onClose
}: {
  title: string
  /** Where the file lives, shown under the title. */
  location: string
  load: () => Promise<ReadFileResult>
  /** Only when the file can be edited from the Files tab. */
  onOpenInFiles?: () => void
  /** Moves to the previous (-1) or next (1) document. Absent: no stepping. */
  onStep?: (delta: -1 | 1) => void
  /** "2 of 5", beside the step buttons. */
  position?: string
  inline?: boolean
  onClose: () => void
}): React.JSX.Element {
  const [result, setResult] = useState<ReadFileResult | null>(null)
  const [version, setVersion] = useState(0)
  const bodyRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let cancelled = false
    void load()
      .catch((e: unknown): ReadFileResult => ({ ok: false, error: String(e) }) as ReadFileResult)
      .then((r) => {
        if (!cancelled) setResult(r)
      })
    return () => {
      cancelled = true
    }
    // Per file and per Retry: the caller remounts this for each file.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version])

  useEffect(() => {
    if (!inline && !onStep) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented) return
      const t = e.target as HTMLElement | null
      if (t && (t.closest('input, textarea, select') || t.isContentEditable)) return
      if (e.key === 'ArrowLeft' || e.key === 'k') onStep?.(-1)
      else if (e.key === 'ArrowRight' || e.key === 'j') onStep?.(1)
      else if (e.key === 'Escape' && inline) onClose()
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [inline, onStep, onClose])

  const raw = result?.ok ? result.content : ''
  const { props: properties } = parseFrontmatter(raw)

  const actions = (
    <>
      {onStep && (
        <>
          {position && <span className="doc-reader-position">{position}</span>}
          <IconButton
            icon="ChevronLeft"
            label="Previous"
            tooltip="Previous (←)"
            size={28}
            variant="ghost"
            onClick={() => onStep(-1)}
          />
          <IconButton
            icon="ChevronRight"
            label="Next"
            tooltip="Next (→)"
            size={28}
            variant="ghost"
            onClick={() => onStep(1)}
          />
        </>
      )}
      {result?.ok && <CopyButton text={raw} label="Copy" />}
      {onOpenInFiles && (
        <Button variant="ghost" size="compact" onClick={onOpenInFiles}>
          Open in Files
        </Button>
      )}
    </>
  )

  const content = (
    <>
      {properties.length > 0 && (
        <dl className="doc-reader-props" aria-label="Properties">
          {properties.map((p) => (
            <div key={p.key} className="doc-reader-prop">
              <dt>{p.key}</dt>
              <dd>{p.value}</dd>
            </div>
          ))}
        </dl>
      )}
      {result?.ok && <DocOutline text={raw} bodyRef={bodyRef} />}
      <div className="doc-reader-body" ref={bodyRef}>
        {!result && (
          <div className="doc-reader-skeleton" role="status" aria-label="Loading">
            <Skeleton shape="row" height={20} width="40%" />
            <Skeleton shape="row" height={14} />
            <Skeleton shape="row" height={14} width="90%" />
            <Skeleton shape="row" height={14} width="75%" />
            <Skeleton shape="row" height={14} width="85%" />
          </div>
        )}
        {result && !result.ok && (
          <div className="doc-reader-error" role="alert">
            <p>Couldn’t read it.</p>
            <p className="doc-reader-error-detail">{result.error}</p>
            <Button
              variant="outlined"
              size="compact"
              onClick={() => {
                setResult(null)
                setVersion((v) => v + 1)
              }}
            >
              Retry
            </Button>
          </div>
        )}
        {result?.ok &&
          (raw.trim() ? (
            <MarkdownText text={raw} />
          ) : (
            <p className="doc-reader-muted">This file is empty.</p>
          ))}
      </div>
    </>
  )

  if (inline) {
    return (
      <section className="rules-pane doc-reader doc-reader--inline" aria-label={title}>
        <header className="rules-pane-head">
          <div className="rules-pane-title">
            <span className="rules-pane-name">{title}</span>
            <span className="rules-pane-path" title={location}>
              {location}
            </span>
          </div>
          <div className="doc-reader-actions">{actions}</div>
          <IconButton icon="X" label="Close" size={28} variant="ghost" onClick={onClose} />
        </header>
        {content}
      </section>
    )
  }

  return (
    <Modal title={title} icon="FileText" width={760} onClose={onClose} className="doc-reader">
      <div className="doc-reader-meta">
        <span className="doc-reader-location" title={location}>
          {location}
        </span>
        <div className="doc-reader-actions">{actions}</div>
      </div>
      {content}
    </Modal>
  )
}
