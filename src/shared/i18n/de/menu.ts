/** German texts of the area "menu". Keys start with "menu.". */
export const menu = {
  // The application menu, built by the main process (src/main/editor/menu.ts). The functions that
  // have a key are worded in the area "keyboard", so that the menu and the overview say the same.
  'menu.update.check': 'Nach Updates suchen…',
  'menu.update.auto': 'Automatisch nach Updates suchen',
  // The items of the application menu of a Mac, which Electron would word in the language of the
  // system. {name} is the name of the app.
  'menu.app.about': 'Über {name}',
  'menu.app.services': 'Dienste',
  'menu.app.hide': '{name} ausblenden',
  'menu.app.hideOthers': 'Andere ausblenden',
  'menu.app.unhide': 'Alle einblenden',
  'menu.app.quit': '{name} beenden',
  'menu.file.title': 'Ablage',
  // Windows and Linux call it "Datei"; "Ablage" is what a Mac says (IDE-196).
  'menu.file.titleOther': 'Datei',
  'menu.file.quit': 'Beenden',
  'menu.edit.title': 'Bearbeiten',
  'menu.edit.undo': 'Widerrufen',
  'menu.edit.redo': 'Wiederholen',
  'menu.edit.cut': 'Ausschneiden',
  'menu.edit.copy': 'Kopieren',
  'menu.edit.paste': 'Einfügen',
  'menu.edit.selectAll': 'Alles auswählen',
  'menu.view.title': 'Darstellung',
  'menu.view.appearance': 'Erscheinungsbild',
  'menu.view.appearanceSystem': 'Automatisch (wie das System)',
  'menu.view.appearanceLight': 'Hell',
  'menu.view.appearanceDark': 'Dunkel',
  'menu.view.blameHide': 'Blame ausblenden',
  'menu.view.blameShow': 'Blame anzeigen',
  'menu.view.screenReader': 'Screenreader-Modus im Terminal',
  'menu.view.devTools': 'Entwicklerwerkzeuge',
  'menu.view.resetZoom': 'Originalgröße',
  'menu.view.zoomIn': 'Vergrößern',
  'menu.view.zoomOut': 'Verkleinern',
  'menu.view.fullscreen': 'Vollbild',
  'menu.go.title': 'Gehe zu',
  'menu.code.title': 'Code',
  'menu.git.title': 'Git',
  'menu.window.title': 'Fenster',
  'menu.window.minimize': 'Minimieren',
  'menu.window.zoom': 'Zoomen',
  'menu.window.front': 'Alle nach vorne bringen',
  'menu.help.title': 'Hilfe',
  'menu.help.keyboard': 'Tastaturübersicht',
  // The choice of the language, in "Darstellung". The languages themselves are written in their
  // own language (`languageNames`), so they are no texts here.
  'menu.language.title': 'Sprache',
  'menu.language.system': 'Automatisch (wie das System)',
} as const
