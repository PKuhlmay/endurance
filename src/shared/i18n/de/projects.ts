/** German texts of the area "projects". Keys start with "projects.". */
export const projects = {
  'projects.error.load': 'Die geöffneten Projekte konnten nicht geladen werden.',
  'projects.error.openFailed': 'Ordner konnte nicht geöffnet werden: {path}. {reason}',
  'projects.error.reason.missing': 'Es gibt ihn nicht mehr.',
  'projects.error.reason.not-a-folder': 'Das ist kein Ordner.',
  'projects.error.reason.denied': 'Der Zugriff ist nicht erlaubt.',
  'projects.error.reason.failed': 'Der Grund ist nicht bekannt.',
  'projects.error.closeFailed':
    '„{name}“ bleibt offen: Beim Schließen ist ein Fehler aufgetreten.',
  'projects.error.closeIncomplete': '„{name}“ konnte nicht vollständig geschlossen werden.',
  'projects.tabs.open': 'Offene Projekte',
  'projects.tabs.parked': 'Geparkte Projekte',
  'projects.tabs.add': 'Weiteres Projekt öffnen',
  'projects.tabs.menu': 'Aktionen für {name}',
  'projects.tabs.keys': 'Rückschritt- oder Entfernen-Taste schließt das Projekt.',
  'projects.tabs.parkedState': 'geparkt',
  'projects.tab.close': '{name} schließen',
  'projects.tab.unsaved': 'Ungespeicherte Änderungen',
  'projects.menu.left': 'Nach links verschieben',
  'projects.menu.right': 'Nach rechts verschieben',
  'projects.menu.atEdge': 'Schon am Rand der Gruppe',
  'projects.menu.unpark': 'Wieder aufnehmen',
  'projects.menu.park': 'Parken',
  // What the two entries do, under them (IDE-196): "Parken" is explained nowhere else.
  'projects.menu.parkHint':
    'Schiebt das Projekt an den rechten Rand der Leiste. Es bleibt offen und läuft weiter, steht aber nicht mehr zwischen den aktiven.',
  'projects.menu.unparkHint': 'Holt das Projekt zurück zu den aktiven Projekten.',

  // The hint in the status bar for a folder that is not trusted (IDE-130)
  'projects.trust.text': 'Eingeschränkt',
  'projects.trust.group': 'Eingeschränkter Ordner',
  'projects.trust.hint':
    'Sprachserver, automatisches Terminal, Xcode und der stille Git-Abruf sind aus, solange du diesem Ordner nicht vertraust.',
  'projects.trust.button': 'Vertrauen …',
  'projects.trust.buttonLabel': 'Dem Ordner „{name}“ vertrauen',
  'projects.error.trustFailed': 'Die Frage nach dem Vertrauen konnte nicht gestellt werden.',

  // The native folder dialog
  'projects.main.chooseFolder.message': 'Ordner als Projekt öffnen',
  'projects.main.chooseFolder.button': 'Öffnen',

  // The native question whether to trust a folder (IDE-130). The test harness knows its start.
  'projects.main.trust.message': 'Diesem Ordner vertrauen?',
  'projects.main.trust.detail':
    '{folder}\n\nSprachserver, Terminal, Xcode und der Git-Abruf führen Programme und Einstellungen aus diesem Ordner aus. Vertraue ihm nur, wenn du seinen Inhalt kennst. Ohne Vertrauen bleibt er eingeschränkt: Ansehen, Suchen und Git lesen funktionieren weiter.',
  'projects.main.trust.yes': 'Vertrauen',
  'projects.main.trust.no': 'Nicht vertrauen',
} as const
