// @vitest-environment jsdom
// What the modal dialogs of the app share: opening, Escape, a click outside, the late close (IDE-197).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, defineComponent, h, ref, type App } from 'vue'
import { useModalDialog } from '../../src/renderer/src/composables/use-modal-dialog'

/** A dialog as far as the composable looks at it; jsdom has no `showModal`. */
function fakeDialog(open = false) {
  const element = document.createElement('dialog')
  const state = { open }
  Object.defineProperty(element, 'open', { get: () => state.open })
  element.showModal = vi.fn(() => void (state.open = true))
  element.close = vi.fn(() => void (state.open = false))
  element.getBoundingClientRect = () =>
    ({ left: 100, top: 100, right: 300, bottom: 200 }) as DOMRect
  return element
}

let app: App | null = null
let host: HTMLElement
const close = vi.fn()
const cancel = vi.fn()

function mount(element: HTMLDialogElement, options: { mounted?: boolean; cancel?: () => void } = {}) {
  let handlers!: ReturnType<typeof useModalDialog>
  app = createApp(
    defineComponent({
      setup() {
        handlers = useModalDialog(ref(element), { close, ...options })
        return () => h('div')
      },
    }),
  )
  app.mount(host)
  return handlers
}

const press = (target: EventTarget, x: number, y: number): MouseEvent => {
  const event = new MouseEvent('mousedown', { clientX: x, clientY: y, cancelable: true })
  Object.defineProperty(event, 'target', { value: target })
  return event
}

beforeEach(() => {
  close.mockClear()
  cancel.mockClear()
  host = document.createElement('div')
  document.body.append(host)
})
afterEach(() => {
  app?.unmount()
  app = null
  host.remove()
})

describe('useModalDialog', () => {
  it('opens as modal when mounted and closes when unmounted', () => {
    const element = fakeDialog()
    mount(element)
    expect(element.showModal).toHaveBeenCalledTimes(1)
    app?.unmount()
    app = null
    expect(element.close).toHaveBeenCalledTimes(1)
  })

  it('leaves opening and closing to the caller if asked', () => {
    const element = fakeDialog()
    mount(element, { mounted: false })
    app?.unmount()
    app = null
    expect(element.showModal).not.toHaveBeenCalled()
    expect(element.close).not.toHaveBeenCalled()
  })

  it('asks to cancel for a press outside the rectangle of the dialog', () => {
    const element = fakeDialog()
    const { onMouseDown } = mount(element, { cancel })
    onMouseDown(press(element, 10, 10))
    expect(cancel).toHaveBeenCalledTimes(1)
    expect(close).not.toHaveBeenCalled()
  })

  it('ignores a press on the border, and a press that is not on the dialog itself', () => {
    const element = fakeDialog()
    const { onMouseDown, pressedOutside } = mount(element, { cancel })
    onMouseDown(press(element, 100, 150))
    onMouseDown(press(document.body, 10, 10))
    expect(cancel).not.toHaveBeenCalled()
    expect(pressedOutside(press(element, 10, 10))).toBe(true)
    expect(pressedOutside(press(element, 200, 150))).toBe(false)
  })

  it('cancels on Escape without letting the browser close the dialog', () => {
    const element = fakeDialog()
    const { onCancel } = mount(element)
    const event = new Event('cancel', { cancelable: true })
    onCancel(event)
    expect(event.defaultPrevented).toBe(true)
    expect(close).toHaveBeenCalledTimes(1)
  })

  it('ends on a close that is for this dialog, but not on old news', () => {
    const element = fakeDialog(false)
    const { onClose } = mount(element, { mounted: false })
    const event = new Event('close')
    Object.defineProperty(event, 'target', { value: element })
    onClose(event)
    expect(close).toHaveBeenCalledTimes(1)

    // The dialog is open again: the close that arrives now is old news.
    const reopened = fakeDialog(true)
    const late = mount(reopened, { mounted: false })
    close.mockClear()
    const old = new Event('close')
    Object.defineProperty(old, 'target', { value: reopened })
    late.onClose(old)
    expect(close).not.toHaveBeenCalled()
  })
})
