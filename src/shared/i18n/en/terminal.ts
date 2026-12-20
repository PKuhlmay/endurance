import type { Translated } from '../translation'
import type { terminal as german } from '../de/terminal'

/** English texts of the area "terminal". The same keys as the German file. */
export const terminal: Translated<typeof german> = {
  'terminal.pane.title': 'Terminal',
  'terminal.pane.empty': 'No terminal yet.',
  'terminal.pane.new': 'New terminal',
  'terminal.tabs.label': 'Open terminals',
  'terminal.tab.nameField': 'Terminal name',
  'terminal.tab.close': 'Close {title}',
  'terminal.tab.renameHint': 'Rename with double-click or F2',
  'terminal.tab.ended': 'ended',
  'terminal.tab.notStarted': 'not started',
  'terminal.menu.label': 'Actions for {title}',
  'terminal.menu.rename': 'Rename',
  'terminal.menu.close': 'Close',
  'terminal.restart.shell': 'Restart',
  'terminal.restart.script': 'Run again',
  'terminal.ended.text': '“{title}” has ended.',
  'terminal.ended.notStarted': '“{title}” was not started.',
  'terminal.shell': 'Shell',
  // The input of a terminal or a Claude session, for screen readers (IDE-166, IDE-167).
  'terminal.input.label': 'Terminal input: {title}',
  'terminal.input.description':
    'Tab belongs to the program. F6 moves to the next area, Shift+F6 to the previous one.',
  'terminal.exit.code': 'Process ended (code {code})',
  'terminal.exit.signal': 'Process ended by signal {signal}',
  'terminal.error.notStarted': 'The program could not be started.',
  'terminal.error.closeFailed': 'The terminal could not be closed.',
  'terminal.link.dismiss': 'Dismiss notice',
  'terminal.link.missing': '“{name}” is gone.',
  'terminal.link.denied': '“{name}” cannot be read.',
  'terminal.link.failed': '“{name}” could not be opened.',

  // --- Native questions of the main process, before something with a running job goes ---------
  'terminal.main.question.terminal': 'Close terminal?',
  'terminal.main.question.session': 'Close Claude session?',
  'terminal.main.question.project': 'Close “{name}”?',
  'terminal.main.question.quit': 'Quit Endurance?',
  'terminal.main.question.reload': 'Reload window?',
  'terminal.main.question.update': 'Restart Endurance for the update?',
  'terminal.main.proceed.quit': 'Quit',
  'terminal.main.proceed.reload': 'Reload',
  'terminal.main.proceed.restart': 'Restart',
  // The page that a click on a path in the output would open lies outside of every project (IDE-139).
  'terminal.main.question.html': 'Open a page outside of the projects?',
  'terminal.main.htmlDetail':
    'A program in the terminal names this page:\n{path}\n\nIt opens in the default browser. Only open it if the page can be trusted.',
  'terminal.main.proceed.html': 'Open',
  'terminal.main.jobName': '“{job}”',
  'terminal.main.jobs': {
    one: '{names} is still running in the terminal. The process will be ended.',
    other: 'Processes are still running in {count} terminals: {names}. They will be ended.',
  },
  'terminal.main.sessionName': '“{title}”',
  'terminal.main.sessionNameIn': '“{title}” ({project})',
  'terminal.main.sessionRuns':
    '{names} is still running. Claude will be ended, and the session will not be restored.',
  // What becomes of the sessions differs: after a quit and a restart for an update they come back
  // if the projects are reopened (`sessionsNotRestored`: they do not), after a reload they do, and
  // after the project is closed they do not (IDE-191, IDE-194).
  'terminal.main.sessions': {
    one: 'The Claude session {names} is still running. It will be ended and continued at the next start.',
    other:
      '{count} Claude sessions are still running: {names}. They will be ended and continued at the next start.',
  },
  'terminal.main.sessionsNotRestored': {
    one: 'The Claude session {names} is still running. It will be ended and not restored at the next start: the projects from last time are not reopened then.',
    other:
      '{count} Claude sessions are still running: {names}. They will be ended and not restored at the next start: the projects from last time are not reopened then.',
  },
  'terminal.main.sessionsReload': {
    one: 'The Claude session {names} is still running. It will be ended and continued afterwards.',
    other:
      '{count} Claude sessions are still running: {names}. They will be ended and continued afterwards.',
  },
  'terminal.main.sessionsForgotten': {
    one: 'The Claude session {names} is still running. It will be ended and not restored.',
    other:
      '{count} Claude sessions are still running: {names}. They will be ended and not restored.',
  },
  'terminal.main.unsaved': {
    one: 'Not saved: {names}. The text is lost unless it is saved.',
    other: '{count} files are not saved: {names}. The text is lost unless it is saved.',
  },
  'terminal.main.unsavedName': '{file}',
  'terminal.main.unsavedNameIn': '{file} ({project})',
  'terminal.main.unsavedMore': '{names} and {more} more',
  'terminal.main.projectName': '“{name}”',
  'terminal.main.git': {
    one: 'A git operation (push, pull or commit) is running in {names}. It will be cancelled; a pull that is cut off can leave the repository in the middle of a rebase.',
    other:
      'Git operations (push, pull or commit) are running in {count} projects: {names}. They will be cancelled; a pull that is cut off can leave a repository in the middle of a rebase.',
  },
  'terminal.main.proceed.discardClose': 'Close without saving',
  'terminal.main.proceed.discardQuit': 'Quit without saving',
  'terminal.main.proceed.saveClose': 'Save all and close',
  'terminal.main.proceed.saveQuit': 'Save all and quit',
}
