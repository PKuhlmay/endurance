import { keysOn, shortcutById, type Keys, type ShortcutId } from '../../shared/shortcuts'
import { currentPlatform, mainKey, otherKey, type Platform } from './platform'
import type { Column } from './stores/layout'

/**
 * The keys that fold a side column away (IDE-175). They are read from the list of keys
 * (`shared/shortcuts.ts`), so that the menu, the overview and this handler cannot differ. A terminal
 * lets them through (`terminal/xterm-display.ts`): on Windows and Linux Ctrl+Shift+letter would
 * go to the program in it otherwise.
 */
const columnOfShortcut: Readonly<Partial<Record<ShortcutId, Column>>> = {
  toggleLeftColumn: 'left',
  toggleRightColumn: 'right',
}

type KeyEvent = Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'altKey' | 'metaKey' | 'shiftKey'>

function matches(event: KeyEvent, keys: Keys, platform: Platform): boolean {
  return (
    event.key.toLowerCase() === keys.key.toLowerCase() &&
    event.shiftKey === (keys.shift === true) &&
    event.altKey === (keys.alt === true) &&
    mainKey(event, platform) === (keys.mod === true) &&
    // Whatever is not the main key stays unpressed, unless the list asks for Control itself.
    (keys.ctrl === true ? event.ctrlKey : keys.mod === true ? !otherKey(event, platform) : true)
  )
}

/** The column that the key event folds or unfolds, or null for any other key. */
export function columnKey(event: KeyEvent, platform: Platform = currentPlatform()): Column | null {
  for (const [id, column] of Object.entries(columnOfShortcut)) {
    const [keys] = keysOn(shortcutById(id as ShortcutId), platform)
    if (column !== undefined && keys !== undefined && matches(event, keys, platform)) return column
  }
  return null
}
