/** German texts of the area "problems": errors and warnings of the language servers. Keys start with "problems.". */
export const problems = {
  'problems.title': 'Probleme',
  'problems.region': 'Probleme im Projekt',
  'problems.show': 'Probleme anzeigen',
  'problems.empty': 'Keine Fehler gemeldet.',
  // It does not say when one starts: in a folder that is not trusted, none does.
  'problems.emptyNoServer': 'Noch nicht geprüft: Es läuft gerade kein Sprachserver.',
  'problems.none': 'Keine Fehler',
  'problems.limited': 'Es werden nur die ersten {count} Probleme gezeigt. Die Zahlen oben zählen alle.',
  'problems.hint':
    'Nur Dateien, die geöffnet waren oder der Server kennt. Das Projekt wird nicht als Ganzes geprüft.',

  'problems.filter.label': 'Anzeige',
  'problems.filter.all': 'Alle',
  'problems.filter.errors': 'Nur Fehler',

  'problems.severity.error': 'Fehler',
  'problems.severity.warning': 'Warnung',
  'problems.severity.info': 'Hinweis',

  'problems.entry.label': '{severity}, Zeile {line}, Spalte {column}: {message}',
  'problems.entry.labelFrom': '{severity}, Zeile {line}, Spalte {column}: {message} ({origin})',

  'problems.stale.label': 'zuletzt',
  'problems.stale.hint': 'Der Server hat die Datei losgelassen: Stand von zuletzt, als sie vorn lag.',

  'problems.count.errors': { one: '{count} Fehler', other: '{count} Fehler' },
  'problems.count.warnings': { one: '{count} Warnung', other: '{count} Warnungen' },
  'problems.count.infos': { one: '{count} Hinweis', other: '{count} Hinweise' },
  'problems.count.files': { one: '{count} Datei', other: '{count} Dateien' },
  'problems.summary': '{counts} in {files}',
} as const
