import { ActiveBackdrop } from './Backdrop'
import type { SessionBackdrop } from '../../../main/store/scene'
import {
  Fragment,
  createContext,
  memo,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState
} from 'react'
import type { ChatEntry, QueuedMessage } from '../../../main/exec/chatTranscript'
import { AttachMenu } from './AttachMenu'
import { PromptMenu } from './PromptMenu'
import { SnippetPicker } from './SnippetPicker'
import { revealWords } from '../lib/revealWords'
import { useSnippetPicker } from './useSnippetPicker'
import { insertAtCaret } from '../lib/promptLibrary'
import { usePromptLibrary } from '../state/usePromptLibrary'
import { useStickToBottom } from '../lib/useStickToBottom'
import { useEaseShrink } from '../lib/useEaseShrink'
import type { PendingPrompt, PromptAnswer } from '../../../main/engine/prompts'
import MarkdownText, { CodeBlock, InlineMarkdown } from './MarkdownText'
import { splitCodeFences } from '../lib/codeFences'
import { Button, EmptyState, Icon, IconButton, Modal, Pill } from './primitives'
import CopyButton from './CopyButton'
import SaveStar from './SaveStar'
import SavedStrip from './SavedStrip'
import { scrollToEntry, takeJump } from '../state/savedMessages'
import UnsentMessages from './UnsentMessages'
import AttachmentChips from './AttachmentChips'
import { useAttachments } from './useAttachments'
import ChiefText from './ChiefText'
import AppNoteRow from './AppNoteRow'
import { FileViewer, type FileFocus } from './FileViewer'
export { FileViewer }
export type { FileFocus }
import ToolGlyph from './ToolGlyph'
import { ModelHover } from './DbtModelHover'
import { editRows, relativeTo, tallyCounts, toolKind } from '../lib/chatTools'
import './chat-view.css'

/**
 * A session as a conversation: the transcript, Claude's open prompts as cards
 * you can answer here, and a message box. The agent still runs in its tmux
 * pane; the Terminal view is one switch away and answers the same prompts.
 */
interface Props {
  claudeSessionId: string | null
  paneId: string | null
  working: boolean
  /**
   * What the session was started with. Shown at once while Claude starts up,
   * until the transcript has it, instead of an empty "No messages yet".
   */
  startPrompt?: string | null
  /**
   * What the empty chat says, for a session that is not a coding session (the
   * chief). Each example is a button that sends its words.
   */
  empty?: { title: string; body: string; examples: string[] }
  /**
   * Draws Claude's replies with the chief's renderer: sessions, pull requests,
   * tickets, files and offered choices as parts. For the chief's own chat.
   */
  richReplies?: boolean
  /** Something of the page's own, after the last message: the chief's ticket drafts. */
  after?: React.ReactNode
  /** Show the transcript only: no message box, nothing is sent. */
  readOnly?: boolean
  /** Forks the session from one of Claude's replies (its transcript uuid). Left out where it can't fork. */
  onFork?: (at: string) => void
  /** The session's own background behind the chat; absent uses the theme's. */
  backdrop?: SessionBackdrop | null
  /** Switches to the Terminal view, for a choice that is easier to answer there. */
  onShowTerminal?: () => void
  /**
   * Where a file path in a tool row can go. Left out where there is no
   * worktree to read from, and then paths are plain text.
   */
  files?: {
    sessionId: string
    projectId: string
    worktreePath: string
  }
}

/**
 * The transcript line a reply came from: its id, less the `:n` of a block
 * within it. Null for a line with no uuid of its own (the parser numbers
 * those `l<n>`): there is nothing to fork from.
 */
function replyUuid(id: string): string | null {
  const uuid = id.replace(/:\d+$/, '')
  return /^l\d+$/.test(uuid) ? null : uuid
}

type ToolEntry = Extract<ChatEntry, { kind: 'tool' }>
type Said = Extract<ChatEntry, { kind: 'assistant' }>
type TurnMark = Extract<ChatEntry, { kind: 'turn' }>
type Tools = { kind: 'tools'; id: string; tools: ToolEntry[] }
/** Claude's work on one turn, folded to a line: its notes to itself and its tool calls. */
type Work = {
  kind: 'work'
  id: string
  steps: (Said | Tools)[]
  from: string | null
  to: string | null
  /** One run of steps in the turn Claude is on now, between two of its notes. */
  live: boolean
  /** The step Claude is on, for the newest run while it works. */
  now: ToolEntry | null
}
type Item = Exclude<ChatEntry, ToolEntry | TurnMark> | Tools | Work

const TOOLS_SHOWN = 5

type Row = Item | { kind: 'day'; id: string; label: string }

/**
 * A message you sent that the transcript hasn't caught up with. It shows the
 * moment you press Send, looking sent: the terminal takes it in well under a
 * second, and waiting on that made every message seem stuck. "Queued" is for
 * a message Claude Code already holds (it shows from the transcript);
 * "failed" only if the send itself came back with an error.
 */
interface Outgoing {
  id: string
  text: string
  paths: string[]
  /** When Send was pressed: any message of yours in the transcript after this means it has landed. */
  sentAt: number
  state: 'sent' | 'queued' | 'failed'
  error?: string | null
}

/** "Today", "Yesterday", or "Tuesday 11 November". */
function dayLabel(d: Date): string {
  const today = new Date()
  const yesterday = new Date(today.getTime() - 86_400_000)
  if (d.toDateString() === today.toDateString()) return 'Today'
  if (d.toDateString() === yesterday.toDateString()) return 'Yesterday'
  return d.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })
}

/** A divider wherever the day changes, so a long-running session reads in order. */
function withDays(items: Item[]): Row[] {
  const out: Row[] = []
  let last: string | null = null
  for (const item of items) {
    const at =
      item.kind === 'user' || item.kind === 'assistant' || item.kind === 'shell' ? item.at : null
    const d = at ? new Date(at) : null
    if (d && !Number.isNaN(d.getTime())) {
      const day = d.toDateString()
      if (day !== last) {
        if (last !== null) out.push({ kind: 'day', id: `day-${day}`, label: dayLabel(d) })
        last = day
      }
    }
    out.push(item)
  }
  return out
}

function group(entries: ChatEntry[]): (Item | TurnMark)[] {
  const out: (Item | TurnMark)[] = []
  for (const e of entries) {
    const last = out[out.length - 1]
    if (e.kind === 'tool') {
      if (last?.kind === 'tools') last.tools.push(e)
      else out.push({ kind: 'tools', id: `t-${e.id}`, tools: [e] })
    } else out.push(e)
  }
  return out
}

/**
 * Each turn's work folded into one line. A turn is what follows one of your
 * messages; its work is everything up to its last tool call, and what Claude
 * says after that is its reply, shown in full. A turn with no tool calls is
 * all reply. The turn you are watching (`unfolded`) stays open: each note
 * Claude writes on the way shows as a reply does, with one line between notes
 * for the steps it took.
 */
function fold(items: (Item | TurnMark)[], unfolded: boolean, working: boolean): Item[] {
  const out: Item[] = []
  let turn: Item[] = []
  let asked: string | null = null
  const flush = (last: boolean): void => {
    const lastTool = turn.map((i) => i.kind).lastIndexOf('tools')
    if (lastTool === -1) {
      out.push(...turn)
    } else if (last && unfolded) {
      turn.forEach((item, i) => {
        if (item.kind !== 'tools') {
          out.push(item)
          return
        }
        out.push({
          kind: 'work',
          id: `w-${item.id}`,
          steps: [item],
          from: null,
          to: null,
          live: true,
          now: working && i === turn.length - 1 ? item.tools[item.tools.length - 1] : null
        })
      })
    } else {
      const steps = turn.slice(0, lastTool + 1) as (Said | Tools)[]
      const times = steps
        .flatMap((s) => (s.kind === 'tools' ? s.tools.map((t) => t.at) : [s.at]))
        .filter((t): t is string => !!t)
      out.push({
        kind: 'work',
        id: `w-${steps[0].id}`,
        steps,
        from: asked ?? times[0] ?? null,
        to: times[times.length - 1] ?? null,
        live: false,
        now: null
      })
      out.push(...turn.slice(lastTool + 1))
    }
    turn = []
  }
  for (const item of items) {
    if (item.kind === 'user' || item.kind === 'shell') {
      // A command you ran with ! ends Claude's turn as a message does.
      flush(false)
      out.push(item)
      asked = item.at
    } else if (item.kind === 'turn') {
      // A background task woke Claude: a new turn, so the reply before it
      // stays a reply instead of folding into this turn's work.
      flush(false)
      asked = item.at
    } else if (item.kind === 'compacted' || item.kind === 'app') {
      // The work before a summary (or an app note) belongs to the turn before it.
      flush(false)
      const last = out[out.length - 1]
      // Notes that arrive one after another read as one: tickets made one by
      // one share a single box.
      if (item.kind === 'app' && last?.kind === 'app' && !last.more && !item.more)
        out[out.length - 1] = { ...last, lines: [...last.lines, ...item.lines] }
      else out.push(item)
    } else turn.push(item)
  }
  flush(true)
  return out
}

/**
 * A message you wrote while Claude was working. The app holds it, so you can
 * still change or drop it, and sends it once Claude has finished. Held per
 * terminal, outside the view: switching to the Terminal and back keeps them.
 */
