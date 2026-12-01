import { useEffect, useRef } from 'react'
import Icon, { type IconName } from './Icon'
import IconButton from './IconButton'
import { useDismissible } from '../../keyboard'

export interface ModalProps {
  title: string
  icon?: IconName
  /** Replaces `icon` when the mark isn't one of the icon set (the GitHub glyph). */
  glyph?: React.ReactNode
  width?: number
  /**
   * Keep Tab inside the dialog, put focus in it on open and give it back to
   * what had it on close. Off by default so older dialogs behave as they did.
   */
  trapFocus?: boolean
  onClose: () => void
  children: React.ReactNode
  /** Additional className for the modal container */
  className?: string
}

/**
 * Modal component (plan 7, stage A2).
 *
 * A centred modal dialog with a header (icon + title + close button) and content.
 * Width defaults to 560px per plan.
 * Closes on Escape key or close button click.
 * Background is --surface-raised with 8px radius.
 */
export default function Modal({
  title,
  icon,
  glyph,
  width = 560,
  trapFocus = false,
  onClose,
  children,
  className = ''
}: ModalProps): React.JSX.Element {
  // Escape closes this, unless a menu is open on top of it.
  useDismissible(true, 'modal', onClose)
  const dialogRef = useRef<HTMLDivElement>(null)

  // Focus goes in when it opens (unless a field inside already took it), Tab
  // and Shift+Tab loop within the dialog, and focus goes back to what had it.
  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog || !trapFocus) return
    const before = document.activeElement instanceof HTMLElement ? document.activeElement : null
    if (!dialog.contains(document.activeElement)) dialog.focus()
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key !== 'Tab') return
      const items = Array.from(
        dialog.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'
        )
      ).filter((el) => el.offsetParent !== null)
      if (items.length === 0) {
        e.preventDefault()
        return
      }
      const first = items[0]
      const last = items[items.length - 1]
      const active = document.activeElement
      if (e.shiftKey && (active === first || active === dialog)) {
        e.preventDefault()
        last.focus()
      } else if (!e.shiftKey && active === last) {
        e.preventDefault()
        first.focus()
      } else if (!dialog.contains(active)) {
        e.preventDefault()
        first.focus()
      }
    }
    dialog.addEventListener('keydown', onKeyDown)
    return () => {
      dialog.removeEventListener('keydown', onKeyDown)
      if (before?.isConnected) before.focus()
    }
  }, [trapFocus])

  return (
    <>
      <div className="cr-modal-backdrop" onClick={onClose} />
      <div
        ref={dialogRef}
        tabIndex={-1}
        className={`cr-modal ${className}`}
        style={{ width }}
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <div className="cr-modal-header">
          <div className="cr-modal-title-group">
            {glyph ?? (icon && <Icon name={icon} size={20} />)}
            <h2 className="cr-modal-title">{title}</h2>
          </div>
          <IconButton icon="X" label="Close" size={28} variant="ghost" onClick={onClose} />
        </div>
        <div className="cr-modal-content">{children}</div>
      </div>
    </>
  )
}
