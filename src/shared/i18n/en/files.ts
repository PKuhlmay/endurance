import type { Translated } from '../translation'
import type { files as german } from '../de/files'

/** English texts of the area "files". The same keys as the German file. */
export const files: Translated<typeof german> = {
  // Header of the area
  'files.pane.title': 'Files',
  'files.pane.newFile': 'New file',
  'files.pane.newFolder': 'New folder',
  'files.pane.reveal': 'Show active file in tree',
  'files.fold.expandAll': 'Expand all',
  'files.fold.collapseAll': 'Collapse all',

  // The tree
  'files.tree.label': 'Files of {project}',
  'files.tree.unreachable': 'The project folder cannot be reached.',
  'files.tree.empty': 'The folder is empty.',
  'files.tree.unreadable': '{name}, unreadable',
  'files.tree.unreadableMark': 'unreadable',
  'files.tree.brokenLink': '{name}, link pointing outside or to nothing',
  'files.tree.link': '{name}, link',
  'files.tree.ignored': '{text}, ignored by git',
  'files.tree.newName': 'New name for {name}',
  'files.tree.newFolderName': 'Name of the new folder',
  'files.tree.newFileName': 'Name of the new file',

  // Context menu of the tree
  'files.tree.menu.label': 'Actions for {name}',
  'files.tree.menu.newFile': 'New file',
  'files.tree.menu.newFolder': 'New folder',
  'files.tree.menu.reveal': 'Show in {manager}',
  'files.tree.menu.rename': 'Rename',
  'files.tree.menu.trash': 'Move to Trash',
  'files.tree.menu.ignore': 'Add to .gitignore',
  'files.tree.menu.open': 'Open',
  'files.tree.menu.expand': 'Expand',
  'files.tree.menu.collapse': 'Collapse',

  // Entries for a path, in the menus of the tree and of the editor tabs
  'files.pathMenu.copyPath': 'Copy path',
  'files.pathMenu.copyAbsolutePath': 'Copy absolute path',
  'files.pathMenu.openInBrowser': 'Open in browser',
  'files.pathCopied': 'Path copied',

  // What went wrong
  'files.error.exists': '“{name}” already exists.',
  'files.error.invalidName':
    '“{name}” is not a valid name: it can’t be empty, can’t be “.” or “..” and can’t contain “/”.',
  'files.error.folderGone': 'The folder is gone.',
  'files.error.gone': '“{name}” is gone.',
  'files.error.denied': 'Permission is missing for that.',
  'files.error.createFailed': '“{name}” could not be created.',
  'files.error.renameFailed': '“{name}” could not be renamed.',
  'files.error.trashFailed': '“{name}” could not be moved to the Trash.',
  'files.error.revealFailed': '“{name}” could not be shown in {manager}.',
  'files.error.openFailed': '“{name}” could not be opened in the browser.',
  'files.error.unsavedInEditor':
    '“{name}” is still open in the editor with unsaved changes. Save it first or close the tab.',
  'files.error.copyPathFailed': 'The path of “{name}” could not be copied.',
  'files.notice.expandLimit': 'Expanding stopped at {limit} open folders, the rest stay closed.',

  // The native question before something goes to the Trash
  'files.main.trash.title': 'Move “{name}” to the Trash?',
  'files.main.trash.detail.file': 'The file can be restored from the Trash.',
  'files.main.trash.detail.folder':
    'The folder is moved to the Trash with all of its contents. It can be restored from there.',
  'files.main.trash.detail.link': 'Only the link is removed, not its target.',
  'files.main.trash.unsaved':
    'Open with unsaved text: {names}. The text stays in the editor, where it can be saved.',
  'files.main.trash.confirm': 'Move to Trash',
}
