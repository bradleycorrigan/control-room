import { useState } from 'react'
import { Button, Icon, StatusDot } from '../components/primitives'
import { statusWord } from '../lib/statusWords'
import type { Batch } from '../lib/batchProposals'
import type { Proposal } from '../../../main/engine/proposals'
import type { SessionStatus } from '../../../main/store/types'
import { OverflowMenu } from './SessionsScreen'
import {
  dismissRun,
  skipBatch,
  splitBatch,
  startBatchRun,
  type BatchRun,
  type RowMark
} from './batchRuns'

/** Rows shown before "Show all". */
const FOLD_AT = 8

const COPY: Record<string, { title: string; doing: string; done: string; what: string }> = {
  close: {
    title: 'Close',
    doing: 'Closing',
    done: 'Closed',
    what: 'Closes each session. Folders and branches stay.'
  },
  'clean-up': {
    title: 'Clean up',
    doing: 'Cleaning up',
    done: 'Cleaned up',
    what: 'Closes each, removes its folder and branch. Skips any with unsaved work.'
  },
  nudge: {
    title: 'Nudge',
    doing: 'Nudging',
    done: 'Nudged',
    what: 'Sends each the same nudge.'
  }
}

/** One muted fact for a row: how the session is, and why the chief picked it. */
function fact(p: Proposal): string {
  const parts = [statusWord(p.dot as SessionStatus)]
  const why = p.action === 'close' ? p.reason : p.what
  if (
    why &&
    !/^suggested by the chief\.?$/i.test(why) &&
    !/^the chief suggests closing it$/i.test(why)
  )
    parts.push(why.replace(/\.$/, ''))
  return parts.join(' · ')
}

function Mark({ mark }: { mark: RowMark }): React.JSX.Element {
  return mark.kind === 'ok' ? (
    <span className="chief-batch-mark" data-chief-batch-mark="ok" aria-label="Done">
      <Icon name="Check" size={12} strokeWidth={2.5} />
    </span>
  ) : (
    <span
      className="chief-batch-mark chief-batch-mark--bad"
      data-chief-batch-mark={mark.kind}
      role="alert"
    >
      {mark.text}
    </span>
  )
}

/**
 * Many cards of one action as one card: a list with a tick each, one button
 * that runs the ticked ones, and the ⋯ to see them as single cards. With a
 * `run` it shows that run's progress and results instead of ticks.
 */
export default function ChiefBatchCard({
  batch,
  run
}: {
  batch?: Batch
  run?: BatchRun
}): React.JSX.Element {
  const members = run?.members ?? batch?.members ?? []
  const action = run?.action ?? batch?.action ?? 'close'
  const copy = COPY[action] ?? COPY.close
  const [off, setOff] = useState<ReadonlySet<string>>(new Set())
  const [all, setAll] = useState(false)
  const ticked = members.filter((p) => !off.has(p.id))
  const marks = run?.marks ?? {}
  const finished = Object.keys(marks).length
  const running = run?.state === 'running'
  const done = run?.state === 'done'
  const okCount = Object.values(marks).filter((m) => m.kind === 'ok').length
  const shown = all ? members : members.slice(0, FOLD_AT)
  const toggle = (id: string): void =>
    setOff((s) => {
      const next = new Set(s)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  const noun = (n: number): string => `${n} ${n === 1 ? 'session' : 'sessions'}`
  const left = members.length - okCount
  const title = done
    ? `${copy.done} ${noun(okCount)}${left > 0 ? `, ${left} left` : ''}`
    : `${copy.title} ${noun(members.length)}`
  const what = action === 'nudge' && members[0] ? `Sends each: “${members[0].payload}”` : copy.what
  return (
    <div
      className="chief-message chief-card cr-list-row chief-card--box chief-batch"
      data-chief-batch={batch?.key ?? run?.key}
      data-chief-batch-state={run?.state ?? 'open'}
      data-chief-action={action}
      role={run ? undefined : 'listitem'}
    >
      <span className="chief-card-head">
        <b className="chief-card-title">{title}</b>
        <span className="chief-message-time">{what}</span>
      </span>
      <ul
        className={`chief-batch-rows${all ? ' chief-batch-rows--all' : ''}`}
        data-chief-batch-rows
      >
        {shown.map((p) => {
          const mark = marks[p.id]
          return (
            <li
              key={p.id}
              className={`chief-batch-row${mark?.kind === 'ok' ? ' chief-batch-row--done' : ''}`}
              data-chief-batch-row={p.id}
            >
              {run ? (
                <StatusDot status={p.dot as SessionStatus} size={8} aria-label={fact(p)} />
              ) : (
                <input
                  type="checkbox"
                  className="chief-batch-tick"
                  data-chief-batch-tick
                  aria-label={`Include ${p.title}`}
                  checked={!off.has(p.id)}
                  onChange={() => toggle(p.id)}
                />
              )}
              <span className="chief-batch-text">
                <span className="chief-batch-name">{p.title}</span>
                <span className="chief-batch-fact">{fact(p)}</span>
              </span>
              {mark && <Mark mark={mark} />}
            </li>
          )
        })}
      </ul>
      {members.length > FOLD_AT && (
        <button
          type="button"
          className="chief-quote-more chief-batch-more"
          data-chief-batch-more
          onClick={() => setAll((v) => !v)}
        >
          {all ? 'Show fewer' : `Show all ${members.length}`}
        </button>
      )}
      <div className="chief-actions">
        {done ? (
          <Button
            variant="ghost"
            size="compact"
            data-chief-batch-dismiss
            onClick={() => dismissRun(run!.key)}
          >
            Dismiss
          </Button>
        ) : running ? (
          <Button variant="filled" size="compact" disabled data-chief-batch-go>
            {copy.doing} {Math.min(finished + 1, members.length)} of {members.length}…
          </Button>
        ) : (
          <>
            <Button
              variant="filled"
              size="compact"
              data-chief-batch-go
              disabled={ticked.length === 0}
              onClick={() => void startBatchRun(batch!.key, action, ticked)}
            >
              {copy.title} {ticked.length}
            </Button>
            <Button
              variant="ghost"
              size="compact"
              data-chief-batch-skip
              onClick={() => void skipBatch(members)}
            >
              Skip all
            </Button>
            <OverflowMenu
              label={`More for ${copy.title.toLowerCase()} ${noun(members.length)}`}
              actions={[
                {
                  label: 'Show as single cards',
                  onClick: () => splitBatch(members.map((p) => p.id))
                }
              ]}
            />
          </>
        )}
      </div>
    </div>
  )
}
