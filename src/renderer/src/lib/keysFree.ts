/** Keys are for Home, not for a text box, a menu or a dialog. */
export function keysFree(e: KeyboardEvent): boolean {
  if (e.metaKey || e.ctrlKey || e.altKey || e.isComposing) return false
  const t = e.target as HTMLElement | null
  if (t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable)) return false
  return !document.querySelector(
    '[role="dialog"]:not([data-chief-panel="docked"]), [role="menu"], [role="listbox"]'
  )
}
