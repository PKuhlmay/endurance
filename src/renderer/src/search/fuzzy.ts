/**
 * The matching behind quick open. A query matches a path if each of its words does: as a piece
 * of it, or at least with its letters in their order. Better matches come first: in the name
 * before in the folders, in one piece before scattered, at the start of words before inside.
 */

/** A file name of the list, prepared for matching it again and again. */
export interface Candidate {
  path: string
  /** The path in one Unicode form, and the same in lower case. */
  shown: string
  folded: string
  /** Where the name starts in them. */
  nameStart: number
}

export interface Ranked {
  /** The best matches, best first, at most as many as asked for. */
  paths: string[]
  /** How many files match at all. */
  total: number
}

const fold = (text: string): string => text.normalize('NFC')

export const prepare = (paths: readonly string[]): Candidate[] =>
  paths.map((path) => {
    const shown = fold(path)
    const folded = shown.toLowerCase()
    return { path, shown, folded, nameStart: folded.lastIndexOf('/') + 1 }
  })

// One tier for each way to match. What is added within a tier stays far below the distance.
const wholePiece = { name: 40_000, path: 30_000 }
const scattered = { name: 20_000, path: 10_000 }

const separators = new Set(['/', '-', '_', '.', ' '])

/** Whether a word starts at `index`: after a separator, or with a capital after a small letter. */
function startsWord({ shown, folded }: Candidate, index: number): boolean {
  if (index === 0 || separators.has(folded[index - 1] ?? '')) return true
  const capital = shown[index] !== folded[index]
  return capital && shown[index - 1] === folded[index - 1]
}

/** The best way to find `word` in one piece at or after `from`, or null. */
function pieceScore(candidate: Candidate, word: string, from: number): number | null {
  let best: number | null = null
  for (
    let at = candidate.folded.indexOf(word, from);
    at >= 0;
    at = candidate.folded.indexOf(word, at + 1)
  ) {
    let score = 0
    if (startsWord(candidate, at)) score += 200
    if (at === candidate.nameStart) {
      score += 300
      const after = candidate.folded[at + word.length]
      // The whole name, with or without its ending.
      if (after === undefined) score += 1000
      else if (after === '.') score += 500
    }
    if (best === null || score > best) best = score
  }
  return best
}

/**
 * The score for the letters of `word` in their order at or after `from`, or null. With
 * `preferWords`, each letter is taken at the start of a word if there is one further on.
 */
function orderScore(
  candidate: Candidate,
  word: string,
  from: number,
  preferWords: boolean,
): number | null {
  const { folded } = candidate
  let score = 0
  let previous = -1
  let position = from
  for (const letter of word) {
    let at = folded.indexOf(letter, position)
    if (at < 0) return null
    if (preferWords && at !== previous + 1) {
      for (let next = at; next >= 0; next = folded.indexOf(letter, next + 1)) {
        if (startsWord(candidate, next)) {
          at = next
          break
        }
      }
    }
    if (startsWord(candidate, at)) score += 100
    if (previous >= 0) {
      score += at === previous + 1 ? 50 : -Math.min(at - previous - 1, 30)
    }
    previous = at
    position = at + letter.length
  }
  return score
}

function scatteredScore(candidate: Candidate, word: string, from: number): number | null {
  const plain = orderScore(candidate, word, from, false)
  if (plain === null) return null
  // Jumping to starts of words can run past a letter that is needed later; then it is null.
  return Math.max(plain, orderScore(candidate, word, from, true) ?? plain)
}

function wordScore(candidate: Candidate, word: string): number | null {
  const { nameStart } = candidate
  const inName = pieceScore(candidate, word, nameStart)
  if (inName !== null) return wholePiece.name + inName
  const inPath = pieceScore(candidate, word, 0)
  if (inPath !== null) return wholePiece.path + inPath
  const orderInName = scatteredScore(candidate, word, nameStart)
  if (orderInName !== null) return scattered.name + orderInName
  const orderInPath = scatteredScore(candidate, word, 0)
  return orderInPath === null ? null : scattered.path + orderInPath
}

export function rankFiles(
  candidates: readonly Candidate[],
  query: string,
  limit: number,
): Ranked {
  const words = fold(query).toLowerCase().split(/\s+/).filter(Boolean)
  if (words.length === 0) {
    return { paths: candidates.slice(0, limit).map(({ path }) => path), total: candidates.length }
  }
  // The best `limit`, best first: a file only gets in if it beats the last one, so among
  // equals the earlier file stays in front, as a stable sort would have it. Sorting every match
  // was the cost of each key with 100,000 files (IDE-184).
  const best: { path: string; score: number }[] = []
  let total = 0
  next: for (const candidate of candidates) {
    // Shorter paths first among equals.
    let score = -Math.min(candidate.folded.length, 90)
    for (const word of words) {
      const found = wordScore(candidate, word)
      if (found === null) continue next
      score += found
    }
    total++
    if (limit <= 0) continue
    if (best.length >= limit && score <= (best[best.length - 1]?.score ?? 0)) continue
    // Behind the last one that scores at least as much.
    let at = best.length
    while (at > 0 && (best[at - 1]?.score ?? 0) < score) at--
    best.splice(at, 0, { path: candidate.path, score })
    if (best.length > limit) best.pop()
  }
  return { paths: best.map(({ path }) => path), total }
}
