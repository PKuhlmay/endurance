import type { AppUsage } from '../../shared/usage'

export interface UsageService {
  /** Starts sampling, or stops it. Telling it the same thing twice changes nothing. */
  watch(active: boolean): void
  /** Stops for good. */
  dispose(): void
}

export interface UsageServiceOptions {
  /** Reads the usage now; null if that failed. */
  sample: () => Promise<AppUsage | null>
  publish: (usage: AppUsage) => void
  intervalMs: number
}

/**
 * One timer, and only while somebody looks: it samples at once when watching starts, then every
 * interval. A sample that is still running is not joined by another, and one that finishes after
 * watching has stopped is dropped.
 */
export function createUsageService(options: UsageServiceOptions): UsageService {
  let timer: NodeJS.Timeout | null = null
  let sampling = false
  let disposed = false

  function tick(): void {
    if (sampling) return
    sampling = true
    options
      .sample()
      .then((usage) => {
        if (usage !== null && timer !== null) options.publish(usage)
      })
      .catch((error: unknown) => console.error('[usage]', error))
      .finally(() => {
        sampling = false
      })
  }

  function stop(): void {
    if (timer !== null) clearInterval(timer)
    timer = null
  }

  return {
    watch(active) {
      if (!active) return stop()
      if (timer !== null || disposed) return
      // The timer alone must never keep the app alive.
      timer = setInterval(tick, options.intervalMs)
      timer.unref()
      tick()
    },
    dispose() {
      disposed = true
      stop()
    },
  }
}
