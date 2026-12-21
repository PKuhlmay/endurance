import {
  ariaKeyShortcuts,
  keysOn,
  shortcutById,
  type Keys,
  type KeySequence,
  type ShortcutId,
} from '../../shared/shortcuts'
import { t } from './i18n'

/** The platform of the UI. Read at the time of use, so that a test can set it before. */
export type Platform = string

export function currentPlatform(): Platform {
  const bridge = (globalThis as { endurance?: { app?: { platform?: Platform } } }).endurance
  return bridge?.app?.platform ?? 'darwin'
}

type Modifiers = Pick<KeyboardEvent, 'metaKey' | 'ctrlKey'>

/** The main key of a shortcut: ⌘ on a Mac, Strg elsewhere. */
export function mainKey(event: Modifiers, platform: Platform = currentPlatform()): boolean {
  return platform === 'darwin' ? event.metaKey : event.ctrlKey
}

/** The main key as `KeyboardEvent.key` and `aria-keyshortcuts` name it. */
export function mainKeyName(platform: Platform = currentPlatform()): 'Meta' | 'Control' {
  return platform === 'darwin' ? 'Meta' : 'Control'
}

/** The modifier that is not the main key. Shortcuts leave it unpressed. */
export function otherKey(event: Modifiers, platform: Platform = currentPlatform()): boolean {
  return platform === 'darwin' ? event.ctrlKey : event.metaKey
}

/** Modifier symbols of a Mac, then the key after them, if there is one: "⇧⌘F", "⌘⌫", "⌘-Klick". */
const macShortcut = /([⌃⌥⇧⌘]+)(⌫|[^\s\-–,.;:)]|)/g

/** A shortcut as written on a Mac, ⌘⇧P, in the words of the platform: Strg+Umschalt+P. */
export function shortcutLabel(text: string, platform: Platform = currentPlatform()): string {
  if (platform === 'darwin') return text
  return text.replace(macShortcut, (_match, modifiers: string, key: string) => {
    const names = [
      /[⌃⌘]/.test(modifiers) ? t('common.key.ctrl') : '',
      modifiers.includes('⌥') ? t('common.key.alt') : '',
      modifiers.includes('⇧') ? t('common.key.shift') : '',
    ].filter((name) => name !== '')
    return [...names, ...(key === '' ? [] : [key === '⌫' ? t('common.key.backspace') : key])].join('+')
  })
}

/** The name of a key that is not a letter or a number; the same words as in the menu of the system. */
function keyName(key: string, platform: Platform): string {
  const mac = platform === 'darwin'
  switch (key) {
    case 'Backspace':
      return mac ? '⌫' : t('common.key.backspace')
    case 'Delete':
      return mac ? '⌦' : t('common.key.delete')
    case 'Enter':
      return mac ? '↩' : t('keyboard.key.enter')
    case 'Escape':
      return t('keyboard.key.escape')
    case 'Tab':
      return t('keyboard.key.tab')
    case 'PageUp':
      return t('keyboard.key.pageUp')
    case 'PageDown':
      return t('keyboard.key.pageDown')
    case 'ArrowLeft':
      return '←'
    default:
      return key
  }
}

/** The keys as written on the platform: ⇧⌘F on a Mac, Strg+Umschalt+F elsewhere (IDE-170). */
function keysText(keys: Keys, platform: Platform): string {
  const name = keyName(keys.key, platform)
  if (platform === 'darwin') {
    return `${keys.ctrl ? '⌃' : ''}${keys.alt ? '⌥' : ''}${keys.shift ? '⇧' : ''}${keys.mod ? '⌘' : ''}${name}`
  }
  return [
    ...(keys.mod || keys.ctrl ? [t('common.key.ctrl')] : []),
    ...(keys.alt ? [t('common.key.alt')] : []),
    ...(keys.shift ? [t('common.key.shift')] : []),
    name,
  ].join('+')
}

/** Keys pressed one after the other are written with "dann" between them: "Esc, dann Tab". */
export function keysLabel(sequence: KeySequence, platform: Platform = currentPlatform()): string {
  return sequence.map((keys) => keysText(keys, platform)).join(`, ${t('keyboard.key.then')} `)
}

/** The keys of a function of the list `shared/shortcuts.ts`, as the platform writes them. */
export function shortcutKeys(id: ShortcutId, platform: Platform = currentPlatform()): string {
  return keysLabel(keysOn(shortcutById(id), platform), platform)
}

/** The value of `aria-keyshortcuts` for a function of the list; `undefined` if it has no single key. */
export function shortcutAria(id: ShortcutId, platform: Platform = currentPlatform()): string | undefined {
  return ariaKeyShortcuts(keysOn(shortcutById(id), platform), platform)
}

/** What the system calls the program that shows folders: "Im Finder zeigen". */
export function fileManagerName(platform: Platform = currentPlatform()): string {
  return platform === 'darwin' ? 'Finder' : platform === 'win32' ? 'Explorer' : t('common.fileManager.other')
}

/** What the system calls the place for secrets, as it is said after "im": "im Schlüsselbund". */
export function secretStoreWord(platform: Platform = currentPlatform()): string {
  if (platform === 'darwin') return t('common.secretStore.darwin')
  return platform === 'win32' ? t('common.secretStore.win32') : t('common.secretStore.other')
}

/** The same with whose it is: "im Schlüsselbund dieses Macs". */
export function secretStoreName(platform: Platform = currentPlatform()): string {
  const owner =
    platform === 'darwin'
      ? t('common.secretStore.ownerDarwin')
      : platform === 'win32'
        ? t('common.secretStore.ownerWin32')
        : t('common.secretStore.ownerOther')
  return t('common.secretStore.named', { store: secretStoreWord(platform), owner })
}

/** The name of the system, as in "was macOS als Speicher der App zählt". */
export function systemName(platform: Platform = currentPlatform()): string {
  return platform === 'darwin' ? 'macOS' : platform === 'win32' ? 'Windows' : 'Linux'
}
