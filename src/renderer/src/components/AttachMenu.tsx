import { useRef, useState } from 'react'
import { getJiraStatus } from '../api'
import { Icon, IconButton, Popover } from './primitives'
import { ArtifactPickerPanel } from './ArtifactPicker'
import { TicketPickerPanel } from './TicketPicker'
import type { PickedArtifact } from '../state/useArtifacts'

/**
 * A message box's Attach button: one paperclip that opens a menu of what you
 * can attach. Files opens the file chooser; Artifact opens a submenu beside
 * it, the artifact search, with the menu still open behind. The same menu in
 * the new-session box and the chat box.
 */
export function AttachMenu({
  disabled,
  onFiles,
  onArtifact,
  onTicket
}: {
  disabled?: boolean
  onFiles: () => void
  onArtifact: (a: PickedArtifact) => void
  /**
   * Offers a Jira ticket too, where one can be linked: the new-session box.
   * The row shows only once Jira is found connected, checked when the menu opens.
   */
  onTicket?: (t: { key: string; summary: string; url: string }) => void
}): React.JSX.Element {
  const anchor = useRef<HTMLSpanElement>(null)
  const artifactRow = useRef<HTMLButtonElement>(null)
  const ticketRow = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const [jiraReady, setJiraReady] = useState(false)
  const [subMenu, setSubMenu] = useState<{ el: HTMLElement; kind: 'artifact' | 'ticket' } | null>(
    null
  )
  const sub = subMenu?.kind === 'artifact' ? subMenu.el : null
  const setSub = (el: HTMLElement | null): void => setSubMenu(el ? { el, kind: 'artifact' } : null)
  const close = (): void => {
    setSubMenu(null)
    setOpen(false)
  }
  const openSub = (): void => {
    if (artifactRow.current) setSub(artifactRow.current)
  }
  const openTickets = (): void => {
    if (ticketRow.current) setSubMenu({ el: ticketRow.current, kind: 'ticket' })
  }
  return (
    <span ref={anchor} className="cr-attach-menu" data-attach-menu>
      <IconButton
        icon="Paperclip"
        label="Attach"
        size={28}
        variant={open ? 'filled' : 'ghost'}
        disabled={disabled}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => {
          if (open) return close()
          setOpen(true)
          if (onTicket && !jiraReady)
            void getJiraStatus()
              .then((s) => setJiraReady(s.configured))
              .catch(() => null)
        }}
      />
      <Popover
        open={open}
        onClose={close}
        anchorRef={anchor}
        placement="top-start"
        gap={8}
        aria-label="Attach"
      >
        <button
          type="button"
          role="menuitem"
          className="cr-popover-item"
          onMouseEnter={() => setSub(null)}
          onClick={() => {
            close()
            onFiles()
          }}
        >
          <span className="cr-popover-item-icon" aria-hidden="true">
            <Icon name="Paperclip" size={14} />
          </span>
          Files…
        </button>
        <button
          ref={artifactRow}
          type="button"
          role="menuitem"
          aria-haspopup="menu"
          aria-expanded={Boolean(sub)}
          className={`cr-popover-item${sub ? ' cr-popover-item--active' : ''}`}
          data-attach-artifact
          onMouseEnter={openSub}
          onClick={openSub}
          onKeyDown={(e) => {
            if (e.key === 'ArrowRight') {
              e.preventDefault()
              openSub()
            }
          }}
        >
          <span className="cr-popover-item-icon" aria-hidden="true">
            <Icon name="AppWindow" size={14} />
          </span>
          Artifact
          <span className="cr-popover-item-kbd" aria-hidden="true">
            <Icon name="ChevronRight" size={14} />
          </span>
        </button>
        {onTicket && jiraReady && (
          <button
            ref={ticketRow}
            type="button"
            role="menuitem"
            aria-haspopup="menu"
            aria-expanded={subMenu?.kind === 'ticket'}
            className={`cr-popover-item${subMenu?.kind === 'ticket' ? ' cr-popover-item--active' : ''}`}
            data-attach-ticket
            onMouseEnter={openTickets}
            onClick={openTickets}
            onKeyDown={(e) => {
              if (e.key === 'ArrowRight') {
                e.preventDefault()
                openTickets()
              }
            }}
          >
            <span className="cr-popover-item-icon" aria-hidden="true">
              <Icon name="Ticket" size={14} />
            </span>
            Jira ticket
            <span className="cr-popover-item-kbd" aria-hidden="true">
              <Icon name="ChevronRight" size={14} />
            </span>
          </button>
        )}
      </Popover>
      {open && subMenu?.kind === 'ticket' && onTicket && (
        <TicketPickerPanel
          anchor={subMenu.el}
          onPick={(t) => {
            close()
            onTicket(t)
          }}
          onClose={() => setSubMenu(null)}
        />
      )}
      {open && sub && (
        <ArtifactPickerPanel
          anchor={sub}
          submenu
          onPick={(a) => {
            close()
            onArtifact(a)
          }}
          onClose={() => setSub(null)}
        />
      )}
    </span>
  )
}
