import type { Translated } from '../translation'
import type { menu as german } from '../de/menu'

/** English texts of the area "menu". The same keys as the German file. */
export const menu: Translated<typeof german> = {
  // The application menu, built by the main process (src/main/editor/menu.ts). The functions that
  // have a key are worded in the area "keyboard", so that the menu and the overview say the same.
  'menu.update.check': 'Check for Updates…',
  'menu.update.auto': 'Check for Updates Automatically',
  'menu.app.about': 'About {name}',
  'menu.app.services': 'Services',
  'menu.app.hide': 'Hide {name}',
  'menu.app.hideOthers': 'Hide Others',
  'menu.app.unhide': 'Show All',
  'menu.app.quit': 'Quit {name}',
  'menu.file.title': 'File',
  'menu.file.titleOther': 'File',
  'menu.file.quit': 'Quit',
  'menu.edit.title': 'Edit',
  'menu.edit.undo': 'Undo',
  'menu.edit.redo': 'Redo',
  'menu.edit.cut': 'Cut',
  'menu.edit.copy': 'Copy',
  'menu.edit.paste': 'Paste',
  'menu.edit.selectAll': 'Select All',
  'menu.view.title': 'View',
  'menu.view.appearance': 'Appearance',
  'menu.view.appearanceSystem': 'Automatic (Like the System)',
  'menu.view.appearanceLight': 'Light',
  'menu.view.appearanceDark': 'Dark',
  'menu.view.blameHide': 'Hide Blame',
  'menu.view.blameShow': 'Show Blame',
  'menu.view.screenReader': 'Screen Reader Mode in the Terminal',
  'menu.view.devTools': 'Developer Tools',
  'menu.view.resetZoom': 'Actual Size',
  'menu.view.zoomIn': 'Zoom In',
  'menu.view.zoomOut': 'Zoom Out',
  'menu.view.fullscreen': 'Full Screen',
  'menu.go.title': 'Go',
  'menu.code.title': 'Code',
  'menu.git.title': 'Git',
  'menu.window.title': 'Window',
  'menu.window.minimize': 'Minimize',
  'menu.window.zoom': 'Zoom',
  'menu.window.front': 'Bring All to Front',
  'menu.help.title': 'Help',
  'menu.help.keyboard': 'Keyboard Overview',
  // The choice of the language, in "View". The languages themselves are written in their
  // own language (`languageNames`), so they are no texts here.
  'menu.language.title': 'Language',
  'menu.language.system': 'Automatic (Like the System)',
}
