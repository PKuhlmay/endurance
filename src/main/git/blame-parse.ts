/** Reading the output of `git blame --porcelain` (IDE-84). */
import type { BlameCommit, GitBlame } from '../../shared/git-blame'

/** An author name over this is cut off with "…", as in the history. */
const maxAuthorLength = 200
const maxSummaryLength = 500

/** "<id> <line in the commit> <line in the file>", and for the first line of a group its size. */
const lineHeader = /^([0-9a-f]{40}|[0-9a-f]{64}) \d+ (\d+)(?: \d+)?$/

const cut = (text: string, length: number): string =>
  text.length > length ? `${text.slice(0, length - 1)}…` : text

/**
 * Every line of the file has a header line, then (only the first time a commit comes up) the
 * commit's own headers, then the line itself behind a tab. A line of the file therefore never
 * looks like a header. The id of only zeros stands for the working tree and is no commit.
 */
export function parsePorcelain(output: string): GitBlame {
  const commits: BlameCommit[] = []
  const indexOf = new Map<string, number>()
  const lines: (number | null)[] = []
  let current: BlameCommit | null = null

  for (const line of output.split('\n')) {
    if (line.startsWith('\t')) {
      current = null
      continue
    }
    const header = lineHeader.exec(line)
    if (header) {
      const [, id = '', finalLine = '0'] = header
      const position = Number(finalLine) - 1
      if (/^0+$/.test(id)) {
        lines[position] = null
        current = null
        continue
      }
      let index = indexOf.get(id)
      if (index === undefined) {
        index = commits.length
        indexOf.set(id, index)
        commits.push({ id, author: '', time: 0, summary: '' })
      }
      lines[position] = index
      current = commits[index] ?? null
      continue
    }
    if (!current) continue
    if (line.startsWith('author ')) current.author = cut(line.slice('author '.length), maxAuthorLength)
    else if (line.startsWith('author-time ')) current.time = Number(line.slice('author-time '.length))
    else if (line === 'summary' || line.startsWith('summary ')) {
      current.summary = cut(line.slice('summary '.length), maxSummaryLength)
    }
  }
  return { commits, lines: Array.from(lines, (entry) => entry ?? null) }
}
