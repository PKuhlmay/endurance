import type { Translated } from '../translation'
import type { keyboard as german } from '../de/keyboard'

/** English texts of the area "keyboard". The same keys as the German file. */
export const keyboard: Translated<typeof german> = {
  'keyboard.shortcut.save': 'Save',
  'keyboard.shortcut.closeTab': 'Close Tab',
  'keyboard.shortcut.closeWindow': 'Close Window',
  'keyboard.shortcut.trashFile': 'Move File to Trash',
  'keyboard.shortcut.quickOpen': 'Find File…',
  'keyboard.shortcut.search': 'Search in Project…',
  'keyboard.shortcut.copyPath': 'Copy Relative Path',
  'keyboard.shortcut.renameTab': 'Rename Terminal or Claude Tab',
  'keyboard.shortcut.closeProject': 'Close Project',
  'keyboard.shortcut.reload': 'Reload',
  'keyboard.shortcut.forceReload': 'Reload Without Cache',
  'keyboard.shortcut.nextArea': 'Next Area',
  'keyboard.shortcut.previousArea': 'Previous Area',
  'keyboard.shortcut.nextFileTab': 'Next File Tab',
  'keyboard.shortcut.previousFileTab': 'Previous File Tab',
  'keyboard.shortcut.nextProject': 'Next Project',
  'keyboard.shortcut.previousProject': 'Previous Project',
  'keyboard.shortcut.toggleLeftColumn': 'Show or Hide the Left Column (Files)',
  'keyboard.shortcut.toggleRightColumn': 'Show or Hide the Right Column (Claude)',
  'keyboard.shortcut.fontLarger': 'Larger Font',
  'keyboard.shortcut.fontSmaller': 'Smaller Font',
  'keyboard.shortcut.fontReset': 'Default Font Size',
  'keyboard.shortcut.goToDefinition': 'Go to Definition',
  'keyboard.shortcut.goBack': 'Back to Where the Jump Started',
  'keyboard.shortcut.findUsages': 'Find Usages',
  'keyboard.shortcut.rename': 'Rename Symbol',
  'keyboard.shortcut.cursorInfo': 'Info at the Cursor: Type, Documentation, Text of the Problem',
  'keyboard.shortcut.nextProblem': 'Next Problem, with Its Text',
  'keyboard.shortcut.previousProblem': 'Previous Problem, with Its Text',
  'keyboard.shortcut.runScript': 'Run the Script of This Line (package.json)',
  'keyboard.shortcut.blameCommit': 'Show the Commit of This Line (Blame)',
  'keyboard.shortcut.leaveEditor': 'Leave the Editor Without the Mouse',
  'keyboard.shortcut.tabFocusMode': 'Tab Moves the Focus Instead of Indenting (Switch On and Off)',
  'keyboard.shortcut.branchPicker': 'Switch Branch…',
  'keyboard.shortcut.commit': 'Commit',
  'keyboard.shortcut.discardChange': 'Discard Change',
  'keyboard.shortcut.nextChange': 'Next Change in the Comparison',
  'keyboard.shortcut.previousChange': 'Previous Change in the Comparison',
  'keyboard.shortcut.showAllLines': 'Show All Lines',
  'keyboard.shortcut.openHtmlPath': 'Open the Last HTML Path in the Terminal',

  'keyboard.howto.showAllLines':
    'Tab to the “Show All Lines” button in the bar of the comparison, then Space',

  'keyboard.group.general': 'General',
  'keyboard.group.areas': 'Areas, Tabs and Projects',
  'keyboard.howto.fontSize':
    'Only in the View menu: it acts on the terminal when the focus is in a terminal or a Claude session, otherwise on the editor',

  'keyboard.group.view': 'View',
  'keyboard.group.code': 'Editor and Code',
  'keyboard.group.git': 'Git and Comparison',
  'keyboard.group.terminal': 'Terminal and Claude',

  'keyboard.scope.window': 'In the whole window',
  'keyboard.scope.editor': 'In the editor',
  'keyboard.scope.diff': 'In the comparison',
  'keyboard.scope.changes': 'In the list of changes',
  'keyboard.scope.files': 'In the file tree',
  'keyboard.scope.commit': 'In the commit message field',
  'keyboard.scope.tabs': 'On a terminal or Claude tab',

  'keyboard.key.enter': 'Enter',
  'keyboard.key.escape': 'Esc',
  'keyboard.key.tab': 'Tab',
  'keyboard.key.pageUp': 'Page Up',
  'keyboard.key.pageDown': 'Page Down',
  'keyboard.key.then': 'then',

  'keyboard.overview.title': 'Keyboard Overview',
  'keyboard.overview.intro':
    'Everything in Endurance works without a mouse. Every function that has a key is in the menu too, and the menu runs it.',
  'keyboard.overview.function': 'Function',
  'keyboard.overview.keys': 'Keys',
  'keyboard.overview.where': 'Where',
  'keyboard.overview.close': 'Close',

  'keyboard.editor.description':
    'Tab indents. To leave the editor, press Escape, then Tab.',

  'keyboard.command.unavailable': '“{name}” is not possible here right now.',
  'keyboard.cursorInfo.none': 'No information at this place.',
  'keyboard.runScript.none': 'There is no script on this line.',
  'keyboard.blameCommit.none':
    'No blame for this line. It is in the View menu, and a new line has none yet.',
  // Said after the font size has been changed from the menu.
  'keyboard.font.editor': 'Editor font size: {size} pixels',
  'keyboard.font.terminal': 'Terminal and Claude font size: {size} pixels',
  'keyboard.html.none': 'There is no path to an HTML file in the terminal.',
}
