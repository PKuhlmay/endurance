// @vitest-environment jsdom
// A press that turns into a drag: the project tabs and the filters of the Jira window (IDE-197).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, defineComponent, h, type App } from 'vue'
import { usePointerDrag } from '../../src/renderer/src/composables/use-pointer-drag'

let app: App | null = null
let host: HTMLElement

const pointer = (type: string, x: number, y: number, init: Partial<MouseEventInit> = {}): PointerEvent => {
  const event = new MouseEvent(type, { clientX: x, clientY: y, buttons: 1, bubbles: true, cancelable: true, ...init })
  Object.defineProperty(event, 'pointerId', { value: 1 })
  return event as PointerEvent
}

const calls = {
  start: vi.fn<(event: PointerEvent, press: { x: number; y: number }) => boolean>(),
  move: vi.fn(),
  end: vi.fn(),
}

function mount(extra: { endOnLostPointer?: boolean } = {}) {
  let drag!: ReturnType<typeof usePointerDrag<{ x: number; y: number }>>
  app = createApp(
    defineComponent({
      setup() {
        drag = usePointerDrag({ threshold: 5, ...calls, ...extra })
        return () => h('div')
      },
    }),
  )
  app.mount(host)
  const target = document.createElement('button')
  target.setPointerCapture = vi.fn()
  return { drag, target }
}

const press = (target: HTMLElement): PointerEvent => {
  const event = pointer('pointerdown', 10, 10)
  Object.defineProperty(event, 'currentTarget', { value: target })
  return event
}

beforeEach(() => {
  Object.values(calls).forEach((call) => call.mockReset())
  host = document.createElement('div')
  document.body.append(host)
})
afterEach(() => {
  app?.unmount()
  app = null
  host.remove()
})

describe('usePointerDrag', () => {
  it('keeps the pointer on the pressed element', () => {
    const { drag, target } = mount()
    drag.begin(press(target), { x: 10, y: 10 })
    expect(target.setPointerCapture).toHaveBeenCalledWith(1)
  })

  it('is no drag before the pointer has moved the threshold, and then it is a click', () => {
    const { drag, target } = mount()
    drag.begin(press(target), { x: 10, y: 10 })
    window.dispatchEvent(pointer('pointermove', 12, 12))
    expect(calls.start).not.toHaveBeenCalled()
    expect(calls.move).not.toHaveBeenCalled()
    window.dispatchEvent(pointer('pointerup', 12, 12))
    expect(calls.end).toHaveBeenCalledWith('drop', false)
  })

  it('starts once, then moves on every move', () => {
    const { drag, target } = mount()
    drag.begin(press(target), { x: 10, y: 10 })
    window.dispatchEvent(pointer('pointermove', 30, 10))
    window.dispatchEvent(pointer('pointermove', 40, 10))
    expect(calls.start).toHaveBeenCalledTimes(1)
    expect(calls.move).toHaveBeenCalledTimes(2)
    window.dispatchEvent(pointer('pointerup', 40, 10))
    expect(calls.end).toHaveBeenCalledWith('drop', true)
  })

  it('gives the press up when start says no', () => {
    calls.start.mockReturnValue(false)
    const { drag, target } = mount()
    drag.begin(press(target), { x: 10, y: 10 })
    window.dispatchEvent(pointer('pointermove', 30, 10))
    expect(calls.move).not.toHaveBeenCalled()
    expect(calls.end).toHaveBeenCalledWith('cancel', false)
  })

  it('cancels a drag that runs on Escape, and does not let the key through', () => {
    const { drag, target } = mount()
    drag.begin(press(target), { x: 10, y: 10 })
    window.dispatchEvent(pointer('pointermove', 30, 10))
    const key = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true, bubbles: true })
    window.dispatchEvent(key)
    expect(key.defaultPrevented).toBe(true)
    expect(calls.end).toHaveBeenCalledWith('escape', true)
  })

  it('leaves Escape to the others before the drag has started', () => {
    const { drag, target } = mount()
    drag.begin(press(target), { x: 10, y: 10 })
    const key = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true, bubbles: true })
    window.dispatchEvent(key)
    expect(key.defaultPrevented).toBe(false)
    expect(calls.end).not.toHaveBeenCalled()
  })

  it('stops listening once it has ended', () => {
    const { drag, target } = mount()
    drag.begin(press(target), { x: 10, y: 10 })
    window.dispatchEvent(pointer('pointerup', 10, 10))
    window.dispatchEvent(pointer('pointermove', 90, 90))
    expect(calls.start).not.toHaveBeenCalled()
    expect(calls.end).toHaveBeenCalledTimes(1)
  })

  it('ends when the button was let go where the page did not see it', () => {
    const { drag, target } = mount({ endOnLostPointer: true })
    drag.begin(press(target), { x: 10, y: 10 })
    window.dispatchEvent(pointer('pointermove', 30, 10))
    window.dispatchEvent(pointer('pointermove', 40, 10, { buttons: 0 }))
    expect(calls.end).toHaveBeenCalledWith('cancel', true)
  })

  it('ends on a blur of the window only if it is asked to', () => {
    const { drag, target } = mount({ endOnLostPointer: true })
    drag.begin(press(target), { x: 10, y: 10 })
    window.dispatchEvent(new Event('blur'))
    expect(calls.end).toHaveBeenCalledWith('cancel', false)
  })
})
