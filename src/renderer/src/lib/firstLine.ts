/** The first line of some text with words in it, for a row's muted second line. */
export const firstLine = (s: string): string =>
  s
    .split('\n')
    .find((l) => l.trim())
    ?.trim() ?? ''
