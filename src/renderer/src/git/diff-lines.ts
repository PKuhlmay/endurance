/**
 * Which lines differ, for the comparison view. `@codemirror/merge` compares characters and
 * gives up early on long texts: with its defaults, 30 changed lines in a file of 3000 become
 * one block of 2900 lines. This compares whole lines first, and characters only within a
 * block of changed lines.
 */
import { Change, diff } from '@codemirror/merge'

/** Lines `a` to `aEnd` of one text, and `b` to `bEnd` of the other; ends excluded. */
interface Range {
  a: number
  aEnd: number
  b: number
  bEnd: number
}

type Match = readonly [a: number, b: number]

/**
 * With more separate blocks than this, one block covers them all: what the merge view does
 * with the changes grows with the square of their number, and would block the window.
 */
const maxBlocks = 8000
/** Within a block with more characters than this, the whole block is marked. */
const maxInlineLength = 20_000
/** Blocks with no line to hold on to are only looked into up to this many lines. */
const maxRepeatedLines = 20_000

/** Per line of the range: where it is, or -1 if it is there more than once. */
function positions(lines: string[], from: number, to: number): Map<string, number> {
  const found = new Map<string, number>()
  for (let index = from; index < to; index++) {
    const line = lines[index] as string
    found.set(line, found.has(line) ? -1 : index)
  }
  return found
}

/** The longest run of pairs, ordered by `a`, whose `b` goes up too. */
function longestRising(pairs: Match[]): Match[] {
  /** Per length: the index of the pair that ends a run of that length with the lowest `b`. */
  const ends: number[] = []
  const before: number[] = []
  pairs.forEach(([, b], index) => {
    let low = 0
    let high = ends.length
    while (low < high) {
      const middle = (low + high) >> 1
      if ((pairs[ends[middle] as number] as Match)[1] < b) low = middle + 1
      else high = middle
    }
    before[index] = low > 0 ? (ends[low - 1] as number) : -1
    ends[low] = index
  })
  const run: Match[] = []
  for (let index = ends.at(-1) ?? -1; index >= 0; index = before[index] as number) {
    run.push(pairs[index] as Match)
  }
  return run.reverse()
}

/**
 * For lines that all occur more than once, such as braces: each line becomes one character,
 * and those are compared.
 */
function matchRepeated(before: string[], after: string[], range: Range): Match[] {
  const size = range.aEnd - range.a + (range.bEnd - range.b)
  if (size > maxRepeatedLines) return []
  const codes = new Map<string, string>()
  const encode = (lines: string[]): string =>
    lines
      .map((line) => {
        let code = codes.get(line)
        if (code === undefined) {
          // Below the surrogates, and past the line break.
          code = String.fromCharCode(0x100 + codes.size)
          codes.set(line, code)
        }
        return code
      })
      .join('')
  const a = encode(before.slice(range.a, range.aEnd))
  const b = encode(after.slice(range.b, range.bEnd))
  const matches: Match[] = []
  let atA = 0
  let atB = 0
  const keep = (toA: number): void => {
    while (atA < toA) matches.push([range.a + atA++, range.b + atB++])
  }
  for (const change of diff(a, b, { scanLimit: 5000, timeout: 200 })) {
    keep(change.fromA)
    atA = change.toA
    atB = change.toB
  }
  keep(a.length)
  return matches
}

/**
 * The lines that both texts keep, in order. Lines that occur once on each side hold the rest
 * in place ("patience diff").
 */
function keptLines(before: string[], after: string[]): Match[] {
  const kept: Match[] = []
  const open: Range[] = [{ a: 0, aEnd: before.length, b: 0, bEnd: after.length }]
  for (let range = open.pop(); range; range = open.pop()) {
    let { a, aEnd, b, bEnd } = range
    while (a < aEnd && b < bEnd && before[a] === after[b]) kept.push([a++, b++])
    while (a < aEnd && b < bEnd && before[aEnd - 1] === after[bEnd - 1]) {
      kept.push([--aEnd, --bEnd])
    }
    if (a === aEnd || b === bEnd) continue

    const inAfter = positions(after, b, bEnd)
    const unique: Match[] = []
    for (const [line, atA] of positions(before, a, aEnd)) {
      const atB = inAfter.get(line) ?? -1
      if (atA >= 0 && atB >= 0) unique.push([atA, atB])
    }
    const anchors = longestRising(unique.sort(([x], [y]) => x - y))
    if (anchors.length === 0) {
      for (const match of matchRepeated(before, after, { a, aEnd, b, bEnd })) kept.push(match)
      continue
    }
    for (const [atA, atB] of anchors) {
      kept.push([atA, atB])
      open.push({ a, aEnd: atA, b, bEnd: atB })
      a = atA + 1
      b = atB + 1
    }
    open.push({ a, aEnd, b, bEnd })
  }
  return kept.sort(([x], [y]) => x - y)
}

/** Where each line starts; the last entry is where one more line would start. */
function startsOf(lines: string[]): number[] {
  const starts = [0]
  for (const line of lines) starts.push((starts.at(-1) as number) + line.length + 1)
  return starts
}

/**
 * The changes from `a` to `b`, as `diffConfig.override` of the merge view takes them.
 * `onTooMany` is called if the blocks of changed lines are too many to be kept apart.
 */
export function diffByLines(a: string, b: string, onTooMany?: () => void): Change[] {
  const before = a.split('\n')
  const after = b.split('\n')
  const startsA = startsOf(before)
  const startsB = startsOf(after)
  const changes: Change[] = []

  /** The blocks of changed lines: what lies between the kept ones. */
  const changed: Range[] = []
  let nextA = 0
  let nextB = 0
  const upTo = (aEnd: number, bEnd: number): void => {
    if (aEnd > nextA || bEnd > nextB) changed.push({ a: nextA, aEnd, b: nextB, bEnd })
    nextA = aEnd + 1
    nextB = bEnd + 1
  }
  for (const [atA, atB] of keptLines(before, after)) upTo(atA, atB)
  upTo(before.length, after.length)

  function add({ a: first, aEnd, b: other, bEnd }: Range, inline: boolean): void {
    // A block takes its line breaks along: those behind its lines, or at the end of the
    // texts the one in front.
    const atEnd = aEnd === before.length
    const back = atEnd && first > 0 ? 1 : 0
    const fromA = (startsA[first] as number) - back
    const fromB = (startsB[other] as number) - back
    const toA = atEnd ? a.length : (startsA[aEnd] as number)
    const toB = atEnd ? b.length : (startsB[bEnd] as number)
    const length = toA - fromA + (toB - fromB)
    if (!inline || fromA === toA || fromB === toB || length > maxInlineLength) {
      changes.push(new Change(fromA, toA, fromB, toB))
      return
    }
    for (const change of diff(a.slice(fromA, toA), b.slice(fromB, toB), { scanLimit: 500 })) {
      changes.push(
        new Change(
          fromA + change.fromA,
          fromA + change.toA,
          fromB + change.fromB,
          fromB + change.toB,
        ),
      )
    }
  }

  const first = changed[0]
  const last = changed.at(-1)
  if (changed.length > maxBlocks && first && last) {
    onTooMany?.()
    add({ a: first.a, aEnd: last.aEnd, b: first.b, bEnd: last.bEnd }, false)
  } else {
    for (const block of changed) add(block, true)
  }
  return changes
}
