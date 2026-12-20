import type { Translated } from '../translation'
import type { menu as german } from '../de/menu'

/** English texts of the area "menu". The same keys as the German file. */
export const menu: Translated<typeof german> = {
  // The application menu, built by the main process (src/main/editor/menu.ts)
  'menu.update.check': 'Check for Updates…',
  'menu.update.auto': 'Check for Updates Automatically',
  'menu.file.title': 'File',
  'menu.file.closeTab': 'Close Tab',
  'menu.file.closeWindow': 'Close Window',
  'menu.file.quit': 'Quit',
  'menu.view.title': 'View',
  'menu.view.appearance': 'Appearance',
  'menu.view.appearanceSystem': 'Automatic (Like the System)',
  'menu.view.appearanceLight': 'Light',
  'menu.view.appearanceDark': 'Dark',
  'menu.view.blameHide': 'Hide Blame',
  'menu.view.blameShow': 'Show Blame',
  'menu.view.screenReader': 'Screen Reader Mode in the Terminal',
  'menu.view.reload': 'Reload',
  'menu.view.forceReload': 'Reload Without Cache',
  'menu.window.title': 'Window',
  'menu.help.title': 'Help',
  // The choice of the language, in "View". The languages themselves are written in their
  // own language (`languageNames`), so they are no texts here.
  'menu.language.title': 'Language',
  'menu.language.system': 'Automatic (Like the System)',
}
