// The announcer (IDE-172): the text of a live region changes, even for the same text twice.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { announce, announceDelay, announceLifetime, liveText } from '../../src/renderer/src/a11y/announcer'

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  announce('')
  announce('', 'assertive')
  vi.useRealTimers()
})

describe('announce', () => {
  it('writes the text after a delay, to the region of its urgency', () => {
    announce('3 Treffer')
    expect(liveText.polite).toBe('')
    vi.advanceTimersByTime(announceDelay)
    expect(liveText.polite).toBe('3 Treffer')
    expect(liveText.assertive).toBe('')

    announce('Speichern fehlgeschlagen', 'assertive')
    vi.advanceTimersByTime(announceDelay)
    expect(liveText.assertive).toBe('Speichern fehlgeschlagen')
    expect(liveText.polite).toBe('3 Treffer')
  })

  it('empties the region first, so that the same text twice is a change the second time', () => {
    announce('Gespeichert')
    vi.advanceTimersByTime(announceDelay)
    expect(liveText.polite).toBe('Gespeichert')

    announce('Gespeichert')
    expect(liveText.polite).toBe('')
    vi.advanceTimersByTime(announceDelay)
    expect(liveText.polite).toBe('Gespeichert')
  })

  it('lets the last text win when texts follow each other within the delay', () => {
    announce('1 Treffer')
    vi.advanceTimersByTime(announceDelay / 2)
    announce('2 Treffer')
    vi.advanceTimersByTime(announceDelay * 2)
    expect(liveText.polite).toBe('2 Treffer')
  })

  it('takes the text away again after a while', () => {
    announce('Fertig')
    vi.advanceTimersByTime(announceDelay + announceLifetime)
    expect(liveText.polite).toBe('')
  })
})
