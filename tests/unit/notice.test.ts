// @vitest-environment jsdom
// The shared notice (IDE-195, IDE-172): what it shows, how it is dismissed, and that it says its
// text to a screen reader once and by the announcer, not through a role of its own.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, ref, type App, type Component } from 'vue'
import { announceDelay, liveText } from '../../src/renderer/src/a11y/announcer'
import AppNotice from '../../src/renderer/src/components/app/AppNotice.vue'

let app: App | null = null
let host: HTMLElement

/** Mounts the notice with `props`; `slot` is put in its default slot. */
function mount(props: Record<string, unknown>, slot?: () => ReturnType<typeof h>): HTMLElement {
  const notice: Component = AppNotice
  app = createApp({ render: () => h(notice, props, slot ? { default: slot } : undefined) })
  app.mount(host)
  return host
}

const settle = (): void => {
  vi.advanceTimersByTime(announceDelay)
}

beforeEach(() => {
  vi.useFakeTimers()
  host = document.createElement('div')
  document.body.append(host)
})
afterEach(() => {
  app?.unmount()
  app = null
  host.remove()
  vi.useRealTimers()
})

describe('Notice', () => {
  it('names its kind for a screen reader and carries no live role of its own', () => {
    mount({ text: 'Nicht gespeichert', kind: 'error' })
    const notice = host.querySelector('[data-testid="notice"]')
    expect(notice?.querySelector('.visually-hidden')?.textContent).toBe('Fehler: ')
    expect(notice?.getAttribute('role')).toBeNull()
    expect(host.querySelector('[role="alert"], [role="status"], [aria-live]')).toBeNull()
  })

  it('says an error assertively, and a note politely, once', () => {
    mount({ text: 'Speichern fehlgeschlagen', kind: 'error' })
    settle()
    expect(liveText.assertive).toBe('Speichern fehlgeschlagen')
    expect(liveText.polite).toBe('')

    app?.unmount()
    mount({ text: 'Steht schon in der .gitignore', kind: 'information' })
    settle()
    expect(liveText.polite).toBe('Steht schon in der .gitignore')
  })

  it('says a changed text again', async () => {
    const text = ref('Eins')
    app = createApp({ render: () => h(AppNotice, { text: text.value }) })
    app.mount(host)
    settle()
    expect(liveText.polite).toBe('Eins')

    text.value = 'Zwei'
    await nextTick()
    settle()
    expect(liveText.polite).toBe('Zwei')
  })

  it('stays silent with announced off', () => {
    liveText.polite = ''
    mount({ text: 'Leise', announced: false })
    settle()
    expect(liveText.polite).toBe('')
  })

  it('keeps the raw text behind "Details", where it can be selected', () => {
    mount({ text: 'Klonen fehlgeschlagen', kind: 'error', details: 'fatal: repository not found' })
    const details = host.querySelector('details')
    expect(details?.querySelector('summary')?.textContent).toBe('Details')
    expect(details?.querySelector('pre')?.textContent).toBe('fatal: repository not found')
    expect(host.querySelector('.text')?.textContent).toBe('Klonen fehlgeschlagen')
  })

  it('has a × that dismisses, or a button that says what dismissing does', () => {
    const dismissed = vi.fn()
    mount({ text: 'Hinweis', onDismiss: dismissed })
    const cross = host.querySelector<HTMLButtonElement>('[data-testid="notice-dismiss"]')
    expect(cross?.textContent?.trim()).toBe('×')
    expect(cross?.getAttribute('aria-label')).toBe('Hinweis ausblenden')
    cross?.click()
    expect(dismissed).toHaveBeenCalledTimes(1)

    app?.unmount()
    mount({ text: 'Hinweis', dismissLabel: 'Sitzung schließen' })
    const named = host.querySelector('[data-testid="notice-dismiss"]')
    expect(named?.textContent?.trim()).toBe('Sitzung schließen')
  })

  it('has no button without dismissible', () => {
    mount({ text: 'Hinweis', dismissible: false })
    expect(host.querySelector('[data-testid="notice-dismiss"]')).toBeNull()
  })

  it('goes by itself, but not while the pointer or the focus is on it', () => {
    const dismissed = vi.fn()
    mount({ text: 'Hinweis', autoDismissMs: 1000, onDismiss: dismissed })
    const notice = host.querySelector<HTMLElement>('[data-testid="notice"]')
    notice?.dispatchEvent(new Event('pointerenter'))
    vi.advanceTimersByTime(5000)
    expect(dismissed).not.toHaveBeenCalled()

    notice?.dispatchEvent(new Event('pointerleave'))
    vi.advanceTimersByTime(999)
    expect(dismissed).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(dismissed).toHaveBeenCalledTimes(1)
  })

  it('shows its actions in the slot', () => {
    mount({ text: 'Hinweis' }, () => h('button', 'Erneut versuchen'))
    expect(host.querySelector('.actions button')?.textContent).toBe('Erneut versuchen')
  })

  it('opens the whole text of a compact notice, with a copy button', async () => {
    mount({ text: 'Ein langer Fehlertext', kind: 'error', compact: true })
    expect(document.querySelector('[data-testid="notice-full"]')).toBeNull()
    host.querySelector<HTMLButtonElement>('[aria-expanded]')?.click()
    await nextTick()
    // Out of the status bar, which would cut it off: it is a child of the body.
    const full = document.body.querySelector('[data-testid="notice-full"]')
    expect(full?.querySelector('p')?.textContent).toBe('Ein langer Fehlertext')
    expect(full?.querySelector('button')?.textContent?.trim()).toBe('Kopieren')
  })
})
