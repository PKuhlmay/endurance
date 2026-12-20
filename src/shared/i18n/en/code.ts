import type { Translated } from '../translation'
import type { code as german } from '../de/code'

/** English texts of the area "code". The same keys as the German file. */
export const code: Translated<typeof german> = {
  // The notice above the editor
  'code.notice.dismiss': 'Dismiss notice',
  'code.notice.close': 'Close',

  // Go to definition
  'code.definition.none': 'No definition found.',
  'code.definition.outside': 'The definition is outside the project.',
  'code.definition.outsideAt': 'The definition is outside the project: {path}',
  'code.back.none': 'No earlier position to go back to.',
  'code.definition.failed': 'The definition can’t be found: {reason}',

  // Usages (the list in the sidebar)
  'code.usages.title': 'Usages',
  'code.usages.idle': 'Press ⌥F7 in the editor and Endurance shows where a name is used.',
  'code.usages.searching': 'Searching …',
  'code.usages.none': 'No usages.',
  'code.usages.noneOf': 'No usages of “{symbol}”.',
  'code.usages.count': { one: '{count} usage', other: '{count} usages' },
  'code.usages.files': { one: '{count} file', other: '{count} files' },
  'code.usages.summary': '{count} in {files}',
  'code.usages.summaryOf': '{count} of “{symbol}” in {files}',
  'code.usages.cut': 'Shortened: only the first {limit} usages are shown.',
  'code.usages.outside': '{count} usages outside the project aren’t shown.',
  'code.usages.failed': 'The usages can’t be found: {reason}',

  // The box at the word that is renamed
  'code.renameBox.label': 'New name',
  'code.renameBox.hint': 'New name: Enter renames, Esc cancels',

  // Rename: why the server's answer is refused
  'code.rename.remoteFile': 'The rename affects a file that isn’t on this computer.',
  'code.rename.nodeModules': 'The rename would change files in node_modules. Nothing was changed.',
  'code.rename.outsideProject':
    'The rename would change files outside the project. Nothing was changed.',
  'code.rename.fileOperations':
    'The rename would create, move or delete files. That isn’t allowed here. Nothing was changed.',
  'code.rename.overlap': 'The server’s changes overlap. Nothing was changed.',
  'code.rename.nothing': 'There is nothing to rename here.',

  // Rename: why it is not carried out, or given up
  'code.rename.nothingChanged': '{message} Nothing was changed.',
  'code.rename.locked': '“{name}” is open and can’t be changed right now.',
  'code.rename.unsaved':
    '“{name}” has changes in the editor that the server doesn’t know about. Save or close it first.',
  'code.rename.mismatch': 'The server’s answer doesn’t match the text of “{name}”.',
  'code.rename.unreadable': '“{name}” can’t be read.',
  'code.rename.notText': '“{name}” can’t be read or isn’t a text file.',
  'code.rename.conflict': '“{name}” was changed in the meantime.',
  'code.rename.unwritable': '“{name}” can’t be written.',
  'code.rename.changedMeanwhile': '“{name}” changed in the meantime.',
  'code.rename.aborted': '{reason} The rename was cancelled.',
  'code.rename.abortedStuck': '{reason} The rename was cancelled. Not reverted: {files}.',
  'code.rename.textChanged': 'The text changed in the meantime. Nothing was renamed.',
  'code.rename.failed': 'Can’t rename: {reason}',

  // Rename: the question before files that are not open are written (IDE-192)
  'code.rename.askTitle': 'Rename “{name}” to “{newName}”?',
  'code.rename.askMessage':
    'This changes {places} in {files}. {closed} of them are not open and are written at once, without you seeing them first:',
  'code.rename.places': { one: '{count} place', other: '{count} places' },
  'code.rename.askItem': '{file} ({places})',
  'code.rename.askProceed': 'Rename',

  // Rename: done
  'code.rename.files': { one: '{count} file', other: '{count} files' },
  'code.rename.done': '“{name}” was renamed to “{newName}” in {files}.',
  'code.rename.doneUnsaved': '“{name}” was renamed to “{newName}” in {files}. {note}',
  'code.rename.unsavedNote': 'Open files aren’t saved yet (⌘S).',
}
