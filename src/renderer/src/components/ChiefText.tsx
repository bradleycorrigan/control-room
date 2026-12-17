import { Fragment, useContext, useState } from 'react'
import type { LiveSession } from '../../../main/store/types'
import { linkSessionTitles, resolveNoteLink } from '../lib/noteLinks'
import {
  findPr,
  linkPullRequests,
  linkTickets,
  prTarget,
  replyOptions,
  splitSessionLists
} from '../lib/chiefParts'
import { ChiefContext } from '../state/useChief'
import { useChiefKnown, type ChiefKnown } from '../state/useChiefKnown'
import { openExternal } from '../api'
import MarkdownText from './MarkdownText'
import PrChip from './PrChip'
import { SessionChip, SessionRows, TicketChip } from './ChiefChips'
import { FileViewer, type FileFocus } from './FileViewer'
import { Pill } from './primitives'
import './chief-chips.css'

const FILE_PREFIX = 'file:'

/** Where a path is: a project's own checkout, or one of its sessions' worktrees. */
function locate(
  path: string,
  known: ChiefKnown,
  sessions: LiveSession[]
): { projectId: string; sessionId?: string; rel: string } | null {
  for (const s of sessions) {
    const r = s.record
    if (r && !r.deletedAt && path.startsWith(`${r.worktreePath}/`))
      return { projectId: r.projectId, sessionId: r.id, rel: path.slice(r.worktreePath.length + 1) }
  }
  for (const p of known.projects) {
    if (p.id === 'general') continue
    if (path.startsWith(`${p.repoPath}/`))
      return { projectId: p.id, rel: path.slice(p.repoPath.length + 1) }
  }
  return null
}

const PATH_RE =
  /(`[^`\n]*`|\[[^\]]*\]\([^)]*\)|\[\[[^\]]*\]\])|(?<![\w/.~:-])(\/[\w.@+-]+(?:\/[\w.@+-]+)+)(?::(\d+))?/g

/** `[[file:/abs/path:12]]` for each path inside one of your projects. */
function linkFiles(text: string, known: ChiefKnown, sessions: LiveSession[]): string {
  if (known.projects.length === 0) return text
  const wrap = (path: string, line?: string): string | null =>
    locate(path, known, sessions) ? `[[${FILE_PREFIX}${path}${line ? `:${line}` : ''}]]` : null
  return text.replace(PATH_RE, (m, skip?: string, raw?: string, line?: string) => {
    // A sentence's full stop is not part of the file name.
    const path = raw?.replace(/\.+$/, '')
    const tail = raw && path !== raw ? raw.slice(path!.length) : ''
    if (skip) {
      const inner = /^`(\/[^`\s]+?)(?::(\d+))?`$/.exec(skip)
      return (inner && wrap(inner[1], inner[2])) ?? skip
    }
    return path ? (wrap(path, line) ?? m.slice(0, m.length - tail.length)) + tail : m
  })
}

/**
 * Anything the chief says, as Markdown: **bold**, lists and `code` drawn, and
 * the things it names drawn as parts: a session's name as a chip that opens
 * it, a pull request of yours (#42 or its address) as a chip, a ticket key on
 * your board as a chip, a list of sessions as rows, a path inside a project as
 * a link that opens the file, and a question that offers choices as buttons.
 * Used in the Chief tab's chat, the chief panel, the ⌘K answer and Home's /ask
 * cards. Sessions and the openers come from the props, or from the chief's
 * context when there is one. Names it does not know stay plain words.
 */
