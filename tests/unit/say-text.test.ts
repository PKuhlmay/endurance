// @vitest-environment jsdom
// A line of a view says its text through the announcer, once, and not while it is out of sight
// (IDE-172).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, defineComponent, h, nextTick, ref, useTemplateRef, type App } from 'vue'
import { announce, announceDelay, liveText } from '../../src/renderer/src/a11y/announcer'
import { useSaidText } from '../../src/renderer/src/a11y/say-text'

let app: App | null = null
let host: HTMLElement
const text = ref<string | null>(null)

const Line = defineComponent({
  props: { urgency: { type: String, default: 'polite' } },
  setup(props) {
    const line = useTemplateRef<HTMLElement>('line')
    useSaidText(() => text.value, props.urgency === 'assertive' ? 'assertive' : 'polite', line)
    return () => (text.value ? h('p', { ref: 'line' }, text.value) : null)
  },
})

const settle = async (): Promise<void> => {
  await nextTick()
  vi.advanceTimersByTime(announceDelay)
}

beforeEach(() => {
  vi.useFakeTimers()
  text.value = null
  announce('')
  announce('', 'assertive')
  host = document.createElement('div')
  document.body.append(host)
})
afterEach(() => {
  app?.unmount()
  app = null
  host.remove()
  vi.useRealTimers()
})

describe('useSaidText', () => {
  it('says a text that appears, and carries no role on the line', async () => {
    app = createApp(Line)
    app.mount(host)
    text.value = 'Liste wird gelesen …'
    await settle()
    expect(liveText.polite).toBe('Liste wird gelesen …')
    expect(host.querySelector('p')?.getAttribute('role')).toBeNull()
  })

  it('says a changed text again, and nothing for an empty one', async () => {
    app = createApp(Line)
    app.mount(host)
    text.value = 'Eins'
    await settle()
    text.value = 'Zwei'
    await settle()
    expect(liveText.polite).toBe('Zwei')
    // A text that goes away is not said: the announcer's own timer clears the old one.
    announce('')
    text.value = null
    await settle()
    expect(liveText.polite).toBe('')
  })

  it('says a text that is there from the start', async () => {
    text.value = 'Fehler beim Lesen'
    app = createApp(Line, { urgency: 'assertive' })
    app.mount(host)
    await settle()
    expect(liveText.assertive).toBe('Fehler beim Lesen')
  })

  it('stays silent while the line cannot be seen', async () => {
    app = createApp(Line)
    app.mount(host)
    host.style.display = 'none'
    // jsdom has no layout: it only answers `checkVisibility` as the test says.
    Object.defineProperty(HTMLElement.prototype, 'checkVisibility', {
      configurable: true,
      value(this: HTMLElement) {
        return this.closest('[style*="display: none"]') === null
      },
    })
    text.value = 'Unsichtbar'
    await settle()
    expect(liveText.polite).toBe('')
    Reflect.deleteProperty(HTMLElement.prototype, 'checkVisibility')
  })
})
