import type { Translated } from '../translation'
import type { projects as german } from '../de/projects'

/** English texts of the area "projects". The same keys as the German file. */
export const projects: Translated<typeof german> = {
  'projects.error.load': 'The open projects could not be loaded.',
  'projects.error.openFailed': 'Folder could not be opened: {path}. {reason}',
  'projects.error.reason.missing': 'It does not exist any more.',
  'projects.error.reason.not-a-folder': 'It is not a folder.',
  'projects.error.reason.denied': 'Access is not allowed.',
  'projects.error.reason.failed': 'The reason is not known.',
  'projects.error.closeFailed': '“{name}” stays open: an error occurred while closing.',
  'projects.error.closeIncomplete': '“{name}” could not be closed completely.',
  'projects.tabs.open': 'Open projects',
  'projects.tabs.parked': 'Parked projects',
  'projects.tabs.add': 'Open another project',
  'projects.tabs.menu': 'Actions for {name}',
  'projects.tabs.keys': 'Backspace or Delete closes the project.',
  'projects.tabs.parkedState': 'parked',
  'projects.tab.close': 'Close {name}',
  'projects.tab.unsaved': 'Unsaved changes',
  'projects.menu.left': 'Move left',
  'projects.menu.right': 'Move right',
  'projects.menu.atEdge': 'Already at the edge of the group',
  'projects.menu.unpark': 'Resume',
  'projects.menu.park': 'Park',
  'projects.menu.parkHint':
    'Moves the project to the right edge of the bar. It stays open and keeps running, but is no longer among the active ones.',
  'projects.menu.unparkHint': 'Brings the project back among the active ones.',

  // The hint in the status bar for a folder that is not trusted (IDE-130)
  'projects.trust.text': 'Restricted',
  'projects.trust.group': 'Restricted folder',
  'projects.trust.hint':
    'Language servers, the automatic terminal, Xcode and the quiet git fetch are off until you trust this folder.',
  'projects.trust.button': 'Trust …',
  'projects.trust.buttonLabel': 'Trust the folder “{name}”',
  'projects.error.trustFailed': 'The question about trusting the folder could not be asked.',

  // The native folder dialog
  'projects.main.chooseFolder.message': 'Open folder as project',
  'projects.main.chooseFolder.button': 'Open',

  // The native question whether to trust a folder (IDE-130). The test harness knows its start.
  'projects.main.trust.message': 'Trust this folder?',
  'projects.main.trust.detail':
    '{folder}\n\nLanguage servers, the terminal, Xcode and git fetch run programs and settings from this folder. Only trust it if you know its content. Without trust it stays restricted: viewing, searching and reading git keep working.',
  'projects.main.trust.yes': 'Trust',
  'projects.main.trust.no': "Don't trust",
}
