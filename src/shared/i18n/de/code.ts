/** German texts of the area "code": definition, usages and rename. Keys start with "code.". */
export const code = {
  // The notice above the editor
  'code.notice.dismiss': 'Hinweis schließen',
  'code.notice.close': 'Schließen',

  // Go to definition
  'code.definition.none': 'Keine Definition gefunden.',
  'code.definition.outside': 'Die Definition liegt außerhalb des Projekts.',
  'code.definition.outsideAt': 'Die Definition liegt außerhalb des Projekts: {path}',
  'code.back.none': 'Keine frühere Position, zu der es zurückgeht.',
  'code.definition.failed': 'Die Definition lässt sich nicht finden: {reason}',

  // Usages (the list in the sidebar)
  'code.usages.title': 'Verwendungen',
  'code.usages.idle': 'Mit ⌥F7 im Editor zeigt Endurance, wo ein Name verwendet wird.',
  'code.usages.searching': 'Sucht …',
  'code.usages.none': 'Keine Verwendungen.',
  'code.usages.noneOf': 'Keine Verwendungen von „{symbol}“.',
  'code.usages.count': { one: '{count} Verwendung', other: '{count} Verwendungen' },
  'code.usages.files': { one: '{count} Datei', other: '{count} Dateien' },
  'code.usages.summary': '{count} in {files}',
  'code.usages.summaryOf': '{count} von „{symbol}“ in {files}',
  'code.usages.cut': 'Gekürzt: Nur die ersten {limit} Verwendungen werden angezeigt.',
  'code.usages.outside': '{count} Verwendungen außerhalb des Projekts werden nicht angezeigt.',
  'code.usages.failed': 'Die Verwendungen lassen sich nicht finden: {reason}',

  // The box at the word that is renamed
  'code.renameBox.label': 'Neuer Name',
  'code.renameBox.hint': 'Neuer Name: Enter benennt um, Esc bricht ab',

  // Rename: why the server's answer is refused
  'code.rename.remoteFile':
    'Die Umbenennung betrifft eine Datei, die nicht auf diesem Rechner liegt.',
  'code.rename.nodeModules':
    'Die Umbenennung würde Dateien in node_modules ändern. Es wurde nichts geändert.',
  'code.rename.outsideProject':
    'Die Umbenennung würde Dateien außerhalb des Projekts ändern. Es wurde nichts geändert.',
  'code.rename.fileOperations':
    'Die Umbenennung würde Dateien anlegen, verschieben oder löschen. Das ist hier nicht erlaubt. Es wurde nichts geändert.',
  'code.rename.overlap': 'Die Änderungen des Servers überschneiden sich. Es wurde nichts geändert.',
  'code.rename.nothing': 'Hier lässt sich nichts umbenennen.',

  // Rename: why it is not carried out, or given up
  'code.rename.nothingChanged': '{message} Es wurde nichts geändert.',
  'code.rename.locked': '„{name}“ ist geöffnet und lässt sich gerade nicht ändern.',
  'code.rename.unsaved':
    '„{name}“ hat Änderungen im Editor, die der Server nicht kennt. Erst speichern oder schließen.',
  'code.rename.mismatch': 'Die Antwort des Servers passt nicht zum Text von „{name}“.',
  'code.rename.unreadable': '„{name}“ lässt sich nicht lesen.',
  'code.rename.notText': '„{name}“ lässt sich nicht lesen oder ist keine Textdatei.',
  'code.rename.conflict': '„{name}“ wurde währenddessen geändert.',
  'code.rename.unwritable': '„{name}“ lässt sich nicht schreiben.',
  'code.rename.changedMeanwhile': '„{name}“ hat sich währenddessen geändert.',
  'code.rename.aborted': '{reason} Die Umbenennung wurde abgebrochen.',
  'code.rename.abortedStuck':
    '{reason} Die Umbenennung wurde abgebrochen. Nicht zurückgesetzt: {files}.',
  'code.rename.textChanged': 'Der Text hat sich währenddessen geändert. Es wurde nichts umbenannt.',
  'code.rename.failed': 'Umbenennen nicht möglich: {reason}',

  // Rename: the question before files that are not open are written (IDE-192)
  'code.rename.askTitle': '„{name}“ in „{newName}“ umbenennen?',
  'code.rename.askMessage':
    'Das ändert {places} in {files}. {closed} davon sind nicht geöffnet und werden sofort geschrieben, ohne dass du sie vorher siehst:',
  'code.rename.places': { one: '{count} Stelle', other: '{count} Stellen' },
  'code.rename.askItem': '{file} ({places})',
  'code.rename.askProceed': 'Umbenennen',

  // Rename: done
  'code.rename.files': { one: '{count} Datei', other: '{count} Dateien' },
  'code.rename.done': '„{name}“ wurde in {files} zu „{newName}“ umbenannt.',
  'code.rename.doneUnsaved': '„{name}“ wurde in {files} zu „{newName}“ umbenannt. {note}',
  'code.rename.unsavedNote': 'Geöffnete Dateien sind noch nicht gespeichert (⌘S).',
} as const
