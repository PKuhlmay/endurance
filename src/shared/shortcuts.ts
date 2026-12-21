/**
 * The one list of the keys of the app (IDE-170). The application menu, the keyboard overview of
 * the UI, the `aria-keyshortcuts` of buttons and the page "Tastatur und Barrierefreiheit" in
 * docs/ all read it, so that none of them can name a key that another leaves out. A unit test
 * compares the list with the menu and with the page.
 *
 * Keys are written once, platform-neutral: `mod` is ⌘ on a Mac and Strg elsewhere, `ctrl` is the
 * Control key on every platform. The label of a function is the text `keyboard.shortcut.<id>` of
 * the dictionary, the same in the menu and in the overview.
 */

export interface Keys {
  /** ⌘ on a Mac, Strg elsewhere. */
  mod?: true
  /** The Control key, also on a Mac. */
  ctrl?: true
  alt?: true
  shift?: true
  /** What `KeyboardEvent.key` says for the key without Shift: `S`, `F6`, `Tab`, `PageDown`, `Backspace`, `Enter`, `Escape`. */
  key: string
}

/** One key, or keys pressed one after the other: Escape, then Tab. */
export type KeySequence = readonly Keys[]

/** Where the function is. A key can mean different things in different places: ⇧F6. */
export type ShortcutScope = 'window' | 'editor' | 'diff' | 'changes' | 'files' | 'commit' | 'tabs'

/** The sections of the keyboard overview. */
export type ShortcutGroup = 'general' | 'areas' | 'view' | 'code' | 'git' | 'terminal'

/** The menus that hold functions of the list, in the order of the menu bar. */
export type ShortcutMenu = 'file' | 'edit' | 'view' | 'go' | 'code' | 'git' | 'window'

export interface Shortcut {
  id: string
  group: ShortcutGroup
  scope: ShortcutScope
  /** On a Mac, and where `otherKeys` says nothing else. */
  keys: KeySequence
  /** On Windows and Linux, if the keys differ from the Mac. */
  otherKeys?: KeySequence
  /**
   * A control that has no key of its own and is reached with Tab: the text under this key of the
   * dictionary says how. Then `keys` is empty.
   */
  howto?: 'keyboard.howto.showAllLines' | 'keyboard.howto.fontSize'
  /**
   * The menu that has the function. A function with a key and no menu item has none because it
   * is no command: "Escape, then Tab" is a way of using the editor.
   */
  menu?: ShortcutMenu
  /**
   * The main process does the function (the menu item has a working accelerator and no command
   * goes to the page). Everything else is a key that the page handles with the context of the
   * focus, so the menu only shows the accelerator (`registerAccelerator: false`).
   */
  main?: true
}