export default function ChiefText({
  text,
  sessions,
  onOpenSession,
  onChoose
}: {
  text: string
  sessions?: LiveSession[]
  /** Opens a session by its live key. */
  onOpenSession?: (liveKey: string) => void
  /** Sends the words of a choice the reply offers. Left out: no buttons. */
  onChoose?: (words: string) => void
}): React.JSX.Element {
  const ui = useContext(ChiefContext)
  const list = sessions ?? ui?.sessions ?? []
  const open = onOpenSession ?? ui?.openSessionKey
  const known = useChiefKnown(list)
  const [file, setFile] = useState<FileFocus | null>(null)
  const [fileWhere, setFileWhere] = useState<{ projectId: string; sessionId?: string } | null>(null)

  const renderLink = (target: string): React.ReactNode | null => {
    if (target.startsWith(FILE_PREFIX)) {
      const m = /^(.*?)(?::(\d+))?$/.exec(target.slice(FILE_PREFIX.length))!
      const where = locate(m[1], known, list)
      if (!where) return null
      return (
        <button
          type="button"
          className="cr-chief-file"
          data-chief-file={where.rel}
          title="Open file"
          onClick={() => {
            setFileWhere(where)
            setFile({ path: where.rel, line: m[2] ? Number(m[2]) : null, find: null })
          }}
        >
          {where.rel}
        </button>
      )
    }
    const pr = prTarget(target)
    if (pr) {
      const hit = findPr(known, pr.number, pr.repo)
      if (!hit) return null
      const rec = list.find((s) => s.record?.id === hit.sessionId)
      return (
        <PrChip
          pr={{
            number: hit.number,
            url: hit.url,
            state: hit.state,
            isDraft: hit.isDraft,
            checks: hit.checks
          }}
          repo={hit.repository && pr.repo ? hit.repository : undefined}
          size={20}
          onOpen={() => {
            if (rec && ui?.openPr)
              ui.openPr(
                rec.key,
                hit.linked
                  ? {
                      kind: 'linked',
                      pr: {
                        number: hit.number,
                        url: hit.url,
                        repository: hit.repository ?? '',
                        state: hit.state,
                        title: hit.title,
                        isDraft: hit.isDraft,
                        checks: hit.checks
                      }
                    }
                  : { kind: 'branch' }
              )
            else if (rec && open) open(rec.key)
            else void openExternal(hit.url)
          }}
        />
      )
    }
    const ticket = known.tickets.get(target.trim().toUpperCase())
    if (ticket) return <TicketChip ticket={ticket} onOpen={() => ui?.openTicket?.(ticket.key)} />
    const hit = resolveNoteLink(target, list)
    if (hit?.kind === 'session' && open) {
      const s = list.find((x) => x.key === hit.liveKey)
      if (s) return <SessionChip session={s} onOpen={() => open(s.key)} />
    }
    return null
  }

  const prepare = (t: string): string =>
    linkFiles(linkTickets(linkPullRequests(linkSessionTitles(t, list), known), known), known, list)
  const segments = splitSessionLists(text, list)
  const options = onChoose ? replyOptions(text, list) : []

  return (
    <>
      {segments.map((seg, i) =>
        seg.kind === 'sessions' ? (
          <SessionRows key={i} rows={seg.rows} onOpen={(k) => open?.(k)} />
        ) : (
          <Fragment key={i}>
            {seg.text.trim() && (
              <MarkdownText
                text={prepare(seg.text)}
                renderLink={renderLink}
                onNoteLink={(target) => {
                  const hit = resolveNoteLink(target, list)
                  if (hit?.kind === 'session') open?.(hit.liveKey)
                  else if (hit?.kind === 'ticket') ui?.openTicket?.(hit.key)
                }}
              />
            )}
          </Fragment>
        )
      )}
      {options.length > 0 && (
        <div className="cr-chief-options" data-chief-options>
          {options.map((o) => (
            <Pill key={o} size={28} data-chief-option onClick={() => onChoose?.(o)}>
              {o}
            </Pill>
          ))}
        </div>
      )}
      {file && fileWhere && (
        <FileViewer
          focus={file}
          projectId={fileWhere.projectId}
          sessionId={fileWhere.sessionId}
          onClose={() => setFile(null)}
        />
      )}
    </>
  )
}
