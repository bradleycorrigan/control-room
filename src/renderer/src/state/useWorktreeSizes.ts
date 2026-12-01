import { useEffect, useState } from 'react'
import { getWorktreeSizeKb } from '../api-projects'

/**
 * Disk size in kilobytes for each worktree path, filled in as main finishes
 * each `du`. A path with no entry yet is still being measured; null means
 * du could not read it. Main caches for 10 minutes, so asking again is cheap.
 */
export function useWorktreeSizes(
  projectId: string,
  paths: string[],
  enabled = true
): Record<string, number | null> {
  const [sizes, setSizes] = useState<Record<string, number | null>>({})
  const key = paths.join('\n')

  useEffect(() => {
    if (!enabled || key === '') return undefined
    let cancelled = false
    for (const path of key.split('\n')) {
      void getWorktreeSizeKb(projectId, path)
        .then((kb) => {
          if (!cancelled) setSizes((prev) => ({ ...prev, [path]: kb }))
        })
        .catch(() => {
          if (!cancelled) setSizes((prev) => ({ ...prev, [path]: null }))
        })
    }
    return () => {
      cancelled = true
    }
  }, [projectId, key, enabled])

  return sizes
}
