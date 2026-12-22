import type { Translated } from '../translation'
import type { claude as german } from '../de/claude'

/** English texts of the area "claude". The same keys as the German file. */
export const claude: Translated<typeof german> = {
  // The column of a project's Claude sessions
  'claude.pane.title': 'Claude',
  'claude.pane.newSession': 'New Claude session',
  'claude.pane.newSessionHere': 'New Claude session in the project folder',
  'claude.pane.newCopySession': 'New session in its own copy',
  'claude.pane.newCopySessionHere': 'New Claude session in its own copy, on its own branch',
  'claude.pane.newCopyShort': 'Copy',
  'claude.pane.notInstalled':
    'Claude Code is not installed: there is no “claude” program on your shell’s PATH.',
  'claude.pane.retry': 'Try again',
  'claude.pane.copyName': 'Own copy “{name}” · {branch}',
  'claude.pane.copyHint':
    "Claude's changes are in the copy. Editor and terminal stay in the project folder: open the copy as a project to see and commit them.",
  'claude.pane.openCopy': 'Open copy as project',
  // After the session has ended and its branch is not merged yet (IDE-194).
  'claude.pane.merge': 'Merge branch {branch} into {target}',
  'claude.pane.mergeElsewhere':
    'Branch {branch} can be merged into {target} once {target} is checked out in the project.',
  'claude.pane.merged': 'Branch {branch} is merged into {target}.',
  'claude.pane.mergeConflict':
    'Merging {branch} into {target} has conflicts. Resolve them in the change list.',
  'claude.pane.empty': 'No Claude session yet.',
  'claude.pane.start': 'Start session',
  'claude.pane.startInCopy': 'In own copy …',
  'claude.pane.creating': 'Creating session …',

  // Where a copy is: a branch, or none
  'claude.branch.on': 'Branch {branch}',
  'claude.branch.none': 'on no branch',

  // The form for a session in a copy of its own
  'claude.copyForm.title': 'New session in its own copy',
  'claude.copyForm.name': 'Name of the copy',
  'claude.copyForm.namePlaceholder': '<name>',
  'claude.copyForm.hint':
    'The folder {folder} is created next to the project, on the new branch {branch}. The copy starts at the last commit: uncommitted changes and ignored files such as .env or node_modules are missing from it.',
  'claude.copyForm.busy': 'Creating copy …',
  'claude.copyForm.submit': 'Create copy and start',
  'claude.copyForm.cancel': 'Cancel',

  // The tabs of the sessions
  'claude.tabs.label': 'Open Claude sessions',
  'claude.tab.nameField': 'Session name',
  'claude.tab.close': 'Close {title}',
  'claude.tab.renameHint': 'Rename with double-click or F2',
  'claude.tab.menuLabel': 'Actions for {title}',
  'claude.tab.menuRename': 'Rename',
  'claude.tab.menuClose': 'Close',
  'claude.tab.hover': '{status}. {hint}',
  'claude.tab.notStarted': 'not started',
  'claude.tab.ended': 'ended',
  'claude.tab.endedWithSignal': 'ended (signal {signal})',
  'claude.tab.endedWithCode': 'ended (code {code})',

  // What claude is doing
  'claude.phase.starting': 'starting',
  'claude.phase.idle': 'ready',
  'claude.phase.working': 'working',
  'claude.phase.waiting': 'waiting for you',
  'claude.phase.done': 'done',
  'claude.phase.error': 'error',
  'claude.phase.ended': 'ended',
  'claude.phase.withReason': '{phase} ({reason})',
  'claude.reason.permission': 'permission',
  'claude.reason.question': 'question',
  'claude.reason.plan': 'review plan',
  'claude.reason.auth': 'sign-in',

  // The one word for a project
  'claude.indicator.working': 'Claude is working',
  'claude.indicator.done': 'Claude is done',
  'claude.indicator.error': 'Claude reports an error',
  'claude.indicator.waiting':'waiting for you',
  'claude.indicator.waitingMany': {
    one: '{count} session is waiting for you',
    other: '{count} sessions are waiting for you',
  },

  // The status bar
  'claude.summary.running': {
    one: '{count} Claude session',
    other: '{count} Claude sessions',
  },
  'claude.summary.waiting': {
    one: '{total}, {count} waiting in {projects}',
    other: '{total}, {count} waiting in {projects}',
  },
  'claude.copyStatus.here': 'Copy “{name}” of {source} · {branch}',
  'claude.copyStatus.there': '“{title}” runs in copy “{name}” ({branch})',
  'claude.copyStatus.projectFolder': 'project folder',
  'claude.copyStatus.line': 'Editor and terminal: {parts}',

  // The list behind the status bar
  'claude.sessions.title': 'Claude sessions',
  'claude.sessions.none': 'No running session.',
  'claude.sessions.inCopy': 'Runs in its own copy',
  'claude.sessions.copy': 'Copy {name}',

  // A session from before that does not run
  'claude.resume.folderGone':
    'The folder of “{title}” is gone: {folder}. Nothing was started.',
  'claude.resume.folderGoneCopy':
    'The folder of “{title}” is gone: {folder}. Nothing was started. This was an own copy. If you start over in the project folder, Claude works directly on your files there.',
  'claude.resume.notResumed':
    '“{title}” could not be resumed: Claude ended right away, the terminal says why. This happens, for example, if the session had no prompt yet or its conversation was deleted.',
  'claude.resume.notStarted': '“{title}” could not be resumed: Claude could not be started.',
  'claude.resume.startOver': 'Start over',
  'claude.resume.startOverInProject': 'Start over in the project folder',
  'claude.resume.ended':
    '“{title}” has ended. “Continue” goes on with the conversation, “Start over” begins a new one.',
  'claude.resume.continue': 'Continue',
  'claude.resume.retry': 'Try again',
  'claude.resume.close': 'Close session',

  // Failures
  'claude.error.loadSessions': 'The Claude sessions from last time could not be loaded.',
  'claude.error.createSession': 'The Claude session could not be created.',
  'claude.error.alreadyCreating': 'A session is already being created.',
  'claude.error.openCopy': 'The copy could not be opened as a project.',
  'claude.error.mergeCopy': 'The copy’s branch could not be merged.',
  'claude.error.restart': 'The Claude session could not be restarted.',
  'claude.error.close': 'The Claude session could not be closed.',

  // --- Texts of the main process -------------------------------------------------------------

  // The name of a new session, until the user gives it another one
  'claude.main.sessionTitle': 'Session {number}',

  // The name of a copy that cannot be used
  'claude.main.name.empty': 'Please give the copy a name.',
  'claude.main.name.tooLong': 'The name can be at most {limit} characters long.',
  'claude.main.name.invalid':
    'The name can only contain letters without umlauts, digits, “-” and “_”, and must start with a letter or a digit.',

  // Why a copy cannot be made. `{more}` is the words of Git on a new line, or nothing.
  'claude.main.create.failed': 'The copy could not be created.{more}',
  'claude.main.create.gitMissing': 'git was not found.{more}',
  'claude.main.create.notRepository':
    'The project folder is not a git repository that a copy can be made of.{more}',
  'claude.main.create.subfolder':
    'The project folder is only a subfolder of the git repository in “{top}”. An own copy exists only for its top folder: open that as a project.',
  'claude.main.create.isCopy':
    'This project folder is already a copy itself. Create new copies from the main folder of the repository: {folder}',
  'claude.main.create.noCommit':
    'The repository has no commit yet. A copy starts at the last commit: create one first.',
  'claude.main.create.branchTaken':
    'The branch “{branch}” already exists. Please choose another name.',
  'claude.main.create.worktreeTaken':
    'Git already keeps a copy at “{folder}” (see “git worktree list”). Please choose another name.',
  'claude.main.create.noWriteRight':
    'Endurance cannot create a folder in “{parent}”: write permission is missing there.',
  'claude.main.create.folderFailed': 'The folder “{folder}” could not be created: {error}',
  'claude.main.create.notFolder':
    '“{parent}” is not an ordinary folder, Endurance creates nothing there.',
  'claude.main.create.folderTaken':
    'There is already something at “{folder}”. Please choose another name.',
  'claude.main.openCopy.gone':
    'There is no (longer a) copy of this project at {folder} that Endurance created.',

  // Why a copy stays: told as it is, and as the notice that follows a session's end
  'claude.main.reason.projectTab': 'It is still open as a project tab.',
  'claude.main.reason.sessionUses': '“{title}” is still working in it.',
  'claude.main.reason.notEnded': 'Claude has not ended yet.',
  'claude.main.reason.changed': 'What the question described has changed in it.',
  'claude.main.reason.notListed': 'Git does not list it as a copy of this repository.',
  'claude.main.reason.locked': 'It is locked (“git worktree lock”).',
  'claude.main.reason.nested': 'It contains another copy: {nested}.',
  'claude.main.reason.operation':
    'A git operation (merge, rebase or similar) is still running in it.',
  'claude.main.reason.submodules':
    'It has submodules whose commits could be lost with it.',
  'claude.main.reason.detached': 'It is on a commit that is on no branch.',
  'claude.main.reason.unknown': 'Its state could not be checked.',
  'claude.main.kept.projectTab':
    'The copy “{name}” stays: it is still open as a project tab.\nIt is located at {folder}.',
  'claude.main.kept.sessionUses':
    'The copy “{name}” stays: “{title}” is still working in it.\nIt is located at {folder}.',
  'claude.main.kept.notEnded':
    'The copy “{name}” stays: Claude has not ended yet.\nIt is located at {folder}.',
  'claude.main.kept.changed':
    'The copy “{name}” stays: what the question described has changed in it.\nIt is located at {folder}.',
  'claude.main.kept.notListed':
    'The copy “{name}” stays: git does not list it as a copy of this repository.\nIt is located at {folder}.',
  'claude.main.kept.locked':
    'The copy “{name}” stays: it is locked (“git worktree lock”).\nIt is located at {folder}.',
  'claude.main.kept.nested':
    'The copy “{name}” stays: it contains another copy: {nested}.\nIt is located at {folder}.',
  'claude.main.kept.operation':
    'The copy “{name}” stays: a git operation (merge, rebase or similar) is still running in it.\nIt is located at {folder}.',
  'claude.main.kept.submodules':
    'The copy “{name}” stays: it has submodules whose commits could be lost with it.\nIt is located at {folder}.',
  'claude.main.kept.detached':
    'The copy “{name}” stays: it is on a commit that is on no branch.\nIt is located at {folder}.',
  'claude.main.kept.unknown':
    'The copy “{name}” stays: its state could not be checked.\nIt is located at {folder}.',
  'claude.main.copyStays': 'The copy “{name}” stays.',
  'claude.main.copyAtStays': 'The copy at {folder} stays.',
  'claude.main.removeOnRequest.unknownCopy':
    'This project has no copy “{name}” that Endurance created.',
  'claude.main.removeOnRequest.busy': 'A question about this copy is already open.',

  // What is left to know after a copy was removed. `{detail}` is the words of Git.
  'claude.main.removed.trashFailed':
    'The copy “{name}” could not be moved to the Trash. It stays at {folder}.',
  'claude.main.removed.worktreeKept':
    'The copy “{name}” is in the Trash, but git still lists it (“git worktree list”).\n{detail}',
  'claude.main.removed.branchKept':
    'The copy “{name}” is in the Trash. The branch {branch} stays.\n{detail}',

  // The native question whether a copy goes
  'claude.main.removal.title': 'Also remove copy “{name}”?',
  'claude.main.removal.titleOnRequest': 'Remove copy “{name}”?',
  'claude.main.removal.nothingLost': 'It contains nothing that is not in a commit.',
  'claude.main.removal.somethingLost': 'Careful, it contains things that are in no commit:',
  'claude.main.removal.loss.changed': 'Uncommitted changes',
  'claude.main.removal.loss.untracked': 'New files that git does not know yet',
  'claude.main.removal.loss.ignored': 'Ignored by git, for example .env or notes',
  'claude.main.removal.loss.unwatched':
    'Not watched by git, changes in them are not visible',
  'claude.main.removal.lossLine': '{text} ({count}): {paths}',
  'claude.main.removal.lossLineMore': '{text} ({count}): {paths} and {more} more',
  'claude.main.removal.branchKept':
    'The branch {branch} stays: it has commits that are not in the branch of the project folder, or that cannot be said for sure.',
  'claude.main.removal.branchDeleted':
    'The branch {branch} is deleted: all of its commits are in {mergedInto}.',
  'claude.main.removal.trashNote': 'When removed, the folder goes to the Trash.',
  'claude.main.removal.keep': 'Keep copy',
  'claude.main.removal.remove': 'Remove copy',
  'claude.main.removal.removeWithFiles': 'Remove with these files',

  // The macOS notification for a session that waits, has finished or has failed
  'claude.main.notification.title': '{title} · {project}',
  'claude.main.notification.body': 'Claude is waiting for you ({reason})',
  'claude.main.notification.done': 'Claude is done',
  'claude.main.notification.error': 'Claude reports an error',
}
