/** The first line of some text with words in it, for a row's muted second line. */
export const firstLine = (s: string): string =>
  s
    .split('\n')
    .find((l) => l.trim())
    ?.trim() ?? ''

/** Markdown with its marks taken off, for a short preview that shows plain words. */
export const plainPreview = (s: string): string =>
  s
    .replace(/^\s*```.*$/gm, '')
    .replace(/^\s{0,3}(#{1,6}|>)\s+/gm, '')
    .replace(/^(\s*)[-*]\s+/gm, '$1• ')
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/`([^`\n]+)`/g, '$1')
    .replace(/\[([^\]\n]+)\]\([^)\n]+\)/g, '$1')
    .replace(/\n\s*\n+/g, '\n')
    .trim()