interface Held {
  id: string
  text: string
  paths: string[]
}
const heldStore = new Map<string, Held[]>()

/** Claude has to stay idle this long before held messages go, so a pause between steps doesn't release them. */
const IDLE_BEFORE_SEND_MS = 1500

/** What a tool row needs from the view around it: whether its file can open, and opening it. */
const ToolContext = createContext<{
  canOpen: (file: string) => boolean
  open: (t: ToolEntry) => void
  /** The file's path inside the worktree, or null when it's outside it. */
  relPath: (file: string) => string | null
} | null>(null)

/** A message just sent from the box or an example chip. */
function newOutgoing(text: string, paths: string[]): Outgoing {
  return { id: crypto.randomUUID(), text, paths, sentAt: Date.now(), state: 'sent' }
}

export default function ChatView({
  claudeSessionId,
  paneId,
  working,
  startPrompt,
  empty,
  readOnly = false,
  richReplies = false,
  after,
  onFork,
  onShowTerminal,
  files,
  backdrop
}: Props): React.JSX.Element {
  // One stable function for every reply, so a re-render above never redraws
  // a reply's markdown; it reads the latest onFork when clicked.
  const onForkRef = useRef(onFork)
  useEffect(() => {
    onForkRef.current = onFork
  }, [onFork])
  const forkAt = useCallback((at: string) => onForkRef.current?.(at), [])
  // Offered choices send their words as your reply; stable like forkAt.
  const chooseRef = useRef<(text: string) => void>(() => {})
  const choose = useCallback((text: string) => chooseRef.current(text), [])
  const [entries, setEntries] = useState<ChatEntry[] | null | undefined>(undefined)
  const [prompts, setPrompts] = useState<PendingPrompt[]>([])
  const scrollRef = useRef<HTMLDivElement>(null)
  const follow = useStickToBottom(scrollRef)
  // What you sent that the transcript hasn't caught up with yet: shown at
  // once, faded, so a message never seems to vanish for a second or two.
  const [sent, setSent] = useState<Outgoing[]>([])
  // Messages waiting in Claude Code's queue, from the transcript: there
  // whether you sent them here or in the terminal, and after a reload.
  const [queued, setQueued] = useState<QueuedMessage[]>([])
  // Messages there on first load appear as they are; later ones ease in.
  const [firstIds, setFirstIds] = useState<Set<string> | null>(null)
  const isNew = (id: string): true | undefined => (firstIds && !firstIds.has(id) ? true : undefined)

  useEffect(() => {
    if (!claudeSessionId) return
    let alive = true
    // The version of the transcript last shown: main sends no entries, and
    // nothing here redraws, until it changes.
    let version: string | undefined
    const load = (): void => {
      void window.api
        .invoke<{ version: string; entries?: ChatEntry[]; queued?: QueuedMessage[] } | null>(
          'chat:transcript',
          claudeSessionId,
          version
        )
        .then((r) => {
          if (!alive) return
          if (!r) {
            setEntries(null)
            return
          }
          version = r.version
          const e = r.entries
          if (!e) return
          setEntries(e)
          setQueued(r.queued ?? [])
          setFirstIds((f) => f ?? new Set(e.map((x) => x.id)))
        })
    }
    load()
    // Unchanged is one stat in main and nothing sent back, so asking often is
    // cheap; at 1.5 s, replies landed in lumps, several steps at once.
    const t = setInterval(load, 500)
    return () => {
      alive = false
      clearInterval(t)
    }
  }, [claudeSessionId])

  useEffect(() => {
    void window.api.invoke<PendingPrompt[]>('prompts:list').then(setPrompts)
    return window.api.on('prompts:changed', (p) => setPrompts(p as PendingPrompt[]))
  }, [])

  // "Open chat" from a saved message: once this session's messages are
  // on screen, scroll to the one asked for.
  const loadedEntries = entries !== undefined && entries !== null
  useEffect(() => {
    if (!claudeSessionId || !loadedEntries) return
    const entryId = takeJump(claudeSessionId)
    if (!entryId) return
    // After the rows have drawn, and again as images and long replies settle
    // and the chat's follow-the-bottom tries to pull it back down.
    const timers = [60, 300, 800].map((ms) =>
      setTimeout(() => {
        if (scrollRef.current) scrollToEntry(scrollRef.current, entryId, 'auto')
      }, ms)
    )
    return () => timers.forEach(clearTimeout)
  }, [claudeSessionId, loadedEntries])

  const mine = useMemo(
    () => prompts.filter((p) => !!claudeSessionId && p.claudeSessionId === claudeSessionId),
    [prompts, claudeSessionId]
  )
  const choice = useTerminalChoice(paneId)
  const background = useBackgroundWork(working ? null : paneId)
  const yours = useMemo(
    () => (entries ?? []).filter((e) => e.kind === 'user').map((e) => e.text),
    [entries]
  )
  // Gone once the transcript has it: by its words, or failing that by any
  // message of yours written after Send. Without the second, a message the
  // transcript records differently stayed at the foot, under its own reply.
  const lastYours = useMemo(() => {
    const times = (entries ?? [])
      .filter((e) => e.kind === 'user' && e.at)
      .map((e) => new Date((e as { at: string }).at).getTime())
    return times.length ? Math.max(...times) : 0
  }, [entries])
  const landed = (m: Outgoing): boolean => {
    const head = m.text.trim().slice(0, 80)
    return (
      yours.some((t) => t.includes(head)) ||
      queued.some((q) => q.text.includes(head)) ||
      lastYours >= m.sentAt - 500
    )
  }
  const waiting = sent.filter((m) => m.state === 'failed' || !landed(m))
  // A message you just sent starts a new turn. Until the transcript records
  // it, Claude's last turn must stay closed: treating it as the live one
  // folded its finished reply into the work line for a second after Send.
  const sendingNow = waiting.some((m) => m.state === 'sent')
  // No manual useMemo: the React Compiler memoizes these, and a manual one
  // around values derived from `landed` stops it compiling the component.
  const live = working && !sendingNow
  // The turn you watched folds once it ends, but not while Claude is asking
  // you something, nor while you are scrolled up reading it.
  const [unfolded, setUnfolded] = useState(live)
  const asking = mine.length > 0 || Boolean(choice.choice)
  const keepOpen = live || (unfolded && !sendingNow && (asking || !follow.atBottom))
  if (keepOpen !== unfolded) setUnfolded(keepOpen)
  const items = fold(group(entries ?? []), keepOpen, live)
  // Content that gets shorter at the bottom eases away instead of jumping.
  const settleRef = useEaseShrink(scrollRef, follow.atBottom)
  const rows = withDays(items)
  // Only the newest reply offers its choices, and only until you answer.
  const lastAssistant = items.map((i) => i.kind).lastIndexOf('assistant')
  const lastUser = items.map((i) => i.kind).lastIndexOf('user')
  const lastWork = items.map((i) => i.kind).lastIndexOf('work')
  const offerFor =
    richReplies && !readOnly && waiting.length === 0 && lastAssistant > Math.max(lastUser, lastWork)
      ? items[lastAssistant].id
      : null
  // While Claude works the message joins the queue; otherwise it goes.
  const sendOut = (text: string, paths: string[]): void => {
    if (working) {
      changeHeld((all) => [...all, { id: crypto.randomUUID(), text, paths }])
      return
    }
    const m = newOutgoing(text, paths)
    setSent((s) => [...s, m])
    scrollToEnd()
    void deliver(m)
  }
  const deliver = (m: Outgoing): Promise<void> =>
    window.api
      .invoke<{ ok: boolean; error: string | null }>('chat:send', paneId, m.text, m.paths)
      .then((r) => {
        if (!r.ok)
          setSent((all) =>
            all.map((x) => (x.id === m.id ? { ...x, state: 'failed', error: r.error } : x))
          )
      })

  // Follows the conversation while you're at the bottom, as it grows (a long
  // reply, a picture loading); leaves you be once you scroll up to read.
  const scrollToEnd = follow.scrollToBottom

  // The queue: messages written while Claude works, held here until it stops.
  const [, bumpHeld] = useState(0)
  const held = paneId ? (heldStore.get(paneId) ?? []) : []
  const changeHeld = (change: (all: Held[]) => Held[]): void => {
    if (!paneId) return
    heldStore.set(paneId, change(heldStore.get(paneId) ?? []))
    bumpHeld((n) => n + 1)
  }
  // The message being edited: held messages wait while you change one.
  const [editingId, setEditingId] = useState<string | null>(null)
  const releaseHeld = (): void => {
    const batch = paneId ? (heldStore.get(paneId) ?? []) : []
    if (batch.length === 0) return
    changeHeld(() => [])
    const out = batch.map<Outgoing>((m) => ({
      id: m.id,
      text: m.text,
      paths: m.paths,
      sentAt: Date.now(),
      state: 'sent'
    }))
    setSent((s) => [...s, ...out])
    scrollToEnd()
    // One after another, so they reach the terminal in the order you wrote them.
    void out.reduce((chain, m) => chain.then(() => deliver(m)), Promise.resolve())
  }

  useEffect(() => {
    chooseRef.current = (text: string) => sendOut(text, [])
  })
  const heldCount = held.length
  useEffect(() => {
    if (working || heldCount === 0 || editingId) return
    const t = setTimeout(releaseHeld, IDLE_BEFORE_SEND_MS)
    return () => clearTimeout(t)
    // releaseHeld reads the store, not state: only these decide when it runs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [working, heldCount, editingId, paneId])

  // A file path in a tool row: in the session's diff it opens in the diff's
  // editor, otherwise read-only in a viewer here.
  const [viewing, setViewing] = useState<FileFocus | null>(null)
  // Read at click time from a ref, so the context value never changes and
  // tool rows don't redraw with every render of the view.
  const filesRef = useRef(files)
  useEffect(() => {
    filesRef.current = files
  }, [files])
  const [toolContext] = useState(() => ({
    canOpen: (file: string): boolean => {
      const f = filesRef.current
      return !!f && relativeTo(f.worktreePath, file) !== null
    },
    relPath: (file: string): string | null => {
      const f = filesRef.current
      return f ? relativeTo(f.worktreePath, file) : null
    },
    open: (t: ToolEntry): void => {
      const f = filesRef.current
      const path = f && t.file ? relativeTo(f.worktreePath, t.file) : null
      if (!f || !path) return
      const focus: FileFocus = {
        path,
        line: t.line,
        find: t.name === 'Read' ? null : (t.edits?.[0]?.new ?? null)
      }
      setViewing(focus)
    }
  }))

  return (
    <ToolContext.Provider value={toolContext}>
      <div className="cr-chat" data-chat-view data-own-backdrop={backdrop ? true : undefined}>
        <ActiveBackdrop session={backdrop} />
        <FindBar scrollRef={scrollRef} />
        <SavedStrip
          claudeSessionId={claudeSessionId}
          onJump={(entryId) => {
            if (scrollRef.current) scrollToEntry(scrollRef.current, entryId)
          }}
        />
        {/* Each message is a direct child of the scroller: that is what lets
          useStickToBottom hold the one you're reading still while content
          above it changes size. */}
        <div
          className="cr-chat-scroll"
          ref={scrollRef}
          data-at-bottom={follow.atBottom || undefined}
        >
          {entries === undefined && !startPrompt ? null : items.length === 0 && startPrompt ? (
            <div data-chat-outgoing="sent" data-chat-start>
              <YouMessage text={startPrompt} at={null} images={[]} claudeSessionId={null} />
            </div>
          ) : entries === undefined ? null : items.length === 0 ? (
            <EmptyState
              className="cr-chat-empty"
              icon="MessageSquare"
              title={empty?.title ?? 'No messages yet'}
              body={
                empty?.body ??
                "Ask Claude something below. What you send goes to the session's terminal, as if you'd typed it there."
              }
              action={
                empty && !readOnly ? (
                  <div className="cr-chat-examples" data-chat-examples>
                    {empty.examples.map((x) => (
                      <Pill key={x} data-chat-example onClick={() => sendOut(x, [])}>
                        {x}
                      </Pill>
                    ))}
                  </div>
                ) : undefined
              }
            />
          ) : (
            rows.map((item) =>
              item.kind === 'day' ? (
                <div key={item.id} className="cr-chat-day" role="separator">
                  <span>{item.label}</span>
                </div>
              ) : item.kind === 'compacted' ? (
                <div
                  key={item.id}
                  className="cr-chat-day cr-chat-compacted"
                  role="separator"
                  title="Claude Code ran out of room, so it summarised the conversation up to here and carried on from the summary."
                >
                  <span>Conversation compacted</span>
                </div>
              ) : item.kind === 'app' ? (
                <AppNoteRow key={item.id} lines={item.lines} more={item.more} at={item.at} />
              ) : item.kind === 'shell' ? (
                <ShellMessage key={item.id} entry={item} isNew={isNew(item.id)} />
              ) : item.kind === 'user' ? (
                <YouMessage
                  key={item.id}
                  id={item.id}
                  text={item.text}
                  at={item.at}
                  images={item.images}
                  claudeSessionId={claudeSessionId}
                  isNew={isNew(item.id)}
                />
              ) : item.kind === 'assistant' ? (
                <ClaudeMessage
                  key={item.id}
                  id={item.id}
                  claudeSessionId={claudeSessionId}
                  text={item.text}
                  at={item.at}
                  isNew={isNew(item.id)}
                  forkFrom={onFork ? replyUuid(item.id) : null}
                  onFork={forkAt}
                  rich={richReplies}
                  onChoose={offerFor === item.id ? choose : undefined}
                />
              ) : item.kind === 'work' ? (
                <WorkBlock key={item.id} work={item} isNew={isNew(item.id)} />
              ) : (
                <ToolGroup key={item.id} tools={item.tools} isNew={isNew(item.id)} />
              )
            )
          )}
          {queued.map((q, i) => (
            <OutgoingMessage
              key={`q${i}:${q.at}`}
              message={{ id: '', text: q.text, paths: [], sentAt: 0, state: 'queued' }}
              onRetry={() => {}}
            />
          ))}
          {waiting.map((m) => (
            <OutgoingMessage
              key={m.id}
              message={m}
              onRetry={() => {
                const again: Outgoing = {
                  ...m,
                  sentAt: Date.now(),
                  state: working ? 'queued' : 'sent',
                  error: null
                }
                setSent((all) => all.map((x) => (x.id === m.id ? again : x)))
                deliver(again)
              }}
            />
          ))}
          {files && <UnsentMessages sessionId={files.sessionId} />}
          {after}
          {mine.map((p) => (
            <PromptCard key={p.id} prompt={p} />
          ))}
          {mine.length === 0 && choice.choice && paneId && (
            <TerminalChoiceCard
              paneId={paneId}
              choice={choice.choice}
              onShowTerminal={onShowTerminal}
              onAnswered={choice.answered}
            />
          )}
          {working && mine.length === 0 && !choice.choice && <Working paneId={paneId} />}
          {!working && mine.length === 0 && !choice.choice && background && (
            <BackgroundWork work={background} onShowTerminal={onShowTerminal} />
          )}
          <div className="cr-chat-settle" ref={settleRef} aria-hidden="true" />
        </div>
        {!follow.atBottom && items.length > 0 && (
          <button
            type="button"
            className="cr-chat-jump"
            data-unseen={follow.unseen || undefined}
            onClick={scrollToEnd}
          >
            <Icon name="ArrowDown" size={14} />
            {follow.unseen ? 'New messages' : 'Latest'}
          </button>
        )}
        {held.length > 0 && (
          <QueuePanel
            items={held}
            editingId={editingId}
            onEdit={setEditingId}
            onSave={(id, text) => {
              setEditingId(null)
              changeHeld((all) =>
                text.trim()
                  ? all.map((m) => (m.id === id ? { ...m, text: text.trim() } : m))
                  : all.filter((m) => m.id !== id)
              )
            }}
            onRemove={(id) => changeHeld((all) => all.filter((m) => m.id !== id))}
            onSendNow={(id) => {
              const m = held.find((x) => x.id === id)
              if (!m) return
              changeHeld((all) => all.filter((x) => x.id !== id))
              const out: Outgoing = { ...m, sentAt: Date.now(), state: 'sent' }
              setSent((s) => [...s, out])
              scrollToEnd()
              void deliver(out)
            }}
          />
        )}
        {!readOnly && (
          <Composer paneId={paneId} working={working} history={yours} onSend={sendOut} />
        )}
        {viewing && files && (
          <FileViewer
            focus={viewing}
            projectId={files.projectId}
            sessionId={files.sessionId}
            onClose={() => setViewing(null)}
          />
        )}
      </div>
    </ToolContext.Provider>
  )
}

/** The queue above the message box: each held message can be changed or dropped until it goes. */
function QueuePanel({
  items,
  editingId,
  onEdit,
  onSave,
  onRemove,
  onSendNow
}: {
  items: Held[]
  editingId: string | null
  onEdit: (id: string | null) => void
  onSave: (id: string, text: string) => void
  onRemove: (id: string) => void
  onSendNow: (id: string) => void
}): React.JSX.Element {
  return (
    <div className="cr-chat-queue" data-chat-queue role="list" aria-label="Queued messages">
      <div className="cr-chat-queue-head">
        <span>{items.length} queued</span>
        <span className="cr-chat-queue-note">Sent when Claude finishes</span>
      </div>
      {items.map((m) => (
        <div key={m.id} className="cr-chat-queue-item" data-chat-queued-item role="listitem">
          {editingId === m.id ? (
            <QueueEditor
              text={m.text}
              onSave={(t) => onSave(m.id, t)}
              onCancel={() => onEdit(null)}
            />
          ) : (
            <>
              <button
                type="button"
                className="cr-chat-queue-text"
                title="Edit this message"
                onClick={() => onEdit(m.id)}
              >
                {m.text}
              </button>
              {m.paths.length > 0 && (
                <span className="cr-chat-queue-files">
                  {plural(m.paths.length, 'file', 'files')}
                </span>
              )}
              <button type="button" className="cr-chat-queue-now" onClick={() => onSendNow(m.id)}>
                Send now
              </button>
              <IconButton
                icon="X"
                label="Remove from queue"
                size={28}
                variant="ghost"
                data-chat-queue-remove
                onClick={() => onRemove(m.id)}
              />
            </>
          )}
        </div>
      ))}
    </div>
  )
}

/** A queued message as a box to change: Enter saves, Shift+Enter is a new line, Esc leaves it as it was. */
function QueueEditor({
  text,
  onSave,
  onCancel
}: {
  text: string
  onSave: (text: string) => void
  onCancel: () => void
}): React.JSX.Element {
  const [value, setValue] = useState(text)
  const done = useRef(false)
  const finish = (save: boolean): void => {
    if (done.current) return
    done.current = true
    if (save) onSave(value)
    else onCancel()
  }
  return (
    <textarea
      className="cr-chat-queue-edit"
      aria-label="Edit queued message"
      value={value}
      autoFocus
      rows={Math.min(6, Math.max(1, value.split('\n').length))}
      onChange={(e) => setValue(e.target.value)}
      onFocus={(e) => e.currentTarget.setSelectionRange(value.length, value.length)}
      onBlur={() => finish(true)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
          e.preventDefault()
          finish(true)
        } else if (e.key === 'Escape') {
          e.preventDefault()
          e.stopPropagation()
          finish(false)
        }
      }}
    />
  )
}

