import type { Text } from '@codemirror/state'

/**
 * Moving between the changes of the comparison, and saying where one is (IDE-169). The chunks are
 * those of `@codemirror/merge`; only their positions are used, so the functions can be tested
 * without a view.
 */

export type Side = 'a' | 'b'

/** The part of a chunk of `@codemirror/merge` that is used here. */
export interface ChunkRange {
  fromA: number
  toA: number
  fromB: number
  toB: number
  /** The end that is certain to be a position in the document. */
  endA: number
  endB: number
}

/** What a change is, and where; lines are counted from 1. */
export interface ChangeDescription {
  /** The place in the list of changes, from 1. */
  index: number
  total: number
  kind: 'changed' | 'added' | 'removed'
  /** The lines of the change on the side that has them: "after", or "before" if it is removed. */
  from: number
  to: number
}

/**
 * The change to go to from the one that was shown last (-1 if none was): the next or the
 * previous, around at the ends. Null if there is no change. The cursor is not asked: a side that
 * does not have the keyboard gives its cursor back to where the page selection was.
 */
export function stepChange(current: number, total: number, direction: 1 | -1): number | null {
  if (total === 0) return null
  if (direction === 1) return (current + 1) % total
  return current <= 0 ? total - 1 : current - 1
}

/** What the chunk at `index` is: replaced lines, new lines, or lines that are gone. */
export function describeChunk(
  chunks: readonly ChunkRange[],
  index: number,
  before: Text,
  after: Text,
): ChangeDescription {
  const chunk = chunks[index] as ChunkRange
  const kind = chunk.fromA === chunk.toA ? 'added' : chunk.fromB === chunk.toB ? 'removed' : 'changed'
  const [text, from, end] =
    kind === 'removed' ? [before, chunk.fromA, chunk.endA] : [after, chunk.fromB, chunk.endB]
  return {
    index: index + 1,
    total: chunks.length,
    kind,
    from: text.lineAt(from).number,
    to: text.lineAt(end).number,
  }
}

/**
 * Whether `collapseUnchanged` of the merge view leaves at least one stretch of unchanged lines
 * out of sight: the same arithmetic as the library's, for the text of one side.
 */
export function hasCollapsedStretch(
  chunks: readonly ChunkRange[],
  side: Side,
  doc: Text,
  margin: number,
  minSize: number,
): boolean {
  let previous = 1
  for (let index = 0; ; index++) {
    const chunk = chunks[index]
    const from = index > 0 ? previous + margin : 1
    const to = chunk
      ? doc.lineAt(side === 'a' ? chunk.fromA : chunk.fromB).number - 1 - margin
      : doc.lines
    if (to - from + 1 >= minSize) return true
    if (!chunk) return false
    previous = doc.lineAt(Math.min(doc.length, side === 'a' ? chunk.toA : chunk.toB)).number
  }
}
