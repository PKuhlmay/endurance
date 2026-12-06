/**
 * Whether a modal dialog lies over the workbench. Keys that are listened for on the whole
 * window must not act on what is behind it.
 */
export const isModalOpen = (): boolean => document.querySelector('dialog:modal') !== null

/**
 * Whether a `close` event says that `dialog` is closed now. Chromium reports a closed dialog a
 * moment later; by then the same dialog, or one that took its place, may be open again. The
 * event is old news then.
 */
export const isCloseOf = (
  target: EventTarget | null,
  dialog: (EventTarget & Pick<HTMLDialogElement, 'open'>) | null,
): boolean => dialog !== null && target === dialog && !dialog.open

/** The part of a `DOMRect` that `isOutside` looks at. */
export interface Bounds {
  left: number
  top: number
  right: number
  bottom: number
}

/**
 * Whether the point (`x`, `y`) lies outside `bounds`; the edges belong to it. A dialog is the
 * `target` of a press on its border and on its resize handle just as it is of one on its
 * backdrop, so only the position tells a click outside from a click on the window itself.
 */
export const isOutside = (bounds: Bounds, x: number, y: number): boolean =>
  x < bounds.left || x > bounds.right || y < bounds.top || y > bounds.bottom

/**
 * Whether the innermost dialog around `target` is `dialog`. A key pressed in a dialog that sits
 * inside another one bubbles up to the outer dialog too; the outer one must not act on it.
 */
export const isInnermost = (
  target: EventTarget | null,
  dialog: EventTarget | null,
): boolean =>
  dialog !== null &&
  typeof (target as Partial<Element> | null)?.closest === 'function' &&
  (target as Element).closest('dialog') === dialog
