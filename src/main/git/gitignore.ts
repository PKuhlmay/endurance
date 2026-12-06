/** Lines of a `.gitignore` (IDE-85). Pure: nothing here touches a file. */

/**
 * The line that makes git ignore `path`, which is relative to the top of the repository and
 * written with "/". It starts with "/", so that it names this one path and not every file of
 * that name; a folder ends in "/". Null for a name with a line break: a line cannot say it, and
 * the rest would become a pattern of its own.
 */
export function ignoreLine(path: string, isFolder: boolean): string | null {
  if (/[\n\r]/.test(path)) return null
  // "#" and "!" only count at the start of a line, but masking them anywhere is the same.
  let escaped = path.replace(/[\\#!*?[]/g, (character) => `\\${character}`)
  // Git drops spaces at the end of a line unless they are masked. A folder's slash ends it.
  if (!isFolder) escaped = escaped.replace(/ +$/, (spaces) => '\\ '.repeat(spaces.length))
  return `/${escaped}${isFolder ? '/' : ''}`
}

/**
 * What to append to the content of a `.gitignore` so that it has `line`: the line, behind a line
 * break if the file does not end in one, with the line break that the file uses. Null if the
 * file has the line already. Appending leaves the rest of the file as it is, byte for byte.
 */
export function appendixFor(existing: string, line: string): string | null {
  const lines = existing.split(/\r?\n/)
  if (lines.includes(line)) return null
  const eol = /\r?\n/.exec(existing)?.[0] ?? '\n'
  const ended = existing === '' || existing.endsWith('\n')
  return `${ended ? '' : eol}${line}${eol}`
}
