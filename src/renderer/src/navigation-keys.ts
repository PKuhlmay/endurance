/**
 * The keys that move the focus around the window without a mouse (IDE-167). They are the same on
 * every platform, so that a terminal, which keeps most keys for its program, can let exactly
 * these through (`terminal/xterm-display.ts`).
 *
 * - F6 / Shift+F6: the next / previous area of the window.
 * - Ctrl+Tab / Ctrl+Shift+Tab: the next / previous file tab of the project in front.
 * - Ctrl+PageDown / Ctrl+PageUp: the next / previous project tab.
 * - F9: opens the last path to an HTML file in a terminal (IDE-170). A terminal keeps all letters
 *   for its program, so the way to the pages that Claude makes needs a key it lets through.
 *
 * Ctrl is the Control key also on a Mac: ⌘ keeps its places there, and no shortcut of the app
 * (⌘P, ⇧⌘F, ⇧⌘B, ⌘S, ⌘W, ⌘R) uses these. The list of all keys is `shared/shortcuts.ts`.
 */
export type NavigationKey =
  | 'next-area'
  | 'previous-area'
  | 'next-file-tab'
  | 'previous-file-tab'
  | 'next-project'
  | 'previous-project'
  | 'open-html-path'

type KeyEvent = Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'altKey' | 'metaKey' | 'shiftKey'>

export function navigationKey(event: KeyEvent): NavigationKey | null {
  const { key, ctrlKey, altKey, metaKey, shiftKey } = event
  if (altKey || metaKey) return null
  if (key === 'F6') return ctrlKey ? null : shiftKey ? 'previous-area' : 'next-area'
  if (key === 'F9') return ctrlKey || shiftKey ? null : 'open-html-path'
  if (!ctrlKey) return null
  if (key === 'Tab') return shiftKey ? 'previous-file-tab' : 'next-file-tab'
  if (shiftKey) return null
  if (key === 'PageDown') return 'next-project'
  return key === 'PageUp' ? 'previous-project' : null
}

/** The neighbour of `current` in `order`, going round. The first one if `current` is not in it. */
export function stepAround<T>(order: readonly T[], current: T | null, direction: 1 | -1): T | null {
  if (order.length === 0) return null
  const index = current === null ? -1 : order.indexOf(current)
  if (index === -1) return order[direction === 1 ? 0 : order.length - 1] ?? null
  return order[(index + direction + order.length) % order.length] ?? null
}
