import { describe, expect, it, vi } from 'vitest'
import { singleFlight } from '../../src/renderer/src/stores/single-flight'

/** A call that is answered when the test says so. */
function pending() {
  let answer: (value: boolean) => void = () => {}
  const start = vi.fn(() => new Promise<boolean>((resolve) => (answer = resolve)))
  return { start, answer: (value: boolean) => answer(value) }
}

describe('a call that is asked again while it is under way', () => {
  it('starts once, and answers everybody with the same answer', async () => {
    const once = singleFlight<string, boolean>()
    const call = pending()

    const first = once('a', call.start)
    const second = once('a', call.start)
    call.answer(true)

    expect(call.start).toHaveBeenCalledTimes(1)
    expect(second).toBe(first)
    expect(await first).toBe(true)
  })

  it('starts anew once the answer is there, also if it was no', async () => {
    const once = singleFlight<string, boolean>()
    const call = pending()
    const first = once('a', call.start)
    call.answer(false)
    await first

    const again = once('a', call.start)
    call.answer(true)

    expect(call.start).toHaveBeenCalledTimes(2)
    expect(await again).toBe(true)
  })

  it('starts anew after a failure, which every asker gets', async () => {
    const once = singleFlight<string, boolean>()
    const failing = vi.fn(() => Promise.reject(new Error('no')))
    const first = once('a', failing)
    const second = once('a', failing)

    await expect(first).rejects.toThrow('no')
    await expect(second).rejects.toThrow('no')
    expect(failing).toHaveBeenCalledTimes(1)

    const ok = pending()
    const again = once('a', ok.start)
    ok.answer(true)
    expect(await again).toBe(true)
  })

  it('keeps what is asked under another key apart', async () => {
    const once = singleFlight<string, boolean>()
    const a = pending()
    const b = pending()

    const first = once('a', a.start)
    const second = once('b', b.start)
    b.answer(false)
    a.answer(true)

    expect(await first).toBe(true)
    expect(await second).toBe(false)
  })
})
