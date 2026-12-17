// The order and wording of the Switch branch picker. Pure, so
// scripts/verify-switchable-branches.ts can check it.

export interface PickBranch {
  name: string
  current: boolean
  /** Last commit, epoch seconds. */
  date: number
  heldIn: string | null
  heldBy: { id: string; title: string } | null
}

/**
 * The default branch first, then the rest by last commit, newest first. The
 * branch the folder is on is left out. Ties keep git's order.
 */
export function orderBranches<T extends PickBranch>(list: T[], defaultName: string): T[] {
  return list
    .filter((b) => !b.current)
    .map((b, i) => ({ b, i }))
    .sort(
      (x, y) =>
        Number(y.b.name === defaultName) - Number(x.b.name === defaultName) ||
        y.b.date - x.b.date ||
        x.i - y.i
    )
    .map((x) => x.b)
}

/** The muted label beside a branch another worktree holds. */
export function heldLabel(b: PickBranch): string | null {
  if (!b.heldIn) return null
  return `in ${b.heldBy?.title || b.heldIn}`
}
