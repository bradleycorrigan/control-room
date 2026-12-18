import { useEffect } from 'react'
import { IconButton } from '../components/primitives'
import { SidebarSection } from '../components/SidebarSection'
import { useChiefUi } from '../state/useChief'
import { relativeTime } from '../lib/format-time'
import type { InboxItem } from '../api'

const KIND_WORD: Record<string, string> = {
  pr: 'Pull request',
  ticket: 'Ticket'
}

/**
 * What changed that does not need you: a ticket moved, a pull request was
 * reviewed or merged. It used to be the Inbox, a tray of its own; the chief
 * is the inbox now, so these sit in its sidebar. Opening a row reads it; the
 * cross clears it.
 */
export default function ChiefUpdates(): React.JSX.Element | null {
  const ui = useChiefUi()
  const items = ui.updates

  // Asked to show them: open the section and bring it into view.
  useEffect(() => {
    const show = (): void => {
      const section = document.querySelector<HTMLElement>('[data-sidebar-section="chief-updates"]')
      const head = section?.querySelector<HTMLElement>('.backlog-sidebar-section-head')
      if (head?.getAttribute('aria-expanded') === 'false') head.click()
      section?.scrollIntoView({ block: 'nearest' })
      section?.querySelector<HTMLElement>('[data-chief-update]')?.focus()
    }
    window.addEventListener('cr:show-updates', show)
    return () => window.removeEventListener('cr:show-updates', show)
  }, [])

  if (items.length === 0) return null
  const unread = items.filter((i) => !i.read).length
  return (
    <SidebarSection id="chief-updates" title="Updates" count={unread > 0 ? unread : undefined}>
      <div className="chief-updates" role="list" data-chief-updates>
        {items.map((item: InboxItem) => (
          <div key={item.id} className="chief-update" role="listitem">
            <button
              type="button"
              className={`chief-update-open cr-list-row${item.read ? '' : ' chief-update--unread'}`}
              data-chief-update={item.id}
              data-unread={!item.read || undefined}
              onClick={() => ui.openUpdate(item)}
            >
              <span className="chief-update-kind">{KIND_WORD[item.kind] ?? item.kind}</span>
              <span className="chief-update-title">{item.title}</span>
              <span className="chief-update-detail">{item.detail}</span>
              <span className="chief-update-when">{relativeTime(item.at)}</span>
            </button>
            <IconButton
              icon="X"
              label="Clear"
              size={28}
              variant="ghost"
              className="chief-update-clear"
              data-chief-update-clear={item.id}
              onClick={() => ui.clearUpdates([item.id])}
            />
          </div>
        ))}
        <button
          type="button"
          className="chief-updates-clear-all"
          data-chief-updates-clear-all
          onClick={() => ui.clearUpdates(items.map((i) => i.id))}
        >
          Clear all
        </button>
      </div>
    </SidebarSection>
  )
}
