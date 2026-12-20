import type { MenuItemConstructorOptions } from 'electron'
import type { BlameMenuState } from '../../shared/git-blame'
import type { Platform } from '../platform'
import { t } from '../i18n'
import { languageChoices, languageNames, type LanguageChoice } from '../../shared/i18n/choice'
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

/**
 * The application menu. It differs from Electron's default in three places: ⌘W closes the tab
 * the user is in and not the window (that is ⇧⌘W), and reloading goes through the app, because
 * it ends the terminals and the app asks first if something runs in them. "Darstellung" also
 * holds the choice between light and dark and the choice of the language. The two items for updates are in the application
 * menu of a Mac, and in "Hilfe" elsewhere. The other menus stay the standard ones, so that
 * copy, paste, undo and quit keep working. Only a Mac has the application menu, with the name of
 * the app; elsewhere "Ablage" ends with the entry to quit it.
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
): MenuItemConstructorOptions[] {
  const mac = platform === 'darwin'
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
  return [
    // Electron's `appMenu` role, written out to put the update items after "Über Endurance".
    ...(mac
      ? [
          {
            label: 'Endurance',
            submenu: [
              { role: 'about' as const },
              ...updateItems,
              { type: 'separator' as const },
              { role: 'services' as const },
              { type: 'separator' as const },
              { role: 'hide' as const },
              { role: 'hideOthers' as const },
              { role: 'unhide' as const },
              { type: 'separator' as const },
              { role: 'quit' as const },
            ],
          },
        ]
      : []),
    {
      label: t('menu.file.title'),
      submenu: [
        {
          id: 'close-file-tab',
          label: t('menu.file.closeTab'),
          accelerator: 'CmdOrCtrl+W',
          click: closeTab,
        },
        {
          id: 'close-window',
          role: 'close',
          label: t('menu.file.closeWindow'),
          accelerator: 'Shift+CmdOrCtrl+W',
        },
        ...(mac
          ? []
          : [{ type: 'separator' as const }, { role: 'quit' as const, label: t('menu.file.quit') }]),
      ],
    },
    { role: 'editMenu' },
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
        {
          id: 'reload',
          label: t('menu.view.reload'),
          accelerator: 'CmdOrCtrl+R',
          click: () => reload(false),
        },
        {
          id: 'force-reload',
          label: t('menu.view.forceReload'),
          accelerator: 'Shift+CmdOrCtrl+R',
          click: () => reload(true),
        },
        ...(developerTools ? [{ role: 'toggleDevTools' as const }] : []),
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
      ],
    },
    // The standard window menu of a Mac has no key that is in the way; the one of the other systems
    // closes the window with Strg+W.
    mac
      ? { role: 'windowMenu' as const }
      : {
          label: t('menu.window.title'),
          submenu: [{ role: 'minimize' as const }, { role: 'zoom' as const }],
        },
    ...(mac ? [] : [{ label: t('menu.help.title'), submenu: updateItems }]),
  ]
}