export const shortcuts = [
  { id: 'save', group: 'general', scope: 'window', keys: [{ mod: true, key: 'S' }], menu: 'file' },
  { id: 'trashFile', group: 'general', scope: 'files', keys: [{ mod: true, key: 'Backspace' }], menu: 'file' },
  { id: 'closeTab', group: 'general', scope: 'window', keys: [{ mod: true, key: 'W' }], menu: 'file', main: true },
  {
    id: 'closeWindow',
    group: 'general',
    scope: 'window',
    keys: [{ mod: true, shift: true, key: 'W' }],
    menu: 'file',
    main: true,
  },
  { id: 'quickOpen', group: 'general', scope: 'window', keys: [{ mod: true, key: 'P' }], menu: 'go' },
  { id: 'search', group: 'general', scope: 'window', keys: [{ mod: true, shift: true, key: 'F' }], menu: 'go' },
  { id: 'copyPath', group: 'general', scope: 'window', keys: [{ mod: true, shift: true, key: 'C' }], menu: 'edit' },
  { id: 'renameTab', group: 'general', scope: 'tabs', keys: [{ key: 'F2' }], menu: 'window' },
  // On a project tab; Backspace does not close it (IDE-176).
  { id: 'closeProject', group: 'general', scope: 'tabs', keys: [{ key: 'Delete' }] },
  { id: 'reload', group: 'general', scope: 'window', keys: [{ mod: true, key: 'R' }], menu: 'view', main: true },
  {
    id: 'forceReload',
    group: 'general',
    scope: 'window',
    keys: [{ mod: true, shift: true, key: 'R' }],
    menu: 'view',
    main: true,
  },

  { id: 'nextArea', group: 'areas', scope: 'window', keys: [{ key: 'F6' }], menu: 'go' },
  { id: 'previousArea', group: 'areas', scope: 'window', keys: [{ shift: true, key: 'F6' }], menu: 'go' },
  { id: 'nextFileTab', group: 'areas', scope: 'window', keys: [{ ctrl: true, key: 'Tab' }], menu: 'go' },
  {
    id: 'previousFileTab',
    group: 'areas',
    scope: 'window',
    keys: [{ ctrl: true, shift: true, key: 'Tab' }],
    menu: 'go',
  },
  { id: 'nextProject', group: 'areas', scope: 'window', keys: [{ ctrl: true, key: 'PageDown' }], menu: 'go' },
  { id: 'previousProject', group: 'areas', scope: 'window', keys: [{ ctrl: true, key: 'PageUp' }], menu: 'go' },

  // Fold a side column away (IDE-175). Letters, because a symbol key is another one on another
  // layout, and no ⌥ or Ctrl+Alt, which write characters on a German keyboard (AltGr). Not
  // ⇧⌘K, ⇧⌘L, ⇧⌘M, ⇧⌘U, which CodeMirror has for itself.
  {
    id: 'toggleLeftColumn',
    group: 'view',
    scope: 'window',
    keys: [{ mod: true, shift: true, key: 'E' }],
    menu: 'view',
  },
  {
    id: 'toggleRightColumn',
    group: 'view',
    scope: 'window',
    keys: [{ mod: true, shift: true, key: 'J' }],
    menu: 'view',
  },
  // The font size has no key of its own: every symbol key is another one on another layout, and
  // the free letters are taken. The menu does it, for the editor or the terminal, whichever has
  // the focus (IDE-175).
  {
    id: 'fontLarger',
    group: 'view',
    scope: 'window',
    keys: [],
    howto: 'keyboard.howto.fontSize',
    menu: 'view',
  },
  {
    id: 'fontSmaller',
    group: 'view',
    scope: 'window',
    keys: [],
    howto: 'keyboard.howto.fontSize',
    menu: 'view',
  },
  {
    id: 'fontReset',
    group: 'view',
    scope: 'window',
    keys: [],
    howto: 'keyboard.howto.fontSize',
    menu: 'view',
  },

  { id: 'goToDefinition', group: 'code', scope: 'editor', keys: [{ mod: true, key: 'B' }], menu: 'code' },
  {
    id: 'goBack',
    group: 'code',
    scope: 'editor',
    keys: [{ mod: true, alt: true, key: 'ArrowLeft' }],
    otherKeys: [{ alt: true, key: 'ArrowLeft' }],
    menu: 'code',
  },
  { id: 'findUsages', group: 'code', scope: 'editor', keys: [{ alt: true, key: 'F7' }], menu: 'code' },
  { id: 'rename', group: 'code', scope: 'editor', keys: [{ shift: true, key: 'F6' }], menu: 'code' },
  { id: 'cursorInfo', group: 'code', scope: 'editor', keys: [{ key: 'F1' }], menu: 'code' },
  { id: 'nextProblem', group: 'code', scope: 'editor', keys: [{ key: 'F8' }], menu: 'code' },
  { id: 'previousProblem', group: 'code', scope: 'editor', keys: [{ shift: true, key: 'F8' }], menu: 'code' },
  {
    id: 'runScript',
    group: 'code',
    scope: 'editor',
    keys: [{ mod: true, shift: true, key: 'F10' }],
    menu: 'code',
  },
  {
    id: 'blameCommit',
    group: 'code',
    scope: 'editor',
    keys: [{ mod: true, shift: true, key: 'F9' }],
    menu: 'code',
  },
  { id: 'leaveEditor', group: 'code', scope: 'editor', keys: [{ key: 'Escape' }, { key: 'Tab' }] },
  {
    id: 'tabFocusMode',
    group: 'code',
    scope: 'editor',
    keys: [{ alt: true, shift: true, key: 'M' }],
    otherKeys: [{ ctrl: true, key: 'M' }],
  },

  { id: 'branchPicker', group: 'git', scope: 'window', keys: [{ mod: true, shift: true, key: 'B' }], menu: 'git' },
  { id: 'commit', group: 'git', scope: 'commit', keys: [{ mod: true, key: 'Enter' }], menu: 'git' },
  { id: 'discardChange', group: 'git', scope: 'changes', keys: [{ mod: true, key: 'Backspace' }], menu: 'git' },
  { id: 'nextChange', group: 'git', scope: 'diff', keys: [{ key: 'F7' }], menu: 'git' },
  { id: 'previousChange', group: 'git', scope: 'diff', keys: [{ shift: true, key: 'F7' }], menu: 'git' },
  { id: 'showAllLines', group: 'git', scope: 'diff', keys: [], howto: 'keyboard.howto.showAllLines' },

  { id: 'openHtmlPath', group: 'terminal', scope: 'window', keys: [{ key: 'F9' }], menu: 'go' },
] as const satisfies readonly Shortcut[]

