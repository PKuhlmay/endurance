/** German texts of the area "menu". Keys start with "menu.". */
export const menu = {
  // The application menu, built by the main process (src/main/editor/menu.ts)
  'menu.update.check': 'Nach Updates suchen…',
  'menu.update.auto': 'Automatisch nach Updates suchen',
  'menu.file.title': 'Ablage',
  'menu.file.closeTab': 'Tab schließen',
  'menu.file.closeWindow': 'Fenster schließen',
  'menu.file.quit': 'Beenden',
  'menu.view.title': 'Darstellung',
  'menu.view.appearance': 'Erscheinungsbild',
  'menu.view.appearanceSystem': 'Automatisch (wie das System)',
  'menu.view.appearanceLight': 'Hell',
  'menu.view.appearanceDark': 'Dunkel',
  'menu.view.blameHide': 'Blame ausblenden',
  'menu.view.blameShow': 'Blame anzeigen',
  'menu.view.screenReader': 'Screenreader-Modus im Terminal',
  'menu.view.reload': 'Neu laden',
  'menu.view.forceReload': 'Neu laden ohne Cache',
  'menu.window.title': 'Fenster',
  'menu.help.title': 'Hilfe',
  // The choice of the language, in "Darstellung". The languages themselves are written in their
  // own language (`languageNames`), so they are no texts here.
  'menu.language.title': 'Sprache',
  'menu.language.system': 'Automatisch (wie das System)',
} as const
