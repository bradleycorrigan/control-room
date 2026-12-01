import './illustration.css'

export type IllustrationName =
  | 'all-clear'
  | 'no-match'
  | 'first-session'
  | 'nothing-running'
  | 'no-tickets'
  | 'no-artifacts'
  | 'no-skills'
  | 'no-rules'
  | 'no-results'
  | 'error'
  | 'offline'

/**
 * Small flat drawings for empty screens, made for them rather than a stock
 * icon at 40px. Every colour is a theme token (illustration.css), so each
 * one reads in all the themes. Decorative: the words beside it say it all.
 */
export default function Illustration({
  name,
  className
}: {
  name: IllustrationName
  className?: string
}): React.JSX.Element {
  return (
    <svg
      className={className ? `cr-ill ${className}` : 'cr-ill'}
      viewBox="0 0 160 112"
      width={160}
      height={112}
      aria-hidden="true"
      data-illustration={name}
    >
      {name === 'all-clear' && <AllClear />}
      {name === 'no-match' && <NoMatch />}
      {name === 'first-session' && <FirstSession />}
      {name === 'nothing-running' && <NothingRunning />}
      {name === 'no-tickets' && <NoTickets />}
      {name === 'no-artifacts' && <NoArtifacts />}
      {name === 'no-skills' && <NoSkills />}
      {name === 'no-rules' && <NoRules />}
      {name === 'no-results' && <NoResults />}
      {name === 'error' && <ErrorDrawing />}
      {name === 'offline' && <Offline />}
    </svg>
  )
}

/** Nothing waiting on you: a mug, still warm. */
function AllClear(): React.JSX.Element {
  return (
    <>
      <ellipse className="cr-ill-shadow" cx="80" cy="96" rx="46" ry="7" />
      <ellipse className="cr-ill-fill cr-ill-line" cx="80" cy="90" rx="40" ry="8" />
      <path
        className="cr-ill-fill cr-ill-line"
        d="M56 48 h48 v30 a14 14 0 0 1 -14 14 h-20 a14 14 0 0 1 -14 -14 z"
      />
      <path className="cr-ill-accent" d="M56 58 h48 v8 h-48 z" />
      <path className="cr-ill-line" d="M104 56 h6 a10 10 0 0 1 0 20 h-7" fill="none" />
      <path className="cr-ill-faint" d="M70 40 c-4 -6 4 -10 0 -18" fill="none" />
      <path className="cr-ill-faint" d="M80 38 c-4 -6 4 -10 0 -20" fill="none" />
      <path className="cr-ill-faint" d="M90 40 c-4 -6 4 -10 0 -18" fill="none" />
    </>
  )
}

/** A filter that matches nothing: a magnifier over a blank card. */
function NoMatch(): React.JSX.Element {
  return (
    <>
      <ellipse className="cr-ill-shadow" cx="76" cy="98" rx="50" ry="6" />
      <rect className="cr-ill-fill cr-ill-line" x="30" y="22" width="88" height="66" rx="8" />
      <rect className="cr-ill-faint-fill" x="42" y="36" width="44" height="5" rx="2.5" />
      <rect className="cr-ill-faint-fill" x="42" y="48" width="60" height="5" rx="2.5" />
      <rect className="cr-ill-faint-fill" x="42" y="60" width="34" height="5" rx="2.5" />
      <circle className="cr-ill-glass cr-ill-accent-line" cx="108" cy="64" r="16" />
      <path className="cr-ill-accent-line" d="M120 76 l14 14" fill="none" />
    </>
  )
}

