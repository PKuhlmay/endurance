import type { HistoryPoint } from './history'

export interface ChartBox {
  width: number
  height: number
}

/** A path of a chart and whose color it has. */
export interface ChartShape {
  d: string
  tone: 'main' | 'electron' | 'programs' | 'cpu'
}

export interface ChartScale {
  /** The value that reaches the top of the chart. */
  max: number
  box: ChartBox
  windowMs: number
  /** The time at the right edge. */
  endAt: number
  /** A pause longer than this ends a line. */
  gapMs: number
}

type Value = (point: HistoryPoint) => number

/** The largest value of the window, but never below `floor`, so that noise does not fill the chart. */
export function axisMax(values: readonly number[], floor: number): number {
  return Math.max(floor, ...values)
}

/** Coordinates to a tenth: the path is text, and a tenth of a pixel is not seen. */
const round = (value: number): string => String(Math.round(value * 10) / 10)

const x = (point: HistoryPoint, scale: ChartScale): number =>
  ((point.at - (scale.endAt - scale.windowMs)) / scale.windowMs) * scale.box.width

const y = (value: number, scale: ChartScale): number =>
  scale.box.height - (value / scale.max) * scale.box.height

const coordinates = (px: number, py: number): string => `${round(px)} ${round(py)}`

/** The points in stretches without a pause. A stretch of one point has nothing to draw. */
function stretches(points: readonly HistoryPoint[], gapMs: number): HistoryPoint[][] {
  const result: HistoryPoint[][] = []
  let current: HistoryPoint[] = []
  for (const point of points) {
    const previous = current.at(-1)
    if (previous !== undefined && point.at - previous.at > gapMs) {
      result.push(current)
      current = []
    }
    current.push(point)
  }
  result.push(current)
  return result.filter((stretch) => stretch.length > 1)
}

/** One path per stretch of points without a pause; a line through each. */
export function linePaths(
  points: readonly HistoryPoint[],
  value: Value,
  scale: ChartScale,
): string[] {
  return stretches(points, scale.gapMs).map((stretch) =>
    stretch
      .map(
        (point, index) =>
          `${index === 0 ? 'M' : 'L'}${coordinates(x(point, scale), y(value(point), scale))}`,
      )
      .join(''),
  )
}

/** One closed path per stretch, between `lower` and `upper` of every point. */
export function areaPaths(
  points: readonly HistoryPoint[],
  lower: Value,
  upper: Value,
  scale: ChartScale,
): string[] {
  return stretches(points, scale.gapMs).map((stretch) => {
    const forward = stretch.map(
      (point, index) =>
        `${index === 0 ? 'M' : 'L'}${coordinates(x(point, scale), y(upper(point), scale))}`,
    )
    const back = stretch
      .toReversed()
      .map((point) => `L${coordinates(x(point, scale), y(lower(point), scale))}`)
    return `${[...forward, ...back].join('')}Z`
  })
}
