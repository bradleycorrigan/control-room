/**
 * One voice for every pop-up, whoever wrote it (some come from git or tmux):
 * failures start "Couldn’t", and a single sentence has no full stop.
 */
export function tidyMessage(message: string): string {
  let s = message
    .trim()
    .replace(/^(could not|couldn't|cannot|can not|failed to|unable to)\s+/i, 'Couldn’t ')
    .replace(/^(this|its|it|no|the|a)\s/, (w) => w[0].toUpperCase() + w.slice(1))
  if (s.endsWith('.') && !s.endsWith('..') && !/[.!?:]\s/.test(s)) s = s.slice(0, -1)
  return s
}
