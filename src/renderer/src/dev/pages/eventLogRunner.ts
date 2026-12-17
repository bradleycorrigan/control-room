// Page checks: a card runs in main (once, with no window), undo is an event, and
// Done today reads a card's latest state across days.

import { api, wait, $, type Section } from './helpers'
import type { Harness } from './harness'

interface Ev {
  id: string
  at: number
  type: string
  actor: string
  proposalId?: string
  sessionId?: string
  title?: string
  data?: Record<string, unknown>
}
interface Prop {
  id: string
  state: string
  asked?: boolean
  startedSessionId?: string
  undone?: boolean
  running?: boolean
}
interface Outcome {
  ok: boolean
  refused?: boolean
  result?: string
}
type Row = { id: string; line: string; state: string; at: number }
type Logged = { channel: string; args: unknown[] }

const keyOf = (d: Date): string =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

export function eventLogRunner(h: Harness): Section {
  const { ctx, check } = h
  const today = (): string => keyOf(new Date())
  const yesterday = (): string => {
    const d = new Date()
    d.setDate(d.getDate() - 1)
    return keyOf(d)
  }
  const events = (day = today()): Promise<Ev[]> => api.invoke<Ev[]>('events:day', day)
  const props = (): Promise<Prop[]> => api.invoke('proposals:list')
  const pollFor = async (cond: () => Promise<boolean>, ms: number): Promise<boolean> => {
    const end = Date.now() + ms
    while (Date.now() < end) {
      if (await cond()) return true
      await wait(150)
    }
    return cond()
  }
  const startCard = (n: string): object => ({
    action: 'start',
    target: `runner-${n}-${Date.now()}`,
    title: `Runner probe ${n}`,
    what: 'a check',
    payload: `Say hi ${n}.`,
    reason: 'for the runner check',
    projectId: 'fixture-project',
    dot: 'idle',
    covers: []
  })
  const logged = (): Promise<Logged[]> => api.invoke<Logged[]>('dev:ipc-log')
  return {
    name: 'Event log runner',
    run: async () => {
      await api.invoke('settings:set', { chiefProposals: true, homeChief: false })
      await api.invoke('dev:proposals-reset')
      await ctx.goTo('home')
      await wait(300)
      const started: string[] = []

      // (a) Two runs at once: one wins, the other is refused.
      await api.invoke('dev:ipc-log-clear')
      const a = await api.invoke<{ id: string } | null>('proposals:add', startCard('a'))
      const [r1, r2] = await Promise.all([
        api.invoke<Outcome>('proposals:run', a?.id),
        api.invoke<Outcome>('proposals:run', a?.id)
      ])
      await wait(300)
      const evA = (await events()).filter((e) => e.proposalId === a?.id)
      const count = (t: string): number => evA.filter((e) => e.type === t).length
      const creates = (await logged()).filter((l) => l.channel === 'sessions:create')
      const cardA = (await props()).find((p) => p.id === a?.id)
      if (cardA?.startedSessionId) started.push(cardA.startedSessionId)
      await check(
        'two runs at once: one runs, the other is refused',
        Boolean(a) && [r1, r2].filter((r) => r.ok).length === 1 && [r1, r2].some((r) => r.refused),
        JSON.stringify([r1, r2])
      )
      await check(
        'it wrote one claimed and one ran event, and made one session',
        count('proposal.claimed') === 1 && count('proposal.ran') === 1 && creates.length === 1,
        `${evA.map((e) => e.type).join(',')} / ${creates.length} sessions`
      )
      await check(
        'the card is sent, holds its session and is no longer running',
        cardA?.state === 'sent' && Boolean(cardA.startedSessionId) && !cardA.running,
        JSON.stringify(cardA)
      )
      const again = await api.invoke<Outcome>('proposals:run', a?.id)
      await check(
        'a card that already ran is refused',
        again.refused === true,
        JSON.stringify(again)
      )

      // (c) Undo of a start is an event: the session closes and Done today reads Undone.
      const undone = await api.invoke<{ ok: boolean }>('proposals:undo', a?.id)
      await wait(300)
      const evAfter = (await events()).filter((e) => e.proposalId === a?.id)
      const live =
        await api.invoke<Array<{ record: { id: string; archivedAt?: number | null } | null }>>(
          'sessions:list'
        )
      const rec = live.find((l) => l.record?.id === cardA?.startedSessionId)?.record
      const rows = await api.invoke<Row[]>('days:handled', today())
      const rowA = rows.filter((r) => r.id === a?.id)
      await check(
        'undo of a start writes proposal.undone',
        undone.ok && evAfter.some((e) => e.type === 'proposal.undone'),
        evAfter.map((e) => e.type).join(',')
      )
      await check(
        'and it closes the session it started',
        Boolean(rec?.archivedAt) ||
          (await events()).some(
            (e) => e.type === 'session.closed' && e.sessionId === cardA?.startedSessionId
          ),
        JSON.stringify(rec)
      )
      await check(
        'Done today shows that card once, as undone',
        rowA.length === 1 && /^Undone/.test(rowA[0].line),
        JSON.stringify(rowA)
      )
      const twice = await api.invoke<{ ok: boolean }>('proposals:undo', a?.id)
      await check('an undone card cannot be undone again', twice.ok === false)

      // (b) A card the chief makes at your request runs in main, with the Chief panel closed.
      await api.invoke('dev:fake-claude', 'fixture-rec-working', true)
      await ctx.goTo('chief')
      await wait(500)
      await api.invoke('chief:start')
      await api.invoke('chief:ask', 'please tell the working session to add a runner test')
      await ctx.goTo('home')
      await wait(500)
      await api.invoke('dev:ipc-log-clear')
      const panelOpen = Boolean($('[data-chief-panel]'))
      const said = await api
        .invoke<{ body: { result?: { content?: { text: string }[] } } | null }>(
          'dev:chief-mcp',
          'tools/call',
          {
            name: 'send_to_session',
            arguments: {
              session: 'Working session',
              text: 'Add a runner test.',
              user_asked: 'tell the working session to add a runner test'
            }
          }
        )
        .then((r) => r.body?.result?.content?.map((c) => c.text).join('\n') ?? '')
      await pollFor(async () => (await props()).find((p) => p.asked)?.state === 'sent', 12000)
      const asked = (await props()).find((p) => p.asked)
      const evB = (await events()).filter((e) => e.proposalId === asked?.id)
      const sends = (await logged()).filter(
        (l) => l.channel === 'delivery:send' && l.args[1] === 'Add a runner test.'
      )
      await check(
        'the Chief panel was closed when the asked card ran',
        !panelOpen && /Doing it now/.test(said),
        `${panelOpen} ${said.slice(0, 100)}`
      )
      await check(
        'the asked card ran: one claimed and one ran event, both by the chief, one message sent',
        asked?.state === 'sent' &&
          evB.filter((e) => e.type === 'proposal.claimed' && e.actor === 'chief').length === 1 &&
          evB.filter((e) => e.type === 'proposal.ran' && e.actor === 'chief').length === 1 &&
          sends.length === 1,
        `${evB.map((e) => `${e.type}:${e.actor}`).join(',')} / ${sends.length} sends`
      )
      const claim = await api
        .invoke('proposals:claim', asked?.id)
        .then(() => 'answered')
        .catch(() => 'no handler')
      await check(
        'the old claim call is gone, so no window can take an asked card',
        claim === 'no handler',
        claim
      )
      await api.invoke('dev:fake-claude', 'fixture-rec-working', false)

      // (d) A card run yesterday and undone today: yesterday's row reads Undone, today adds none.
      const y = yesterday()
      const t0 = new Date()
      t0.setDate(t0.getDate() - 1)
      t0.setHours(11, 0, 0, 0)
      const seedId = `seed-${Date.now()}`
      const ev = (type: string, at: number, line: string): object => ({
        id: `${seedId}-${type}`,
        at,
        type,
        actor: 'you',
        proposalId: seedId,
        title: 'Seed card',
        data: { action: 'ask', line }
      })
      await api.invoke('dev:event-day', y, [ev('proposal.ran', t0.getTime(), 'Asked the chief')])
      await api.invoke('dev:event-day', today(), [
        ev('proposal.undone', Date.now(), 'Undone · Seed card')
      ])
      const yRows = (await api.invoke<Row[]>('days:handled', y)).filter((r) => r.id === seedId)
      const tRows = (await api.invoke<Row[]>('days:handled', today())).filter(
        (r) => r.id === seedId
      )
      await check(
        "yesterday's Done today shows the card as undone, at the time it ran",
        yRows.length === 1 && /^Undone/.test(yRows[0].line) && yRows[0].at === t0.getTime(),
        JSON.stringify(yRows)
      )
      await check('and today adds no row for it', tRows.length === 0, JSON.stringify(tRows))

      for (const id of started) await api.invoke('sessions:archive', id)
      await api.invoke('dev:proposals-reset')
      await api.invoke('settings:set', { chiefProposals: false })
    }
  }
}
