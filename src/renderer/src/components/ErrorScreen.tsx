import { useEffect, useState } from 'react'
import { appVersion, copyText, openLog } from '../api'
import { Button, Disclosure, EmptyState } from './primitives'

/** What the screen is called in "Tickets couldn’t load". */
const SCREEN_NAMES: Record<string, string> = {
  home: 'Home',
  projects: 'Projects',
  sessions: 'Sessions',
  backlog: 'Tickets',
  artifacts: 'Artifacts',
  settings: 'Settings'
}

export default function ErrorScreen({
  screen,
  error,
  onReload
}: {
  screen: string
  error: Error
  onReload: () => void
}): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const [copied, setCopied] = useState(false)
  const [logError, setLogError] = useState<string | null>(null)
  const [version, setVersion] = useState('')
  useEffect(() => {
    void appVersion()
      .then(setVersion)
      .catch(() => setVersion(''))
  }, [])
  useEffect(() => {
    if (!copied) return
    const t = setTimeout(() => setCopied(false), 1500)
    return () => clearTimeout(t)
  }, [copied])

  const name = SCREEN_NAMES[screen]
  const title = name ? `${name} couldn’t load` : 'This screen couldn’t load'
  const details = [
    `Screen: ${screen}`,
    `App version: ${version || 'unknown'}`,
    `Error: ${error.message}`,
    '',
    error.stack ?? '(no stack)'
  ].join('\n')

  return (
    <div className="screen-boundary" role="alert">
      <EmptyState
        icon="AlertTriangle"
        art="error"
        title={title}
        body="The rest of the app is fine. Reload to try again, or copy the details if you need to report it."
        action={
          <div className="screen-boundary-actions">
            <Button variant="filled" onClick={onReload}>
              Reload
            </Button>
            <Button
              variant="outlined"
              onClick={() => void copyText(details).then((r) => setCopied(r.ok))}
            >
              {copied ? 'Copied' : 'Copy details'}
            </Button>
            <Button
              variant="ghost"
              onClick={() =>
                void openLog().then((e) => setLogError(e ? 'Couldn’t open the log.' : null))
              }
            >
              Open log
            </Button>
          </div>
        }
      />
      {logError && <p className="screen-boundary-note">{logError}</p>}
      <Disclosure
        label="Details"
        open={open}
        onToggle={setOpen}
        className="screen-boundary-details"
      >
        <pre className="screen-boundary-detail">{details}</pre>
      </Disclosure>
    </div>
  )
}
