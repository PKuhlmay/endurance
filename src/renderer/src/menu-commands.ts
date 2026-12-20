import { ref } from 'vue'
import { isMenuCommand, type MenuApi, type MenuCommand } from '../../shared/menu'
import { keysOn, shortcutById, type Keys } from '../../shared/shortcuts'
import { announce } from './a11y/announcer'
import { changeFont, isFontCommand } from './font-commands'
import { t } from './i18n'
import { currentPlatform, type Platform } from './platform'
import { useFontsStore } from './stores/fonts'

/**
 * What a chosen menu item does in the page (IDE-170). The function of a key is done the way the
 * key does it: the same key event goes to the element that has the focus, so the menu and the key
 * cannot differ, and each handler keeps the context it works with (the editor in front, the
 * list that has the focus, a dialog that lies over the window). Nobody handles it where the
 * function does not apply, and the page then says so.
 */

/** Whether the keyboard overview is open. */
export const keyboardOverviewOpen = ref(false)

/** `KeyboardEvent.keyCode` of the keys that the list names; CodeMirror reads it for some chords. */
function keyCodeOf(key: string): number {
  const named: Readonly<Record<string, number>> = {
    Backspace: 8,
    Tab: 9,
    Enter: 13,
    Escape: 27,
    PageUp: 33,
    PageDown: 34,
    ArrowLeft: 37,
  }
  const fKey = /^F(\d{1,2})$/.exec(key)
  if (fKey?.[1] !== undefined) return 111 + Number(fKey[1])
  return named[key] ?? key.toUpperCase().charCodeAt(0)
}

/** The event of a key press, as the keyboard of the platform would make it. */
export function keyEventInit(keys: Keys, platform: Platform): KeyboardEventInit {
  const mac = platform === 'darwin'
  return {
    key: keys.key.length === 1 ? (keys.shift ? keys.key.toUpperCase() : keys.key.toLowerCase()) : keys.key,
    keyCode: keyCodeOf(keys.key),
    metaKey: keys.mod === true && mac,
    ctrlKey: keys.ctrl === true || (keys.mod === true && !mac),
    altKey: keys.alt === true,
    shiftKey: keys.shift === true,
    bubbles: true,
    cancelable: true,
    composed: true,
  }
}

/**
 * Where the key goes: the element with the focus, but not into a terminal, which would hand
 * Ctrl+S on to the shell. The window handlers see it from the page's body just the same.
 */
function targetOfKey(): Element {
  const focused = document.activeElement
  return focused && !focused.closest('.xterm') ? focused : document.body
}

export function runMenuCommand(command: MenuCommand, platform: Platform = currentPlatform()): void {
  if (command === 'keyboardOverview') {
    keyboardOverviewOpen.value = true
    return
  }
  if (isFontCommand(command)) {
    // No key to press: the item does it, on what has the focus (IDE-175).
    const { target, size } = changeFont(command, document.activeElement, useFontsStore())
    announce(t(`keyboard.font.${target}`, { size }))
    return
  }
  const [keys] = keysOn(shortcutById(command), platform)
  if (keys === undefined) return
  const event = new KeyboardEvent('keydown', keyEventInit(keys, platform))
  targetOfKey().dispatchEvent(event)
  // A handler that does the function calls `preventDefault`; if nobody did, nothing happened.
  if (!event.defaultPrevented) {
    announce(t('keyboard.command.unavailable', { name: t(`keyboard.shortcut.${command}`) }))
  }
}

/** Does what the menu asks, from now on. Returns the way to stop. */
export function listenToMenu(bridge: MenuApi): () => void {
  return bridge.onCommand((command) => {
    if (isMenuCommand(command)) runMenuCommand(command)
  })
}
