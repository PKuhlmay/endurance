// @vitest-environment jsdom
// The rows that a long list draws (changes, history), and how it follows its viewport (IDE-197).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, defineComponent, h, nextTick, ref, type App } from 'vue'
import { drawnIndexes, useVirtualRows } from '../../src/renderer/src/composables/use-virtual-rows'

const sight = { scrollTop: 0, height: 100, count: 1000, kept: 0, rowHeight: 10, overscan: 2 }

describe('drawnIndexes', () => {
  it('draws the rows in sight with the overscan below', () => {
    expect(drawnIndexes(sight)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11])
  })

  it('draws the overscan on both sides of the rows in sight', () => {
    const rows = drawnIndexes({ ...sight, scrollTop: 500, kept: 50 })
    expect(rows[0]).toBe(48)
    expect(rows.at(-1)).toBe(61)
  })

  it('draws the kept row in front of the others when it lies above the sight', () => {
    const rows = drawnIndexes({ ...sight, scrollTop: 500, kept: 3 })
    expect(rows[0]).toBe(3)
    expect(rows[1]).toBe(48)
  })

  it('draws the kept row behind the others when it lies below the sight', () => {
    const rows = drawnIndexes({ ...sight, kept: 900 })
    expect(rows.at(-1)).toBe(900)
    expect(rows.at(-2)).toBe(11)
  })

  it('stops at the last row, and draws nothing for an empty list', () => {
    expect(drawnIndexes({ ...sight, count: 5 })).toEqual([0, 1, 2, 3, 4])
    expect(drawnIndexes({ ...sight, count: 0 })).toEqual([])
  })
})

describe('useVirtualRows', () => {
  let app: App | null = null
  let host: HTMLElement
  let resize: () => void = () => {}

  beforeEach(() => {
    host = document.createElement('div')
    document.body.append(host)
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: () => void) {
          resize = callback
        }
        observe(): void {}
        disconnect(): void {}
      },
    )
  })
  afterEach(() => {
    app?.unmount()
    app = null
    host.remove()
    vi.unstubAllGlobals()
  })

  function mount(onResize: () => void, onScrolled: (top: number) => void) {
    const viewport = ref<HTMLElement | null>(null)
    let rows!: ReturnType<typeof useVirtualRows>
    app = createApp(
      defineComponent({
        setup() {
          rows = useVirtualRows({
            viewport,
            count: () => 1000,
            kept: () => 0,
            rowHeight: 10,
            overscan: 2,
            initialScrollTop: 30,
            onResize,
            onScroll: onScrolled,
          })
          return () => h('div', { ref: viewport, onScroll: rows.onScroll })
        },
      }),
    )
    app.mount(host)
    const element = host.firstElementChild as HTMLElement
    Object.defineProperty(element, 'clientHeight', { value: 100, configurable: true })
    return { rows, element }
  }

  it('starts where it was told, and takes the height of the viewport', async () => {
    const onResize = vi.fn()
    const { rows, element } = mount(onResize, vi.fn())
    expect(element.scrollTop).toBe(30)
    resize()
    await nextTick()
    expect(rows.height.value).toBe(100)
    expect(onResize).toHaveBeenCalled()
    expect(rows.indexes.value.length).toBeGreaterThan(5)
  })

  it('follows the scroll, and says it', async () => {
    const onScrolled = vi.fn()
    const { rows, element } = mount(vi.fn(), onScrolled)
    resize()
    element.scrollTop = 500
    element.dispatchEvent(new Event('scroll'))
    await nextTick()
    expect(rows.scrollTop.value).toBe(500)
    expect(onScrolled).toHaveBeenCalledWith(500)
    expect(rows.indexes.value).toContain(50)
  })
})
