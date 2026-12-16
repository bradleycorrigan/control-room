// A nudge is for a session stuck mid-work. One that finished and waits for the
// person is the person's turn: nudging Claude makes no sense.
const YOUR_TURN = new Set(['ready', 'done', 'idle'])
export const nudgeRefused = (status: string): boolean => YOUR_TURN.has(status)
