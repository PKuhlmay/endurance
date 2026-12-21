import type { MenuItemConstructorOptions } from 'electron'
import type { BlameMenuState } from '../../shared/git-blame'
import type { Platform } from '../platform'
import { t } from '../i18n'
// The name of the app in the menu and in native questions; `productName` is "Endurance IDE".
import { appName } from '../native-dialog'
import { languageChoices, languageNames, type LanguageChoice } from '../../shared/i18n/choice'
import type { MenuCommand } from '../../shared/menu'
import {
  acceleratorOf,
  keysOn,
  shortcuts,
  type MenuShortcut,
  type ShortcutId,
  type ShortcutMenu,
} from '../../shared/shortcuts'
import type { Appearance } from '../window/appearance'


/** The choices of "Sprache": "system" in the active language, each language in its own. */
const languageLabel = (choice: LanguageChoice): string =>
  choice === 'system' ? t('menu.language.system') : languageNames[choice]

/** The choices of "Erscheinungsbild", in the order of the menu, worded in the active language. */
const appearanceChoices = (): readonly { appearance: Appearance; label: string }[] => [
  { appearance: 'system', label: t('menu.view.appearanceSystem') },
  { appearance: 'light', label: t('menu.view.appearanceLight') },
  { appearance: 'dark', label: t('menu.view.appearanceDark') },
]

/** What the two menu items for updates (IDE-188) do and show. */
export interface UpdateMenu {
  /** Whether the app looks for updates by itself at the start. */
  auto: boolean
  check: () => void
  setAuto: (on: boolean) => void
}

/** The ids that the items of the main process had before the list of keys, which tests use. */
const itemIds: Partial<Record<ShortcutId, string>> = {
  closeTab: 'close-file-tab',
  closeWindow: 'close-window',
  reload: 'reload',
  forceReload: 'force-reload',
}

/**
 * The application menu (IDE-170). Every function that has a key (`shared/shortcuts.ts`) is an
 * item with its accelerator, worded in the active language like all others, also those that use
 * a role. Most of them only ask the page (`command`), which does what the key does where the
 * focus is. The page has those keys with the context of the focus (the editor, a terminal), so
 * the menu shows the accelerator and does not register it (`registerAccelerator: false`). A Mac
 * does not know that option: there the menu gets a key that the page did not use, and the item
 * asks the page, which then says that the function does not apply. ⌘W closes the tab the user is
 * in and not the window (that is ⇧⌘W), and reloading goes through the app, because it ends the
 * terminals and the app asks first if something runs in them. "Darstellung" also holds the choice between light and
 * dark and the choice of the language. The two items for updates are in the application menu of
 * a Mac, and in "Hilfe" elsewhere, which on every platform has the keyboard overview. Only a Mac
 * has the application menu, with the name of the app; elsewhere "Datei" (a Mac says "Ablage",
 * IDE-196) ends with the entry to
 * quit it.
 */
