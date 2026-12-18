/** Asks the Chief page to show its Updates (the menu's Updates, ⌘⇧I, the palette). */
export function showUpdates(): void {
  window.dispatchEvent(new CustomEvent('cr:show-updates'))
}
