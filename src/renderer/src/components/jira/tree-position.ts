export interface RowPosition {
  /** How many rows there are on this level under the same parent. */
  size: number
  /** Which of them this one is, counted from 1. */
  position: number
}

/**
 * For the rows of a flat tree, in the order shown: which one each is among its siblings, as
 * `aria-posinset` and `aria-setsize` say it. A flat list has no nesting that tells a screen reader.
 */
export function rowPositions(rows: readonly { level: number }[]): RowPosition[] {
  /** The row that was last seen on each level: the parent of the next one a level down. */
  const lastAt: number[] = []
  const parents: number[] = []
  const positions: number[] = []
  const counts = new Map<number, number>()
  rows.forEach(({ level }, index) => {
    const parent = level > 1 ? (lastAt[level - 2] ?? -1) : -1
    const position = (counts.get(parent) ?? 0) + 1
    counts.set(parent, position)
    parents.push(parent)
    positions.push(position)
    lastAt[level - 1] = index
    lastAt.length = level
  })
  return rows.map((_row, index) => ({
    position: positions[index] ?? 1,
    size: counts.get(parents[index] ?? -1) ?? 1,
  }))
}
