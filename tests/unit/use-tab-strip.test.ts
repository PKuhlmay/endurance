// @vitest-environment jsdom
// What the three strips of tabs share: the keys of a tab list and finding their buttons (IDE-197).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import { tabTarget, useTabStrip } from '../../src/renderer/src/composables/use-tab-strip'

describe('tabTarget', () => {
  it('goes round with the arrows and to the ends with Home and End', () => {
    expect(tabTarget('ArrowRight', 2, 3)).toBe(0)
    expect(tabTarget('ArrowRight', 0, 3)).toBe(1)
    expect(tabTarget('ArrowLeft', 0, 3)).toBe(2)
    expect(tabTarget('ArrowLeft', 2, 3)).toBe(1)
    expect(tabTarget('Home', 2, 3)).toBe(0)
    expect(tabTarget('End', 0, 3)).toBe(2)
  })

  it('has no target for another key or for no tab at all', () => {
    expect(tabTarget('a', 0, 3)).toBeNull()
    expect(tabTarget('ArrowRight', 0, 0)).toBeNull()
  })
})

describe('useTabStrip', () => {
  let host: HTMLElement
  beforeEach(() => {
    host = document.createElement('div')
    host.innerHTML = `
      <div class="tab"><button role="tab" tabindex="0">a</button><button tabindex="-1">×</button></div>
      <div class="tab tab--active"><button role="tab" tabindex="-1">b</button><button tabindex="-1">×</button></div>
      <div class="tab"><button role="tab" tabindex="-1">c</button><button tabindex="-1">×</button></div>`
    document.body.append(host)
  })
  afterEach(() => host.remove())

  const key = (name: string, extra: Partial<KeyboardEvent> = {}) => ({
    key: name,
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    preventDefault: vi.fn(),
    ...extra,
  })

  it('finds only the tab buttons, not the buttons that close', () => {
    const { buttons } = useTabStrip(ref(host))
    expect(buttons().map((button) => button.textContent)).toEqual(['a', 'b', 'c'])
  })

  it('moves the focus to the tab and has the caller choose it', () => {
    const { navigate, buttons } = useTabStrip(ref(host))
    const activate = vi.fn()
    const event = key('ArrowRight')
    expect(navigate(event, 1, 3, activate)).toBe(true)
    expect(activate).toHaveBeenCalledWith(2)
    expect(event.preventDefault).toHaveBeenCalled()
    expect(document.activeElement).toBe(buttons()[2])
  })

  it('leaves a key with a modifier, and a key that is not for tabs, alone', () => {
    const { navigate } = useTabStrip(ref(host))
    const activate = vi.fn()
    expect(navigate(key('ArrowRight', { ctrlKey: true }), 0, 3, activate)).toBe(false)
    expect(navigate(key('x'), 0, 3, activate)).toBe(false)
    expect(activate).not.toHaveBeenCalled()
  })

  it('puts a menu under the left edge of the tab', () => {
    const { anchorOf, buttons } = useTabStrip(ref(host))
    const second = buttons()[1]
    if (!second) throw new Error('no second tab')
    second.getBoundingClientRect = () => ({ left: 40, bottom: 28 }) as DOMRect
    expect(anchorOf(1)).toEqual({ x: 40, y: 28 })
    expect(anchorOf(9)).toEqual({ x: 0, y: 0 })
  })

  it('keeps the active tab in sight', () => {
    const active = host.querySelector<HTMLElement>('.tab--active')
    if (!active) throw new Error('no active tab')
    active.scrollIntoView = vi.fn()
    useTabStrip(ref(host)).scrollActiveIntoView()
    expect(active.scrollIntoView).toHaveBeenCalledWith({ block: 'nearest', inline: 'nearest' })
  })
})