/** A file from a tool row, read-only, at the line Claude was on. */
/**
 * Claude at work: a turning sparkle in the working colour and the words
 * Claude Code itself is showing ("Blanching… 1m 22s"), read off its pane
 * every second. Before that line appears, "Working…" and a timer of its own.
 */
function Working({ paneId }: { paneId: string | null }): React.JSX.Element {
  const [activity, setActivity] = useState<{ verb: string; elapsed: string | null } | null>(null)
  const [since] = useState(() => Date.now())
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    let alive = true
    const tick = (): void => {
      setNow(Date.now())
      if (paneId)
        void window.api
          .invoke<{ verb: string; elapsed: string | null } | null>('chat:activity', paneId)
          .then((a) => alive && setActivity(a))
    }
    tick()
    const t = setInterval(tick, 1000)
    return () => {
      alive = false
      clearInterval(t)
    }
  }, [paneId])
  const secs = Math.max(0, Math.round((now - since) / 1000))
  const ownTime = secs < 60 ? `${secs}s` : `${Math.floor(secs / 60)}m ${secs % 60}s`
  return (
    <div className="cr-chat-working" role="status" data-chat-working>
      <svg className="cr-chat-working-mark" viewBox="0 0 16 16" aria-hidden="true">
        <path d="M8 1v14M1 8h14M3 3l10 10M13 3L3 13" />
      </svg>
      <span className="cr-chat-working-verb">{activity?.verb ?? 'Working…'}</span>
      <span className="cr-chat-working-time">{activity ? (activity.elapsed ?? '') : ownTime}</span>
    </div>
  )
}

