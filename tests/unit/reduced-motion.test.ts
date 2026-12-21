import { describe, expect, it } from 'vitest'
import {
  cursorBlinkRate,
  followReducedMotion,
  reducedMotionQuery,
} from '../../src/renderer/src/reduced-motion'

/** A stand-in for window.matchMedia with one setting that can change. */
function fakeMedia(initial: boolean): {
  matchMedia: (query: string) => MediaQueryList
  set: (reduced: boolean) => void
  listeners: () => number
} {
  const listeners = new Set<(event: MediaQueryListEvent) => void>()
  const list = {
    matches: initial,
    addEventListener: (_type: string, listener: (event: MediaQueryListEvent) => void) =>
      listeners.add(listener),
    removeEventListener: (_type: string, listener: (event: MediaQueryListEvent) => void) =>
      listeners.delete(listener),
  }
  return {
    matchMedia: (query) => {
      expect(query).toBe(reducedMotionQuery)
      return list as unknown as MediaQueryList
    },
    set: (reduced) => {
      list.matches = reduced
      for (const listener of listeners) listener({ matches: reduced } as MediaQueryListEvent)
    },
    listeners: () => listeners.size,
  }
}

describe('the blink rate of the cursor of the editor (IDE-176)', () => {
  it('blinks as CodeMirror does by default, and not at all under "reduce motion"', () => {
    expect(cursorBlinkRate(false)).toBe(1200)
    expect(cursorBlinkRate(true)).toBe(0)
  })
})

describe('following the setting "reduce motion" (IDE-164)', () => {
  it.each([true, false])('tells the setting that holds now (%s)', (initial) => {
    const media = fakeMedia(initial)
    const seen: boolean[] = []
    followReducedMotion((reduced) => seen.push(reduced), media.matchMedia)
    expect(seen).toEqual([initial])
  })

  it('tells each change, and nothing after it is stopped', () => {
    const media = fakeMedia(false)
    const seen: boolean[] = []
    const stop = followReducedMotion((reduced) => seen.push(reduced), media.matchMedia)
    media.set(true)
    media.set(false)
    expect(seen).toEqual([false, true, false])
    stop()
    expect(media.listeners()).toBe(0)
    media.set(true)
    expect(seen).toEqual([false, true, false])
  })
})
