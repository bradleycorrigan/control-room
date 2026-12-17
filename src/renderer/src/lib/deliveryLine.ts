import type { Delivery } from '../../../main/engine/chiefLogic'

/** Older threads stored whole sentences as the reason; these read the same as new ones. */
const SHORT: [RegExp, string][] = [
  [/delet/i, 'session deleted'],
  [/not running|stopped/i, 'session stopped'],
  [/nowhere to type|did not start|outside/i, 'runs outside Control Room'],
  [/question/i, 'question open'],
  [/terminal window is gone|terminal gone/i, 'terminal gone'],
  [/exited/i, 'Claude exited'],
  [/never showed up|not seen/i, 'not seen in its chat'],
  [/could not read|could not confirm/i, 'could not confirm'],
  [/did not take|refused/i, 'terminal refused it']
]

const reasonWords = (reason?: string): string => {
  const r = (reason ?? '').trim()
  if (!r) return 'unknown'
  return SHORT.find(([re]) => re.test(r))?.[1] ?? r.replace(/\.$/, '')
}

/** A send to a session that no longer exists: nothing to reply to or open. */
export const isGone = (d: Delivery): boolean =>
  d.state === 'failed' && (d.gone === true || /delet/i.test(d.reason ?? ''))

/** The session's name, or a word for one with no record left. */
export const deliveryTitle = (d: Delivery): string =>
  isGone(d) && d.title === 'session' ? 'Deleted session' : d.title

/** One short status line: "Delivered", "Undeliverable: session stopped". */
export function deliveryLine(d: Delivery): string {
  switch (d.state) {
    case 'sending':
      return 'Sending'
    case 'delivered':
      return 'Delivered'
    case 'replied':
      return 'Replied'
    case 'failed':
      return `Undeliverable: ${reasonWords(isGone(d) ? 'deleted' : d.reason)}`
  }
}
