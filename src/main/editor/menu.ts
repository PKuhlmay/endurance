import type { MenuItemConstructorOptions } from 'electron'
import type { BlameMenuState } from '../../shared/git-blame'
import type { Platform } from '../platform'
import type { Appearance } from '../window/appearance'

/** The choices of "Erscheinungsbild", in the order of the menu. */
const appearanceChoices: readonly { appearance: Appearance; label: string }[] = [
  { appearance: 'system', label: 'Automatisch (wie das System)' },
  { appearance: 'light', label: 'Hell' },
  { appearance: 'dark', label: 'Dunkel' },
]

/**
 * The application menu. It differs from Electron's default in two places: ⌘W closes the tab
 * the user is in and not the window (that is ⇧⌘W), and reloading goes through the app, because
 * it ends the terminals and the app asks first if something runs in them. "Darstellung" also
 * holds the choice between light and dark. The other menus stay the standard ones, so that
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
): MenuItemConstructorOptions[] {
  const mac = platform === 'darwin'
  return [
    ...(mac ? [{ role: 'appMenu' as const }] : []),
    {
      label: 'Ablage',
      submenu: [
        {
          id: 'close-file-tab',
          label: 'Tab schließen',
          accelerator: 'CmdOrCtrl+W',
          click: closeTab,
        },
        {
          id: 'close-window',
          role: 'close',
          label: 'Fenster schließen',
          accelerator: 'Shift+CmdOrCtrl+W',
        },
        ...(mac ? [] : [{ type: 'separator' as const }, { role: 'quit' as const, label: 'Beenden' }]),
      ],
    },
    { role: 'editMenu' },
    {
      label: 'Darstellung',
      submenu: [
        {
          label: 'Erscheinungsbild',
          submenu: appearanceChoices.map(({ appearance: choice, label }) => ({
            id: `appearance-${choice}`,
            label,
            type: 'radio' as const,
            checked: appearance.current === choice,
            click: () => appearance.choose(choice),
          })),
        },
        {
          id: 'toggle-blame',
          label: blame.state.shown ? 'Blame ausblenden' : 'Blame anzeigen',
          // The column can always be hidden again, also where it could not be shown anew.
          enabled: blame.state.available || blame.state.shown,
          click: blame.toggle,
        },
        { type: 'separator' },
        {
          id: 'reload',
          label: 'Neu laden',
          accelerator: 'CmdOrCtrl+R',
          click: () => reload(false),
        },
        {
          id: 'force-reload',
          label: 'Neu laden ohne Cache',
          accelerator: 'Shift+CmdOrCtrl+R',
          click: () => reload(true),
        },
        { role: 'toggleDevTools' },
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
      : { label: 'Fenster', submenu: [{ role: 'minimize' as const }, { role: 'zoom' as const }] },
  ]
}
