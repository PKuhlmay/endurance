import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it } from 'vitest'
import { useLayoutStore } from '../../src/renderer/src/stores/layout'

// The room for the three columns and the two lines between them: the window without the tool
// rail, and without title bar and status bar. At 1440 x 900, the size of the design:
const designArea = { width: 1396, height: 828 }
// At the minimum window size of 960 x 600.
const smallestArea = { width: 916, height: 528 }

/** Width of the editor column: what the side columns and the two 1 px lines leave over. */
const centerWidth = (area: { width: number }, sizes: { left: number; right: number }): number =>
  area.width - sizes.left - sizes.right - 2

describe('layout store', () => {
  beforeEach(() => setActivePinia(createPinia()))

  it('starts with the pane sizes of the design', () => {
    const layout = useLayoutStore()

    expect(layout.sizes).toEqual({ left: 250, right: 380, bottom: 250 })
  })

  it('resizes one pane in whole pixels and leaves the others alone', () => {
    const layout = useLayoutStore()
    layout.setArea(designArea)

    layout.resize('left', 300.4)

    expect(layout.sizes).toEqual({ left: 300, right: 380, bottom: 250 })
    expect(layout.preferred).toEqual({ left: 300, right: 380, bottom: 250 })
  })

  it.each([
    ['left', 180, 480],
    ['bottom', 120, 600],
  ] as const)('keeps the %s pane between %i and %i px', (pane, min, max) => {
    const layout = useLayoutStore()
    layout.setArea({ width: 3000, height: 2000 })

    expect(layout.ranges[pane]).toEqual({ min, max })
    layout.resize(pane, -50)
    expect(layout.sizes[pane]).toBe(min)
    layout.resize(pane, 5000)
    expect(layout.sizes[pane]).toBe(max)
  })

  it('has no fixed maximum for the right column, only the room of the window', () => {
    const layout = useLayoutStore()
    layout.setArea({ width: 3000, height: 2000 })

    // 3000 - 2 lines - 360 for the editor column - 180 that the left column keeps at least.
    expect(layout.ranges.right).toEqual({ min: 280, max: 2458 })
    layout.resize('right', -50)
    expect(layout.sizes.right).toBe(280)
    layout.resize('right', 5000)
    expect(layout.sizes.right).toBe(2458)
  })

  it('stops a side column before the editor column gets narrower than 360 px', () => {
    const layout = useLayoutStore()
    layout.setArea(designArea)

    layout.resize('right', 5000)

    // The left column gave way down to its minimum.
    expect(layout.sizes).toMatchObject({ left: 180, right: 854 })
    expect(centerWidth(designArea, layout.sizes)).toBe(360)
    expect(layout.ranges.left).toEqual({ min: 180, max: 180 })
    expect(layout.ranges.right.max).toBe(854)
    layout.resize('left', 5000)
    expect(layout.sizes).toMatchObject({ left: 180, right: 854 })
  })

  it('makes the left column give way only as far as the right one needs', () => {
    const layout = useLayoutStore()
    layout.setArea(designArea)

    layout.resize('right', 700)
    expect(layout.sizes).toMatchObject({ left: 250, right: 700 })

    layout.resize('right', 800)
    expect(layout.sizes).toMatchObject({ left: 234, right: 800 })
    expect(layout.preferred).toMatchObject({ left: 234, right: 800 })
    expect(centerWidth(designArea, layout.sizes)).toBe(360)
  })

  it('stops the bottom pane before the editor gets lower than 160 px', () => {
    const layout = useLayoutStore()
    layout.setArea(smallestArea)

    layout.resize('bottom', 5000)

    expect(layout.sizes.bottom).toBe(528 - 1 - 160)
    expect(layout.ranges.bottom.max).toBe(528 - 1 - 160)
  })

  it('narrows both side columns in a small window, without going below their minimum', () => {
    const layout = useLayoutStore()

    layout.setArea(smallestArea)

    expect(centerWidth(smallestArea, layout.sizes)).toBe(360)
    // 76 px are missing; each column gives up its share of what it has above the minimum.
    expect(layout.sizes).toEqual({ left: 219, right: 335, bottom: 250 })
    expect(layout.ranges.left).toEqual({ min: 180, max: 219 })
    // The right column may grow further, by taking the room from the left one: 554 - 180.
    expect(layout.ranges.right).toEqual({ min: 280, max: 374 })
  })

  it('brings the chosen sizes back when the window grows again', () => {
    const layout = useLayoutStore()
    layout.setArea(designArea)
    layout.resize('left', 300)
    layout.resize('right', 600)
    layout.resize('bottom', 500)

    layout.setArea(smallestArea)

    expect(centerWidth(smallestArea, layout.sizes)).toBe(360)
    expect(layout.sizes.left).toBeGreaterThanOrEqual(180)
    expect(layout.sizes.right).toBeGreaterThanOrEqual(280)
    expect(layout.sizes.bottom).toBe(367)
    expect(layout.preferred).toEqual({ left: 300, right: 600, bottom: 500 })
    layout.setArea(designArea)
    expect(layout.sizes).toEqual({ left: 300, right: 600, bottom: 500 })
  })

  it('does not move the other column when one is resized in a small window', () => {
    const layout = useLayoutStore()
    layout.setArea(smallestArea)

    layout.resize('left', 190)

    expect(layout.sizes).toEqual({ left: 190, right: 335, bottom: 250 })
    layout.resize('right', 300)
    expect(layout.sizes).toEqual({ left: 190, right: 300, bottom: 250 })
  })

  it('keeps the chosen column widths when only the bottom pane is resized', () => {
    const layout = useLayoutStore()
    layout.setArea(smallestArea)

    layout.resize('bottom', 200)

    expect(layout.preferred).toEqual({ left: 250, right: 380, bottom: 200 })
  })

  it('holds sizes that were set directly, for example restored ones, within the limits', () => {
    const layout = useLayoutStore()
    layout.setArea(designArea)

    layout.take({ panes: { left: 10, right: 9000, bottom: 10 } })

    // The right column has no upper limit of its own, only the room: 1396 - 2 - 360 - 180.
    expect(layout.sizes).toEqual({ left: 180, right: 854, bottom: 120 })
  })
})

