import { t } from '../i18n'

/** The zoom of the image view (IDE-91), as plain numbers: 1 is one image pixel per CSS pixel. */

/** What the buttons step through. */
export const zoomSteps: readonly number[] = [
  0.05, 0.1, 0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4, 6, 8, 12, 16,
]
export const minScale = 0.01
export const maxScale = 16

/** Tolerance, so that a scale that is a rounding error away from a step counts as on it. */
const epsilon = 1e-6

export interface Size {
  width: number
  height: number
}

export const clampScale = (scale: number): number => Math.min(maxScale, Math.max(minScale, scale))

/** The scale at which the image fits into the viewport; an image that is smaller stays at 1. */
export function fitScale(image: Size, viewport: Size): number {
  if (image.width <= 0 || image.height <= 0 || viewport.width <= 0 || viewport.height <= 0) {
    return 1
  }
  return clampScale(Math.min(1, viewport.width / image.width, viewport.height / image.height))
}

/** The next level above `scale`; at the top, `scale` itself. */
export const zoomIn = (scale: number): number =>
  zoomSteps.find((step) => step > scale + epsilon) ?? scale

/** The next level below `scale`; at the bottom, `scale` itself. */
export const zoomOut = (scale: number): number =>
  zoomSteps.findLast((step) => step < scale - epsilon) ?? scale

/** Smooth zoom for the wheel and the pinch of a trackpad: a negative `deltaY` zooms in. */
export const scaleByWheel = (scale: number, deltaY: number): number =>
  clampScale(scale * Math.exp(-deltaY / 200))

export const percentOf = (scale: number): string =>
  t('editor.image.percent', { percent: String(Math.round(scale * 100)) })
