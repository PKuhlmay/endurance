import { describe, expect, it } from 'vitest'
import {
  activateTab,
  neighbourAfterClose,
  removeTab,
  type TabSet,
} from '../../src/renderer/src/stores/tab-set'

const setOf = (ids: string[], activeId: string | null): TabSet<{ id: string }> => ({
  tabs: ids.map((id) => ({ id })),
  activeId,
  focusRequests: 0,
})
const idsOf = (set: TabSet<{ id: string }>): string[] => set.tabs.map(({ id }) => id)

describe('the tab that takes the place of a closed one', () => {
  it('is the right neighbour, and after the last tab the left one', () => {
    // a b c d, with b closed: the list is a c d and b stood at 1.
    expect(neighbourAfterClose(['a', 'c', 'd'], 1)).toBe('c')
    expect(neighbourAfterClose(['a', 'c', 'd'], 3)).toBe('d')
    expect(neighbourAfterClose(['b', 'c'], 0)).toBe('b')
  })

  it('is nothing if no tab is left', () => {
    expect(neighbourAfterClose([], 0)).toBeUndefined()
  })
})

describe('a set of tabs', () => {
  it('puts a tab in front, with the cursor if it is asked for', () => {
    const set = setOf(['a', 'b'], 'a')

    expect(activateTab(set, 'b', false)).toBe(true)
    expect(set).toMatchObject({ activeId: 'b', focusRequests: 0 })
    expect(activateTab(set, 'a', true)).toBe(true)
    expect(set).toMatchObject({ activeId: 'a', focusRequests: 1 })
  })

  it('does not put a tab in front that it does not have', () => {
    const set = setOf(['a'], 'a')

    expect(activateTab(set, 'x', true)).toBe(false)
    expect(set).toMatchObject({ activeId: 'a', focusRequests: 0 })
  })

  it('hands the front to the right neighbour of the tab that is closed, with the cursor', () => {
    const set = setOf(['a', 'b', 'c'], 'b')

    expect(removeTab(set, 'b')).toBe(true)
    expect(idsOf(set)).toEqual(['a', 'c'])
    expect(set).toMatchObject({ activeId: 'c', focusRequests: 1 })
  })

  it('hands it to the left one after the last tab, and to nobody after the only one', () => {
    const set = setOf(['a', 'b'], 'b')
    removeTab(set, 'b')
    expect(set).toMatchObject({ activeId: 'a', focusRequests: 1 })

    removeTab(set, 'a')
    expect(set).toMatchObject({ activeId: null, focusRequests: 2 })
  })

  it('leaves the front and the cursor alone when another tab is closed', () => {
    const set = setOf(['a', 'b', 'c'], 'a')

    removeTab(set, 'c')

    expect(set).toMatchObject({ activeId: 'a', focusRequests: 0 })
    expect(idsOf(set)).toEqual(['a', 'b'])
  })

  it('knows nothing of a tab that is not there', () => {
    const set = setOf(['a'], 'a')

    expect(removeTab(set, 'x')).toBe(false)
    expect(idsOf(set)).toEqual(['a'])
  })
})
