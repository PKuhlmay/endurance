import type { SearchHit } from '../../shared/search'

/*
 * From what ripgrep says about a matching line to what the editor needs. ripgrep counts bytes
 * and only splits at "\n"; the editor counts UTF-16 units, and "\r" breaks lines too in a file
 * that has no other line breaks. A byte order mark is left out by both.
 */

export interface Match {
  /** Bytes from the start of the line, in the order of the line. */
  start: number
  end: number
}

const newline = 0x0a
const carriageReturn = 0x0d

const previewLength = 200
/** How much is kept before the match, if the start of the line has to go. The list is narrow. */
const previewLead = 16

/** Whether `index` is in the middle of a character that takes two UTF-16 units. */
const splitsPair = (text: string, index: number): boolean => {
  const unit = text.charCodeAt(index)
  return unit >= 0xdc00 && unit <= 0xdfff
}

/** The hit for a match in a line without its line break. */
function hitAt(bytes: Buffer, line: number, { start, end }: Match): SearchHit {
  const text = bytes.toString('utf8')
  const before = bytes.toString('utf8', 0, start).length
  const length = bytes.toString('utf8', start, Math.min(end, bytes.length)).length

  const indent = text.length - text.trimStart().length
  let from = Math.min(indent, before)
  const cutsStart = before - from > previewLead
  if (cutsStart) from = before - previewLead
  if (splitsPair(text, from)) from -= 1
  let to = Math.min(text.length, from + previewLength)
  if (splitsPair(text, to)) to -= 1

  const lead = cutsStart ? '…' : ''
  const preview = lead + text.slice(from, to) + (to < text.length ? '…' : '')
  const at = lead.length + before - from
  return {
    line,
    column: before + 1,
    length,
    preview,
    start: at,
    end: Math.min(at + length, lead.length + to - from),
  }
}

/** `line` is what ripgrep reports, line break included, and `lineNumber` its number there. */
export function hitsOfLine(line: Buffer, lineNumber: number, matches: Match[]): SearchHit[] {
  const ended = line.at(-1) === newline
  // A file without any "\n" is one line to ripgrep. With a "\r" in it, the editor splits it
  // there. A file that mixes line breaks has a "\n" somewhere, and is only split at those.
  if (lineNumber === 1 && !ended && line.includes(carriageReturn)) {
    const hits: SearchHit[] = []
    let from = 0
    let next = 0
    for (let number = 1; from <= line.length && next < matches.length; number++) {
      const found = line.indexOf(carriageReturn, from)
      const to = found < 0 ? line.length : found
      const match = matches[next]
      if (match && match.start < to) {
        hits.push(
          hitAt(line.subarray(from, to), number, {
            start: match.start - from,
            end: match.end - from,
          }),
        )
        // One hit for each line: skip the other matches in this one.
        while ((matches[next]?.start ?? Infinity) < to) next++
      }
      from = to + 1
    }
    return hits
  }

  const match = matches[0]
  if (!match) return []
  let length = line.length - (ended ? 1 : 0)
  if (line[length - 1] === carriageReturn) length -= 1
  return [hitAt(line.subarray(0, length), lineNumber, match)]
}
