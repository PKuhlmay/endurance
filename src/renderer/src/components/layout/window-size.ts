export interface Size {
  width: number
  height: number
}

/** How far an arrow key moves the bottom right corner of a window; Shift takes the large step. */
export const smallStep = 16
export const largeStep = 80

/**
 * The size of a window after an arrow key (IDE-170), for those who cannot drag its corner: right
 * and down make it larger, left and up smaller, as moving the corner does. Never past `min` and
 * `max`. Null for a key that does not resize, and for one that would change nothing.
 */
export function resizedBy(
  key: string,
  shift: boolean,
  size: Size,
  limits: { min: Size; max: Size },
): Size | null {
  const step = shift ? largeStep : smallStep
  const changes: Readonly<Record<string, Size>> = {
    ArrowRight: { width: step, height: 0 },
    ArrowLeft: { width: -step, height: 0 },
    ArrowDown: { width: 0, height: step },
    ArrowUp: { width: 0, height: -step },
  }
  const change = changes[key]
  if (change === undefined) return null
  const clamp = (value: number, min: number, max: number): number => Math.min(Math.max(value, min), max)
  const next = {
    width: clamp(size.width + change.width, limits.min.width, limits.max.width),
    height: clamp(size.height + change.height, limits.min.height, limits.max.height),
  }
  return next.width === size.width && next.height === size.height ? null : next
}
