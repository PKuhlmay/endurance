import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { announceDelay, liveText } from '../../src/renderer/src/a11y/announcer'
import { announceHits, hitsDelay } from '../../src/renderer/src/a11y/hits'

// The number of hits is said once typing pauses, not after every key press (IDE-172).

describe('announcing the number of hits', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    liveText.polite = ''
  })
  afterEach(() => {
    announceHits(null)
    vi.useRealTimers()
  })

  it('says only the last count of a series of key presses', () => {
    announceHits(40)
    vi.advanceTimersByTime(hitsDelay - 100)
    announceHits(7)
    vi.advanceTimersByTime(hitsDelay + announceDelay)

    expect(liveText.polite).toBe('7 Treffer')
  })

  it('says "Keine Treffer" for none, and nothing once the search is over', () => {
    announceHits(0)
    vi.advanceTimersByTime(hitsDelay + announceDelay)
    expect(liveText.polite).toBe('Keine Treffer')

    liveText.polite = ''
    announceHits(3)
    announceHits(null)
    vi.advanceTimersByTime(hitsDelay + announceDelay)
    expect(liveText.polite).toBe('')
  })
})
