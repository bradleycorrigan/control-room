import { useEffect, useState } from 'react'
import { Modal } from './primitives'
import CodeEditor from './CodeEditor'
import { readFile } from '../api'
import { lineOfSnippet } from '../lib/chatTools'

/** A file to open, and where: a line, or text to find the line of (an edit's new text). */
export interface FileFocus {
  path: string
  line: number | null
  find: string | null
}

export function FileViewer({
  focus,
  projectId,
  sessionId,
  onClose
}: {
  focus: FileFocus
  projectId: string
  sessionId?: string
  onClose: () => void
}): React.JSX.Element {
  const [state, setState] = useState<
    { ok: true; content: string } | { ok: false; error: string } | null
  >(null)
  useEffect(() => {
    let alive = true
    void readFile(projectId, focus.path, sessionId).then((r) => {
      if (alive) setState(r.ok ? { ok: true, content: r.content } : { ok: false, error: r.error })
    })
    return () => {
      alive = false
    }
  }, [projectId, sessionId, focus.path])
  const line =
    focus.line ?? (state?.ok && focus.find ? lineOfSnippet(state.content, focus.find) : null)
  return (
    <Modal
      title={focus.path}
      icon="FileText"
      width={900}
      onClose={onClose}
      className="cr-chat-viewer"
    >
      {state === null ? (
        <p className="cr-chat-viewer-note">Loading…</p>
      ) : state.ok ? (
        <CodeEditor
          path={focus.path}
          value={state.content}
          original={null}
          readOnly
          line={line ?? undefined}
          dirty={false}
          onChange={() => {}}
          onSave={() => {}}
          onCancel={onClose}
        />
      ) : (
        <p className="cr-chat-viewer-note" role="alert">
          {state.error}
        </p>
      )}
    </Modal>
  )
}