describe('the terminal and the git log in the bottom pane', () => {
  beforeEach(() => setActivePinia(createPinia()))

  it('shows both at first', () => {
    const layout = useLayoutStore()

    expect(layout.bottomShown).toEqual({ terminal: true, gitLog: true })
    expect(layout.bottomVisible).toBe(true)
  })

  it('hides and shows each one on its own', () => {
    const layout = useLayoutStore()

    layout.toggleBottom('gitLog')
    expect(layout.bottomShown).toEqual({ terminal: true, gitLog: false })
    expect(layout.bottomVisible).toBe(true)

    layout.toggleBottom('gitLog')
    expect(layout.bottomShown).toEqual({ terminal: true, gitLog: true })
  })

  it('has no bottom pane while both are hidden, and keeps its height for later', () => {
    const layout = useLayoutStore()
    layout.setArea(designArea)
    layout.resize('bottom', 400)

    layout.toggleBottom('terminal')
    layout.toggleBottom('gitLog')

    expect(layout.bottomVisible).toBe(false)
    layout.toggleBottom('terminal')
    expect(layout.bottomVisible).toBe(true)
    expect(layout.sizes.bottom).toBe(400)
  })
})

describe('the folded side columns (IDE-175)', () => {
  beforeEach(() => setActivePinia(createPinia()))

  /** A layout with nothing folded, which is how every test starts. */
  function unfolded(): ReturnType<typeof useLayoutStore> {
    const layout = useLayoutStore()
    expect(layout.folded).toEqual({ left: false, right: false })
    return layout
  }

  it('folds neither column at first', () => {
    unfolded()
  })

  it('folds and unfolds each column on its own, and keeps its width for later', () => {
    const layout = unfolded()
    layout.setArea(designArea)
    layout.resize('left', 300)
    layout.resize('right', 420)

    layout.toggleFold('left')
    expect(layout.folded).toEqual({ left: true, right: false })
    layout.toggleFold('right')
    expect(layout.folded).toEqual({ left: true, right: true })
    expect(layout.preferred).toMatchObject({ left: 300, right: 420 })

    layout.toggleFold('left')
    layout.toggleFold('right')
    expect(layout.folded).toEqual({ left: false, right: false })
    expect(layout.sizes).toMatchObject({ left: 300, right: 420 })
  })

  it('unfolds only a column that is folded, and says whether it did', () => {
    const layout = unfolded()

    expect(layout.reveal('right')).toBe(false)
    layout.toggleFold('right')
    expect(layout.reveal('right')).toBe(true)
    expect(layout.folded.right).toBe(false)
    expect(layout.reveal('right')).toBe(false)
  })

  it('gives the room of a folded column and its line to the other one', () => {
    const layout = unfolded()
    // 800 px: both columns are at their minimum and still too wide for the 438 px they get.
    layout.setArea({ width: 800, height: 528 })
    expect(layout.sizes).toMatchObject({ left: 180, right: 280 })

    // The left one gives its room away, and the right one has the width it wants again.
    layout.toggleFold('left')
    expect(layout.sizes.right).toBe(380)
    layout.toggleFold('left')
    layout.toggleFold('right')
    expect(layout.sizes.left).toBe(250)
  })

  it('lets the open column grow past what the other one would have left it', () => {
    const layout = unfolded()
    layout.setArea(designArea)
    layout.toggleFold('left')

    // No 180 px kept for the folded left column.
    expect(layout.ranges.right).toEqual({ min: 280, max: designArea.width - 1 - 360 })
    layout.resize('right', 5000)
    expect(layout.sizes.right).toBe(designArea.width - 1 - 360)
    expect(layout.preferred.left).toBe(250)
  })
})

