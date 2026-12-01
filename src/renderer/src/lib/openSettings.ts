/**
 * Opens Settings at one section from anywhere in the app ("Manage…" links).
 * The section is remembered in the same stored key Settings reads on mount,
 * and the event tells an already-open Settings screen to switch.
 */
export const OPEN_SETTINGS_EVENT = 'cr:open-settings'

export function openSettingsAt(section: string): void {
  try {
    localStorage.setItem('settings-section', JSON.stringify(section))
  } catch {
    // Blocked storage: the event below still switches an open screen.
  }
  window.dispatchEvent(new CustomEvent(OPEN_SETTINGS_EVENT, { detail: section }))
}
