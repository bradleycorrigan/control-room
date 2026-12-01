import { useState } from 'react'
import { Button, IconButton, Input } from './primitives'
import NoteEditor from './NoteEditor'
import { openExternal } from '../api'
import { setProjectNotes, setProjectPinnedLinks, type PinnedLinkItem } from '../api-projects'
import type { PushToast } from '../state/useToasts'
import './project-overview.css'

interface Props {
  projectId: string
  notes: string
  pinnedLinks: PinnedLinkItem[]
  /** A save landed: the caller reloads its project list. */
  onChanged: () => void
  pushToast: PushToast
}

/** Where a link goes, in a few characters, so two with one title can be told apart. */
function hostOf(url: string): string {
  try {
    return new URL(url).host.replace(/^www\./, '')
  } catch {
    return url
  }
}

/**
 * A project's page, Notion-style: a Markdown note (NoteEditor) you click to edit and a
 * short list of links you want one click away. One column; saving is quiet.
 */
export default function ProjectNotes({
  projectId,
  notes,
  pinnedLinks,
  onChanged,
  pushToast
}: Props): React.JSX.Element {
  return (
    <section className="overview-section project-notes" aria-label="Notes">
      <NoteEditor
        resetKey={projectId}
        notes={notes}
        save={(text) => setProjectNotes(projectId, text)}
        heading="Notes"
        ariaLabel="Project note, Markdown"
        emptyText="Add a note: what this project is, how to run it, what is next."
        onChanged={onChanged}
        pushToast={pushToast}
      />
      <PinnedLinks
        projectId={projectId}
        links={pinnedLinks}
        onChanged={onChanged}
        pushToast={pushToast}
      />
    </section>
  )
}

function PinnedLinks({
  projectId,
  links,
  onChanged,
  pushToast
}: {
  projectId: string
  links: PinnedLinkItem[]
  onChanged: () => void
  pushToast: PushToast
}): React.JSX.Element {
  const [list, setList] = useState(links)
  const [adding, setAdding] = useState(false)
  const [title, setTitle] = useState('')
  const [url, setUrl] = useState('')
  const [error, setError] = useState<string | null>(null)

  const [syncedId, setSyncedId] = useState(projectId)
  if (projectId !== syncedId) {
    setSyncedId(projectId)
    setList(links)
    setAdding(false)
  }

  const persist = async (next: PinnedLinkItem[]): Promise<boolean> => {
    const previous = list
    setList(next)
    const res = await setProjectPinnedLinks(projectId, next)
    if (!res.ok) {
      setList(previous)
      setError(res.error ?? 'Could not save the links.')
      return false
    }
    setError(null)
    if (res.links) setList(res.links)
    onChanged()
    return true
  }

  const add = async (): Promise<void> => {
    const raw = url.trim()
    if (raw === '') {
      setError('Paste a link first.')
      return
    }
    // "example.com/docs" is what people paste.
    const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(raw) ? raw : `https://${raw}`
    const ok = await persist([...list, { id: '', title: title.trim(), url: withScheme }])
    if (ok) {
      setTitle('')
      setUrl('')
      setAdding(false)
    }
  }

  const move = (index: number, by: -1 | 1): void => {
    const next = [...list]
    const [item] = next.splice(index, 1)
    next.splice(index + by, 0, item)
    void persist(next)
  }

  const open = (link: PinnedLinkItem): void => {
    void openExternal(link.url).then((err) => {
      if (err) pushToast(`Could not open the link: ${err}`)
    })
  }

  return (
    <div className="project-links">
      <div className="project-note-head">
        <h3 className="overview-section-header">Pinned links</h3>
      </div>
      {list.length > 0 && (
        <ul className="project-links-list">
          {list.map((link, i) => (
            <li key={link.id} className="project-link-row">
              <button
                type="button"
                className="project-link-open"
                title={link.url}
                onClick={() => open(link)}
              >
                <span className="project-link-title">
                  <bdi>{link.title}</bdi>
                </span>
                <span className="project-link-host">{hostOf(link.url)}</span>
              </button>
              <span className="project-link-actions">
                {i > 0 && (
                  <IconButton
                    icon="ArrowUp"
                    label="Move up"
                    size={28}
                    variant="ghost"
                    onClick={() => move(i, -1)}
                  />
                )}
                {i < list.length - 1 && (
                  <IconButton
                    icon="ArrowDown"
                    label="Move down"
                    size={28}
                    variant="ghost"
                    onClick={() => move(i, 1)}
                  />
                )}
                <IconButton
                  icon="X"
                  label={`Remove ${link.title}`}
                  size={28}
                  variant="ghost"
                  onClick={() => void persist(list.filter((l) => l.id !== link.id))}
                />
              </span>
            </li>
          ))}
        </ul>
      )}
      {adding ? (
        <form
          className="project-link-form"
          onSubmit={(e) => {
            e.preventDefault()
            void add()
          }}
        >
          <Input
            autoFocus
            aria-label="Link title"
            placeholder="Title"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
          <Input
            aria-label="Link address"
            placeholder="https://"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
          />
          <Button type="submit" variant="outlined" size="compact">
            Add
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="compact"
            onClick={() => {
              setAdding(false)
              setError(null)
            }}
          >
            Cancel
          </Button>
        </form>
      ) : (
        <Button
          variant="ghost"
          size="compact"
          className="project-link-add"
          onClick={() => setAdding(true)}
        >
          Add link
        </Button>
      )}
      {error && <p className="settings-error">{error}</p>}
    </div>
  )
}