export function applicationMenuTemplate(
  closeTab: () => void,
  reload: (ignoreCache: boolean) => void,
  appearance: { current: Appearance; choose: (appearance: Appearance) => void },
  blame: { state: BlameMenuState; toggle: () => void } = {
    state: { available: false, shown: false },
    toggle: () => {},
  },
  platform: Platform = 'darwin',
  updates: UpdateMenu = { auto: true, check: () => {}, setAuto: () => {} },
  language: { current: LanguageChoice; choose: (choice: LanguageChoice) => void } = {
    current: 'system',
    choose: () => {},
  },
  screenReader:{ on: boolean; choose: (on: boolean) => void } = {
    on: false,
    choose: () => {},
  },
  // The developer tools are for building the app; the packaged one has none (IDE-142).
  developerTools = true,
  // What the page is asked to do: the function of a key, or the keyboard overview.
  command: (command: MenuCommand) => void = () => {},
): MenuItemConstructorOptions[] {
  const mac = platform === 'darwin'

  function shortcutItem(shortcut: MenuShortcut): MenuItemConstructorOptions {
    const accelerator = acceleratorOf(keysOn(shortcut, platform))
    const item: MenuItemConstructorOptions = {
      id: itemIds[shortcut.id] ?? `shortcut-${shortcut.id}`,
      label: t(`keyboard.shortcut.${shortcut.id}`),
      ...(accelerator === null ? {} : { accelerator }),
    }
    if (shortcut.id === 'closeWindow') return { ...item, role: 'close' }
    if (shortcut.id === 'closeTab') return { ...item, click: closeTab }
    if (shortcut.id === 'reload') return { ...item, click: () => reload(false) }
    if (shortcut.id === 'forceReload') return { ...item, click: () => reload(true) }
    return { ...item, registerAccelerator: false, click: () => command(shortcut.id) }
  }

  /** The items of the list for one menu, in the order of the list; `only` picks some of them. */
  const itemsOf = (menu: ShortcutMenu, only?: readonly ShortcutId[]): MenuItemConstructorOptions[] =>
    shortcuts
      .filter((shortcut): shortcut is MenuShortcut => 'menu' in shortcut && shortcut.menu === menu)
      .filter((shortcut) => only === undefined || only.includes(shortcut.id))
      .map(shortcutItem)

  /** The items of a menu, with a separator wherever the group of the keys changes. */
  const groupedItemsOf = (menu: ShortcutMenu): MenuItemConstructorOptions[] => {
    const entries = shortcuts.filter(
      (shortcut): shortcut is MenuShortcut => 'menu' in shortcut && shortcut.menu === menu,
    )
    return entries.flatMap((shortcut, index) => [
      ...(index > 0 && entries[index - 1]?.group !== shortcut.group
        ? [{ type: 'separator' as const }]
        : []),
      shortcutItem(shortcut),
    ])
  }

  const updateItems: MenuItemConstructorOptions[] = [
    { id: 'check-for-updates', label: t('menu.update.check'), click: updates.check },
    {
      id: 'auto-update',
      label: t('menu.update.auto'),
      type: 'checkbox',
      checked: updates.auto,
      click: (item) => updates.setAuto(item.checked),
    },
  ]
  const overviewItem: MenuItemConstructorOptions = {
    id: 'keyboard-overview',
    label: t('menu.help.keyboard'),
    click: () => command('keyboardOverview'),
  }
  return [
    // Electron's `appMenu` role, written out to put the update items after "Über Endurance".
    ...(mac
      ? [
          {
            label: appName,
            submenu: [
              { role: 'about' as const, label: t('menu.app.about', { name: appName }) },
              ...updateItems,
              { type: 'separator' as const },
              { role: 'services' as const, label: t('menu.app.services') },
              { type: 'separator' as const },
              { role: 'hide' as const, label: t('menu.app.hide', { name: appName }) },
              { role: 'hideOthers' as const, label: t('menu.app.hideOthers') },
              { role: 'unhide' as const, label: t('menu.app.unhide') },
              { type: 'separator' as const },
              { role: 'quit' as const, label: t('menu.app.quit', { name: appName }) },
            ],
          },
        ]
      : []),
    {
      label: mac ? t('menu.file.title') : t('menu.file.titleOther'),
      submenu: [
        ...itemsOf('file', ['save', 'trashFile']),
        { type: 'separator' },
        ...itemsOf('file', ['closeTab', 'closeWindow']),
        ...(mac
          ? []
          : [{ type: 'separator' as const }, { role: 'quit' as const, label: t('menu.file.quit') }]),
      ],
    },
    {
      role: 'editMenu',
      label: t('menu.edit.title'),
      submenu: [
        { role: 'undo', label: t('menu.edit.undo') },
        { role: 'redo', label: t('menu.edit.redo') },
        { type: 'separator' },
        { role: 'cut', label: t('menu.edit.cut') },
        { role: 'copy', label: t('menu.edit.copy') },
        { role: 'paste', label: t('menu.edit.paste') },
        { role: 'selectAll', label: t('menu.edit.selectAll') },
        { type: 'separator' },
        ...itemsOf('edit'),
      ],
    },
    {
      label: t('menu.view.title'),
      submenu: [
        {
          label: t('menu.view.appearance'),
          submenu: appearanceChoices().map(({ appearance: choice, label }) => ({
            id: `appearance-${choice}`,
            label,
            type: 'radio' as const,
            checked: appearance.current === choice,
            click: () => appearance.choose(choice),
          })),
        },
        {
          label: t('menu.language.title'),
          submenu: languageChoices.map((choice) => ({
            id: `language-${choice}`,
            label: languageLabel(choice),
            type: 'radio' as const,
            checked: language.current === choice,
            click: () => language.choose(choice),
          })),
        },
        {
          id: 'toggle-blame',
          label: blame.state.shown ? t('menu.view.blameHide') : t('menu.view.blameShow'),
          // The column can always be hidden again, also where it could not be shown anew.
          enabled: blame.state.available || blame.state.shown,
          click: blame.toggle,
        },
        {
          id: 'screen-reader',
          label: t('menu.view.screenReader'),
          type: 'checkbox',
          checked: screenReader.on,
          click: (item) => screenReader.choose(item.checked),
        },
        { type: 'separator' },
        // The side columns and the font size (IDE-175).
        ...itemsOf('view', ['toggleLeftColumn', 'toggleRightColumn']),
        { type: 'separator' },
        ...itemsOf('view', ['fontLarger', 'fontSmaller', 'fontReset']),
        { type: 'separator' },
        ...itemsOf('view', ['reload', 'forceReload']),
        ...(developerTools
          ? [{ role: 'toggleDevTools' as const, label: t('menu.view.devTools') }]
          : []),
        { type: 'separator' },
        { role: 'resetZoom', label: t('menu.view.resetZoom') },
        { role: 'zoomIn', label: t('menu.view.zoomIn') },
        { role: 'zoomOut', label: t('menu.view.zoomOut') },
        { type: 'separator' },
        { role: 'togglefullscreen', label: t('menu.view.fullscreen') },
      ],
    },
    { label: t('menu.go.title'), submenu: groupedItemsOf('go') },
    { label: t('menu.code.title'), submenu: groupedItemsOf('code') },
    { label: t('menu.git.title'), submenu: groupedItemsOf('git') },
    // The standard window menu of a Mac has no key that is in the way; the one of the other systems
    // closes the window with Strg+W.
    mac
      ? {
          role: 'windowMenu' as const,
          label: t('menu.window.title'),
          submenu: [
            { role: 'minimize' as const, label: t('menu.window.minimize') },
            { role: 'zoom' as const, label: t('menu.window.zoom') },
            { type: 'separator' as const },
            ...itemsOf('window'),
            { type: 'separator' as const },
            { role: 'front' as const, label: t('menu.window.front') },
          ],
        }
      : {
          label: t('menu.window.title'),
          submenu: [
            { role: 'minimize' as const, label: t('menu.window.minimize') },
            { role: 'zoom' as const, label: t('menu.window.zoom') },
            { type: 'separator' as const },
            ...itemsOf('window'),
          ],
        },
    {
      ...(mac ? { role: 'help' as const } : {}),
      label: t('menu.help.title'),
      submenu: [overviewItem, ...(mac ? [] : [{ type: 'separator' as const }, ...updateItems])],
    },
  ]
}