export type ShortcutId = (typeof shortcuts)[number]['id']

export interface ListedShortcut extends Shortcut {
  id: ShortcutId
}

/** The list with the type that code that goes through all of it needs. */
export const allShortcuts: readonly ListedShortcut[] = shortcuts

/** The functions that have a menu item. */
export type MenuShortcut = Extract<(typeof shortcuts)[number], { menu: ShortcutMenu }>

const byId: ReadonlyMap<string, Shortcut> = new Map(shortcuts.map((shortcut) => [shortcut.id, shortcut]))

export function shortcutById(id: ShortcutId): Shortcut {
  const found = byId.get(id)
  if (!found) throw new Error(`No shortcut ${id}`)
  return found
}

/** The keys on the platform. `darwin` is a Mac; everything else is Windows or Linux. */
export function keysOn(shortcut: Shortcut, platform: string): KeySequence {
  return platform !== 'darwin' && shortcut.otherKeys ? shortcut.otherKeys : shortcut.keys
}

/** The key of the main key's name in Electron's accelerators. */
const acceleratorKeys: Readonly<Record<string, string>> = { Enter: 'Return', ArrowLeft: 'Left' }

/** An Electron accelerator for a single key, or null for a sequence (a menu cannot show those). */
export function acceleratorOf(sequence: KeySequence): string | null {
  const [keys, ...rest] = sequence
  if (!keys || rest.length > 0) return null
  return [
    ...(keys.ctrl ? ['Ctrl'] : []),
    ...(keys.alt ? ['Alt'] : []),
    ...(keys.shift ? ['Shift'] : []),
    ...(keys.mod ? ['CmdOrCtrl'] : []),
    acceleratorKeys[keys.key] ?? keys.key,
  ].join('+')
}

/** What `aria-keyshortcuts` says for the keys: `Meta+Shift+F`. A sequence has no such value. */
export function ariaKeyShortcuts(sequence: KeySequence, platform: string): string | undefined {
  const [keys, ...rest] = sequence
  if (!keys || rest.length > 0) return undefined
  return [
    ...(keys.mod ? [platform === 'darwin' ? 'Meta' : 'Control'] : []),
    ...(keys.ctrl ? ['Control'] : []),
    ...(keys.alt ? ['Alt'] : []),
    ...(keys.shift ? ['Shift'] : []),
    keys.key,
  ].join('+')
}
