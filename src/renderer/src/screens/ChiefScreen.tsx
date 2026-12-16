import { useEffect, useMemo, useState } from 'react'
import { EmptyState, PanelHeader } from '../components/primitives'
import ChatView from '../components/ChatView'
import { useChiefUi } from '../state/useChief'
import type { ReviewQueue } from '../state/useReviewQueue'
import { OverflowMenu } from './SessionsScreen'
import { ProposalMessage } from './ChiefProposals'
import { DeliveryThread } from './ChiefThread'
import { startsThread } from './chiefThreads'
import ReviewList from './ReviewScreen'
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
  const { status, restart } = useChiefAgent()
  const proposals = ui.chief.proposals.live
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

  return (
    <div className="chief-screen" data-chief-screen>
      <section className="chief-screen-main" aria-label="Chief">
        <PanelHeader
          title="Chief"
          sub={sub}
          actions={
            <OverflowMenu label="More" actions={[{ label: 'Restart chief', onClick: restart }]} />
          }
        />
        <div className="chief-screen-chat" data-chief-session-chat>
          {running ? (
            <ChatView
              claudeSessionId={status.claudeSessionId}
              paneId={status.paneId}
              working={status.working}
              startPrompt={null}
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
      <aside className="chief-screen-side" aria-label="Chief side panel">
        <h3 className="chief-side-head" data-chief-side-proposals>
          Waiting on you · {proposals.length}
        </h3>
        {proposals.length === 0 ? (
          <p className="chief-side-empty">Nothing drafted. Ask the chief for something.</p>
        ) : (
          <div className="chief-screen-cards" role="list">
            {proposals.map((p) => (
              <ProposalMessage key={p.id} p={p} />
            ))}
          </div>
        )}
        {threads.length > 0 && (
          <>
            <h3 className="chief-side-head">Threads</h3>
            <div className="chief-screen-cards">
              {threads.map((m) => (
                <DeliveryThread key={m.id} message={m} />
              ))}
            </div>
          </>
        )}
        <h3 className="chief-side-head" data-chief-to-review>
          To review · {review.groups.length}
        </h3>
        <ReviewList queue={review} onOpenBranch={onOpenBranch} />
      </aside>
    </div>
  )
}
