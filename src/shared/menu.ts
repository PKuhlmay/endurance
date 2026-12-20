import { shortcuts, type ShortcutId } from './shortcuts'

/** Interface of the "menu" domain: what the application menu asks the page to do (IDE-170). */
export const menuChannels = {
  /** Event: a menu item was chosen; the payload is a `MenuCommand`. */
  command: 'menu:command',
} as const

/**
 * What a menu item asks of the page: the function of a key (`shortcuts.ts`), which the page does
 * as if the key had been pressed where the focus is, or a command that has no key.
 */
export type MenuCommand = ShortcutId | 'keyboardOverview'

const commands: ReadonlySet<string> = new Set([...shortcuts.map((shortcut) => shortcut.id), 'keyboardOverview'])

export const isMenuCommand = (value: unknown): value is MenuCommand =>
  typeof value === 'string' && commands.has(value)

export interface MenuApi {
  /** Called when a menu item that the page has to carry out is chosen. Returns the way to unsubscribe. */
  onCommand(listener: (command: MenuCommand) => void): () => void
}
