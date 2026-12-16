import type { ChiefMessage } from '../../../main/engine/chiefLogic'

/** The thread's messages for one session, oldest first. */
export const threadOf = (messages: ChiefMessage[], sessionId: string): ChiefMessage[] =>
  messages.filter((m) => m.delivery?.sessionId === sessionId)

/** Whether this message starts its session's thread. The rest show inside it. */
export const startsThread = (messages: ChiefMessage[], m: ChiefMessage): boolean =>
  Boolean(m.delivery) && threadOf(messages, m.delivery!.sessionId)[0]?.id === m.id