/**
 * ⌘F: find in the conversation. Every match is highlighted where it sits
 * (the CSS highlight API, so nothing in the messages is rewritten), the
 * current one stronger, with Enter and Shift+Enter to step through them.
 */
function FindBar({
  scrollRef
}: {
  scrollRef: React.RefObject<HTMLDivElement | null>
}): React.JSX.Element | null {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [count, setCount] = useState(0)
  const [current, setCurrent] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const ranges = useRef<Range[]>([])

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'f') {
        e.preventDefault()
        setOpen(true)
        setTimeout(() => inputRef.current?.select(), 0)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // Find every match in the messages' text, and paint them.
  useEffect(() => {
    const highlights = (CSS as unknown as { highlights?: Map<string, unknown> }).highlights
    const clear = (): void => {
      highlights?.delete('cr-find')
      highlights?.delete('cr-find-current')
    }
    const root = scrollRef.current
    const q = query.trim().toLowerCase()
    if (!open || !root || !q) {
      ranges.current = []
      setCount(0)
      clear()
      return clear
    }
    const found: Range[] = []
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = (node.textContent ?? '').toLowerCase()
      for (let at = text.indexOf(q); at !== -1; at = text.indexOf(q, at + q.length)) {
        const r = new Range()
        r.setStart(node, at)
        r.setEnd(node, at + q.length)
        found.push(r)
      }
    }
    ranges.current = found
    setCount(found.length)
    setCurrent(found.length ? found.length - 1 : 0)
    const H = (window as unknown as { Highlight?: new (...r: Range[]) => unknown }).Highlight
    if (highlights && H) highlights.set('cr-find', new H(...found))
    return clear
  }, [open, query, scrollRef])

  // The current match: painted stronger and scrolled into view.
  useEffect(() => {
    const r = ranges.current[current]
    const highlights = (CSS as unknown as { highlights?: Map<string, unknown> }).highlights
    const H = (window as unknown as { Highlight?: new (...r: Range[]) => unknown }).Highlight
    if (!r) {
      highlights?.delete('cr-find-current')
      return
    }
    if (highlights && H) highlights.set('cr-find-current', new H(r))
    r.startContainer.parentElement?.scrollIntoView({ block: 'center' })
  }, [current, count])

  if (!open) return null
  const step = (by: number): void => {
    if (count) setCurrent((c) => (c + by + count) % count)
  }
  const close = (): void => {
    setOpen(false)
    setQuery('')
  }
  return (
    <div className="cr-chat-find" role="search">
      <Icon name="Search" size={14} />
      <input
        ref={inputRef}
        className="cr-chat-find-input"
        aria-label="Find in this conversation"
        placeholder="Find in conversation"
        value={query}
        autoFocus
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            step(e.shiftKey ? 1 : -1)
          } else if (e.key === 'Escape') {
            e.preventDefault()
            e.stopPropagation()
            close()
          }
        }}
      />
      <span className="cr-chat-find-count" aria-live="polite">
        {query.trim() ? (count ? `${count - current} of ${count}` : 'No matches') : ''}
      </span>
      <IconButton
        icon="ChevronUp"
        label="Previous match (Enter)"
        size={28}
        variant="ghost"
        disabled={!count}
        onClick={() => step(-1)}
      />
      <IconButton
        icon="ChevronDown"
        label="Next match (Shift+Enter)"
        size={28}
        variant="ghost"
        disabled={!count}
        onClick={() => step(1)}
      />
      <IconButton icon="X" label="Close find (Esc)" size={28} variant="ghost" onClick={close} />
    </div>
  )
}

/** "14:32" today, "12 Nov, 14:32" before; the full date on hover. */
function MessageTime({ at }: { at: string }): React.JSX.Element | null {
  const d = new Date(at)
  if (Number.isNaN(d.getTime())) return null
  const time = d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
  const today = d.toDateString() === new Date().toDateString()
  const label = today
    ? time
    : `${d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}, ${time}`
  return (
    <time className="cr-chat-time" dateTime={at} title={d.toLocaleString()}>
      {label}
    </time>
  )
}

// The block Home and Chat add after a message with files on it
// (withAttachments, engine/sessions.ts): shown as the files, not the words.
// Every file line but the last ends in a newline, so a line splits only one
// way; `(?:- .+\n?)+` let `a- a- …` split many ways (CodeQL js/redos).
const ATTACHED =
  /\n*Attached files - read these from disk before you start:\n((?:- [^\n]+\n)*- [^\n]+\n?)\nLook at each one above before continuing\.\s*$/
const LONG_LINES = 10
const LONG_CHARS = 700

/**
 * What you said: your words in a bubble, files as chips under them, and a
 * long paste cut to its first lines with a way to see the rest.
 */
// Pasted images, fetched once each and kept for the life of the window.
const imageCache = new Map<string, string>()

