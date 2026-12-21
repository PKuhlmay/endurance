import { mainKey, otherKey, type Platform } from '../platform'

/** What a key means in a tree view; what each means for a row is up to the tree. */
export type TreeKey =
  | 'delete'
  | 'rename'
  | 'menu'
  | 'next'
  | 'previous'
  | 'first'
  | 'last'
  | 'right'
  | 'left'
  | 'enter'
  | 'space'

type TreeKeyEvent = Pick<
  KeyboardEvent,
  'key' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'
>

const keys: Partial<Record<string, TreeKey>> = {
  ArrowDown: 'next',
  ArrowUp: 'previous',
  Home: 'first',
  End: 'last',
  ArrowRight: 'right',
  ArrowLeft: 'left',
  Enter: 'enter',
  ' ': 'space',
}

/**
 * The keys of a tree view (the ARIA authoring practice) and of the lists that act as one: arrows,
 * Home and End move, → and ← open and close, Enter and Space act, Delete deletes, F2 or Shift+F6
 * renames, the menu key or Shift+F10 opens the context menu. `null` for every other key, and for
 * a key with a modifier: everything with the main key (⌘ on a Mac) except delete belongs to the
 * app and its menu.
 */
export function treeKey(event: TreeKeyEvent, platform?: Platform): TreeKey | null {
  if (otherKey(event, platform) || event.altKey) return null
  const { key } = event
  // A bare Backspace deletes nothing: only Delete, and Backspace with the main key (IDE-198).
  const isDelete = key === 'Delete' || (key === 'Backspace' && mainKey(event, platform))
  // Everything else with ⌘ belongs to the app and its menu.
  if (mainKey(event, platform) && !isDelete) return null
  if (isDelete) return 'delete'
  if (key === 'F2' || (key === 'F6' && event.shiftKey)) return 'rename'
  if (key === 'ContextMenu' || (key === 'F10' && event.shiftKey)) return 'menu'
  return keys[key] ?? null
}
