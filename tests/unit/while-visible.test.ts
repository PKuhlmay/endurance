import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  everyWhileVisible,
  focusGapMs,
  refreshOnFocus,
} from '../../src/renderer/src/while-visible'

/** A page and a window whose visibility and focus the test flips. */
function stubPage(hidden = false) {
  const listeners = new Map<string, Set<() => void>>()
  const of = (type: string): Set<() => void> => {
    const known = listeners.get(type) ?? new Set()
    listeners.set(type, known)
    return known
  }
  const doc = { hidden }
  vi.stubGlobal('document', doc)
  vi.stubGlobal('window', {
    addEventListener: (type: string, listener: () => void) => of(type).add(listener),
    removeEventListener: (type: string, listener: () => void) => of(type).delete(listener),
  })
  const emit = (type: string): void => {
    for (const listener of [...of(type)]) listener()
  }
  return {
    /** How many listeners of any kind are left. */
    listening: () => [...listeners.values()].reduce((sum, each) => sum + each.size, 0),
    setHidden(value: boolean) {
      doc.hidden = value
      emit('visibilitychange')
    },
    focus: () => emit('focus'),
  }
}

describe('recurring work that follows the visibility of the page (IDE-181)', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('runs every interval while visible and not at all while hidden', () => {
    const page = stubPage()
    const task = vi.fn()
    const stop = everyWhileVisible(task, 1000)

    vi.advanceTimersByTime(3000)
    expect(task).toHaveBeenCalledTimes(3)

    page.setHidden(true)
    task.mockClear()
    vi.advanceTimersByTime(60_000)
    expect(task).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
    stop()
  })

  it('starts its timer again when the page is shown, without running at once', () => {
    const page = stubPage(true)
    const task = vi.fn()
    const stop = everyWhileVisible(task, 1000)
    vi.advanceTimersByTime(5000)
    expect(task).not.toHaveBeenCalled()

    page.setHidden(false)
    page.setHidden(false)
    expect(task).not.toHaveBeenCalled()
    vi.advanceTimersByTime(2000)
    expect(task).toHaveBeenCalledTimes(2)
    stop()
  })

  it('leaves no timer and no listener behind once stopped', () => {
    const page = stubPage()
    const stop = everyWhileVisible(vi.fn(), 1000)
    stop()
    expect(vi.getTimerCount()).toBe(0)
    expect(page.listening()).toBe(0)
  })
})

describe('catching up when the window comes back (IDE-181)', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('runs the tasks one after the other, not at the same time', async () => {
    const page = stubPage()
    const order: string[] = []
    let finishFirst: () => void = () => {}
    const stopFirst = refreshOnFocus(
      () =>
        new Promise<void>((resolve) => {
          order.push('first starts')
          finishFirst = () => {
            order.push('first ends')
            resolve()
          }
        }),
    )
    const stopSecond = refreshOnFocus(() => order.push('second'))

    page.focus()
    await vi.advanceTimersByTimeAsync(10)
    expect(order).toEqual(['first starts'])
    finishFirst()
    await vi.advanceTimersByTimeAsync(10)
    expect(order).toEqual(['first starts', 'first ends', 'second'])
    stopFirst()
    stopSecond()
  })

  it('also runs when a hidden window is shown again, and not when it is hidden', async () => {
    const page = stubPage()
    const task = vi.fn()
    const stop = refreshOnFocus(task)

    page.setHidden(true)
    await vi.advanceTimersByTimeAsync(10)
    expect(task).not.toHaveBeenCalled()
    page.setHidden(false)
    await vi.advanceTimersByTimeAsync(10)
    expect(task).toHaveBeenCalledTimes(1)
    stop()
  })

  it('does not spend its gap on a focus that comes while the window is hidden', async () => {
    const page = stubPage(true)
    const task = vi.fn()
    const stop = refreshOnFocus(task)

    page.focus()
    await vi.advanceTimersByTimeAsync(10)
    expect(task).not.toHaveBeenCalled()

    page.setHidden(false)
    await vi.advanceTimersByTimeAsync(10)
    expect(task).toHaveBeenCalledTimes(1)
    stop()
  })

  it('runs at most once per gap, however often the focus comes and goes', async () => {
    const page = stubPage()
    const task = vi.fn()
    const stop = refreshOnFocus(task)

    page.focus()
    page.focus()
    page.setHidden(true)
    page.setHidden(false)
    await vi.advanceTimersByTimeAsync(10)
    expect(task).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(focusGapMs)
    page.focus()
    await vi.advanceTimersByTimeAsync(10)
    expect(task).toHaveBeenCalledTimes(2)
    stop()
  })

  it('makes up for a short time out of sight once the gap is over', async () => {
    const page = stubPage()
    const task = vi.fn()
    const stop = refreshOnFocus(task)

    page.focus()
    await vi.advanceTimersByTimeAsync(10)
    // What changed in between was put off until the window is shown, so it must not be lost.
    page.setHidden(true)
    page.setHidden(false)
    await vi.advanceTimersByTimeAsync(10)
    expect(task).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(focusGapMs)
    expect(task).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(5 * focusGapMs)
    expect(task).toHaveBeenCalledTimes(2)
    stop()
  })

  it('goes on with the next task when one never answers, and lets go of the window when the last stops', async () => {
    const page = stubPage()
    const later = vi.fn()
    const stopStuck = refreshOnFocus(() => new Promise(() => {}))
    const stopLater = refreshOnFocus(later)

    page.focus()
    await vi.advanceTimersByTimeAsync(6000)
    expect(later).toHaveBeenCalledTimes(1)

    stopStuck()
    stopLater()
    expect(page.listening()).toBe(0)
  })
})
