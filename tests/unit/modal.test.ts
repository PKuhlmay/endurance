import { describe, expect, it } from 'vitest'
import { isInnermost, isOutside } from '../../src/renderer/src/modal'

/** An element that says which dialog it is in, as `Element.closest('dialog')` does. */
const inside = (dialog: object | null): EventTarget =>
  Object.assign(new EventTarget(), { closest: () => dialog })

const box = { left: 100, top: 50, right: 400, bottom: 350 }

describe('a click outside of a dialog', () => {
  it.each([
    ['on the backdrop to the left', 99, 200],
    ['on the backdrop to the right', 401, 200],
    ['on the backdrop above', 200, 49],
    ['on the backdrop below', 200, 351],
    ['far away', 0, 0],
  ])('is %s', (_, x, y) => {
    expect(isOutside(box, x, y)).toBe(true)
  })

  it.each([
    ['inside', 250, 200],
    ['on the resize handle at the bottom right', 395, 345],
    ['on the bottom right corner', 400, 350],
    ['on the top left corner', 100, 50],
    ['on the right border', 400, 200],
  ])('is not one %s', (_, x, y) => {
    expect(isOutside(box, x, y)).toBe(false)
  })
})

describe('a key pressed inside of a dialog', () => {
  const outer = new EventTarget()
  const nested = new EventTarget()

  it('belongs to the dialog that is the innermost around the target', () => {
    expect(isInnermost(inside(outer), outer)).toBe(true)
  })

  it('does not belong to an outer dialog when a nested one is around the target', () => {
    expect(isInnermost(inside(nested), outer)).toBe(false)
  })

  it('does not belong to a dialog the target is not in', () => {
    expect(isInnermost(inside(null), outer)).toBe(false)
    expect(isInnermost(null, outer)).toBe(false)
    expect(isInnermost(new EventTarget(), outer), 'not an element').toBe(false)
    expect(isInnermost(inside(outer), null)).toBe(false)
  })
})
