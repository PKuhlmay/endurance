/** German texts of the area "common". Keys start with "common.". */
export const common = {
  'common.close': 'Schließen',
  'common.copy': 'Kopieren',
  'common.details': 'Details',
  'common.loading': 'Wird geladen …',
  // The shared notice (IDE-195): the name of its kind, for a screen reader; the ×; the status bar's variant
  'common.notice.information': 'Hinweis',
  'common.notice.warning': 'Warnung',
  'common.notice.error': 'Fehler',
  'common.notice.dismiss': 'Hinweis ausblenden',
  'common.notice.showAll': 'Ganzen Text zeigen',
  'common.notice.copied': 'Kopiert',
  // Said to a screen reader after a search has settled (IDE-172)
  'common.hits': { one: '{count} Treffer', other: '{count} Treffer' },
  'common.noHits': 'Keine Treffer',
  'common.cancel': 'Abbrechen',
  'common.folderDialogFailed': 'Der Ordner-Dialog konnte nicht geöffnet werden.',
  // The names of modifier keys on a keyboard that has no ⌘, see `shortcutLabel`.
  'common.key.ctrl': 'Strg',
  'common.key.alt': 'Alt',
  'common.key.shift': 'Umschalt',
  'common.key.backspace': 'Rückschritt',
  'common.key.delete': 'Entf',
  // What the system calls things, see platform.ts.
  'common.fileManager.other': 'Dateimanager',
  'common.secretStore.darwin': 'Schlüsselbund',
  'common.secretStore.win32': 'Anmeldeinformationsspeicher',
  'common.secretStore.other': 'Schlüsselspeicher',
  'common.secretStore.ownerDarwin': 'dieses Macs',
  'common.secretStore.ownerWin32': 'von Windows',
  'common.secretStore.ownerOther': 'dieses Systems',
  'common.secretStore.named': '{store} {owner}',
} as const
