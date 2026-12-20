import { shortcuts, type ShortcutId } from './shortcuts'

/** Interface of the "menu" domain: what the application menu asks the page to do (IDE-170). */
export const menuChannels = {
  /** Event: a menu item was chosen; the payload is a `MenuCommand`. */
  command: 'menu:command',
  /** One-way: the user pressed the menu key or ⇧F10 in a text field (IDE-196). */
  textMenu: 'menu:text-menu',
} as const

/**
 * Where and for what the page asks for the menu of a text field (Ausschneiden, Kopieren, Einfügen,
 * Alles auswählen). With the mouse, the main process hears of the click itself; a key press it
 * cannot place, so the page says where the caret is. Coordinates are CSS pixels of the page.
 */
export interface TextMenuRequest {
  x: number
  y: number
  /** The focus is in a field that can be changed. */
  editable: boolean
  hasSelection: boolean
}

export const isTextMenuRequest = (value: unknown): value is TextMenuRequest => {
  if (typeof value !== 'object' || value === null) return false
  const { x, y, editable, hasSelection } = value as Record<string, unknown>
  return (
    typeof x === 'number' &&
    Number.isFinite(x) &&
    typeof y === 'number' &&
    Number.isFinite(y) &&
    typeof editable === 'boolean' &&
    typeof hasSelection === 'boolean'
  )
}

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
  /** Opens the menu of a text field at the place of its caret (IDE-196). */
  showTextMenu(request: TextMenuRequest): void
}
