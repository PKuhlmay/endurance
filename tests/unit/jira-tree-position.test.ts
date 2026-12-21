// Where a row of the Jira tree stands among its siblings, for `aria-posinset` and `aria-setsize` (IDE-176).
import { describe, expect, it } from 'vitest'
import { rowPositions } from '../../src/renderer/src/components/jira/tree-position'

const levels = (...each: number[]): { level: number }[] => each.map((level) => ({ level }))

describe('rowPositions', () => {
  it('counts the rows of one level under the same parent', () => {
    // epic A (story, story), epic B (story)
    expect(rowPositions(levels(1, 2, 2, 1, 2))).toEqual([
      { position: 1, size: 2 },
      { position: 1, size: 2 },
      { position: 2, size: 2 },
      { position: 2, size: 2 },
      { position: 1, size: 1 },
    ])
  })

  it('counts a deeper level apart for every parent', () => {
    // epic, story (subtask, subtask, subtask), story (subtask)
    expect(rowPositions(levels(1, 2, 3, 3, 3, 2, 3)).map(({ position, size }) => `${position}/${size}`)).toEqual([
      '1/1',
      '1/2',
      '1/3',
      '2/3',
      '3/3',
      '2/2',
      '1/1',
    ])
  })

  it('has nothing for no rows', () => {
    expect(rowPositions([])).toEqual([])
  })
})
