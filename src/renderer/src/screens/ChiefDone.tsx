import type { HandledRecord } from '../../../main/days'
import { useChiefUi } from '../state/useChief'
import { clock } from '../lib/lanes'
import { SidebarSection } from '../components/SidebarSection'

/** More rows than this and the section starts folded, with its count. */
const FOLD_AFTER = 5

function Row({ r, onOpen }: { r: HandledRecord; onOpen: (() => void) | null }): React.JSX.Element {
  const body = (
    <>
      <span className="chief-done-time">{clock(r.at)}</span>
      <span className={`chief-done-line${r.state === 'failed' ? ' chief-done-line--failed' : ''}`}>
        {r.line}
      </span>
      {r.asked && <span className="chief-done-asked">asked</span>}
    </>
  )
  return onOpen ? (
    <button
      type="button"
      className="chief-done-row"
      role="listitem"
      data-chief-done-row={r.id}
      data-state={r.state}
      onClick={onOpen}
    >
      {body}
    </button>
  ) : (
    <div className="chief-done-row" role="listitem" data-chief-done-row={r.id} data-state={r.state}>
      {body}
    </div>
  )
}

/**
 * What the chief's cards came to: one dimmed row each, newest first, under the
 * open cards. Opens the session a row was about, when it still exists.
 */
export default function ChiefDone({
  rows,
  title,
  first
}: {
  rows: HandledRecord[]
  title: string
  first: boolean
}): React.JSX.Element | null {
  const ui = useChiefUi()
  if (rows.length === 0) return null
  return (
    <SidebarSection
      id="chief-done"
      title={title}
      count={rows.length}
      first={first}
      defaultFolded={rows.length > FOLD_AFTER}
    >
      <div className="chief-done" role="list">
        {rows.map((r) => {
          const live = r.sessionId ? ui.sessions.find((s) => s.record?.id === r.sessionId) : null
          const known = r.sessionId
            ? Boolean(live) || ui.sessions.some((s) => s.record?.id === r.sessionId)
            : false
          return (
            <Row
              key={r.id}
              r={r}
              onOpen={
                known && r.sessionId
                  ? () => ui.openSessionKey(live?.key ?? `record:${r.sessionId}`)
                  : null
              }
            />
          )
        })}
      </div>
    </SidebarSection>
  )
}
