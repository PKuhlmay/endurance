import { nextTick } from 'vue'

/**
 * Puts the focus on `target` once the page has been updated, if it has fallen to the page by then.
 * It falls there when the element that had it is removed or disabled; the next Tab would start at
 * the top of the window (WCAG 2.4.3). Call it in the action that causes this. `target` is asked
 * after the update, so it may name an element that only exists then.
 */
export function keepFocus(target: () => HTMLElement | null): void {
  void nextTick(() => {
    const active = document.activeElement
    // An element that has just become inert still has the focus until the next frame.
    const fallen =
      active === null ||
      active === document.body ||
      !active.isConnected ||
      active.closest('[inert]') !== null
    if (fallen) target()?.focus()
  })
}
