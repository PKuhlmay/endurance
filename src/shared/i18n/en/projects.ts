import type { Translated } from '../translation'
import type { projects as german } from '../de/projects'

/** English texts of the area "projects". The same keys as the German file. */
export const projects: Translated<typeof german> = {
  'projects.error.load': 'The open projects could not be loaded.',
  'projects.error.openFailed': 'Folder could not be opened: {folders}',
  'projects.error.closeFailed': '“{name}” stays open: an error occurred while closing.',
  'projects.error.closeIncomplete': '“{name}” could not be closed completely.',
  'projects.tabs.open': 'Open projects',
  'projects.tabs.parked': 'Parked projects',
  'projects.tabs.add': 'Open another project',
  'projects.tabs.menu': 'Actions for {name}',
  'projects.tabs.keys': 'Backspace or Delete closes the project.',
  'projects.tabs.parkedState': 'parked',
  'projects.tab.close': 'Close {name}',
  'projects.menu.left': 'Move left',
  'projects.menu.right': 'Move right',
  'projects.menu.atEdge': 'Already at the edge of the group',
  'projects.menu.unpark': 'Resume',
  'projects.menu.park': 'Park',

  // The native folder dialog
  'projects.main.chooseFolder.message': 'Open folder as project',
  'projects.main.chooseFolder.button': 'Open',
}