/** An image in a message, as a thumbnail that opens full size. `load` fetches its data: URL. */
function ChatImageView({
  cacheKey,
  load,
  onMissing,
  label = 'pasted image'
}: {
  cacheKey: string
  load: () => Promise<string | null>
  /** Called when there is no picture to show. */
  onMissing?: () => void
  label?: string
}): React.JSX.Element {
  const [src, setSrc] = useState<string | null>(() => imageCache.get(cacheKey) ?? null)
  const [open, setOpen] = useState(false)
  useEffect(() => {
    if (src) return
    let alive = true
    void load().then((url) => {
      if (!alive) return
      if (!url) return onMissing?.()
      imageCache.set(cacheKey, url)
      setSrc(url)
    })
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [src, cacheKey])
  const name = label.charAt(0).toUpperCase() + label.slice(1)
  return (
    <>
      <button
        type="button"
        className="cr-chat-image"
        aria-label={`Open ${label}`}
        disabled={!src}
        onClick={() => setOpen(true)}
      >
        {src ? <img src={src} alt={name} /> : <Icon name="Image" size={20} />}
      </button>
      {open && src && (
        <Modal title={name} icon="Image" width={960} onClose={() => setOpen(false)}>
          <img className="cr-chat-image-full" src={src} alt={`${name}, full size`} />
        </Modal>
      )}
    </>
  )
}

/** An image you pasted. */
function ChatImage({
  claudeSessionId,
  imageKey
}: {
  claudeSessionId: string | null
  imageKey: string
}): React.JSX.Element {
  return (
    <ChatImageView
      cacheKey={`${claudeSessionId}/${imageKey}`}
      load={() =>
        claudeSessionId
          ? window.api.invoke<string | null>('chat:image', claudeSessionId, imageKey)
          : Promise.resolve(null)
      }
    />
  )
}

const IMAGE_FILE = /\.(png|jpe?g|gif|webp)$/i

/** A dropped image file listed under a message: the picture, or the chip when it can't load. */
function AttachedFile({ path }: { path: string }): React.JSX.Element {
  const [missing, setMissing] = useState(false)
  if (IMAGE_FILE.test(path) && !missing) {
    return (
      <ChatImageView
        cacheKey={`file:${path}`}
        label="dropped image"
        load={() => window.api.invoke<string | null>('chat:file-image', path)}
        onMissing={() => setMissing(true)}
      />
    )
  }
  return (
    <span className="cr-attachment-chip cr-attachment-chip--ok" title={path}>
      <Icon name="Paperclip" size={14} />
      <span className="cr-attachment-chip-name">{path.split('/').pop()}</span>
    </span>
  )
}

/**
 * Claude's words. Drawn once per message: a new message, a prompt or a
 * scroll redraws the list around it, never its markdown again.
 */
export const ClaudeMessage = memo(function ClaudeMessage({
  id,
  claudeSessionId,
  text,
  at,
  isNew,
  forkFrom,
  onFork,
  rich = false,
  onChoose
}: {
  /** Draws the reply with the chief's renderer. */
  rich?: boolean
  /** Sends a choice the reply offers; set only on the newest reply. */
  onChoose?: (text: string) => void
  /** The transcript entry's id; the saved-messages strip scrolls to it. */
  id?: string
  claudeSessionId?: string | null
  text: string
  at: string | null
  isNew?: true
  /** This reply's transcript uuid, when the session can be forked from it. */
  forkFrom?: string | null
  onFork?: (at: string) => void
}): React.JSX.Element {
  // A reply that arrives while you watch phases in word by word; replies
  // already there when the chat opens show as they are.
  const body = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const md = body.current?.querySelector<HTMLElement>('.md-text')
    // A rich reply's parts arrive after its text and would fight the reveal.
    if (isNew && md && !rich) revealWords(md)
    // Once, on mount: the reveal is for the reply's arrival only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  return (
    <div
      className="cr-chat-claude"
      data-chat-claude
      data-entry-id={id}
      data-new={isNew}
      data-reveal={isNew && !rich ? true : undefined}
      ref={body}
    >
      {rich ? (
        <ChiefText text={text} onChoose={onChoose} />
      ) : (
        <MarkdownText text={text} copyable pathActions />
      )}
      <div className="cr-chat-claude-tools">
        {at && <MessageTime at={at} />}
        <CopyButton text={text} label="Copy message" />
        {id && claudeSessionId && (
          <SaveStar
            claudeSessionId={claudeSessionId}
            id={id}
            role="assistant"
            text={text}
            at={at}
          />
        )}
        {forkFrom && onFork && (
          <IconButton
            icon="GitFork"
            label="Fork from here"
            tooltip="Fork from here: a new session that remembers the conversation up to this reply"
            size={28}
            variant="ghost"
            data-chat-fork
            onClick={(e) => {
              e.stopPropagation()
              onFork(forkFrom)
            }}
          />
        )}
      </div>
    </div>
  )
})

/**
 * Your words exactly as typed, except ``` blocks, which draw as code. Nothing
 * else is read as markdown: a * or _ you typed stays a * or _.
 */
/** Lines that make a block in Markdown: a heading, a list item, a quote, a table row, a rule. */
const BLOCK_MARKDOWN = /^(#{1,6}\s|\s*[-*+]\s|\s*\d+[.)]\s|>\s?|\|.*\||---\s*$)/m

/**
 * Your message, in the same Markdown as Claude's replies. Plain lines keep their
 * own line breaks (so a long paste still folds at six lines) with `code`,
 * **bold** and links drawn in place; headings, lists, quotes and tables draw
 * as blocks; code between ``` draws as a code block.
 */
function YouText({ text }: { text: string }): React.JSX.Element {
  const parts = splitCodeFences(text)
  if (!parts.some((p) => p.kind === 'code') && !BLOCK_MARKDOWN.test(text)) {
    return (
      <span className="cr-chat-you-text">
        <InlineMarkdown text={text} />
      </span>
    )
  }
  return (
    <div className="cr-chat-you-text cr-chat-you-text--parts">
      {parts.map((p, i) =>
        p.kind === 'code' ? (
          <CodeBlock key={i} text={p.text} lang={p.lang} copyable />
        ) : BLOCK_MARKDOWN.test(p.text) ? (
          <div key={i} className="cr-chat-you-part cr-chat-you-md">
            <MarkdownText text={p.text} />
          </div>
        ) : (
          <span key={i} className="cr-chat-you-part">
            <InlineMarkdown text={p.text} />
          </span>
        )
      )}
    </div>
  )
}

const SHELL_PREVIEW_LINES = 25

/** One stream of a command's output, in a block with a copy button; long ones cut to a preview. */
function ShellOutput({ text, label }: { text: string; label?: string }): React.JSX.Element {
  const [all, setAll] = useState(false)
  const lines = text.split('\n')
  const long = lines.length > SHELL_PREVIEW_LINES
  const shown = long && !all ? lines.slice(0, SHELL_PREVIEW_LINES).join('\n') : text
  return (
    <div
      className="cr-chat-shell-block"
      data-chat-shell-output
      data-stream={label ? 'error' : 'out'}
    >
      {label && <span className="cr-chat-shell-label">{label}</span>}
      <pre className="cr-chat-tool-full cr-chat-shell-output">{shown}</pre>
      <CopyButton text={text} label="Copy output" className="cr-chat-shell-copy" />
      {long && (
        <button type="button" className="cr-chat-you-more" onClick={() => setAll((o) => !o)}>
          {all ? 'Show less' : `Show all ${lines.length} lines`}
        </button>
      )}
    </div>
  )
}

/**
 * A command you ran yourself with ! in the terminal: on your side, in the
 * terminal's font, with what it printed under it.
 */
const ShellMessage = memo(function ShellMessage({
  entry,
  isNew
}: {
  entry: Extract<ChatEntry, { kind: 'shell' }>
  isNew?: boolean
}): React.JSX.Element {
  return (
    <div className="cr-chat-you-wrap" data-chat-shell data-new={isNew}>
      <div className="cr-chat-you cr-chat-shell" title="A command you ran in the terminal">
        <span className="cr-chat-shell-mark" aria-hidden="true">
          !
        </span>
        {entry.command}
      </div>
      {entry.output && <ShellOutput text={entry.output} />}
      {entry.errors && <ShellOutput text={entry.errors} label="error output" />}
    </div>
  )
})

const YouMessage = memo(function YouMessage({
  id,
  text,
  at,
  images,
  claudeSessionId,
  isNew
}: {
  /** The transcript entry's id; absent for the start prompt shown before the transcript has it. */
  id?: string
  text: string
  at: string | null
  images: string[]
  claudeSessionId: string | null
  isNew?: true
}): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const m = text.match(ATTACHED)
  const words = m ? text.slice(0, m.index).trimEnd() : text
  const files = m
    ? m[1]
        .split('\n')
        .map((l) => l.replace(/^- /, '').trim())
        .filter(Boolean)
    : []
  const imageFiles = files.filter((f) => IMAGE_FILE.test(f))
  const otherFiles = files.filter((f) => !IMAGE_FILE.test(f))
  const lines = words.split('\n').length
  const long = lines > LONG_LINES || words.length > LONG_CHARS
  return (
    <div className="cr-chat-you-wrap" data-chat-you data-entry-id={id} data-new={isNew}>
      {words && (
        // The clamp is on the text, not the bubble: on the bubble, its padding
        // showed the top of the next line under the cut.
        <div className="cr-chat-you" data-clamped={(long && !open) || undefined}>
          <YouText text={words} />
        </div>
      )}
      {long && (
        <button type="button" className="cr-chat-you-more" onClick={() => setOpen((o) => !o)}>
          {open ? 'Show less' : `Show all ${lines} lines`}
        </button>
      )}
      {words && (
        <div className="cr-chat-you-tools">
          {at && <MessageTime at={at} />}
          <CopyButton text={words} label="Copy message" />
          {id && (
            <SaveStar claudeSessionId={claudeSessionId} id={id} role="user" text={words} at={at} />
          )}
        </div>
      )}
      {(images.length > 0 || imageFiles.length > 0) && (
        <div className="cr-chat-you-images">
          {images.map((k) => (
            <ChatImage key={k} claudeSessionId={claudeSessionId} imageKey={k} />
          ))}
          {imageFiles.map((f) => (
            <AttachedFile key={f} path={f} />
          ))}
        </div>
      )}
      {otherFiles.length > 0 && (
        <div className="cr-chat-you-files">
          {otherFiles.map((f) => (
            <AttachedFile key={f} path={f} />
          ))}
        </div>
      )}
    </div>
  )
})

function OutgoingMessage({
  message: m,
  onRetry
}: {
  message: Outgoing
  onRetry: () => void
}): React.JSX.Element {
  return (
    <div className="cr-chat-you-wrap" data-chat-outgoing={m.state}>
      <div className="cr-chat-you">{m.text}</div>
      {m.state === 'queued' && (
        <span className="cr-chat-outgoing-note">Queued until Claude finishes</span>
      )}
      {m.state === 'failed' && (
        <span className="cr-chat-outgoing-note cr-chat-outgoing-note--failed" role="alert">
          <Icon name="CircleAlert" size={14} />
          <span title={m.error ?? undefined}>Not sent</span>
          <button type="button" className="cr-chat-outgoing-retry" onClick={onRetry}>
            Try again
          </button>
        </span>
      )}
    </div>
  )
}

