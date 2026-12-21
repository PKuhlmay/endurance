/** German texts of the area "files": the file tree and its menus. Keys start with "files.". */
export const files = {
  // Header of the area
  'files.pane.title': 'Dateien',
  'files.pane.newFile': 'Neue Datei',
  'files.pane.newFolder': 'Neuer Ordner',
  'files.pane.reveal': 'Aktive Datei im Baum zeigen',
  'files.fold.expandAll': 'Alle aufklappen',
  'files.fold.collapseAll': 'Alle zuklappen',

  // The tree
  'files.tree.label': 'Dateien von {project}',
  'files.tree.unreachable': 'Der Projektordner ist nicht erreichbar.',
  'files.tree.empty': 'Der Ordner ist leer.',
  'files.tree.unreadable': '{name}, nicht lesbar',
  'files.tree.unreadableMark': 'nicht lesbar',
  'files.tree.brokenLink': '{name}, Verknüpfung nach außen oder ins Leere',
  'files.tree.link': '{name}, Verknüpfung',
  'files.tree.ignored': '{text}, von Git ignoriert',
  'files.tree.newName': 'Neuer Name für {name}',
  'files.tree.newFolderName': 'Name des neuen Ordners',
  'files.tree.newFileName': 'Name der neuen Datei',

  // Context menu of the tree
  'files.tree.menu.label': 'Aktionen für {name}',
  'files.tree.menu.newFile': 'Neue Datei',
  'files.tree.menu.newFolder': 'Neuer Ordner',
  'files.tree.menu.reveal': 'Im {manager} zeigen',
  'files.tree.menu.rename': 'Umbenennen',
  'files.tree.menu.trash': 'In den Papierkorb legen',
  'files.tree.menu.ignore': 'Zu .gitignore hinzufügen',
  'files.tree.menu.open': 'Öffnen',
  'files.tree.menu.expand': 'Aufklappen',
  'files.tree.menu.collapse': 'Zuklappen',

  // Entries for a path, in the menus of the tree and of the editor tabs
  'files.pathMenu.copyPath': 'Pfad kopieren',
  'files.pathMenu.copyAbsolutePath': 'Absoluten Pfad kopieren',
  'files.pathMenu.openInBrowser': 'Im Browser öffnen',
  'files.pathCopied': 'Pfad kopiert',

  // What went wrong
  'files.error.exists': '„{name}“ gibt es schon.',
  'files.error.invalidName':
    '„{name}“ ist kein gültiger Name: Er darf nicht leer sein, nicht „.“ oder „..“ heißen und kein „/“ enthalten.',
  'files.error.folderGone': 'Der Ordner ist nicht mehr da.',
  'files.error.gone': '„{name}“ ist nicht mehr da.',
  'files.error.denied': 'Dafür fehlen die Zugriffsrechte.',
  'files.error.createFailed': '„{name}“ konnte nicht angelegt werden.',
  'files.error.renameFailed': '„{name}“ konnte nicht umbenannt werden.',
  'files.error.trashFailed': '„{name}“ konnte nicht in den Papierkorb gelegt werden.',
  'files.error.revealFailed': '„{name}“ konnte nicht im {manager} gezeigt werden.',
  'files.error.openFailed': '„{name}“ konnte nicht im Browser geöffnet werden.',
  'files.error.unsavedInEditor':
    '„{name}“ ist im Editor noch ungespeichert offen. Speichere die Datei zuerst oder schließe den Tab.',
  'files.error.copyPathFailed': 'Der Pfad von „{name}“ konnte nicht kopiert werden.',
  'files.notice.expandLimit':
    'Aufklappen bei {limit} offenen Ordnern beendet, die übrigen bleiben zu.',

  // The native question before something goes to the Trash
  'files.main.trash.title': '„{name}“ in den Papierkorb legen?',
  'files.main.trash.detail.file': 'Die Datei lässt sich aus dem Papierkorb zurückholen.',
  'files.main.trash.detail.folder':
    'Der Ordner wird mit seinem gesamten Inhalt in den Papierkorb gelegt. Er lässt sich von dort zurückholen.',
  'files.main.trash.detail.link': 'Entfernt wird nur die Verknüpfung, nicht ihr Ziel.',
  'files.main.trash.unsaved':
    'Offen mit ungespeichertem Text: {names}. Der Text bleibt im Editor und lässt sich dort speichern.',
  'files.main.trash.confirm': 'In den Papierkorb',
} as const
