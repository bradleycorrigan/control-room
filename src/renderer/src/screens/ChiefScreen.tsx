import { useEffect, useMemo, useState } from 'react'
import { Button, EmptyState, PanelHeader, SegmentedControl } from '../components/primitives'
import ChatView from '../components/ChatView'
import { useChiefUi } from '../state/useChief'
import type { ReviewQueue } from '../state/useReviewQueue'
import { OverflowMenu } from './SessionsScreen'
import ChiefSidebar from './ChiefSidebar'
import QueueView, { QueueHints } from './QueueView'
import TicketDraftBox from '../components/TicketDraftBox'
import { useChiefView, type ChiefViewMode } from '../state/chiefView'
import { useHandled } from '../state/useHandled'
import { dayKey } from '../../../main/days'
import { dayLabel } from '../lib/dayLabel'
import { startsThread } from './chiefThreads'
import './chief.css'
import './review.css'

interface Status {
  state: 'off' | 'starting' | 'running' | 'stopped'
  claudeSessionId: string | null
  paneId: string | null
  working: boolean
  model: string
  error: string | null
}

const CHIEF_EXAMPLES = [
  'What needs me right now?',
  'Tell me when my running sessions finish',
  'Summarise what shipped today'
]

const MODEL_WORD: Record<string, string> = { opus: 'Opus', sonnet: 'Sonnet', haiku: 'Haiku' }

/** The chief's own session, kept started, read every second while this tab is open. */
function useChiefAgent(): { status: Status | null; restart: () => void } {
  const [status, setStatus] = useState<Status | null>(null)
  useEffect(() => {
    let alive = true
    const look = (): void => {
      void window.api.invoke<Status>('chief:status').then((s) => alive && setStatus(s))
    }
    // Starts it on first open (and after a relaunch, resuming the same conversation).
    void window.api.invoke<Status>('chief:start').then((s) => alive && setStatus(s))
    const t = setInterval(look, 1000)
    return () => {
      alive = false
      clearInterval(t)
    }
  }, [])
  return {
    status,
    restart: () => {
      setStatus((s) => (s ? { ...s, state: 'starting' } : s))
      void window.api.invoke<Status>('chief:restart').then(setStatus)
    }
  }
}

/**
 * The Chief tab: one long-running Claude Code session on a strong model that
 * can see every other session, shown as a chat you can scroll and type to.
 * Beside it: what it has drafted for you to approve, your threads with
 * sessions, and what is waiting for review.
 */
export default function ChiefScreen({
  review,
  onOpenBranch
}: {
  review: ReviewQueue
  onOpenBranch: (sessionId: string) => boolean
}): React.JSX.Element {
  const ui = useChiefUi()
  const [view, setView] = useChiefView()
  const [needCount, setNeedCount] = useState(0)
  const { status, restart } = useChiefAgent()
  const proposals = ui.chief.proposals.live
  // An earlier day's conversation on show, read only.
  const [viewing, setViewing] = useState<string | null>(null)
  const [previous, setPrevious] = useState<{ day: string; claudeSessionId: string }[]>([])
  const todayId = status?.claudeSessionId ?? null
  useEffect(() => {
    void window.api
      .invoke<{ day: string; claudeSessionId: string }[]>('chief:previousDays')
      .then(setPrevious)
  }, [todayId])
  const shown = previous.find((p) => p.claudeSessionId === viewing) ?? null
  const done = useHandled(shown?.day ?? dayKey(new Date()))
  const threads = useMemo(
    () => ui.chief.messages.filter((m) => startsThread(ui.chief.messages, m)).slice(-5),
    [ui.chief.messages]
  )
  const running = status?.state === 'running' && status.claudeSessionId
  const sub = !status
    ? 'Starting…'
    : status.state === 'running'
      ? `${MODEL_WORD[status.model] ?? status.model} · ${status.working ? 'working' : 'ready'}`
      : status.state === 'starting' || status.state === 'off'
        ? 'Starting…'
        : 'Stopped'

  const switcher = (
    <SegmentedControl<ChiefViewMode>
      aria-label="Chief view"
      options={[
        { value: 'queue', label: 'Queue' },
        { value: 'chat', label: 'Chat' }
      ]}
      value={view}
      onChange={setView}
    />
  )
  if (view === 'queue')
    return (
      <div className="chief-screen" data-chief-screen data-chief-view="queue">
        <section className="chief-screen-main" aria-label="Queue">
          <PanelHeader
            title="Queue"
            sub={`${needCount} ${needCount === 1 ? 'needs' : 'need'} you`}
            actions={
              <>
                <QueueHints />
                {switcher}
              </>
            }
          />
          <QueueView review={review} onCount={setNeedCount} />
        </section>
      </div>
    )

  return (
    <div className="chief-screen" data-chief-screen data-chief-view="chat">
      <section className="chief-screen-main" aria-label="Chief">
        <PanelHeader
          title="Chief"
          sub={shown ? `${dayLabel(shown.day)} · read only` : sub}
          actions={
            shown ? (
              <Button
                variant="ghost"
                size="compact"
                data-chief-back
                onClick={() => setViewing(null)}
              >
                Back to today
              </Button>
            ) : (
              <>
                {switcher}
                <OverflowMenu
                  label="More"
                  actions={[{ label: 'Restart chief', onClick: restart }]}
                />
              </>
            )
          }
        />
        <div
          className="chief-screen-chat"
          data-chief-session-chat
          data-chief-previous-day={shown?.day}
        >
          {shown ? (
            <ChatView
              key={shown.claudeSessionId}
              claudeSessionId={shown.claudeSessionId}
              paneId={null}
              working={false}
              readOnly
              richReplies
            />
          ) : running ? (
            <ChatView
              claudeSessionId={status.claudeSessionId}
              paneId={status.paneId}
              working={status.working}
              startPrompt={null}
              richReplies
              after={<TicketDraftBox />}
              empty={{
                title: 'Ask the chief',
                body: 'Ask about any session, or tell the chief what to watch.',
                examples: CHIEF_EXAMPLES
              }}
            />
          ) : (
            <EmptyState
              icon="Sparkles"
              title={status?.error ? 'The chief could not start.' : 'Starting the chief…'}
              body={
                status?.error ??
                'One long-running Claude session that can see all your others. It takes a few seconds.'
              }
            />
          )}
        </div>
      </section>
      <ChiefSidebar
        proposals={proposals}
        threads={threads}
        review={review}
        onOpenBranch={onOpenBranch}
        previous={previous}
        viewing={viewing}
        onView={setViewing}
        done={done}
        doneTitle={shown ? `Done ${dayLabel(shown.day).toLowerCase()}` : 'Done today'}
      />
    </div>
  )
}