const ToolGroup = memo(function ToolGroup({
  tools,
  isNew
}: {
  tools: ToolEntry[]
  isNew?: true
}): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const hidden = open ? 0 : Math.max(0, tools.length - TOOLS_SHOWN)
  return (
    <div className="cr-chat-tools" data-chat-tools data-new={isNew}>
      {hidden > 0 && (
        <button type="button" className="cr-chat-tools-more" onClick={() => setOpen(true)}>
          {hidden} earlier {hidden === 1 ? 'step' : 'steps'}
        </button>
      )}
      {tools.slice(hidden).map((t) => (
        <ToolRow key={t.id} tool={t} />
      ))}
    </div>
  )
})

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`
}

/** "40s", "6m", "1h 20m": how long a turn's work took. */
function took(from: string | null, to: string | null): string | null {
  if (!from || !to) return null
  const s = Math.round((new Date(to).getTime() - new Date(from).getTime()) / 1000)
  if (!Number.isFinite(s) || s < 1) return null
  if (s < 60) return `${s}s`
  const m = Math.round(s / 60)
  if (m < 60) return `${m}m`
  return m % 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${Math.floor(m / 60)}h`
}

/** "3 read · 2 edited · 1 ran", each kind with its glyph. */
function Tally({ tools }: { tools: ToolEntry[] }): React.JSX.Element {
  const parts = tallyCounts(tools.map((t) => t.name))
  return (
    <span className="cr-chat-work-tally" data-chat-tally>
      {parts.map((p, i) => (
        <Fragment key={p.kind}>
          {i > 0 && ' · '}
          <span className="cr-chat-tally-part">
            <ToolGlyph kind={p.kind} size={12} />
            {p.count} {p.word}
          </span>
        </Fragment>
      ))}
    </span>
  )
}

/**
 * A turn's work as one line: how long it took and what it did. While Claude
 * is on the turn, one line per run of steps, the newest saying what it is
 * doing now. Opens to every note and tool call.
 */
const WorkBlock = memo(function WorkBlock({
  work,
  isNew
}: {
  work: Work
  isNew?: true
}): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const tools = work.steps.flatMap((s) => (s.kind === 'tools' ? s.tools : []))
  const failed = tools.filter((t) => t.failed).length
  const time = took(work.from, work.to)
  const headline = work.live
    ? work.now && [work.now.label, work.now.detail].filter(Boolean).join(' ')
    : time
      ? `Worked for ${time}`
      : 'Worked'
  return (
    <div
      className="cr-chat-work"
      data-chat-work
      data-live={work.live || undefined}
      data-open={open || undefined}
      data-new={isNew}
    >
      <button
        type="button"
        className="cr-chat-work-summary"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <Icon name="ChevronRight" size={14} className="cr-chat-work-chevron" />
        {headline && <span className="cr-chat-work-headline">{headline}</span>}
        {tools.length > 0 && <Tally tools={tools} />}
        {failed > 0 && <span className="cr-chat-tool-failed">{failed} failed</span>}
      </button>
      {open && (
        <div className="cr-chat-work-steps">
          {work.steps.map((s) =>
            s.kind === 'assistant' ? (
              <ClaudeMessage key={s.id} text={s.text} at={s.at} />
            ) : (
              <ToolGroup key={s.id} tools={s.tools} />
            )
          )}
        </div>
      )}
    </div>
  )
})

const DIFF_SHOWN = 6

/**
 * An edit as a small diff under its row: removed lines tinted with the error
 * colour, added with the done colour, the first six lines and a way to the rest.
 */
function ToolDiff({
  edits,
  cut
}: {
  edits: { old: string; new: string }[]
  cut: boolean
}): React.JSX.Element | null {
  const rows = useMemo(() => editRows(edits), [edits])
  const [all, setAll] = useState(false)
  if (rows.length === 0) return null
  const shown = all ? rows : rows.slice(0, DIFF_SHOWN)
  return (
    <div className="cr-chat-diff" data-chat-diff>
      <div className="cr-chat-diff-lines">
        {shown.map((r, i) => (
          <div key={i} className="cr-chat-diff-line" data-diff={r.kind}>
            <span className="cr-chat-diff-mark" aria-hidden="true">
              {r.kind === 'add' ? '+' : r.kind === 'del' ? '−' : ''}
            </span>
            <span className="cr-chat-diff-text">{r.text || ' '}</span>
          </div>
        ))}
      </div>
      {rows.length > DIFF_SHOWN && (
        <button type="button" className="cr-chat-diff-more" onClick={() => setAll((a) => !a)}>
          {all ? 'Show less' : `Show all ${rows.length} lines`}
        </button>
      )}
      {cut && all && (
        <span className="cr-chat-diff-cut">Cut here: the edit was too long to keep whole.</span>
      )}
    </div>
  )
}

/**
 * One tool call: its glyph, what it did, and for a file its path as a link
 * that opens the file. An edit has its diff under it. A long command opens in
 * place to show the whole of it.
 */
function ToolRow({ tool: t }: { tool: ToolEntry }): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const ctx = useContext(ToolContext)
  const kind = toolKind(t.name)
  const linked = !!ctx && !!t.file && (kind === 'read' || kind === 'edit') && ctx.canOpen(t.file)
  const long = !linked && (t.detail.length > 60 || Boolean(t.full))
  const counts = (
    <>
      {t.added !== null && t.added > 0 && <span className="cr-chat-tool-added">+{t.added}</span>}
      {t.removed !== null && t.removed > 0 && (
        <span className="cr-chat-tool-removed">−{t.removed}</span>
      )}
      {t.failed && <span className="cr-chat-tool-failed">failed</span>}
    </>
  )
  const diff = t.edits ? <ToolDiff edits={t.edits} cut={t.cut} /> : null
  if (linked)
    return (
      <>
        <div className="cr-chat-tool" data-failed={t.failed || undefined} data-tool-kind={kind}>
          <ToolGlyph kind={kind} />
          {t.label && <span className="cr-chat-tool-label">{t.label}</span>}
          <ModelHover path={t.file ? ctx.relPath(t.file) : null}>
            <button
              type="button"
              className="cr-chat-tool-link"
              data-chat-file-link
              title={t.file ?? undefined}
              onClick={() => ctx.open(t)}
            >
              {t.detail}
              {t.line ? `:${t.line}` : ''}
            </button>
          </ModelHover>
          {counts}
        </div>
        {diff}
      </>
    )
  const body = (
    <>
      <ToolGlyph kind={kind} />
      {t.label && <span className="cr-chat-tool-label">{t.label}</span>}
      {t.detail && <span className="cr-chat-tool-detail">{t.detail}</span>}
      {counts}
      {open && t.full && <code className="cr-chat-tool-full">{t.full}</code>}
    </>
  )
  return (
    <>
      {long ? (
        <button
          type="button"
          className="cr-chat-tool cr-chat-tool--long"
          data-failed={t.failed || undefined}
          data-open={open || undefined}
          data-tool-kind={kind}
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
        >
          {body}
        </button>
      ) : (
        <div className="cr-chat-tool" data-failed={t.failed || undefined} data-tool-kind={kind}>
          {body}
        </div>
      )}
      {diff}
    </>
  )
}

function useAnswer(id: string): {
  busy: boolean
  error: string | null
  send: (a: PromptAnswer) => void
} {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  return {
    busy,
    error,
    send: (a) => {
      setBusy(true)
      setError(null)
      void window.api
        .invoke<{ ok: boolean; error: string | null }>('prompts:answer', id, a)
        .then((r) => {
          if (!r.ok) {
            setBusy(false)
            setError(r.error)
          }
        })
    }
  }
}

interface BackgroundWorkCount {
  shells: number
}

/**
 * Shells Claude Code left running when its turn ended, as its
 * status bar counts them. Asked every 2s while Claude is not working; null
 * when nothing is running or no terminal is known.
 */
function useBackgroundWork(paneId: string | null): BackgroundWorkCount | null {
  const [work, setWork] = useState<BackgroundWorkCount | null>(null)
  useEffect(() => {
    if (!paneId) return
    let alive = true
    const tick = (): void => {
      void window.api
        .invoke<BackgroundWorkCount | null>('chat:background', paneId)
        .then((w) => alive && setWork(w))
    }
    tick()
    const t = setInterval(tick, 2000)
    return () => {
      alive = false
      clearInterval(t)
    }
  }, [paneId])
  return paneId ? work : null
}

/** "1 shell still running", the line Claude Code ends its turn with, kept up to date. */
function BackgroundWork({
  work,
  onShowTerminal
}: {
  work: BackgroundWorkCount
  onShowTerminal?: () => void
}): React.JSX.Element {
  return (
    <div className="cr-chat-working" role="status" data-chat-background>
      <Icon name="SquareTerminal" size={14} />
      <span className="cr-chat-background-words">
        {work.shells} {work.shells === 1 ? 'shell' : 'shells'} still running
      </span>
      {onShowTerminal && (
        <button type="button" className="cr-chat-background-show" onClick={onShowTerminal}>
          Show in terminal
        </button>
      )}
    </div>
  )
}

