/** German texts of the area "search". Keys start with "search.". */
export const search = {
  // The store: why a search or the file list is not complete or failed.
  'search.failure.rgMissing':
    'ripgrep (rg) wurde nicht gefunden. Die Suche braucht es, zum Beispiel mit „brew install ripgrep“ installiert.',
  'search.failure.failed': 'Die Suche ist fehlgeschlagen.',
  'search.unreadable': 'Einige Dateien oder Ordner konnten nicht gelesen werden.',
  'search.timedOut': 'Gekürzt: Die Suche wurde nach {seconds} Sekunden abgebrochen.',
  'search.truncatedHits':
    'Gekürzt: Nur die ersten {hits} Treffer werden angezeigt. Verfeinere die Suche.',
  'search.truncatedFiles': 'Gekürzt: Nur die ersten {files} Dateien werden durchsucht.',
  'search.longLines': 'Gekürzt: Zu lange Zeilen fehlen, in {names}.',
  'search.longLinesMore': 'Gekürzt: Zu lange Zeilen fehlen, in {names} und {others} weiteren Dateien.',

  // The results of a search.
  'search.results.line': 'Zeile {line}: {preview}',
  'search.results.more': 'Gekürzt: weitere Treffer in dieser Datei.',

  // Quick open.
  'search.quickOpen.label': 'Datei suchen',
  'search.quickOpen.title': 'Datei suchen ({shortcut})',
  'search.quickOpen.field': 'Dateiname',
  'search.quickOpen.placeholder': 'Datei in {project} suchen',
  'search.quickOpen.options': 'Passende Dateien',
  'search.quickOpen.loading': 'Dateien werden geladen …',
  'search.quickOpen.noFiles': 'Keine Dateien.',
  'search.quickOpen.noMatch': 'Keine passende Datei.',
  'search.quickOpen.shown': '{shown} von {total} Dateien. Tippe mehr, um einzugrenzen.',
  'search.quickOpen.incomplete': 'Einige Ordner konnten nicht gelesen werden.',

  // The search in the left column.
  'search.pane.header': 'Suche',
  'search.pane.label': 'Suche im Projekt',
  'search.pane.field': 'Im Projekt suchen',
  'search.pane.searching': 'Suche läuft …',
  'search.pane.noHits': 'Keine Treffer.',
  'search.pane.summary': {
    one: '{hits} Treffer in {count} Datei',
    other: '{hits} Treffer in {count} Dateien',
  },
  'search.pane.notices': 'Hinweise zur Suche',
} as const
