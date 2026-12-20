/**
 * A text of git's (a name, a subject) cut off with "…" over `length` characters, without half
 * of a surrogate pair in front of it: an emoji is never torn in two.
 */
export function cut(text: string, length: number): string {
  if (text.length <= length) return text
  return `${text.slice(0, length).replace(/[\uD800-\uDBFF]$/, '')}…`
}
