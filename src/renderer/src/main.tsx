import { isMac } from './lib/platform'
import './assets/base.css'
// Bundled with the app (Electron is offline): the face for page titles only.
import '@fontsource-variable/funnel-display/wght.css'
// The chat view's font choices (Settings › Appearance › Chat).
import '@fontsource-variable/inter/wght.css'
import '@fontsource-variable/inter/wght-italic.css'
import '@fontsource-variable/source-serif-4/wght.css'
import '@fontsource-variable/source-serif-4/wght-italic.css'
// The terminal's font choices (Settings › Appearance › Terminal).
import '@fontsource-variable/jetbrains-mono/wght.css'
import '@fontsource/ibm-plex-mono/400.css'
import '@fontsource/ibm-plex-mono/600.css'
import '@fontsource-variable/fira-code/wght.css'
import './theme/tokens.css'
import './styles.css'
import './components/app-shell.css'
import './screens/project-rail.css'
import './screens/projects-list.css'
import './screens/project-detail.css'
import './screens/modals.css'

import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import HoverHelp from './components/HoverHelp'
import App from './App'

// A focus ring is for keyboard users. After a mouse click on a button, Chromium
// can still match :focus-visible once the page moved focus on its own, so the
// last input kind goes on <html> and styles.css hides button rings after a click.
window.addEventListener(
  'pointerdown',
  () => (document.documentElement.dataset.input = 'mouse'),
  true
)
window.addEventListener(
  'keydown',
  () => (document.documentElement.dataset.input = 'keyboard'),
  true
)

// Anything that slips past a screen's own catch still reaches the app's log,
// with what it was, instead of vanishing into a devtools nobody has open.
document.documentElement.setAttribute('data-platform', isMac ? 'mac' : 'linux')

window.addEventListener('error', (e) => {
  // Chromium saying a resize took one more frame. Nothing failed.
  if (e.message.startsWith('ResizeObserver loop')) return
  void window.api.invoke('log:rendererError', {
    screen: document.querySelector('.main-pane')?.getAttribute('data-screen') ?? 'unknown',
    message: e.message,
    stack: e.error instanceof Error ? e.error.stack?.split('\n').slice(0, 8).join('\n') : undefined
  })
})
window.addEventListener('unhandledrejection', (e) => {
  const err = e.reason instanceof Error ? e.reason : new Error(String(e.reason))
  void window.api.invoke('log:rendererError', {
    screen: document.querySelector('.main-pane')?.getAttribute('data-screen') ?? 'unknown',
    message: `unhandled promise: ${err.message}`,
    stack: err.stack?.split('\n').slice(0, 8).join('\n')
  })
})

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
    <HoverHelp />
  </StrictMode>
)
