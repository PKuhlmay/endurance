import type { Translated } from '../translation'
import type { layout as german } from '../de/layout'

/** English texts of the area "layout". The same keys as the German file. */
export const layout: Translated<typeof german> = {
  'layout.noProject': 'No project open yet',
  'layout.tools': 'Tools',
  'layout.left': 'Files and changes',
  'layout.left.width': 'Width of the left column',
  'layout.right.width': 'Width of the right column',
  'layout.bottom.height': 'Height of the bottom panel',
  'layout.files.title': 'Files',
  'layout.files.empty': 'No file tree yet.',
  'layout.changes.title': 'Changes',
  'layout.changes.empty': 'No changes yet.',
  'layout.editor.label': 'Editor',
  'layout.editor.empty': 'No file open.',
  'layout.terminal.title': 'Terminal',
  'layout.terminal.empty': 'No terminal yet.',
  'layout.gitLog.title': 'Git history',
  'layout.gitLog.empty': 'No history yet.',
  'layout.claude.empty': 'No Claude session yet.',
  'layout.rail.search': 'Search in project',
  'layout.rail.searchTitle': 'Search in project ({shortcut})',
  'layout.rail.usages': 'Usages',
  'layout.rail.usagesTitle': 'Usages ({shortcut} in the editor)',
  'layout.rail.problems': 'Problems',
  'layout.rail.leftColumn': 'Left column (files)',
  'layout.rail.leftColumnTitle': 'Show or hide the left column ({shortcut})',
  'layout.rail.rightColumn': 'Right column (Claude)',
  'layout.rail.rightColumnTitle': 'Show or hide the right column ({shortcut})',
  'layout.window.size': 'Change size',
  'layout.window.sizeHint':
    'Change width and height with the arrow keys, in large steps with Shift.',
  'layout.window.sizeNow': 'Window {width} by {height} pixels',
  'layout.window.pin': 'Pin',
  'layout.window.pinTitle': 'Pin – the window stays open while you work',
  'layout.window.unpinTitle': 'Unpin – the window closes again with a click outside it',
}