/** Before the first session: a terminal, a prompt, a cursor waiting. */
function FirstSession(): React.JSX.Element {
  return (
    <>
      <ellipse className="cr-ill-shadow" cx="80" cy="100" rx="56" ry="6" />
      <rect className="cr-ill-fill cr-ill-line" x="24" y="16" width="112" height="78" rx="9" />
      <path className="cr-ill-line" d="M24 32 h112" fill="none" />
      <circle className="cr-ill-faint-fill" cx="35" cy="24" r="3" />
      <circle className="cr-ill-faint-fill" cx="45" cy="24" r="3" />
      <circle className="cr-ill-faint-fill" cx="55" cy="24" r="3" />
      <path className="cr-ill-line" d="M38 50 l8 6 l-8 6" fill="none" />
      <rect className="cr-ill-faint-fill" x="54" y="53" width="34" height="5" rx="2.5" />
      <rect className="cr-ill-accent cr-ill-cursor" x="92" y="50" width="7" height="12" rx="1.5" />
      <rect className="cr-ill-faint-fill" x="38" y="72" width="58" height="5" rx="2.5" />
    </>
  )
}

/** Nothing running: a row of dark, idle windows. */
function NothingRunning(): React.JSX.Element {
  return (
    <>
      <ellipse className="cr-ill-shadow" cx="80" cy="100" rx="58" ry="6" />
      <rect className="cr-ill-fill cr-ill-line" x="18" y="28" width="38" height="52" rx="7" />
      <rect className="cr-ill-fill cr-ill-line" x="61" y="28" width="38" height="52" rx="7" />
      <rect className="cr-ill-fill cr-ill-line" x="104" y="28" width="38" height="52" rx="7" />
      <rect className="cr-ill-faint-fill" x="26" y="40" width="22" height="4" rx="2" />
      <rect className="cr-ill-faint-fill" x="69" y="40" width="22" height="4" rx="2" />
      <rect className="cr-ill-faint-fill" x="112" y="40" width="22" height="4" rx="2" />
      <path className="cr-ill-faint" d="M28 66 h18 M71 66 h18 M114 66 h18" fill="none" />
      <circle className="cr-ill-accent" cx="80" cy="14" r="4" />
    </>
  )
}

/** No tickets: an empty board of three columns. */
function NoTickets(): React.JSX.Element {
  return (
    <>
      <ellipse className="cr-ill-shadow" cx="80" cy="100" rx="56" ry="6" />
      <rect className="cr-ill-fill cr-ill-line" x="22" y="18" width="116" height="74" rx="9" />
      <path className="cr-ill-faint" d="M61 28 v54 M100 28 v54" fill="none" />
      <rect className="cr-ill-faint-fill" x="30" y="30" width="22" height="4" rx="2" />
      <rect className="cr-ill-faint-fill" x="69" y="30" width="22" height="4" rx="2" />
      <rect className="cr-ill-faint-fill" x="108" y="30" width="22" height="4" rx="2" />
      <rect
        className="cr-ill-accent-line cr-ill-dash"
        x="30"
        y="42"
        width="22"
        height="16"
        rx="4"
        fill="none"
      />
    </>
  )
}

/** No artifacts: a blank browser page. */
function NoArtifacts(): React.JSX.Element {
  return (
    <>
      <ellipse className="cr-ill-shadow" cx="80" cy="100" rx="56" ry="6" />
      <rect className="cr-ill-fill cr-ill-line" x="26" y="16" width="108" height="78" rx="9" />
      <path className="cr-ill-line" d="M26 34 h108" fill="none" />
      <circle className="cr-ill-faint-fill" cx="37" cy="25" r="3" />
      <rect className="cr-ill-faint-fill" x="50" y="22" width="60" height="6" rx="3" />
      <rect
        className="cr-ill-accent-line cr-ill-dash"
        x="42"
        y="46"
        width="76"
        height="34"
        rx="5"
        fill="none"
      />
    </>
  )
}

/** No skills: a small book with a bookmark. */
function NoSkills(): React.JSX.Element {
  return (
    <>
      <ellipse className="cr-ill-shadow" cx="80" cy="98" rx="46" ry="6" />
      <path className="cr-ill-fill cr-ill-line" d="M46 20 h58 a6 6 0 0 1 6 6 v60 h-64 z" />
      <path className="cr-ill-line" d="M46 86 a8 8 0 0 0 8 8 h56" fill="none" />
      <rect className="cr-ill-faint-fill" x="58" y="34" width="36" height="5" rx="2.5" />
      <rect className="cr-ill-faint-fill" x="58" y="46" width="28" height="5" rx="2.5" />
      <path className="cr-ill-accent" d="M88 20 h12 v26 l-6 -5 l-6 5 z" />
    </>
  )
}

