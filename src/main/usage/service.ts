import type { AppUsage } from '../../shared/usage'

export interface UsageService {
  /** Starts sampling, or stops it. Telling it the same thing twice changes nothing. */
  watch(active: boolean): void
  /**
   * Whether the popover with the details is open. Then the numbers come faster and with the
   * footprints; closed, only the one line of the status bar needs them (IDE-181).
   */
  detail(open: boolean): void
  /** Stops for good. */
  dispose(): void
}

export interface UsageServiceOptions {
  /** Reads the usage now; null if that failed. `detailed` is whether the popover is open. */
  sample: (detailed: boolean) => Promise<AppUsage | null>
  publish: (usage: AppUsage) => void
  /** How often to sample while the popover is open. */
  intervalMs: number
  /** How often to sample while it is closed; `intervalMs` if not given. */
  idleIntervalMs?: number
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
  let detailed = false

  function tick(): void {
    if (sampling) return
    sampling = true
    options
      .sample(detailed)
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

  function start(): void {
    // The timer alone must never keep the app alive.
    timer = setInterval(tick, detailed ? options.intervalMs : (options.idleIntervalMs ?? options.intervalMs))
    timer.unref()
  }

  return {
    watch(active) {
      if (!active) return stop()
      if (timer !== null || disposed) return
      start()
      tick()
    },
    detail(open) {
      if (open === detailed) return
      detailed = open
      if (timer === null) return
      // The new pace, and at once what the open popover is waiting for.
      stop()
      start()
      tick()
    },
    dispose() {
      disposed = true
      stop()
    },
  }
}
