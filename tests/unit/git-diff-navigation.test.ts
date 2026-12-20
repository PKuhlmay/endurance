import { Chunk } from '@codemirror/merge'
import { Text } from '@codemirror/state'
import { describe, expect, it } from 'vitest'
import {
  describeChunk,
  hasCollapsedStretch,
  stepChange,
} from '../../src/renderer/src/git/diff-navigation'

const lines = (count: number, change: (line: string, number: number) => string[] = (line) => [line]): Text =>
  Text.of(
    Array.from({ length: count }, (_, index) => `line ${index + 1}`).flatMap((line, index) =>
      change(line, index + 1),
    ),
  )

describe('stepChange', () => {
  it('goes to the next and the previous change, around at the ends', () => {
    expect(stepChange(-1, 3, 1)).toBe(0)
    expect(stepChange(0, 3, 1)).toBe(1)
    expect(stepChange(2, 3, 1)).toBe(0)
    expect(stepChange(-1, 3, -1)).toBe(2)
    expect(stepChange(0, 3, -1)).toBe(2)
    expect(stepChange(2, 3, -1)).toBe(1)
    expect(stepChange(0, 1, 1)).toBe(0)
  })

  it('has nowhere to go without a change', () => {
    expect(stepChange(-1, 0, 1)).toBeNull()
    expect(stepChange(-1, 0, -1)).toBeNull()
  })
})

describe('describeChunk', () => {
  const before = lines(60)
  const after = lines(60, (line, number) =>
    number === 10 ? ['line 10 changed'] : number === 30 ? [] : number === 50 ? [line, 'added line'] : [line],
  )
  const chunks = Chunk.build(before, after)

  it('names changed, removed and added lines, counted from 1', () => {
    expect(chunks).toHaveLength(3)
    expect(describeChunk(chunks, 0, before, after)).toEqual({ index: 1, total: 3, kind: 'changed', from: 10, to: 10 })
    // A line that is gone has its number in the old text.
    expect(describeChunk(chunks, 1, before, after)).toEqual({ index: 2, total: 3, kind: 'removed', from: 30, to: 30 })
    expect(describeChunk(chunks, 2, before, after)).toEqual({ index: 3, total: 3, kind: 'added', from: 50, to: 50 })
  })

  it('names a range of lines', () => {
    const wider = lines(20, (line, number) => (number >= 5 && number <= 7 ? [`${line} new`] : [line]))
    const found = Chunk.build(lines(20), wider)

    expect(describeChunk(found, 0, lines(20), wider)).toMatchObject({ kind: 'changed', from: 5, to: 7 })
  })
})

describe('hasCollapsedStretch', () => {
  it('sees whether the merge view folds something away', () => {
    const before = lines(60)
    const after = lines(60, (line, number) => (number === 10 ? ['line 10 changed'] : [line]))
    const chunks = Chunk.build(before, after)

    expect(hasCollapsedStretch(chunks, 'b', after, 3, 6)).toBe(true)
    // Not enough lines around the change to fold any.
    const shortBefore = lines(12)
    const shortAfter = lines(12, (line, number) => (number === 6 ? ['line 6 changed'] : [line]))
    expect(hasCollapsedStretch(Chunk.build(shortBefore, shortAfter), 'b', shortAfter, 3, 6)).toBe(false)
  })
})