/** No rules: a sheet with a ruler along its edge. */
function NoRules(): React.JSX.Element {
  return (
    <>
      <ellipse className="cr-ill-shadow" cx="80" cy="98" rx="46" ry="6" />
      <rect className="cr-ill-fill cr-ill-line" x="42" y="14" width="76" height="80" rx="8" />
      <rect className="cr-ill-faint-fill" x="72" y="30" width="34" height="5" rx="2.5" />
      <rect className="cr-ill-faint-fill" x="72" y="44" width="26" height="5" rx="2.5" />
      <rect className="cr-ill-faint-fill" x="72" y="58" width="30" height="5" rx="2.5" />
      <path className="cr-ill-accent-line" d="M56 28 v52" fill="none" />
      <path className="cr-ill-line" d="M56 36 h6 M56 48 h6 M56 60 h6 M56 72 h6" fill="none" />
    </>
  )
}

/** No results in a list: rows with a gap where a match would sit. */
function NoResults(): React.JSX.Element {
  return (
    <>
      <ellipse className="cr-ill-shadow" cx="80" cy="100" rx="52" ry="6" />
      <rect className="cr-ill-fill cr-ill-line" x="28" y="18" width="104" height="22" rx="6" />
      <rect className="cr-ill-faint-fill" x="38" y="26" width="48" height="6" rx="3" />
      <rect
        className="cr-ill-fill cr-ill-line cr-ill-dash"
        x="28"
        y="48"
        width="104"
        height="22"
        rx="6"
      />
      <rect className="cr-ill-fill cr-ill-line" x="28" y="78" width="104" height="16" rx="6" />
      <circle className="cr-ill-glass cr-ill-accent-line" cx="108" cy="59" r="9" />
      <path className="cr-ill-accent-line" d="M115 66 l8 8" fill="none" />
    </>
  )
}

/** Something broke: a window with a crack of a fault line and a mark. */
function ErrorDrawing(): React.JSX.Element {
  return (
    <>
      <ellipse className="cr-ill-shadow" cx="80" cy="100" rx="52" ry="6" />
      <rect className="cr-ill-fill cr-ill-line" x="26" y="16" width="108" height="76" rx="9" />
      <path className="cr-ill-line" d="M26 32 h108" fill="none" />
      <circle className="cr-ill-faint-fill" cx="37" cy="24" r="3" />
      <circle className="cr-ill-faint-fill" cx="47" cy="24" r="3" />
      <path className="cr-ill-accent" d="M80 44 l20 34 h-40 z" />
      <path className="cr-ill-error-mark" d="M80 56 v10 M80 72 v1" fill="none" />
    </>
  )
}

/** Offline: a plug and a socket, apart. */
function Offline(): React.JSX.Element {
  return (
    <>
      <ellipse className="cr-ill-shadow" cx="80" cy="100" rx="56" ry="6" />
      <rect className="cr-ill-fill cr-ill-line" x="16" y="42" width="40" height="28" rx="7" />
      <path className="cr-ill-line" d="M56 50 h8 M56 62 h8" fill="none" />
      <path className="cr-ill-line" d="M4 56 h12" fill="none" />
      <rect className="cr-ill-fill cr-ill-line" x="104" y="42" width="40" height="28" rx="7" />
      <path className="cr-ill-line" d="M96 50 h8 M96 62 h8" fill="none" />
      <path className="cr-ill-line" d="M144 56 h12" fill="none" />
      <path className="cr-ill-accent-line" d="M74 30 l6 -8 M86 30 l-6 -8 M80 78 v10" fill="none" />
    </>
  )
}
