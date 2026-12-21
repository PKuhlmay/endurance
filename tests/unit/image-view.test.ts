// @vitest-environment jsdom
// The image view for a screen reader (IDE-176): the scroll area has a role and a name, the zoom
// level is not read out on every change, and a zoom button that cannot go on says so.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, type App } from 'vue'
import { announceDelay, liveText } from '../../src/renderer/src/a11y/announcer'
import ImageView from '../../src/renderer/src/components/editor/ImageView.vue'
import { maxScale, minScale } from '../../src/renderer/src/editor/image-zoom'

let app: App | null = null
let host: HTMLElement

function mount(): void {
  app = createApp({
    render: () => h(ImageView, { file: 'logo.png', url: 'data:image/png;base64,', bytes: 10, format: 'PNG' }),
  })
  app.mount(host)
}

const button = (label: string): HTMLButtonElement => {
  const found = [...host.querySelectorAll('button')].find(
    (each) => [each.getAttribute('aria-label'), each.title].includes(label),
  )
  if (!found) throw new Error(`No button ${label}`)
  return found
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe(): void {}
      disconnect(): void {}
    },
  )
  host = document.createElement('div')
  document.body.append(host)
})
afterEach(() => {
  app?.unmount()
  app = null
  host.remove()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('the image view', () => {
  it('gives the area that scrolls a role and a name', () => {
    mount()

    const area = host.querySelector('.scroller')
    expect(area?.getAttribute('role')).toBe('region')
    expect(area?.getAttribute('aria-label')).toBe('Bild logo.png')
  })

  it('does not read the zoom level out by itself, but says it after a click on a zoom button', async () => {
    mount()
    const level = host.querySelector('[data-testid="image-zoom"]')
    expect(level?.hasAttribute('aria-live')).toBe(false)

    button('In den Bereich einpassen').click()
    button('Originalgröße').click()
    await vi.advanceTimersByTimeAsync(announceDelay)

    expect(level?.textContent).toBe('100 %')
    expect(liveText.polite).toBe('100 %')
  })

  it('marks a zoom button that has nowhere to go, and keeps it focusable', async () => {
    mount()
    expect(button('Vergrößern').hasAttribute('aria-disabled')).toBe(false)

    for (let step = 0; step < 60; step++) {
      button('Vergrößern').click()
      await nextTick()
    }

    expect(button('Vergrößern').getAttribute('aria-disabled')).toBe('true')
    expect(button('Vergrößern').disabled).toBe(false)
    expect(button('Verkleinern').hasAttribute('aria-disabled')).toBe(false)
    expect(maxScale).toBeGreaterThan(minScale)
  })
})