interface TerminalChoice {
  question: string
  options: string[]
  selected: number
}

/**
 * A choice Claude Code draws itself, such as a tool's "Permanently delete…?",
 * fires no hook. Read off the pane every 1.5s, whatever the status says.
 * `answered` marks that keys were sent, so the card waits for the next read.
 */
function useTerminalChoice(paneId: string | null): {
  choice: TerminalChoice | null
  answered: () => void
} {
  const [choice, setChoice] = useState<TerminalChoice | null>(null)
  useEffect(() => {
    if (!paneId) return
    let alive = true
    const tick = (): void => {
      void window.api.invoke<TerminalChoice | null>('chat:choice', paneId).then((c) => {
        if (alive) setChoice(c)
      })
    }
    tick()
    const t = setInterval(tick, 1500)
    return () => {
      alive = false
      clearInterval(t)
    }
  }, [paneId])
  return { choice: paneId ? choice : null, answered: () => setChoice(null) }
}

function TerminalChoiceCard({
  paneId,
  choice,
  onShowTerminal,
  onAnswered
}: {
  paneId: string
  choice: TerminalChoice
  onShowTerminal?: () => void
  onAnswered: () => void
}): React.JSX.Element {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const choose = (index: number): void => {
    setBusy(true)
    setError(null)
    void window.api
      .invoke<{ ok: boolean; error: string | null }>('chat:choose', paneId, choice.selected, index)
      .then((r) => {
        setBusy(false)
        if (r.ok) onAnswered()
        else setError(r.error)
      })
  }
  return (
    <section className="cr-chat-prompt" data-prompt="terminal" aria-label="Claude is asking">
      <header className="cr-chat-prompt-head">
        <span className="cr-chat-prompt-dot" aria-hidden="true" />
        <span className="cr-chat-prompt-word">Needs an answer</span>
        <span className="cr-chat-prompt-title">{choice.question}</span>
      </header>
      <div className="cr-chat-prompt-actions">
        {choice.options.map((option, i) => (
          <Button
            key={i}
            variant={i === choice.selected ? 'filled' : 'outlined'}
            size="compact"
            disabled={busy}
            aria-current={i === choice.selected ? 'true' : undefined}
            onClick={() => choose(i)}
          >
            {option}
          </Button>
        ))}
        {error ? (
          <span className="cr-chat-prompt-error" role="alert">
            {error}
          </span>
        ) : (
          onShowTerminal && (
            <button
              type="button"
              className="cr-chat-prompt-note cr-chat-prompt-link"
              onClick={onShowTerminal}
            >
              Answer in terminal
            </button>
          )
        )}
      </div>
    </section>
  )
}

function PromptCard({ prompt }: { prompt: PendingPrompt }): React.JSX.Element {
  const title =
    prompt.kind === 'plan'
      ? 'Claude has a plan'
      : prompt.kind === 'question'
        ? 'Claude is asking'
        : prompt.toolName === 'Bash'
          ? 'Claude wants to run a command'
          : `Claude wants to use ${prompt.toolName}`
  return (
    <section className="cr-chat-prompt" data-prompt={prompt.kind} aria-label={title}>
      <header className="cr-chat-prompt-head">
        <span className="cr-chat-prompt-dot" aria-hidden="true" />
        <span className="cr-chat-prompt-word">Needs an answer</span>
        <span className="cr-chat-prompt-title">{title}</span>
      </header>
      {prompt.kind === 'permission' ? (
        <PermissionBody prompt={prompt} />
      ) : prompt.kind === 'plan' ? (
        <PlanBody prompt={prompt} />
      ) : (
        <QuestionBody prompt={prompt} />
      )}
    </section>
  )
}

function Footnote({ error }: { error: string | null }): React.JSX.Element {
  return error ? (
    <span className="cr-chat-prompt-error" role="alert">
      {error}
    </span>
  ) : (
    <span className="cr-chat-prompt-note">You can also answer in the terminal</span>
  )
}

function PermissionBody({ prompt }: { prompt: PendingPrompt }): React.JSX.Element {
  const { busy, error, send } = useAnswer(prompt.id)
  return (
    <>
      <pre className="cr-chat-prompt-code">{prompt.summary}</pre>
      <div className="cr-chat-prompt-actions">
        <Button
          variant="filled"
          size="compact"
          disabled={busy}
          onClick={() => send({ kind: 'allow' })}
        >
          Allow
        </Button>
        {prompt.canAlwaysAllow && (
          <Button
            variant="outlined"
            size="compact"
            disabled={busy}
            onClick={() => send({ kind: 'allowAlways' })}
          >
            Always allow
          </Button>
        )}
        <Button
          variant="outlined"
          size="compact"
          disabled={busy}
          onClick={() => send({ kind: 'deny' })}
        >
          Deny
        </Button>
        <Footnote error={error} />
      </div>
    </>
  )
}

function PlanBody({ prompt }: { prompt: PendingPrompt }): React.JSX.Element {
  const { busy, error, send } = useAnswer(prompt.id)
  const [changing, setChanging] = useState(false)
  const [feedback, setFeedback] = useState('')
  return (
    <>
      <div className="cr-chat-prompt-plan">
        <MarkdownText text={prompt.plan ?? ''} />
      </div>
      {changing ? (
        <form
          className="cr-chat-prompt-feedback"
          onSubmit={(e) => {
            e.preventDefault()
            if (feedback.trim()) send({ kind: 'deny', message: feedback.trim() })
          }}
        >
          <textarea
            className="cr-textarea"
            aria-label="What should Claude change?"
            placeholder="What should Claude change?"
            value={feedback}
            autoFocus
            rows={2}
            onChange={(e) => setFeedback(e.target.value)}
          />
          <div className="cr-chat-prompt-actions">
            <Button
              variant="filled"
              size="compact"
              type="submit"
              disabled={busy || !feedback.trim()}
            >
              Send to Claude
            </Button>
            <Button variant="ghost" size="compact" type="button" onClick={() => setChanging(false)}>
              Cancel
            </Button>
            <Footnote error={error} />
          </div>
        </form>
      ) : (
        <div className="cr-chat-prompt-actions">
          <Button
            variant="filled"
            size="compact"
            disabled={busy}
            onClick={() => send({ kind: 'approvePlan', mode: 'acceptEdits' })}
          >
            Approve, accept edits
          </Button>
          <Button
            variant="outlined"
            size="compact"
            disabled={busy}
            onClick={() => send({ kind: 'approvePlan', mode: 'default' })}
          >
            Approve, ask before edits
          </Button>
          <Button
            variant="outlined"
            size="compact"
            disabled={busy}
            onClick={() => setChanging(true)}
          >
            Keep planning
          </Button>
          <Footnote error={error} />
        </div>
      )}
    </>
  )
}

function QuestionBody({ prompt }: { prompt: PendingPrompt }): React.JSX.Element {
  const { busy, error, send } = useAnswer(prompt.id)
  // Per question: the labels picked, and what you typed under "Other".
  const [picked, setPicked] = useState<Record<string, string[]>>({})
  const [other, setOther] = useState<Record<string, string>>({})
  const OTHER = '\u0000other'
  const answers = (): Record<string, string> => {
    const out: Record<string, string> = {}
    for (const q of prompt.questions) {
      const labels = (picked[q.question] ?? []).map((l) =>
        l === OTHER ? (other[q.question] ?? '').trim() : l
      )
      const joined = labels.filter(Boolean).join(', ')
      if (joined) out[q.question] = joined
    }
    return out
  }
  const complete = Object.keys(answers()).length === prompt.questions.length
  const toggle = (q: string, label: string, multi: boolean): void =>
    setPicked((p) => {
      const cur = p[q] ?? []
      if (!multi) return { ...p, [q]: [label] }
      return { ...p, [q]: cur.includes(label) ? cur.filter((l) => l !== label) : [...cur, label] }
    })
  return (
    <>
      {prompt.questions.map((q, qi) => (
        <fieldset key={q.question} className="cr-chat-question">
          <legend className="cr-chat-question-text">{q.question}</legend>
          {[...q.options, { label: OTHER, description: null }].map((o) => {
            const on = (picked[q.question] ?? []).includes(o.label)
            return (
              <label key={o.label} className="cr-chat-option" data-on={on || undefined}>
                <input
                  type={q.multiSelect ? 'checkbox' : 'radio'}
                  name={`q-${prompt.id}-${qi}`}
                  checked={on}
                  onChange={() => toggle(q.question, o.label, q.multiSelect)}
                />
                {o.label === OTHER ? (
                  <input
                    type="text"
                    className="cr-chat-option-other"
                    placeholder="Something else…"
                    aria-label={`Another answer to: ${q.question}`}
                    value={other[q.question] ?? ''}
                    onFocus={() => !on && toggle(q.question, OTHER, q.multiSelect)}
                    onChange={(e) => setOther((v) => ({ ...v, [q.question]: e.target.value }))}
                  />
                ) : (
                  <span className="cr-chat-option-words">
                    <span className="cr-chat-option-label">{o.label}</span>
                    {o.description && <span className="cr-chat-option-desc">{o.description}</span>}
                  </span>
                )}
              </label>
            )
          })}
        </fieldset>
      ))}
      <div className="cr-chat-prompt-actions">
        <Button
          variant="filled"
          size="compact"
          disabled={busy || !complete}
          onClick={() => send({ kind: 'answers', answers: answers() })}
        >
          Answer
        </Button>
        <Footnote error={error} />
      </div>
    </>
  )
}

