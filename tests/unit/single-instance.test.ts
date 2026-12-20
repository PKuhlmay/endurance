import { describe, expect, it, vi } from 'vitest'
import { bringToFront, claimDataFolder } from '../../src/main/single-instance'

describe('one instance per data folder (IDE-142)', () => {
  const appWith = (lock: boolean) => ({
    requestSingleInstanceLock: vi.fn(() => lock),
    exit: vi.fn(),
    on: vi.fn(),
  })

  it('goes on for the first start, and listens for a second one', () => {
    const app = appWith(true)
    const front = vi.fn()

    expect(claimDataFolder(app as never, front)).toBe(true)

    expect(app.exit).not.toHaveBeenCalled()
    expect(app.on).toHaveBeenCalledExactlyOnceWith('second-instance', front)
  })

  it('ends a second start on the same folder at once, without a window of its own', () => {
    const app = appWith(false)

    expect(claimDataFolder(app as never, vi.fn())).toBe(false)

    expect(app.exit).toHaveBeenCalledExactlyOnceWith(0)
    expect(app.on).not.toHaveBeenCalled()
  })

  describe('bringing the first window to the front', () => {
    const windowWith = (minimized: boolean, destroyed = false) => ({
      isDestroyed: () => destroyed,
      isMinimized: () => minimized,
      restore: vi.fn(),
      show: vi.fn(),
      focus: vi.fn(),
    })

    it('shows and focuses it', () => {
      const window = windowWith(false)
      bringToFront(window)

      expect(window.restore).not.toHaveBeenCalled()
      expect(window.show).toHaveBeenCalledOnce()
      expect(window.focus).toHaveBeenCalledOnce()
    })

    it('restores a minimized window first', () => {
      const window = windowWith(true)
      bringToFront(window)

      expect(window.restore).toHaveBeenCalledOnce()
      expect(window.focus).toHaveBeenCalledOnce()
    })

    it('does nothing without a window, or with one that is gone', () => {
      const gone = windowWith(false, true)
      expect(() => bringToFront(null)).not.toThrow()
      bringToFront(gone)
      expect(gone.show).not.toHaveBeenCalled()
    })
  })
})
