/**
 * German texts of the area "keyboard". Keys start with "keyboard.". The keys and what they
 * do are in `src/shared/shortcuts.ts`; every function of that list has a text here, which the
 * application menu and the keyboard overview both show.
 */
export const keyboard = {
  'keyboard.shortcut.save': 'Speichern',
  'keyboard.shortcut.closeTab': 'Tab schließen',
  'keyboard.shortcut.closeWindow': 'Fenster schließen',
  'keyboard.shortcut.trashFile': 'Datei in den Papierkorb legen',
  'keyboard.shortcut.quickOpen': 'Datei suchen…',
  'keyboard.shortcut.search': 'Im Projekt suchen…',
  'keyboard.shortcut.copyPath': 'Relativen Pfad kopieren',
  'keyboard.shortcut.renameTab': 'Terminal- oder Claude-Tab umbenennen',
  'keyboard.shortcut.closeProject': 'Projekt schließen',
  'keyboard.shortcut.reload': 'Neu laden',
  'keyboard.shortcut.forceReload': 'Neu laden ohne Cache',
  'keyboard.shortcut.nextArea': 'Nächster Bereich',
  'keyboard.shortcut.previousArea': 'Voriger Bereich',
  'keyboard.shortcut.nextFileTab': 'Nächster Datei-Tab',
  'keyboard.shortcut.previousFileTab': 'Voriger Datei-Tab',
  'keyboard.shortcut.nextProject': 'Nächstes Projekt',
  'keyboard.shortcut.previousProject': 'Voriges Projekt',
  'keyboard.shortcut.toggleLeftColumn': 'Linke Spalte (Dateien) ein- und ausblenden',
  'keyboard.shortcut.toggleRightColumn': 'Rechte Spalte (Claude) ein- und ausblenden',
  'keyboard.shortcut.fontLarger': 'Schrift größer',
  'keyboard.shortcut.fontSmaller': 'Schrift kleiner',
  'keyboard.shortcut.fontReset': 'Schrift auf Standardgröße',
  'keyboard.shortcut.goToDefinition': 'Zur Definition springen',
  'keyboard.shortcut.goBack': 'Zurück zur Stelle vor dem Sprung',
  'keyboard.shortcut.findUsages': 'Verwendungen suchen',
  'keyboard.shortcut.rename': 'Symbol umbenennen',
  'keyboard.shortcut.cursorInfo': 'Info an der Schreibmarke: Typ, Dokumentation, Text des Problems',
  'keyboard.shortcut.nextProblem': 'Nächstes Problem, mit seinem Text',
  'keyboard.shortcut.previousProblem': 'Voriges Problem, mit seinem Text',
  'keyboard.shortcut.runScript': 'Script dieser Zeile ausführen (package.json)',
  'keyboard.shortcut.blameCommit': 'Commit dieser Zeile zeigen (Blame)',
  'keyboard.shortcut.leaveEditor': 'Editor verlassen, ohne die Maus',
  'keyboard.shortcut.tabFocusMode': 'Tab wechselt den Fokus, statt einzurücken (ein- und ausschalten)',
  'keyboard.shortcut.branchPicker': 'Zweig wechseln…',
  'keyboard.shortcut.commit': 'Commit ausführen',
  'keyboard.shortcut.discardChange': 'Änderung verwerfen',
  'keyboard.shortcut.nextChange': 'Nächste Änderung im Vergleich',
  'keyboard.shortcut.previousChange': 'Vorige Änderung im Vergleich',
  'keyboard.shortcut.showAllLines': 'Alle Zeilen zeigen',
  'keyboard.shortcut.openHtmlPath': 'Letzten HTML-Pfad im Terminal öffnen',

  'keyboard.howto.showAllLines':
    'Mit Tab zum Knopf „Alle Zeilen zeigen“ in der Vergleichsleiste, dann Leertaste',

  'keyboard.group.general': 'Allgemein',
  'keyboard.group.areas': 'Bereiche, Tabs und Projekte',
  'keyboard.howto.fontSize':
    'Nur im Menü Darstellung: wirkt aufs Terminal, wenn der Fokus in einem Terminal oder einer Claude-Sitzung ist, sonst auf den Editor',

  'keyboard.group.view': 'Ansicht',
  'keyboard.group.code': 'Editor und Code',
  'keyboard.group.git': 'Git und Vergleich',
  'keyboard.group.terminal': 'Terminal und Claude',

  // Where a key works, when it is not the whole window.
  'keyboard.scope.window': 'Im ganzen Fenster',
  'keyboard.scope.editor': 'Im Editor',
  'keyboard.scope.diff': 'In der Vergleichsansicht',
  'keyboard.scope.changes': 'In der Liste der Änderungen',
  'keyboard.scope.files': 'Im Dateibaum',
  'keyboard.scope.commit': 'Im Feld der Commit-Nachricht',
  'keyboard.scope.tabs': 'Auf einem Terminal- oder Claude-Tab',

  // Names of keys that are words on every platform; the modifiers are in `common.key`.
  'keyboard.key.enter': 'Eingabe',
  'keyboard.key.escape': 'Esc',
  'keyboard.key.tab': 'Tab',
  'keyboard.key.pageUp': 'Bild ↑',
  'keyboard.key.pageDown': 'Bild ↓',
  // Between the keys of a sequence: "Esc, dann Tab".
  'keyboard.key.then': 'dann',

  'keyboard.overview.title': 'Tastaturübersicht',
  'keyboard.overview.intro':
    'Alles in Endurance lässt sich ohne Maus bedienen. Jede Funktion mit einer Taste steht auch im Menü, und das Menü führt sie aus.',
  'keyboard.overview.function': 'Funktion',
  'keyboard.overview.keys': 'Tasten',
  'keyboard.overview.where': 'Wo',
  'keyboard.overview.close': 'Schließen',

  // What the editor says about itself to a screen reader.
  'keyboard.editor.description':
    'Tab rückt ein. Um den Editor zu verlassen, drücke Escape, dann Tab.',

  // The answers of the menu items that need a place the focus is not in.
  'keyboard.command.unavailable': '„{name}“ geht hier gerade nicht.',
  'keyboard.cursorInfo.none': 'Keine Information an dieser Stelle.',
  'keyboard.runScript.none': 'In dieser Zeile steht kein Script.',
  'keyboard.blameCommit.none':
    'Kein Blame für diese Zeile. Er steht im Menü Darstellung, und eine neue Zeile hat noch keinen.',
  // Said after the font size has been changed from the menu.
  'keyboard.font.editor': 'Schriftgröße im Editor: {size} Pixel',
  'keyboard.font.terminal': 'Schriftgröße in Terminal und Claude: {size} Pixel',
  'keyboard.html.none': 'Im Terminal steht kein Pfad zu einer HTML-Datei.',
} as const
