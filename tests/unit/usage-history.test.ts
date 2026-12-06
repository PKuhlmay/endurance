import { describe, expect, it } from 'vitest'
import { areaPaths, axisMax, linePaths, type ChartScale } from '../../src/renderer/src/usage/chart'
import {
  appendPoint,
  historyWindowMs,
  pointOf,
  type HistoryPoint,
} from '../../src/renderer/src/usage/history'
import type { AppUsage, UsagePart } from '../../src/shared/usage'

const MB = 1024 * 1024
const part = (processes: number, memoryMb: number, cpuPercent: number): UsagePart => ({
  processes,
  memoryBytes: memoryMb * MB,
  cpuPercent,
})
const point = (at: number, patch: Partial<HistoryPoint> = {}): HistoryPoint => ({
  at,
  main: 0,
  electron: 0,
  programs: 0,
  total: 0,
  cpu: 0,
  ...patch,
})

describe('usage domain, history points', () => {
  it('takes the three groups, the total memory and the total CPU from a sample', () => {
    const usage: AppUsage = {
      main: part(1, 100, 1),
      electron: part(3, 300, 4),
      programs: part(2, 50, 7),
      total: part(6, 450, 12),
      processes: [],
      others: part(0, 0, 0),
      memoryBasis: 'footprint',
    }

    expect(pointOf(usage, 5000)).toEqual({
      at: 5000,
      main: 100 * MB,
      electron: 300 * MB,
      programs: 50 * MB,
      total: 450 * MB,
      cpu: 12,
    })
  })

  it('adds a point and drops those that are older than the window before it', () => {
    const first = point(0)
    const second = point(2000)
    const third = point(historyWindowMs + 1000)
    const points = [first, second]

    const next = appendPoint(points, third)

    expect(next).toEqual([second, third])
    // The list that was passed in is not changed: the store replaces it.
    expect(points).toEqual([first, second])
    expect(appendPoint([first], point(historyWindowMs))).toEqual([first, point(historyWindowMs)])
  })

  it('holds the samples of ten minutes, one every two seconds', () => {
    let points: HistoryPoint[] = []
    for (let at = 0; at <= 2 * historyWindowMs; at += 2000) points = appendPoint(points, point(at))

    expect(points).toHaveLength(historyWindowMs / 2000 + 1)
    expect(points[0]?.at).toBe(historyWindowMs)
  })
})

describe('usage domain, chart', () => {
  const scale: ChartScale = {
    max: 100,
    box: { width: 100, height: 50 },
    windowMs: 100_000,
    endAt: 100_000,
    gapMs: 7000,
  }

  it('takes the largest value of the window, but never less than the floor', () => {
    expect(axisMax([1, 5, 3], 10)).toBe(10)
    expect(axisMax([50, 200, 3], 10)).toBe(200)
    expect(axisMax([], 10)).toBe(10)
  })

  it('draws time to the right and the value upwards, the window ending at the right edge', () => {
    const points = [
      point(90_000, { cpu: 0 }),
      point(92_000, { cpu: 50 }),
      point(94_000, { cpu: 100 }),
    ]

    expect(linePaths(points, (entry) => entry.cpu, scale)).toEqual(['M90 50L92 25L94 0'])
  })

  it('starts a new line after a pause, and draws nothing for a point on its own', () => {
    const points = [
      point(70_000, { cpu: 100 }),
      point(80_000, { cpu: 100 }),
      point(82_000, { cpu: 100 }),
      point(95_000, { cpu: 100 }),
      point(97_000, { cpu: 100 }),
    ]

    expect(linePaths(points, (entry) => entry.cpu, scale)).toEqual([
      'M80 0L82 0',
      'M95 0L97 0',
    ])
  })

  it('fills the band between two values, forward along the upper edge and back along the lower', () => {
    const points = [
      point(90_000, { main: 0, electron: 50 }),
      point(92_000, { main: 0, electron: 100 }),
    ]

    expect(
      areaPaths(
        points,
        (entry) => entry.main,
        (entry) => entry.main + entry.electron,
        scale,
      ),
    ).toEqual(['M90 25L92 0L92 50L90 50Z'])
  })

  it('rounds the coordinates to a tenth', () => {
    const points = [point(0, { cpu: 1 }), point(1000, { cpu: 2 })]
    const wide: ChartScale = { ...scale, endAt: 100_000, windowMs: 100_000, max: 3 }

    // 1000 ms of 100 000 over 100 units is 1 unit; y = 50 - 50 / 3 = 33.333…
    expect(linePaths(points, (entry) => entry.cpu, wide)).toEqual(['M0 33.3L1 16.7'])
  })
})
