// A place for the card runner to say "I am about to do X", under the channel
// name the renderer's own call used to have. The dev build listens (checks read
// it with dev:ipc-log and slow a step with dev:ipc-delay); the real app has no
// listener and this costs nothing.

type Hook = (channel: string, args: unknown[]) => Promise<void>

let hook: Hook | null = null

/** The dev build sets this once, before anything runs. */
export function setEffectHook(h: Hook | null): void {
  hook = h
}

/** Called by the runner right before it does something to a session, a pull request or the chief. */
export async function noteEffect(channel: string, ...args: unknown[]): Promise<void> {
  if (hook) await hook(channel, args)
}