// Claude Code's own commands that answer in the conversation. Ones that open
// a picker in the terminal (/model, /agents, /mcp…) are left out: from here
// you'd never see the picker.
const COMMANDS: { name: string; description: string }[] = [
  { name: 'clear', description: 'Start a new conversation' },
  { name: 'compact', description: 'Summarise the conversation to free up context' },
  { name: 'review', description: 'Review the changes on this branch' },
  { name: 'init', description: 'Write a CLAUDE.md for this project' }
]

/** The commands and your skills that start with what you've typed after "/". */
function useSlashMenu(text: string): {
  open: boolean
  items: { name: string; description: string }[]
} {
  const [skills, setSkills] = useState<{ name: string; description: string }[]>([])
  const typing = /^\/[\w:-]*$/.test(text)
  useEffect(() => {
    if (!typing || skills.length) return
    void window.api
      .invoke<{ name: string; description: string }[]>('skills:list')
      .then((list) => setSkills(Array.isArray(list) ? list : []))
      .catch(() => setSkills([]))
  }, [typing, skills.length])
  if (!typing) return { open: false, items: [] }
  const q = text.slice(1).toLowerCase()
  const items = [...COMMANDS, ...skills]
    .filter((c) => c.name.toLowerCase().startsWith(q))
    .slice(0, 8)
  return { open: items.length > 0, items }
}

function Composer({
  paneId,
  working,
  history,
  onSend
}: {
  paneId: string | null
  working: boolean
  /** What you've sent in this session, oldest first: ↑ and ↓ step through it. */
  history: string[]
  /** Takes a message with words; it shows at once and is delivered from there. */
  onSend: (text: string, paths: string[]) => void
}): React.JSX.Element {
  // A draft survives switching to the terminal and back, per session.
  const draftKey = paneId ? `cr-chat-draft:${paneId}` : null
  const [text, setTextState] = useState(() => {
    try {
      return (draftKey && sessionStorage.getItem(draftKey)) || ''
    } catch {
      return ''
    }
  })
  const setText = (v: string): void => {
    setTextState(v)
    try {
      if (draftKey) {
        if (v) sessionStorage.setItem(draftKey, v)
        else sessionStorage.removeItem(draftKey)
      }
    } catch {
      // private storage: the draft lasts as long as the view
    }
  }
  const [sending, setSending] = useState(false)
  // Which sent message ↑/↓ has put in the box, as in a shell. Only while the
  // box still holds it word for word: once you edit it, the arrows move the
  // caret again.
  const [recall, setRecall] = useState<number | null>(null)
  const recalling = recall !== null && history[recall] === text
  const lastSent = history[history.length - 1] ?? null
  const [error, setError] = useState<string | null>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const slash = useSlashMenu(text)
  const library = usePromptLibrary()
  const snippets = useSnippetPicker({
    entries: library.entries,
    text,
    setText,
    inputRef
  })
  const [pick, setPick] = useState(0)
  const choose = (name: string): void => {
    setText(`/${name} `)
    setPick(0)
    inputRef.current?.focus()
  }
  // Opening the chat puts you in the box, ready to type.
  useEffect(() => {
    if (paneId) inputRef.current?.focus()
  }, [paneId])
  // The same files as Home's composer: paperclip, drop, pasted image, and a
  // long paste as a file rather than a wall of text in the box.
  const attach = useAttachments(setError)
  const ready = !!paneId && (!!text.trim() || attach.chips.length > 0) && !attach.pending
  const send = (): void => {
    if (!ready || sending) return
    setError(null)
    const words = attach.withArtifacts(text.trim())
    // Words go up and show straight away; the box is clear for the next one.
    if (words) {
      onSend(words, attach.readyPaths())
      setText('')
      attach.clear()
      return
    }
    // Files alone have no words to show as a message, so they wait for the
    // terminal as before, and an error lands here.
    setSending(true)
    void window.api
      .invoke<{ ok: boolean; error: string | null }>(
        'chat:send',
        paneId,
        words,
        attach.readyPaths()
      )
      .then((r) => {
        setSending(false)
        if (r.ok) attach.clear()
        else setError(r.error)
      })
  }
  const interrupt = (): void => {
    if (paneId) void window.api.invoke('chat:interrupt', paneId)
  }
  return (
    <div className="cr-chat-composer-row">
      <div
        className="cr-chat-composer"
        data-drag-over={attach.dragOver || undefined}
        {...attach.dropProps}
      >
        <textarea
          ref={inputRef}
          className="cr-chat-input"
          aria-label="Message Claude"
          placeholder={
            !paneId
              ? 'Claude isn’t running in a terminal'
              : working
                ? 'Claude is working. What you send now waits its turn.'
                : 'Message Claude…'
          }
          disabled={!paneId}
          rows={1}
          value={text}
          onChange={(e) => {
            setText(e.target.value)
            setPick(0)
            snippets.onCaret(e.target)
          }}
          onSelect={(e) => snippets.onCaret(e.currentTarget)}
          onPaste={attach.onPaste}
          aria-autocomplete="list"
          aria-expanded={slash.open || snippets.open}
          aria-controls={slash.open ? 'cr-chat-slash' : undefined}
          onKeyDown={(e) => {
            if (snippets.onKeyDown(e)) return
            if (slash.open && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
              e.preventDefault()
              const n = slash.items.length
              setPick((p) => (p + (e.key === 'ArrowDown' ? 1 : -1) + n) % n)
              return
            }
            if (slash.open && (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey))) {
              e.preventDefault()
              choose(slash.items[Math.min(pick, slash.items.length - 1)].name)
              return
            }
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              send()
            } else if (e.key === 'Escape' && working) {
              e.preventDefault()
              interrupt()
            } else if (e.key === 'ArrowUp' && history.length && (!text || recalling)) {
              // As in the terminal: ↑ in an empty box brings back what you last
              // sent, and each ↑ after it goes one message further back.
              e.preventDefault()
              const at = recalling ? Math.max(0, recall - 1) : history.length - 1
              setRecall(at)
              setText(history[at])
            } else if (e.key === 'ArrowDown' && recalling) {
              // ↓ comes forward again, and past your newest message back to an empty box.
              e.preventDefault()
              const at = recall + 1
              if (at < history.length) {
                setRecall(at)
                setText(history[at])
              } else {
                setRecall(null)
                setText('')
              }
            }
          }}
        />
        {slash.open && (
          <div className="cr-chat-slash" id="cr-chat-slash" role="listbox" aria-label="Commands">
            {slash.items.map((c, i) => (
              <button
                key={c.name}
                type="button"
                role="option"
                aria-selected={i === pick}
                className="cr-chat-slash-item"
                onMouseEnter={() => setPick(i)}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => choose(c.name)}
              >
                <span className="cr-chat-slash-name">/{c.name}</span>
                <span className="cr-chat-slash-desc">{c.description}</span>
              </button>
            ))}
          </div>
        )}
        {snippets.open && (
          <SnippetPicker
            float
            items={snippets.items}
            pick={snippets.pick}
            onPick={snippets.choose}
            onHover={snippets.setPick}
          />
        )}
        <AttachmentChips attachments={attach} />
        <div className="cr-chat-composer-foot">
          <AttachMenu
            disabled={!paneId}
            onFiles={() => void attach.pick()}
            onArtifact={attach.addArtifact}
          />
          <PromptMenu
            disabled={!paneId}
            draft={{ text }}
            onInsert={(snippet) => {
              const el = inputRef.current
              const at = el?.selectionStart ?? text.length
              const next = insertAtCaret(text, at, snippet)
              setText(next.text)
              requestAnimationFrame(() => {
                el?.focus()
                el?.setSelectionRange(next.caret, next.caret)
              })
            }}
          />
          {error ? (
            <span className="cr-chat-prompt-error" role="alert">
              {error}
            </span>
          ) : (
            <span className="cr-chat-hint">
              {working ? (
                <>
                  <kbd>Esc</kbd> to stop
                </>
              ) : recalling ? (
                <>
                  <kbd>↑</kbd> <kbd>↓</kbd> for your other messages
                </>
              ) : !text && lastSent ? (
                <>
                  <kbd>↑</kbd> for your last message
                </>
              ) : (
                <>
                  <kbd>Shift</kbd>+<kbd>Enter</kbd> for a new line
                </>
              )}
            </span>
          )}
          {/* One round button, as in chat apps: Stop while Claude works and
              the box is empty, Send otherwise (a message then waits its turn). */}
          {working && !text.trim() && attach.chips.length === 0 ? (
            <IconButton
              icon="Square"
              label="Stop Claude (Esc)"
              size={28}
              variant="filled"
              className="cr-chat-send cr-chat-stop"
              disabled={!paneId}
              onClick={interrupt}
            />
          ) : (
            <IconButton
              icon={sending ? 'Loader2' : 'ArrowUp'}
              label="Send (Enter)"
              size={28}
              variant="filled"
              className="cr-chat-send"
              data-sending={sending || undefined}
              disabled={!ready || sending}
              onClick={send}
            />
          )}
        </div>
      </div>
    </div>
  )
}
