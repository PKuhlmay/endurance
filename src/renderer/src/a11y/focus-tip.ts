/**
 * The text that the tooltip of the keyboard shows for an element (IDE-176): its `title`, which
 * the browser shows to the mouse only. Null where there is nothing to add: no title, or one that
 * says what the element already shows in full.
 */
export function tipTextOf(element: HTMLElement): string | null {
  const title = element.getAttribute('title')?.trim() ?? ''
  if (title === '') return null
  const shown = element.textContent?.replace(/\s+/g, ' ').trim() ?? ''
  const cutOff = element.scrollWidth > element.clientWidth
  return shown === title && !cutOff ? null : title
}

/** Where the tooltip goes: below the element, or above it where the window ends. */
export interface TipPlace {
  left: number
  top?: number
  bottom?: number
}

const gap = 6
const room = 40
const edge = 8

export function placeTip(box: DOMRect, window: { width: number; height: number }): TipPlace {
  const left = Math.max(edge, Math.min(box.left, window.width - edge - 120))
  return box.bottom + room > window.height
    ? { left, bottom: window.height - box.top + gap }
    : { left, top: box.bottom + gap }
}
