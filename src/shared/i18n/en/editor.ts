import type { Translated } from '../translation'
import type { editor as german } from '../de/editor'

/** English texts of the area "editor". The same keys as the German file. */
export const editor: Translated<typeof german> = {
  // File tabs and their menu
  'editor.tab.list': 'Open files',
  'editor.tab.close': 'Close {name}',
  'editor.tab.unsaved': '(unsaved)',
  'editor.tab.deleted': '(deleted)',
  'editor.tab.attention': '(notice)',
  'editor.tab.actions': 'Actions for {name}',
  'editor.tab.comparison': 'Diff',
  'editor.tab.comparisonOf': 'Diff of {path}',
  'editor.tab.comparisonInCommitOf': 'Diff in commit {commit} of {path}',
  'editor.tab.closeComparison': '{name}: Close diff',
  'editor.tab.closeComparisonOfCommit': '{name}: Close diff {commit}',
  'editor.tabMenu.close': 'Close',
  'editor.tabMenu.closeOthers': 'Close others',
  'editor.tabMenu.closeAll': 'Close all',

  // Header and body of the editor area
  'editor.browserButton': 'Open in browser',
  'editor.pane.loading': 'Loading file …',
  'editor.pane.noFile': 'No file open.',
  'editor.viewSwitch.label': 'View',
  'editor.viewSwitch.text': 'Text',
  'editor.view.image': 'Image',
  'editor.view.preview': 'Preview',
  'editor.markdown.preview': 'Preview of {name}',
  'editor.markdown.imageAlt': 'Image: {alt}',
  'editor.language.plainText': 'Text',

  // Status bar
  'editor.status.serverRestarting': '{server} is restarting …',
  'editor.status.serverUnavailable': '{server} unavailable',
  'editor.status.serverUnavailableWith': '{server} unavailable: {notice}',
  'editor.status.cursor': 'Line {line}, column {column}',

  // Why a file is not shown, and why it was not saved
  'editor.refusal.binary': 'This is a binary file. Endurance can’t edit it.',
  'editor.refusal.notUtf8':
    'This file isn’t saved as UTF-8. Endurance doesn’t open it so that saving can’t corrupt it.',
  'editor.refusal.tooLarge': 'This file is larger than {megabytes} MB and isn’t opened.',
  'editor.refusal.pictureTooLarge': 'This image is larger than {megabytes} MB and isn’t loaded.',
  'editor.refusal.notAFile': 'This isn’t a regular file.',
  'editor.refusal.noAccess':
    'No access to this file: it isn’t readable, lies outside the project or is a link that points nowhere.',
  'editor.refusal.missing': 'This file doesn’t exist (any more).',
  'editor.saveFailure.readOnly': 'The file is read-only.',
  'editor.saveFailure.noAccess':
    'No permission, or the file is no longer reachable inside the project.',
  'editor.saveFailure.notAFile': 'There is no regular file at this path.',
  'editor.saveFailure.diskFull': 'There is no space left on the disk.',
  'editor.saveFailure.busy': 'Another program has the file open.',
  'editor.saveFailure.tooLarge': 'The text is too large to save safely.',
  'editor.saveFailure.invalidText':
    'The text contains an invalid character (half of a surrogate pair) and can’t be saved as UTF-8.',
  'editor.saveFailure.unknown':
    'Unknown error. Try again; if that does not help, copy the text and save it under another name.',

  // The notice above a file whose disk state differs from the editor
  'editor.notice.changed':
    '“{name}” was changed outside Endurance while it had unsaved changes here. Which version should apply?',
  'editor.notice.deleted':
    '“{name}” was deleted or renamed outside. Your text stays here.',
  'editor.notice.trashed':
    '“{name}” is in the Trash. Your text stays here and can be saved again.',
  'editor.notice.unreadable':
    '“{name}” was changed outside and can no longer be shown. {reason} Your text stays here.',
  'editor.notice.recreate': 'Recreate file',
  'editor.notice.keepMine': 'Save my version',
  'editor.notice.keepMineHint': 'Replaces the file with the text in the editor',
  'editor.notice.showDiff': 'Show differences',
  'editor.notice.showDiffHint':
    'Shows the file on disk next to your text in the editor. “Open file” brings you back here.',
  'editor.notice.takeDisk': 'Load file version',
  'editor.notice.takeDiskHint':
    'Replaces the text in the editor with the file. ⌘Z brings your text back.',
  'editor.notice.saveFailed': 'Saving failed. {reason}',
  'editor.notice.retrySave': 'Try again',

  // The question before a tab with unsaved text closes
  'editor.prompt.saveTitle': 'Save changes to “{name}”?',
  'editor.prompt.saveMessage': 'Without saving, the changes are lost.',
  'editor.prompt.manyTitle': 'Save changes to {count} files?',
  'editor.prompt.closeAnywayTitle': 'Close “{name}” anyway?',
  'editor.prompt.closeAnywayMessage':
    'The file was changed, deleted or renamed outside. To save, decide in the editor first. Discarding loses the text in the editor.',
  'editor.unsaved.discard': 'Discard',
  'editor.unsaved.cancel': 'Cancel',
  'editor.unsaved.save': 'Save',

  // Image view
  'editor.image.failed': 'The image can’t be shown.',
  'editor.image.zoom': 'Zoom',
  'editor.image.zoomOut': 'Zoom out',
  'editor.image.zoomIn': 'Zoom in',
  'editor.image.fit': 'Fit',
  'editor.image.fitHint': 'Fit to the area',
  'editor.image.originalHint': 'Original size',
  'editor.image.percent': '{percent}%',
  'editor.image.bytes': '{size} B',
  'editor.image.kilobytes': '{size} KB',
  'editor.image.megabytes': '{size} MB',
  'editor.image.pixels': '{width} × {height} px',
  'editor.image.name': 'Image {file}',
  'editor.image.nameSized': 'Image {file}, {width} × {height} pixels',

  // Inside the code editor
  'editor.blame.label': 'Git blame',
  'editor.packageScripts.run': 'Run script {name}',

  // CodeMirror's own texts, keyed by what CodeMirror calls them in English (editor/german.ts)
  'editor.phrase.find': 'Find',
  'editor.phrase.replaceWith': 'Replace',
  'editor.phrase.next': 'next',
  'editor.phrase.previous': 'previous',
  'editor.phrase.all': 'all',
  'editor.phrase.matchCase': 'match case',
  'editor.phrase.regexp': 'regexp',
  'editor.phrase.byWord': 'by word',
  'editor.phrase.replace': 'replace',
  'editor.phrase.replaceAll': 'replace all',
  'editor.phrase.close': 'close',
  'editor.phrase.currentMatch': 'current match',
  'editor.phrase.onLine': 'on line',
  'editor.phrase.replacedMatches': 'replaced $ matches',
  'editor.phrase.replacedMatchOnLine': 'replaced match on line $',
  'editor.phrase.goToLine': 'Go to line',
  'editor.phrase.go': 'go',
  'editor.phrase.controlCharacter': 'Control character',
  'editor.phrase.selectionDeleted': 'Selection deleted',
  'editor.phrase.completions': 'Completions',
  'editor.phrase.diagnostics': 'Problems',
  'editor.phrase.noDiagnostics': 'No problems',
  'editor.phrase.newName': 'New name',
  'editor.phrase.rename': 'rename',
  'editor.phrase.referenceList': 'List of usages',
  'editor.phrase.foldedLines': 'Folded lines',
  'editor.phrase.unfoldedLines': 'Unfolded lines',
  'editor.phrase.to': 'to',
  'editor.phrase.foldedCode': 'folded code',
  'editor.phrase.unfold': 'unfold',
  'editor.phrase.foldLine': 'Fold line',
  'editor.phrase.unfoldLine': 'Unfold line',
  'editor.phrase.formatFailed': 'Formatting failed',
  'editor.phrase.renameFailed': 'Rename failed',
  'editor.phrase.signatureFailed': 'Parameter help failed',
  'editor.phrase.definitionFailed': 'Finding the definition failed',
  'editor.phrase.referencesFailed': 'Finding usages failed',

  // The native question when the page would unload with unsaved text (src/main/editor/unload.ts)
  'editor.main.discardMessage': 'Discard unsaved changes?',
  'editor.main.discardDetail':
    'At least one file isn’t saved. Closing, quitting or reloading loses this text. To save, choose “Cancel”.',
}
