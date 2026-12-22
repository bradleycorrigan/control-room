import { useEffect, useState } from 'react'
import { loadStatusHistory } from '../../api-backlog'
import type { StatusMove } from '../../../../main/exec/jiraActivity'

export interface StatusHistory {
  /** Each ticket's status changes; undefined for one Jira hasn't answered for. */
  movesFor: (key: string) => StatusMove[] | undefined
  loading: boolean
  /** Nothing has come back yet. */
  first: boolean
  error: string | null
}

/** When these tickets changed status. Asks again only when one of them changes. */
export function useStatusHistory(
  issues: readonly { key: string; updated: string }[]
): StatusHistory {
  const [state, setState] = useState<{
    ask: string
    moves: Record<string, StatusMove[]>
    error: string | null
  }>({ ask: '', moves: {}, error: null })
  const ask = issues
    .map((i) => `${i.key}\t${i.updated}`)
    .sort()
    .join('\n')
  useEffect(() => {
    if (!ask) return
    let live = true
    void loadStatusHistory(
      ask.split('\n').map((line) => {
        const [key, updated] = line.split('\t')
        return { key, updated }
      })
    ).then((r) => {
      if (!live) return
      // The last answer stays up while a new one is on its way, or can't come.
      setState((s) =>
        r.ok
          ? { ask, moves: { ...s.moves, ...r.value }, error: null }
          : { ask, moves: s.moves, error: r.error }
      )
    })
    return () => {
      live = false
    }
  }, [ask])
  return {
    movesFor: (key) => state.moves[key],
    loading: Boolean(ask) && state.ask !== ask,
    first: Boolean(ask) && state.ask === '',
    error: state.error
  }
}
