/** German texts of the area "update". Keys start with "update.". */
export const update = {
  // Why "Installieren und neu starten" is not possible, and what went wrong (src/main/update)
  'update.installBlocked':
    'Unter Windows und Linux installiert Endurance Updates nicht selbst: Die Dateien sind nicht signiert. Lade die neue Version von der Download-Seite herunter.',
  'update.downloadedRestart':
    'Das Update ist geladen. Beende Endurance und starte es neu, um es zu verwenden.',
  'update.restartCancelled': 'Der Neustart wurde abgebrochen.',
  'update.checkFailed': 'Suche nach Updates fehlgeschlagen: {reason}',
  'update.installFailed': 'Update konnte nicht installiert werden: {reason}',

  // The answer of "Nach Updates suchen…" when there is nothing to offer
  'update.upToDate': 'Endurance ist auf dem neuesten Stand',
  'update.notInstalled': 'Updates gibt es nur in der installierten App.',
} as const
