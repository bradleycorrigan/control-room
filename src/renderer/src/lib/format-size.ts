/** Kilobytes as people read them: "850 KB", "320 MB", "2.4 GB". Decimal units, like Finder. */
export function formatKb(kb: number): string {
  const bytes = kb * 1024
  if (bytes < 1_000_000) return `${Math.max(1, Math.round(bytes / 1000))} KB`
  if (bytes < 1_000_000_000) return `${Math.round(bytes / 1_000_000)} MB`
  const gb = bytes / 1_000_000_000
  return `${gb >= 10 ? Math.round(gb) : gb.toFixed(1)} GB`
}
