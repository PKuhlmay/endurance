/**
 * Which lines of a document are new or changed compared with a base text. It is a diff by lines
 * (not by characters, which smears a few edits over many lines) and it stays fast on large
 * files: what both sides share at the start and the end is skipped, lines that exist on one side
 * only are changed without looking further, and the rest goes through Myers' algorithm.
 */

/** A run of lines, `from` up to but not including `to`, counted from 0. */
export interface LineRange {
  from: number
  to: number
}

/** Beyond this many edits among the lines that both sides have, all of them count as changed. */
const maxEdits = 1000
/** The same for the work of finding them. */
const maxSteps = 4_000_000

/** A file with mixed line breaks keeps its "\r"; a line break is no change of a line. */
const withoutCarriageReturn = (line: string): string =>
  line.endsWith('\r') ? line.slice(0, -1) : line

const at = (values: Int32Array, index: number): number => values[index] ?? 0

/**
 * For each line of `b`, the line of `a` that it stays, or -1 if it is new. A longest common
 * subsequence by Myers' greedy algorithm (the paths of every round are kept to walk back), or
 * null if it needs more than `maxEdits` edits.
 */
function matchLines(a: Int32Array, b: Int32Array): Int32Array | null {
  const n = a.length
  const m = b.length
  const limit = Math.min(n + m, maxEdits)
  const offset = limit + 1
  const furthest = new Int32Array(2 * limit + 3)
  // Of every round, the part of `furthest` that the next round reads.
  const trace: Int32Array[] = []
  let steps = 0
  let rounds = -1
  for (let d = 0; d <= limit && rounds < 0; d++) {
    trace.push(furthest.slice(offset - d - 1, offset + d + 2))
    for (let k = -d; k <= d; k += 2) {
      const down =
        k === -d || (k !== d && at(furthest, offset + k - 1) < at(furthest, offset + k + 1))
      let x = down ? at(furthest, offset + k + 1) : at(furthest, offset + k - 1) + 1
      let y = x - k
      const start = x
      while (x < n && y < m && a[x] === b[y]) {
        x++
        y++
      }
      steps += x - start + 1
      furthest[offset + k] = x
      if (x >= n && y >= m) {
        rounds = d
        break
      }
    }
    if (steps > maxSteps) return null
  }
  if (rounds < 0) return null

  const matched = new Int32Array(m).fill(-1)
  let x = n
  let y = m
  for (let d = rounds; d >= 0; d--) {
    const previous = trace[d] ?? new Int32Array(0)
    const read = (k: number): number => at(previous, k + d + 1)
    const k = x - y
    const fromK = k === -d || (k !== d && read(k - 1) < read(k + 1)) ? k + 1 : k - 1
    const fromX = read(fromK)
    const fromY = fromX - fromK
    while (x > fromX && y > fromY) {
      x--
      y--
      matched[y] = x
    }
    if (d > 0) {
      x = fromX
      y = fromY
    }
  }
  return matched
}

/** Flags the lines of `b[from, to)` that are not among the lines of `a[aFrom, aTo)`. */
function flagChanged(
  a: readonly string[],
  aFrom: number,
  aTo: number,
  b: readonly string[],
  from: number,
  to: number,
  flags: Uint8Array,
): void {
  if (aFrom === aTo) {
    flags.fill(1, from, to)
    return
  }
  if (from === to) return

  const ids = new Map<string, number>()
  const aIds: number[] = []
  for (let i = aFrom; i < aTo; i++) {
    const line = a[i] ?? ''
    let id = ids.get(line)
    if (id === undefined) {
      id = ids.size
      ids.set(line, id)
    }
    aIds.push(id)
  }
  // A line that a does not have is new. The others take part.
  const inB = new Uint8Array(ids.size)
  const keptIds: number[] = []
  const keptAt: number[] = []
  for (let i = from; i < to; i++) {
    const id = ids.get(b[i] ?? '')
    if (id === undefined) {
      flags[i] = 1
    } else {
      inB[id] = 1
      keptIds.push(id)
      keptAt.push(i)
    }
  }
  // Likewise, a line that b does not have is gone and cannot be matched.
  const aKept = Int32Array.from(aIds.filter((id) => inB[id] === 1))
  const matched = matchLines(aKept, Int32Array.from(keptIds))
  keptAt.forEach((line, index) => {
    if (matched === null || at(matched, index) < 0) flags[line] = 1
  })
}

/**
 * Moves a run of changed lines down while the line after it is the same as its first: both
 * readings are right, and the one that ends with a closing brace belongs to what was added.
 */
function slideDown(lines: readonly string[], flags: Uint8Array): void {
  const count = lines.length
  for (let i = 0; i < count; ) {
    if (flags[i] !== 1) {
      i++
      continue
    }
    let first = i
    let end = i
    while (end < count && flags[end] === 1) end++
    while (end < count && lines[first] === lines[end]) {
      flags[first++] = 0
      flags[end++] = 1
      while (end < count && flags[end] === 1) end++
    }
    i = end
  }
}

/**
 * The runs of lines of `doc` that are new or changed compared with `base`, in order. Deleted
 * lines are not in the document, so there is nothing to mark for them.
 */
export function changedLines(base: readonly string[], doc: readonly string[]): LineRange[] {
  const a = base.map(withoutCarriageReturn)
  const b = doc.map(withoutCarriageReturn)
  const shared = Math.min(a.length, b.length)
  let head = 0
  while (head < shared && a[head] === b[head]) head++
  let tail = 0
  while (tail < shared - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++

  const flags = new Uint8Array(b.length)
  flagChanged(a, head, a.length - tail, b, head, b.length - tail, flags)
  slideDown(b, flags)

  const ranges: LineRange[] = []
  for (let i = 0; i < flags.length; i++) {
    if (flags[i] !== 1) continue
    const from = i
    while (i < flags.length && flags[i] === 1) i++
    ranges.push({ from, to: i })
  }
  return ranges
}
