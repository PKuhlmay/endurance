import type { AppUsage } from '../../../shared/usage'

/** One sample, as the charts need it. Memory in bytes, CPU in percent of one core. */
export interface HistoryPoint {
  /** Milliseconds since the epoch, taken when the sample arrived. */
  at: number
  main: number
  electron: number
  programs: number
  total: number
  cpu: number
}

export const historyWindowMs = 10 * 60 * 1000
/** A pause longer than this (the window was hidden) is a break in the line, not a slope. */
export const historyGapMs = 7000

export function pointOf(usage: AppUsage, at: number): HistoryPoint {
  return {
    at,
    main: usage.main.memoryBytes,
    electron: usage.electron.memoryBytes,
    programs: usage.programs.memoryBytes,
    total: usage.total.memoryBytes,
    cpu: usage.total.cpuPercent,
  }
}

/**
 * The points plus a new one, without those that are older than the window before it. The result
 * is a new list: the store swaps it in, so that nothing has to watch a list of 300 entries.
 */
export function appendPoint(
  points: readonly HistoryPoint[],
  point: HistoryPoint,
  windowMs = historyWindowMs,
): HistoryPoint[] {
  const oldest = point.at - windowMs
  const first = points.findIndex((entry) => entry.at >= oldest)
  return [...(first < 0 ? [] : points.slice(first)), point]
}
