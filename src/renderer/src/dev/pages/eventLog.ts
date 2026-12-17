// Page checks: the event log holds what happened, and Done today reads from it.

import { api, until, wait, $, $$, type Section } from './helpers'
import type { Harness } from './harness'

interface Ev {
  id: string
  at: number
  type: string
  actor: string
  proposalId?: string
  title?: string
  detail?: string
}

type Row = { id: string; line: string; state: string }

export function eventLog(h: Harness): Section {
  const { ctx, check } = h
  const today = (): string => {
    const d = new Date()
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  }
  const events = (): Promise<Ev[]> => api.invoke<Ev[]>('events:day', today())
  const card = (n: string): object => ({
    action: 'ask',
    target: `event-log-${n}`,
    title: `Event log ${n}`,
    what: 'a check',
    payload: `Event log question ${n}`,
    reason: 'for the event log check',
    covers: []
  })
  return {
    name: 'Event log',
    run: async () => {
      await api.invoke('settings:set', { chiefProposals: true })
      await api.invoke('dev:proposals-reset')
      const a = await api.invoke<{ id: string } | null>('proposals:add', card('a'))
      const b = await api.invoke<{ id: string } | null>('proposals:add', card('b'))
      await wait(200)
      await api.invoke('proposals:set', b?.id, { state: 'skipped' })
      await wait(50)
      await api.invoke('proposals:set', a?.id, { state: 'sent', result: 'Asked the chief' })
      await wait(300)
      const all = await events()
      const mine = all.filter((e) => e.proposalId === a?.id || e.proposalId === b?.id)
      const seq = mine.map((e) => `${e.type}:${e.proposalId === a?.id ? 'a' : 'b'}`)
      await check(
        'a card made, then skipped or run, is in the log in order, with its id',
        Boolean(a && b) &&
          seq.join(',') === 'proposal.made:a,proposal.made:b,proposal.skipped:b,proposal.ran:a',
        seq.join(',')
      )
      await check(
        'every line has an id, a time and an actor',
        mine.length > 0 && mine.every((e) => e.id && e.at > 0 && e.actor)
      )

      // Done today holds both rows. Then the old record is emptied: the log alone gives the same rows.
      const before = await api.invoke<Row[]>('days:handled', today())
      await api.invoke('dev:clear-handled', today())
      const after = await api.invoke<Row[]>('days:handled', today())
      const pick = (r: Row[]): string =>
        r
          .filter((x) => x.id === a?.id || x.id === b?.id)
          .map((x) => `${x.id === a?.id ? 'a' : 'b'}:${x.state}:${x.line}`)
          .join('|')
      await check(
        'Done today gives the same rows after the old record is cleared',
        pick(before).length > 0 && pick(before) === pick(after),
        `${pick(before)} / ${pick(after)}`
      )
      await ctx.goTo('home')
      await wait(300)
      await ctx.goTo('chief')
      await until(() => Boolean($('[data-sidebar-section="chief-done"]')), 4000)
      const head = $<HTMLElement>(
        '[data-sidebar-section="chief-done"] .backlog-sidebar-section-head'
      )
      if (head?.getAttribute('aria-expanded') === 'false') head.click()
      await until(() => Boolean($(`[data-chief-done-row="${a?.id}"]`)), 4000)
      await check(
        'and the sidebar shows both rows',
        Boolean($(`[data-chief-done-row="${a?.id}"]`)) &&
          Boolean($(`[data-chief-done-row="${b?.id}"]`)),
        String($$('[data-chief-done-row]').length)
      )

      // A session event from the app's own source lands as a line.
      const title = `Log probe ${Date.now()}`
      await api.invoke('dev:chief-event', {
        kind: 'finished',
        title,
        detail: 'Finished the probe',
        sessionId: null
      })
      await wait(300)
      const fin = (await events()).find((e) => e.type === 'session.finished' && e.title === title)
      await check(
        'a finished session writes a session.finished line from the session',
        fin?.actor === 'session' && fin.detail === 'Finished the probe',
        JSON.stringify(fin)
      )
    }
  }
}
