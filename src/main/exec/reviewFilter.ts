/**
 * Which changed files count as real work in the Review tab. Pure text rules,
 * so the renderer and the commit handler in main share one list.
 */

// Folders tools make, not work (dbt keeps compiled output and a copy of
// production's manifest in target and prod-target). Matched on any path segment of an untracked file.
const JUNK_DIRS = new Set([
  '.venv',
  'venv',
  'node_modules',
  'target',
  'prod-target',
  'dist',
  'build',
  '.dbt',
  'dbt_packages',
  'logs',
  '__pycache__',
  '.vscode',
  '.idea',
  '.cursor',
  '.git'
])

const KEY_EXTENSIONS = /\.(p8|pem|key|pfx|p12)$/i
const KEY_NAMES = /^id_(rsa|dsa|ecdsa|ed25519)/i

/** A file that looks like a key or a secret, wherever it sits. */
export function isSecretPath(path: string): boolean {
  const base = path.replace(/\/+$/, '').split('/').pop() ?? ''
  return (
    KEY_EXTENSIONS.test(base) ||
    KEY_NAMES.test(base) ||
    base.startsWith('.env') ||
    /secret|credential/i.test(base)
  )
}

/** An untracked path inside a tool or editor folder, or a stray tool file. */
export function isJunkPath(path: string): boolean {
  const parts = path.replace(/\/+$/, '').split('/')
  if (parts.some((p) => JUNK_DIRS.has(p))) return true
  const base = parts[parts.length - 1]
  return base === '.DS_Store' || base.endsWith('.pyc')
}

export type ReviewKind = 'change' | 'new' | 'key' | 'junk'

/** Where one changed file goes. Tracked files are never junk: the repo owns them. */
export function reviewKind(path: string, untracked: boolean): ReviewKind {
  if (isSecretPath(path)) return 'key'
  if (!untracked) return 'change'
  return isJunkPath(path) ? 'junk' : 'new'
}

export interface ReviewStatusFile {
  path: string
  /** git's worktree code; "?" is untracked. */
  worktree: string
}

/**
 * Sorts a checkout's changed files for the Review tab. `hasWork` is false when
 * nothing is left but key files and junk: such a folder has nothing the review
 * could show, commit or discard, so it is not listed.
 */
export function splitReviewFiles<T extends ReviewStatusFile>(
  files: T[]
): { changes: T[]; fresh: T[]; keyFiles: string[]; hasWork: boolean } {
  const changes: T[] = []
  const fresh: T[] = []
  const keyFiles: string[] = []
  for (const f of files) {
    const kind = reviewKind(f.path, f.worktree === '?')
    if (kind === 'key') keyFiles.push(f.path.replace(/\/+$/, ''))
    else if (kind === 'change') changes.push(f)
    else if (kind === 'new') fresh.push(f)
  }
  return { changes, fresh, keyFiles, hasWork: changes.length + fresh.length > 0 }
}
