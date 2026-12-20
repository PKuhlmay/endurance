import type { Translated } from '../translation'
import type { start as german } from '../de/start'

/** English texts of the area "start". The same keys as the German file. */
export const start: Translated<typeof german> = {
  'start.title': 'Projects',
  'start.open.heading': 'Open project',
  'start.open.folder': 'Open folder …',
  'start.open.clone': 'Clone from Git …',
  'start.open.create': 'Create new project …',
  'start.open.back': 'Back to projects',
  'start.restore': 'Reopen the projects from last time on launch',
  'start.search': 'Search projects',
  'start.recent.caption': 'Recently opened',
  'start.recent.hint': 'To select several: ⌘-click – each project becomes a tab',
  'start.recent.empty': 'No recently opened projects yet.',
  'start.recent.noMatches': 'No matches.',
  'start.recent.list': 'Recently opened projects',
  'start.recent.openAsTabs': 'Open as tabs',
  'start.selection.none': 'No project selected',
  'start.selection.count': {
    one: '{count} project selected',
    other: '{count} projects selected',
  },
  // When a project was last opened.
  'start.time.justNow': 'just now',
  'start.time.minutes': { one: '{count} minute ago', other: '{count} minutes ago' },
  'start.time.today': 'today',
  'start.time.yesterday': 'yesterday',
  'start.time.days': { one: '{count} day ago', other: '{count} days ago' },
  'start.time.lastWeek': 'last week',
  'start.time.weeks': { one: '{count} week ago', other: '{count} weeks ago' },
  'start.missing.heading': 'No longer there',
  'start.missing.removeLabel': 'Remove {name} from the list',
  'start.missing.remove': 'Remove',
  'start.chooser.show': 'Show project chooser',
  'start.chooser.dialog': 'Project chooser',
  'start.clone.title': 'Clone from Git',
  'start.clone.address': 'Address',
  'start.clone.addressPlaceholder': 'https://… or git@server:project.git',
  'start.clone.destination': 'Destination folder',
  'start.clone.destinationNone': 'Not chosen yet',
  'start.clone.chooseLabel': 'Choose destination folder',
  'start.clone.choose': 'Choose …',
  'start.clone.folderName': 'Folder name',
  'start.clone.target': 'Will be created: {target}',
  'start.clone.connecting': 'Connecting …',
  'start.clone.status': '{phase} · {percent} %',
  'start.clone.done': 'The repository is cloned.',
  'start.clone.cancelled': 'Cloning was cancelled.',
  'start.clone.progress': 'Progress',
  'start.clone.abort': 'Cancel cloning',
  'start.clone.abortQuestion': 'Cloning is still running. Cancel it?',
  'start.clone.abortYes': 'Yes, cancel',
  'start.clone.keepCloning': 'Keep cloning',
  'start.clone.submit': 'Clone',
  'start.error.loadRecent': 'The recently opened projects could not be loaded.',
  'start.error.removeEntry': 'The entry could not be removed.',
  'start.error.clone': 'Cloning failed.',
  'start.error.create': 'The project could not be created.',

  // --- Main process: the checks of address and folder name ----------------------------------
  'start.main.address.empty': 'Enter an address.',
  'start.main.address.control': 'The address contains characters that are not allowed.',
  'start.main.address.dash': 'The address must not start with “-”.',
  'start.main.address.helper': 'Addresses with “::” start other programs and are not supported.',
  'start.main.address.serverDash':
    'The server and user name in the address must not start with “-”.',
  'start.main.address.protocol':
    'The protocol “{protocol}” is not supported. You can use https, http, ssh, git and file.',
  'start.main.address.incomplete':
    'Enter a complete address: https://…, git@server:project.git or a folder path starting with “/”.',
  'start.main.address.incompleteWindows':
    'Enter a complete address: https://…, git@server:project.git or a folder path like “C:\\Projects\\name”.',
  'start.main.folder.empty': 'Enter a folder name.',
  'start.main.folder.invalid':
    'This folder name is not possible: no slash, and not “.” or “..”.',
  'start.main.folder.windows':
    'This folder name is not possible on Windows: no \\ : * ? " < > |, and no period or space at the end.',
  'start.main.folder.git': 'The folder name “.git” is reserved for Git.',
  'start.main.folder.long': 'The folder name is too long.',

  // --- Main process: clone and new project --------------------------------------------------
  'start.main.occupied':
    'There is already something with this name, and it is not an empty folder: {target}',
  'start.main.gitMissing': 'git was not found.',
  'start.main.folderNotCreated': 'The folder could not be created.',
  'start.main.initFailed': 'git init failed.',
  'start.main.cloneFailed': 'Cloning failed.',
  'start.main.cloneHostKey':
    'Cloning failed: The server has not been confirmed as trusted yet. Connect to it once in the terminal.',
  'start.main.cloneLogin':
    'Cloning failed: Signing in is not possible. Endurance does not ask for passwords. Set up access once in the terminal (key store or SSH agent).',
  'start.main.cloneNothingCreated': 'Nothing could be created in the destination folder.',
  'start.main.cloneNotPlaced': 'The cloned folder could not be created.',
  'start.main.cloneRunning': 'A project is already being cloned.',
  'start.main.chooseFolderFirst': 'Choose a destination folder first.',
  'start.main.notOpened': 'The project was created but could not be opened: {folder}',

  // The steps of `git clone --progress` that are known by name.
  'start.main.phase.counting': 'The server is counting objects',
  'start.main.phase.compressing': 'The server is compressing objects',
  'start.main.phase.receiving': 'Receiving objects',
  'start.main.phase.resolving': 'Assembling changes',
  'start.main.phase.updating': 'Checking out files',

  // --- Main process: native dialogs ---------------------------------------------------------
  'start.main.dialog.cloneMessage':
    'Choose a destination folder for cloning. The project is created in it as a new folder.',
  'start.main.dialog.cloneButton': 'Choose',
  'start.main.dialog.newTitle': 'Create new project',
  'start.main.dialog.newMessage': 'Choose the name and location of the new project',
  'start.main.dialog.newNameLabel': 'Project name:',
  'start.main.dialog.newButton': 'Create',
}
